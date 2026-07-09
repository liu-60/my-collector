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
  const checks = await Promise.all([
    checkRedis(),
    checkContentFactory(),
    checkEdgeDebugPort(),
    checkTelegramBotToken(),
    ...loginCookieDomains.map(checkLoginState),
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

async function checkContentFactory(): Promise<SystemCheck> {
  try {
    const config = await getAppConfig();
    const publisher = path.join(config.contentFactoryDir, "Ltool", "scripts", "collector-publish.js");
    await fs.access(publisher);
    return ok("contentFactory", "content-factory", `发布入口已就绪：${config.contentFactoryDir}`);
  } catch (error) {
    return failed("contentFactory", "content-factory", `content-factory 未就绪：${formatError(error)}`);
  }
}

async function checkEdgeDebugPort(): Promise<SystemCheck> {
  const listening = await isPortOpen(9222);
  if (!listening) {
    return failed("edgeDebug", "Edge 调试端口", "Edge 9222 未监听，请点击重启或运行 npm run dev:all");
  }

  const isLtoolProfile = await hasLtoolEdgeDebugProcess();
  return isLtoolProfile
    ? ok("edgeDebug", "Edge 调试端口", "Edge 9222 正在使用 Ltool 发布 profile")
    : failed("edgeDebug", "Edge 调试端口", "Edge 9222 已监听，但不是 Ltool 发布 profile，请点击重启并检查");
}

async function checkTelegramBotToken(): Promise<SystemCheck> {
  return process.env.TELEGRAM_BOT_TOKEN
    ? ok("telegram", "Telegram Bot", "Telegram Bot Token 已配置")
    : failed("telegram", "Telegram Bot", "未配置 TELEGRAM_BOT_TOKEN，发布结果和二维码无法回传 Telegram");
}

async function checkLoginState(input: { key: string; label: string; domains: string[] }): Promise<SystemCheck> {
  try {
    const config = await getAppConfig();
    const statePath = path.join(config.contentFactoryDir, ".playwright", "ltool-edge-state.json");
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

function failed(key: string, label: string, message: string): SystemCheck {
  return { key, label, message, status: "failed" };
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
