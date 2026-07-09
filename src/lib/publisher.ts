import { spawn } from "node:child_process";
import { getAppConfig } from "./app-config";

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

type SuccessfulPublishResult = PublishResult & {
  success: true;
  postUrl: string;
  platform: string;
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
  constructor(message: string, readonly details = "") {
    super(message);
    this.name = "ContentFactoryPublishError";
  }
}

export async function publishWithContentFactoryPlatform(
  dir: string,
  platform: string,
  options: { dryRun?: boolean } = {},
): Promise<SuccessfulPublishResult> {
  const config = await getAppConfig();
  const args = [
    "Ltool/scripts/collector-publish.js",
    "--dir",
    dir,
    "--platform",
    platform,
    "--timeout",
    "240000",
  ];

  if (options.dryRun) {
    args.push("--dry-run");
  }

  const { stdout, stderr } = await runContentFactory(args, config.contentFactoryDir, 300_000);

  const result = parseCollectorPublishResult(stdout);

  if (!result) {
    throw new ContentFactoryPublishError(
      "content-factory did not return a valid publish result.",
      formatProcessDetails(stdout, stderr),
    );
  }

  if (!result.success) {
    throw new Error(result.error || "content-factory publish failed.");
  }

  if (!result.postUrl) {
    throw new Error("content-factory publish result did not include postUrl.");
  }

  return { ...result, platform: result.platform || platform } as SuccessfulPublishResult;
}

export async function publishWithContentFactory(
  dir: string,
  options: { dryRun?: boolean; platforms?: string[] } = {},
): Promise<SuccessfulPublishResult[]> {
  const config = await getAppConfig();
  const platforms = options.platforms?.length ? options.platforms : config.publishPlatforms;
  const results: SuccessfulPublishResult[] = [];
  const failures: Array<{ platform: string; message: string; details?: string }> = [];

  for (const platform of platforms) {
    try {
      results.push(await publishWithContentFactoryPlatform(dir, platform, options));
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

function runContentFactory(args: string[], cwd: string, timeoutMs: number) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let hardTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      stderr += `\ncontent-factory timed out after ${timeoutMs}ms.`;
      stopProcessTree(child.pid);
      hardTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new ContentFactoryPublishError(
          `content-factory timed out after ${timeoutMs}ms.`,
          formatProcessDetails(stdout, stderr),
        ));
      }, 5_000);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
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
