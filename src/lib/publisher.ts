import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { getAppConfig } from "./app-config";
import { isPlatformAdapterAvailable, platformIdSchema } from "./platforms";

const execFileAsync = promisify(execFile);

type PublishResult = {
  success: boolean;
  platform?: string;
  title?: string;
  postUrl?: string;
  publishStatus?: string;
  qrScreenshot?: string;
  dryRun?: boolean;
  error?: string;
};

export type SuccessfulPublishResult = PublishResult & {
  success: true;
  postUrl: string;
  platform: string;
};

export type PublishLifecycleEvent =
  | {
      type: "wechat-qr-ready";
      platform: "wechat";
      qrScreenshot: string;
      validForMinutes: number;
      expiresAt: string;
      postUrl?: string;
    }
  | {
      type: "platform-submit-started";
      platform: string;
    };

export type PublishAttemptInfo = {
  platform: string;
  attempt: number;
  maxAttempts: number;
  status: "started" | "failed" | "retrying" | "success";
  retryable?: boolean;
  reason?: string;
};

type PublishOptions = {
  dryRun?: boolean;
  platforms?: string[];
  onEvent?: (event: PublishLifecycleEvent) => void | Promise<void>;
  onAttempt?: (info: PublishAttemptInfo) => void | Promise<void>;
  onPlatformSuccess?: (result: SuccessfulPublishResult) => void | Promise<void>;
  maxAttempts?: number;
};

export class PublishSequenceError extends Error {
  constructor(
    message: string,
    readonly platform: string,
    readonly completedResults: SuccessfulPublishResult[],
    readonly failedResults: Array<{ platform: string; message: string; details?: string }> = [],
  ) {
    super(message);
    this.name = "PublishSequenceError";
  }
}

class ContentFactoryPublishError extends Error {
  constructor(message: string, readonly details = "", readonly submissionStarted = false) {
    super(message);
    this.name = "ContentFactoryPublishError";
  }
}

export async function publishWithContentFactoryPlatform(
  dir: string,
  platform: string,
  options: PublishOptions = {},
): Promise<SuccessfulPublishResult> {
  assertPlatformAdapterAvailable(platform);
  const maxAttempts = options.dryRun ? 1 : Math.max(1, options.maxAttempts ?? 3);
  return executePublishAttempts({
    platform,
    maxAttempts,
    onAttempt: options.onAttempt,
    run: () => publishWithContentFactoryPlatformOnce(dir, platform, options),
  });
}

export async function executePublishAttempts<T>(input: {
  platform: string;
  maxAttempts?: number;
  onAttempt?: (info: PublishAttemptInfo) => void | Promise<void>;
  run: (attempt: number) => Promise<T>;
  retryDelaysMs?: number[];
}) {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 3);
  const failures: string[] = [];
  const failureDetails: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await emitPublishAttempt(input.onAttempt, { platform: input.platform, attempt, maxAttempts, status: "started" });
    try {
      const result = await input.run(attempt);
      await emitPublishAttempt(input.onAttempt, { platform: input.platform, attempt, maxAttempts, status: "success" });
      return result;
    } catch (error) {
      const publishError = toContentFactoryPublishError(error);
      const decision = classifyPublishRetry(publishError);
      failures.push(`attempt ${attempt}: ${publishError.message}`);
      if (publishError.details) {
        failureDetails.push(`attempt ${attempt}:\n${publishError.details}`);
      }
      await emitPublishAttempt(input.onAttempt, {
        platform: input.platform,
        attempt,
        maxAttempts,
        status: attempt < maxAttempts && decision.retryable ? "retrying" : "failed",
        retryable: decision.retryable,
        reason: `${decision.reason}: ${publishError.message}`,
      });
      if (!decision.retryable || attempt >= maxAttempts) {
        throw new ContentFactoryPublishError(
          `${publishError.message}\nPublish attempts: ${failures.join(" | ")}\nRetry decision: ${decision.reason}`,
          failureDetails.join("\n\n"),
          publishError.submissionStarted,
        );
      }
      const delays = input.retryDelaysMs || [2_000, 5_000];
      await delay(delays[Math.min(attempt - 1, delays.length - 1)] || 0);
    }
  }

  throw new ContentFactoryPublishError(`Publishing ${input.platform} exhausted all attempts.`);
}

async function emitPublishAttempt(
  onAttempt: ((info: PublishAttemptInfo) => void | Promise<void>) | undefined,
  info: PublishAttemptInfo,
) {
  try {
    await onAttempt?.(info);
  } catch {
    // Attempt telemetry must never block an external publish.
  }
}

async function publishWithContentFactoryPlatformOnce(
  dir: string,
  platform: string,
  options: PublishOptions,
): Promise<SuccessfulPublishResult> {
  const config = await getAppConfig();
  const args = [
    "Ltool/scripts/collector-publish.js",
    "--dir",
    dir,
    "--platform",
    platform,
    "--timeout",
    String(isWechatPlatform(platform) ? 30 * 60 * 1000 : 240_000),
  ];

  if (options.dryRun) {
    args.push("--dry-run");
  }

  if (!options.dryRun) {
    await releaseManagedEdgeDebugPort(config.contentFactoryDir);
  }
  const processTimeoutMs = isWechatPlatform(platform) ? 42 * 60 * 1000 : 300_000;
  let submissionStarted = false;
  let stdout: string;
  let stderr: string;
  try {
    ({ stdout, stderr } = await runContentFactory(
      args,
      config.contentFactoryDir,
      processTimeoutMs,
      async (event) => {
        if (event.type === "platform-submit-started" || event.type === "wechat-qr-ready") {
          submissionStarted = true;
        }
        await options.onEvent?.(event);
      },
    ));
  } catch (error) {
    const publishError = toContentFactoryPublishError(error);
    throw new ContentFactoryPublishError(
      publishError.message,
      publishError.details,
      submissionStarted || publishError.submissionStarted,
    );
  }

  const result = parseCollectorPublishResult(stdout);

  if (!result) {
    throw new ContentFactoryPublishError(
      "content-factory did not return a valid publish result.",
      formatProcessDetails(stdout, stderr),
    );
  }

  if (!result.success) {
    throw new ContentFactoryPublishError(result.error || "content-factory publish failed.", formatProcessDetails(stdout, stderr), submissionStarted);
  }

  return validateSuccessfulPublishResult(result, platform, formatProcessDetails(stdout, stderr), submissionStarted);
}

export function validateSuccessfulPublishResult(
  result: PublishResult,
  platform: string,
  details = "",
  submissionStarted = false,
): SuccessfulPublishResult {
  if (!result.postUrl) {
    throw new ContentFactoryPublishError("content-factory publish result did not include postUrl.", details, submissionStarted);
  }
  if (isWechatPlatform(platform) && result.publishStatus !== "confirmed") {
    throw new ContentFactoryPublishError("WeChat publish result is not confirmed.", details, true);
  }
  return { ...result, success: true, platform: result.platform || platform, postUrl: result.postUrl };
}

function assertPlatformAdapterAvailable(platform: string) {
  const normalized = isWechatPlatform(platform) ? "wechat" : platform;
  const parsed = platformIdSchema.safeParse(normalized);
  if (parsed.success && !isPlatformAdapterAvailable(parsed.data)) {
    throw new ContentFactoryPublishError(`录入脚本尚未接入：${parsed.data}`);
  }
}

export function classifyPublishRetry(error: { message: string; details?: string; submissionStarted?: boolean }) {
  const combined = `${error.message}\n${error.details || ""}`;
  if (error.submissionStarted) {
    return { retryable: false, reason: "已进入不可逆发布阶段，禁止自动重试以避免重复发文" };
  }
  if (/not logged in|login is missing|is not logged in|未登录|登录态|login page/i.test(combined)) {
    return { retryable: false, reason: "平台登录态缺失，需要用户登录" };
  }
  if (/title length|标题.*(?:长度|字)|no cover|no image|无图片|封面.*(?:缺失|不可用)|unsupported platform|specification not found/i.test(combined)) {
    return { retryable: false, reason: "发布前内容约束未满足，应先修复标题或封面" };
  }
  if (/not confirmed|QR may have expired|二维码.*(?:超时|失效)/i.test(combined)) {
    return { retryable: false, reason: "微信二维码已进入人工确认阶段，禁止自动创建重复二维码" };
  }
  return { retryable: true, reason: "不可逆提交前的 Playwright/浏览器异常，可安全补偿" };
}

function toContentFactoryPublishError(error: unknown) {
  if (error instanceof ContentFactoryPublishError) return error;
  const candidate = error as { message?: string; details?: string; submissionStarted?: boolean };
  return new ContentFactoryPublishError(
    candidate?.message || String(error),
    candidate?.details || "",
    Boolean(candidate?.submissionStarted),
  );
}

function delay(ms: number) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export async function publishWithContentFactory(
  dir: string | ((platform: string) => string),
  options: PublishOptions = {},
): Promise<SuccessfulPublishResult[]> {
  const config = await getAppConfig();
  const platforms = options.platforms?.length ? options.platforms : config.publishPlatforms;
  const results: SuccessfulPublishResult[] = [];
  const failures: Array<{ platform: string; message: string; details?: string }> = [];

  for (const platform of platforms) {
    try {
      const publishDir = typeof dir === "function" ? dir(platform) : dir;
      const result = await publishWithContentFactoryPlatform(publishDir, platform, options);
      results.push(result);
      try {
        await options.onPlatformSuccess?.(result);
      } catch (error) {
        failures.push({
          platform,
          message: `平台已发布，但本地成功检查点写入失败：${error instanceof Error ? error.message : String(error)}`,
        });
        break;
      }
    } catch (error) {
      failures.push({
        platform,
        message: normalizePublishError(error instanceof Error ? error.message : String(error)),
        details: error instanceof ContentFactoryPublishError ? error.details : "",
      });
    }
  }

  if (failures.length) {
    const completed = results.map((result) => result.platform).join(", ") || "none";
    const failed = failures.map((failure) => `${failure.platform}: ${failure.message}`).join("\n\n");
    throw new PublishSequenceError(
      `Publish failed on ${failures.map((failure) => failure.platform).join(", ")}. Completed platforms: ${completed}.\n\n${failed}`,
      failures[0].platform,
      results,
      failures,
    );
  }

  return results;
}

function runContentFactory(
  args: string[],
  cwd: string,
  timeoutMs: number,
  onEvent?: PublishOptions["onEvent"],
) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let eventBuffer = "";
    const pendingEvents: Promise<void>[] = [];
    let hardTimer: NodeJS.Timeout | undefined;
    let timer: NodeJS.Timeout | undefined;
    const armTimeout = (durationMs: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
      timedOut = true;
      stderr += `\ncontent-factory timed out after ${durationMs}ms.`;
      stopProcessTree(child.pid);
      hardTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new ContentFactoryPublishError(
          `content-factory timed out after ${durationMs}ms.`,
          formatProcessDetails(stdout, stderr),
        ));
      }, 5_000);
      }, durationMs);
    };
    armTimeout(timeoutMs);

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      eventBuffer += text;
      const lines = eventBuffer.split(/\r?\n/);
      eventBuffer = lines.pop() || "";
      for (const line of lines) {
        const event = parsePublishLifecycleEvent(line);
        if (event) {
          if (event.type === "wechat-qr-ready") armTimeout((event.validForMinutes + 2) * 60 * 1000);
          if (onEvent) pendingEvents.push(Promise.resolve(onEvent(event)));
        }
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      reject(error);
    });
    child.on("close", async (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      const event = parsePublishLifecycleEvent(eventBuffer);
      if (event && onEvent) pendingEvents.push(Promise.resolve(onEvent(event)));
      try {
        await Promise.all(pendingEvents);
      } catch (error) {
        reject(error);
        return;
      }
      if (timedOut) {
        reject(new ContentFactoryPublishError(
          `content-factory timed out after ${timeoutMs}ms.`,
          formatProcessDetails(stdout, stderr),
        ));
        return;
      }
      const failedResult = parseCollectorPublishResult(stdout);
      if (code !== 0 && failedResult?.error) {
        reject(new ContentFactoryPublishError(failedResult.error, formatProcessDetails(stdout, stderr)));
        return;
      }
      if (code !== 0) {
        reject(new ContentFactoryPublishError(
          `content-factory exited with code ${code}.`,
          formatProcessDetails(stdout, stderr),
        ));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export function parsePublishLifecycleEvent(line: string): PublishLifecycleEvent | null {
  const prefix = "COLLECTOR_PUBLISH_EVENT ";
  const trimmed = line.trim();
  if (!trimmed.startsWith(prefix)) return null;
  try {
    const value = JSON.parse(trimmed.slice(prefix.length)) as PublishLifecycleEvent;
    if (value?.type === "wechat-qr-ready" && value.qrScreenshot) return value;
    if (value?.type === "platform-submit-started" && value.platform) return value;
    return null;
  } catch {
    return null;
  }
}

function isWechatPlatform(platform: string) {
  return platform === "wechat" || platform === "weixin";
}

function stopProcessTree(pid: number | undefined) {
  if (!pid) {
    return;
  }

  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    killer.on("error", () => undefined);
    return;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // The process may have already exited between timeout and cleanup.
  }
}

async function releaseManagedEdgeDebugPort(contentFactoryDir: string) {
  if (process.platform !== "win32") {
    return;
  }

  const profileDirs = await resolveLtoolProfileDirCandidates(contentFactoryDir);
  const script = [
    `$patterns = @(${profileDirs.map((profileDir) => quotePowerShellString(userDataDirPattern(profileDir))).join(", ")})`,
    "$matches = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {",
    "  $profileMatched = $false",
    "  foreach ($pattern in $patterns) {",
    "    if ($_.CommandLine -match $pattern) { $profileMatched = $true; break }",
    "  }",
    "  $_.Name -match '^msedge(\\.exe)?$' -and",
    "  $_.CommandLine -and",
    "  $_.CommandLine -match '--remote-debugging-port=9222' -and",
    "  $_.CommandLine -notmatch '(?:^|\\s)--type=' -and",
    "  $profileMatched",
    "})",
    "foreach ($process in $matches) {",
    "  & taskkill /PID $process.ProcessId /T /F | Out-Null",
    "  if ($LASTEXITCODE -ne 0) { throw \"Failed to stop Edge debug process $($process.ProcessId).\" }",
    "}",
  ].join("\n");

  try {
    await execFileAsync("powershell", ["-NoProfile", "-Command", script], {
      timeout: 15_000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    await fs.rm(path.join(process.cwd(), ".runtime", "edge-debug.pid.json"), { force: true }).catch(() => undefined);
  } catch (error) {
    throw new ContentFactoryPublishError(
      `Unable to release the Edge 9222 process that is using the Ltool publish profile: ${formatError(error)}`,
    );
  }
}

async function resolveLtoolProfileDirCandidates(contentFactoryDir: string) {
  const roots = [
    contentFactoryDir,
    path.resolve(process.cwd(), "content-factory"),
  ];
  const candidates = new Set<string>();

  for (const root of roots) {
    const profileDir = path.resolve(root, ".playwright", "ltool-edge-profile");
    candidates.add(profileDir);
    try {
      candidates.add(await fs.realpath(profileDir));
    } catch {
      // The profile may not exist before the first Edge startup.
    }
  }

  return [...candidates];
}

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function userDataDirPattern(profileDir: string) {
  const escaped = escapeRegex(profileDir);
  return `(?i)(?:^|\\s)--user-data-dir=(?:"${escaped}"|${escaped})(?=$|\\s)`;
}

function escapeRegex(value: string) {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function parseCollectorPublishResult(stdout: string) {
  const marker = stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith("COLLECTOR_PUBLISH_RESULT "));

  if (!marker) {
    return null;
  }

  try {
    return JSON.parse(marker.replace("COLLECTOR_PUBLISH_RESULT ", "")) as PublishResult;
  } catch {
    return null;
  }
}

function formatProcessDetails(stdout: string, stderr: string) {
  return [
    stdout ? `stdout:\n${stdout}` : "",
    stderr ? `stderr:\n${stderr}` : "",
  ].filter(Boolean).join("\n\n");
}

function normalizePublishError(message: string) {
  if (/not logged in|login is missing|is not logged in|login/i.test(message)) {
    return `平台未登录：${message}`;
  }
  if (/no cover image|no image|无图片/i.test(message)) {
    return `无图片：${message}`;
  }
  return message;
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
