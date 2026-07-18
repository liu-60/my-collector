import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { resolveTelegramBotBinding } from "./telegram-bots";

const execFileAsync = promisify(execFile);

type TelegramApiResponse<T> =
  | { ok: true; result: T }
  | { ok: false; description?: string };

export type TelegramCallbackTarget = number | { botKey: string; botId?: number; chatId: number };

export async function sendTelegramMessage(target: TelegramCallbackTarget, text: string) {
  await telegramApi(target, "sendMessage", {
    chat_id: String(callbackChatId(target)),
    text,
    disable_web_page_preview: "false",
  });
}

export async function sendTelegramPhoto(target: TelegramCallbackTarget, photoPath: string, caption: string) {
  await fs.access(photoPath);
  await telegramMultipartApi(target, "sendPhoto", {
    chat_id: String(callbackChatId(target)),
    caption,
    photoPath,
  });
}

async function telegramApi<T>(target: TelegramCallbackTarget, method: string, params: Record<string, string>) {
  const token = await requiredTelegramToken(target);
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `
$ErrorActionPreference = 'Stop'
$body = @{}
$json = ConvertFrom-Json $env:TELEGRAM_REQUEST_BODY
foreach ($property in $json.PSObject.Properties) {
  $body[$property.Name] = [string]$property.Value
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

async function telegramMultipartApi<T>(
  target: TelegramCallbackTarget,
  method: string,
  params: { chat_id: string; caption: string; photoPath: string },
) {
  const token = await requiredTelegramToken(target);
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
$client = [System.Net.Http.HttpClient]::new()
$client.Timeout = [TimeSpan]::FromSeconds(120)
$form = [System.Net.Http.MultipartFormDataContent]::new()
$form.Add([System.Net.Http.StringContent]::new($env:TELEGRAM_CHAT_ID), 'chat_id')
$form.Add([System.Net.Http.StringContent]::new($env:TELEGRAM_CAPTION), 'caption')
$bytes = [System.IO.File]::ReadAllBytes($env:TELEGRAM_PHOTO_PATH)
$photo = [System.Net.Http.ByteArrayContent]::new($bytes)
$photo.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('image/png')
$form.Add($photo, 'photo', [System.IO.Path]::GetFileName($env:TELEGRAM_PHOTO_PATH))
$response = $client.PostAsync($env:TELEGRAM_REQUEST_URL, $form).GetAwaiter().GetResult()
$content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
if (-not $response.IsSuccessStatusCode) { throw "HTTP $([int]$response.StatusCode): $content" }
$content
`,
  ], {
    env: {
      ...process.env,
      TELEGRAM_REQUEST_URL: `https://api.telegram.org/bot${token}/${method}`,
      TELEGRAM_CHAT_ID: params.chat_id,
      TELEGRAM_CAPTION: params.caption,
      TELEGRAM_PHOTO_PATH: params.photoPath,
    },
    maxBuffer: 10 * 1024 * 1024,
    timeout: 130_000,
    windowsHide: true,
  });

  const payload = JSON.parse(stdout.replace(/^\uFEFF/, "")) as TelegramApiResponse<T>;
  if (!payload.ok) {
    throw new Error(`Telegram ${method} failed: ${payload.description ?? "unknown error"}`);
  }
  return payload.result;
}

function callbackChatId(target: TelegramCallbackTarget) {
  return typeof target === "number" ? target : target.chatId;
}

async function requiredTelegramToken(target: TelegramCallbackTarget) {
  if (typeof target !== "number") {
    const binding = await resolveTelegramBotBinding(target.botKey);
    if (target.botId && binding.expectedBotId && target.botId !== binding.expectedBotId) {
      throw new Error(
        `Telegram bot identity drift for "${target.botKey}": expected ${binding.expectedBotId}, item snapshot ${target.botId}.`,
      );
    }
    if (!binding.allowedChatIds.includes(target.chatId)) {
      throw new Error(`Telegram chat ${target.chatId} is not allowed for bot "${target.botKey}".`);
    }
    return binding.token;
  }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required for Telegram callback.");
  return token;
}
