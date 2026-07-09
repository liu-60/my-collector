import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

type TelegramApiResponse<T> =
  | { ok: true; result: T }
  | { ok: false; description?: string };

export async function sendTelegramMessage(chatId: number, text: string) {
  await telegramApi("sendMessage", {
    chat_id: String(chatId),
    text,
    disable_web_page_preview: "false",
  });
}

export async function sendTelegramPhoto(chatId: number, photoPath: string, caption: string) {
  await fs.access(photoPath);
  await telegramMultipartApi("sendPhoto", {
    chat_id: String(chatId),
    caption,
    photoPath,
  });
}

async function telegramApi<T>(method: string, params: Record<string, string>) {
  const token = requiredTelegramToken();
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
  method: string,
  params: { chat_id: string; caption: string; photoPath: string },
) {
  const token = requiredTelegramToken();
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

function requiredTelegramToken() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is required for Telegram callback.");
  }
  return token;
}
