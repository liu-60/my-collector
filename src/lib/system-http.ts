import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function systemGetText(url: string) {
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$response = Invoke-WebRequest -Uri $env:REQUEST_URL -UseBasicParsing -TimeoutSec 45
$response.Content
`,
  ], {
    env: {
      ...process.env,
      REQUEST_URL: url,
    },
    maxBuffer: 30 * 1024 * 1024,
    timeout: 60_000,
    windowsHide: true,
  });

  return stdout.replace(/^\uFEFF/, "");
}

export async function systemPostJson<T>(url: string, headers: Record<string, string>, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}: ${text.slice(0, 1000)}`);
  }

  if (!text.trim()) {
    return {} as T;
  }

  return JSON.parse(text.replace(/^\uFEFF/, "")) as T;
}

export async function systemDownloadFile(url: string, outputPath: string) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}: failed to download image.`);
  }

  await fs.writeFile(outputPath, Buffer.from(await response.arrayBuffer()));
}
