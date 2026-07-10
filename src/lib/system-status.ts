import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { getAppConfig } from "./app-config";
import { getRedisClient } from "./redis";

const execFileAsync = promisify(execFile);

export type SystemCheckStatus = "ok" | "warning" | "failed";

export type SystemCheck = {
  key: string;
  label: string;
  status: SystemCheckStatus;
  message: string;
};

const loginCookieDomains = [
  { key: "toutiao", label: "头条登录", domains: ["mp.toutiao.com", ".toutiao.com", "toutiao.com"] },
  { key: "baijiahao", label: "百家号登录", domains: ["baijiahao.baidu.com", ".baidu.com", "baidu.com"] },
  { key: "wechat", label: "微信公众号登录", domains: ["mp.weixin.qq.com", ".qq.com", "qq.com"] },
];

export async function getSystemStatus() {
  const redisCheck = await checkRedis();
  if (redisCheck.status === "failed") {
    return {
      status: "failed" as const,
      checkedAt: new Date().toISOString(),
      checks: [redisCheck],
    };
  }
  const config = await getAppConfig();
  const enabledPlatforms = new Set(config.publishPlatforms.map((platform) => platform === "weixin" ? "wechat" : platform));
  const checks = await Promise.all([
    Promise.resolve(redisCheck),
    checkContentFactory(config.contentFactoryDir),
    checkEdgeRuntime(config.contentFactoryDir),
    checkTelegramBotToken(),
    ...loginCookieDomains.filter((entry) => enabledPlatforms.has(entry.key)).map((entry) => checkLoginState(entry, config.contentFactoryDir)),
  ]);
  const status = checks.some((check) => check.status === "failed")
    ? "failed"
    : checks.some((check) => check.status === "warning")
      ? "warning"
      : "ok";

  return {
    status,
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export async function restartRuntimeDependencies() {
  const script = path.join(process.cwd(), "scripts", "start-all.ps1");
  await execFileAsync(
    "powershell",
    ["-ExecutionPolicy", "Bypass", "-File", script, "-NoTunnel", "-RestartEdge"],
    {
      cwd: process.cwd(),
      timeout: 120_000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    },
  );
  return getSystemStatus();
}

async function checkRedis(): Promise<SystemCheck> {
  try {
    const redis = await getRedisClient();
    await redis.ping();
    return ok("redis", "Redis", "Redis 正常连接");
  } catch (error) {
    return failed("redis", "Redis", `Redis 未就绪：${formatError(error)}`);
  }
}

async function checkContentFactory(contentFactoryDir: string): Promise<SystemCheck> {
  try {
    const publisher = path.join(contentFactoryDir, "Ltool", "scripts", "collector-publish.js");
    await fs.access(publisher);
    return ok("contentFactory", "content-factory", `发布入口已就绪：${contentFactoryDir}`);
  } catch (error) {
    return failed("contentFactory", "content-factory", `content-factory 未就绪：${formatError(error)}`);
  }
}

async function checkEdgeRuntime(contentFactoryDir: string): Promise<SystemCheck> {
  const edgeCandidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  const edgeExecutable = await firstAccessiblePath(edgeCandidates);
  if (!edgeExecutable) {
    return failed("edgeRuntime", "Edge 发布运行时", "未找到 Microsoft Edge，无法启动 Playwright 发布流程");
  }

  const profileDir = path.join(contentFactoryDir, ".playwright", "ltool-edge-profile");
  const listening = await isPortOpen(9222);
  if (!listening) {
    return ok("edgeRuntime", "Edge 发布运行时", `Edge 当前关闭；发布时会自动启动。发布 profile：${profileDir}`);
  }

  const isLtoolProfile = await hasLtoolEdgeDebugProcess();
  return isLtoolProfile
    ? ok("edgeRuntime", "Edge 发布运行时", "Ltool 登录窗口已打开；发布前会自动释放 profile，再由 Playwright 接管")
    : warning("edgeRuntime", "Edge 发布运行时", "9222 正被其他进程使用；不阻止独立发布，但打开/维护 Ltool 登录窗口前需要释放该端口");
}

async function checkTelegramBotToken(): Promise<SystemCheck> {
  return process.env.TELEGRAM_BOT_TOKEN
    ? ok("telegram", "Telegram Bot", "Telegram Bot Token 已配置")
    : failed("telegram", "Telegram Bot", "未配置 TELEGRAM_BOT_TOKEN，发布结果和二维码无法回传 Telegram");
}

async function checkLoginState(
  input: { key: string; label: string; domains: string[] },
  contentFactoryDir: string,
): Promise<SystemCheck> {
  try {
    const statePath = path.join(contentFactoryDir, ".playwright", "ltool-edge-state.json");
    const raw = await fs.readFile(statePath, "utf8");
    const state = JSON.parse(raw) as { cookies?: Array<{ domain?: string; expires?: number }> };
    const cookies = Array.isArray(state.cookies) ? state.cookies : [];
    const nowSeconds = Date.now() / 1000;
    const count = cookies.filter((cookie) => {
      const domain = cookie.domain || "";
      const domainMatched = input.domains.some((expected) => domain === expected || domain.endsWith(expected));
      const notExpired = !cookie.expires || cookie.expires < 0 || cookie.expires > nowSeconds;
      return domainMatched && notExpired;
    }).length;

    return count > 0
      ? ok(`login:${input.key}`, input.label, `已保存 ${count} 个有效 Cookie`)
      : failed(`login:${input.key}`, input.label, `${input.label}未登录或登录态已过期`);
  } catch (error) {
    return failed(`login:${input.key}`, input.label, `${input.label}未登录：${formatError(error)}`);
  }
}

async function firstAccessiblePath(candidates: string[]) {
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Continue checking known installation locations.
    }
  }
  return "";
}

async function hasLtoolEdgeDebugProcess() {
  if (process.platform !== "win32") {
    return true;
  }

  const command = [
    "$connection = Get-NetTCPConnection -LocalPort 9222 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1;",
    "if (-not $connection) { exit 1 }",
    "$process = Get-CimInstance Win32_Process -Filter \"ProcessId = $($connection.OwningProcess)\" -ErrorAction SilentlyContinue;",
    "if ($process.CommandLine -match 'ltool-edge-profile') { exit 0 } else { exit 2 }",
  ].join(" ");

  try {
    await execFileAsync("powershell", ["-NoProfile", "-Command", command], {
      timeout: 10_000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function isPortOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

function ok(key: string, label: string, message: string): SystemCheck {
  return { key, label, message, status: "ok" };
}

function warning(key: string, label: string, message: string): SystemCheck {
  return { key, label, message, status: "warning" };
}

function failed(key: string, label: string, message: string): SystemCheck {
  return { key, label, message, status: "failed" };
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
