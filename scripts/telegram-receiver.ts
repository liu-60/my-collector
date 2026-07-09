import { config } from "dotenv";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { drainAutomationQueue } from "../src/lib/automation-runner";
import { extractUrls } from "../src/lib/links";
import { createCollectorItem, saveCollectorItems } from "../src/lib/items";
import { getRedisClient } from "../src/lib/redis";
import { saveTaskLog } from "../src/lib/task-logs";

config({ path: ".env.local", override: true });

const token = process.env.TELEGRAM_BOT_TOKEN;
const execFileAsync = promisify(execFile);

if (!token) {
  throw new Error("TELEGRAM_BOT_TOKEN is required.");
}

const LAST_UPDATE_KEY = "collector:telegram:last-update-id";
const PROCESSED_UPDATES_KEY = "collector:telegram:processed-updates";

type TelegramApiResponse<T> =
  | {
      ok: true;
      result: T;
    }
  | {
      ok: false;
      description?: string;
    };

type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: {
      id: number;
    };
  };
};

type TelegramUser = {
  username?: string;
};

async function main() {
  const redis = await getRedisClient();
  const botInfo = await telegramApi<TelegramUser>("getMe");
  const username = botInfo.username ? `@${botInfo.username}` : "the bot";
  const storedUpdateId = await redis.get(LAST_UPDATE_KEY);
  let offset = storedUpdateId ? Number(storedUpdateId) + 1 : undefined;

  console.log(`Telegram receiver connected to ${username}.`);
  console.log(`Polling starts at offset ${offset ?? "pending queue"}.`);

  while (true) {
    try {
      const updates = await telegramApi<TelegramUpdate[]>("getUpdates", {
        timeout: "25",
        ...(offset ? { offset: String(offset) } : {}),
        allowed_updates: JSON.stringify(["message"]),
      });

      for (const update of updates) {
        await processUpdate(update);
        offset = update.update_id + 1;
        await redis.set(LAST_UPDATE_KEY, String(update.update_id));
      }
    } catch (error) {
      console.error("Telegram polling error:", error);
      await sleep(3000);
    }
  }
}

async function processUpdate(update: TelegramUpdate) {
  const redis = await getRedisClient();
  const updateId = String(update.update_id);
  const alreadyProcessed = await redis.sIsMember(PROCESSED_UPDATES_KEY, updateId);

  if (alreadyProcessed) {
    return;
  }

  const message = update.message;

  if (!message?.text) {
    await redis.sAdd(PROCESSED_UPDATES_KEY, updateId);
    return;
  }

  const urls = extractUrls(message.text);

  if (urls.length === 0) {
    await redis.sAdd(PROCESSED_UPDATES_KEY, updateId);
    await reply(message.chat.id, "No link detected. Send a message that contains a URL.");
    console.log(`Update ${update.update_id}: no URL.`);
    return;
  }

  const items = urls.map((url) =>
    createCollectorItem({
      url,
      telegramMessageId: message.message_id,
      telegramChatId: message.chat.id,
    }),
  );

  const savedItems = await saveCollectorItems(redis, items);
  for (const item of savedItems) {
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "telegram-received",
      status: "success",
      message: item.url,
    });
  }
  await redis.sAdd(PROCESSED_UPDATES_KEY, updateId);
  triggerAutomationDrain();
  await reply(message.chat.id, `Received ${items.length} link(s).`);
  console.log(`Update ${update.update_id}: saved ${items.length} link(s).`);
}

function triggerAutomationDrain() {
  void drainAutomationQueue().catch((error: unknown) => {
    console.error("Automation drain failed:", error);
  });
  console.log("Automation drain triggered in receiver process.");
}

async function telegramApi<T>(method: string, params: Record<string, string> = {}) {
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

async function reply(chatId: number, text: string) {
  try {
    await telegramApi("sendMessage", {
      chat_id: String(chatId),
      text,
    });
  } catch (error) {
    console.error("Telegram reply failed:", error);
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

await main();
