import { config } from "dotenv";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { drainAutomationQueue } from "../src/lib/automation-runner";
import { saveCollectorItems } from "../src/lib/items";
import { getRedisClient } from "../src/lib/redis";
import {
  loadTelegramBotBindings,
  resolveTelegramBotBinding,
  validateTelegramBotIdentities,
  type TelegramBotBinding,
} from "../src/lib/telegram-bots";
import {
  botOffsetKey,
  createAutomationDrainTrigger,
  processTelegramUpdate,
  type TelegramBotIdentity,
  type TelegramUpdate,
} from "../src/lib/telegram-receiver";
import { saveTaskLog } from "../src/lib/task-logs";

config({ path: ".env.local", override: true });
registerReceiverPid();

const execFileAsync = promisify(execFile);
const PROCESSED_UPDATE_TTL_SECONDS = 30 * 24 * 60 * 60;
const triggerAutomationDrain = createAutomationDrainTrigger(
  drainAutomationQueue,
  (error) => console.error("Automation drain failed:", safeErrorMessage(error)),
);

type TelegramApiResponse<T> =
  | { ok: true; result: T }
  | { ok: false; description?: string };

async function main() {
  const bindings = await loadTelegramBotBindings();
  const identities = validateTelegramBotIdentities(
    bindings,
    await Promise.all(bindings.map(resolveBotIdentity)),
  );
  console.log(`Starting ${bindings.length} Telegram bot receiver(s).`);
  await Promise.all(bindings.map((binding, index) => runBotPollingLoop(binding, identities[index])));
}

async function resolveBotIdentity(binding: TelegramBotBinding) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await telegramApi<TelegramBotIdentity>(binding.token, "getMe");
    } catch (error) {
      console.error(`[${binding.key}] Telegram identity error:`, safeErrorMessage(error));
      if (attempt === 5) throw error;
      await sleep(3000);
    }
  }
  throw new Error(`Telegram identity preflight exhausted for "${binding.key}".`);
}

async function runBotPollingLoop(binding: TelegramBotBinding, identity: TelegramBotIdentity) {
  const redis = await getRedisClient();

  const username = identity.username ? `@${identity.username}` : `bot:${identity.id}`;
  const lastUpdateKey = botOffsetKey(identity.id);
  const storedUpdateId = await redis.get(lastUpdateKey);
  let offset = storedUpdateId ? Number(storedUpdateId) + 1 : undefined;

  console.log(`[${binding.key}] connected to ${username}; polling offset ${offset ?? "pending queue"}.`);

  while (true) {
    try {
      const updates = await telegramApi<TelegramUpdate[]>(binding.token, "getUpdates", {
        timeout: "25",
        ...(offset ? { offset: String(offset) } : {}),
        allowed_updates: JSON.stringify(["message"]),
      });

      for (const update of updates) {
        const currentBinding = await resolveTelegramBotBinding(binding.key, true);
        const result = await processTelegramUpdate(currentBinding, identity, update, {
          isProcessed: async (key, updateId) => Boolean(await redis.sIsMember(key, updateId)),
          markProcessed: async (key, updateId) => {
            await redis.multi().sAdd(key, updateId).expire(key, PROCESSED_UPDATE_TTL_SECONDS).exec();
          },
          saveItems: (items) => saveCollectorItems(redis, items),
          reply: async (chatId, text) => {
            await telegramApi(binding.token, "sendMessage", { chat_id: String(chatId), text });
          },
          triggerAutomationDrain,
          onItemsSaved: async (items) => {
            for (const item of items) {
              await saveTaskLog({
                itemId: item.id,
                itemNumber: item.number,
                step: "telegram-received",
                status: "success",
                message: `${item.url} via ${item.telegramBotKey} -> ${item.targetPublishPlatforms.join(",")}`,
              });
            }
          },
        });
        offset = update.update_id + 1;
        await redis.set(lastUpdateKey, String(update.update_id));
        console.log(`[${binding.key}] update ${update.update_id}: saved ${result.savedCount}.`);
      }
    } catch (error) {
      console.error(`[${binding.key}] Telegram polling error:`, safeErrorMessage(error));
      await sleep(3000);
    }
  }
}

async function telegramApi<T>(token: string, method: string, params: Record<string, string> = {}) {
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `
$ErrorActionPreference = 'Stop'
$body = @{}
if ($env:TELEGRAM_REQUEST_BODY) {
  $json = ConvertFrom-Json $env:TELEGRAM_REQUEST_BODY
  foreach ($property in $json.PSObject.Properties) {
    $body[$property.Name] = [string]$property.Value
  }
}
$response = Invoke-RestMethod -Method Post -Uri $env:TELEGRAM_REQUEST_URL -Body $body -TimeoutSec 40
$response | ConvertTo-Json -Depth 50 -Compress
`,
  ], {
    env: {
      ...process.env,
      TELEGRAM_REQUEST_URL: `https://api.telegram.org/bot${token}/${method}`,
      TELEGRAM_REQUEST_BODY: JSON.stringify(params),
    },
    maxBuffer: 10 * 1024 * 1024,
    timeout: 45_000,
    windowsHide: true,
  });

  const payload = JSON.parse(stdout.replace(/^\uFEFF/, "")) as TelegramApiResponse<T>;
  if (!payload.ok) {
    throw new Error(`Telegram ${method} failed: ${payload.description ?? "unknown error"}`);
  }
  return payload.result;
}

function safeErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function registerReceiverPid() {
  const runtimeDir = path.resolve(".runtime");
  const pidPath = path.join(runtimeDir, "receiver.pid.json");
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(pidPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), "ascii");
  process.on("exit", () => {
    try {
      const current = JSON.parse(readFileSync(pidPath, "utf8")) as { pid?: number };
      if (current.pid === process.pid) rmSync(pidPath, { force: true });
    } catch {
      // Another process may already have replaced or removed the PID file.
    }
  });
}

await main();
