import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "collector-http-"));
  const headersPath = path.join(tempDir, "headers.json");
  const bodyPath = path.join(tempDir, "body.json");
  await fs.writeFile(headersPath, JSON.stringify(headers), "utf8");
  await fs.writeFile(bodyPath, JSON.stringify(body), "utf8");

  try {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$headers = @{}
$headerJson = Get-Content -LiteralPath $env:REQUEST_HEADERS_PATH -Raw | ConvertFrom-Json
foreach ($property in $headerJson.PSObject.Properties) {
  $headers[$property.Name] = [string]$property.Value
}
$bodyBytes = [System.IO.File]::ReadAllBytes($env:REQUEST_BODY_PATH)
$response = Invoke-RestMethod -Method Post -Uri $env:REQUEST_URL -Headers $headers -Body $bodyBytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 120
$response | ConvertTo-Json -Depth 80 -Compress
`,
    ], {
      env: {
        ...process.env,
        REQUEST_URL: url,
        REQUEST_HEADERS_PATH: headersPath,
        REQUEST_BODY_PATH: bodyPath,
      },
      maxBuffer: 30 * 1024 * 1024,
      timeout: 130_000,
      windowsHide: true,
    });

    return JSON.parse(stdout.replace(/^\uFEFF/, "")) as T;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function systemDownloadFile(url: string, outputPath: string) {
  await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
Invoke-WebRequest -Uri $env:REQUEST_URL -UseBasicParsing -TimeoutSec 45 -OutFile $env:OUTPUT_PATH
`,
  ], {
    env: {
      ...process.env,
      REQUEST_URL: url,
      OUTPUT_PATH: outputPath,
    },
    maxBuffer: 5 * 1024 * 1024,
    timeout: 60_000,
    windowsHide: true,
  });
}
