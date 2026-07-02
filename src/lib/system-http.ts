import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export async function systemGetText(url: string) {
  const result = await runPowerShellJson<HttpResponsePayload>(
    httpClientPrelude() + `
$response = $client.GetAsync($env:REQUEST_URL).GetAwaiter().GetResult()
$content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
Write-JsonResponse ([int]$response.StatusCode) $content
`,
    {
      REQUEST_URL: url,
    },
    100_000,
  );
  const text = decodeBody(result.body);

  if (!isSuccessfulStatus(result.status)) {
    throw new Error(`HTTP ${result.status}: ${text.slice(0, 1000)}`);
  }

  return text.replace(/^\uFEFF/, "");
}

export async function systemPostJson<T>(url: string, headers: Record<string, string>, body: unknown) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "collector-post-"));
  const bodyPath = path.join(tempDir, "body.json");
  const responsePath = path.join(tempDir, "response.json");
  await fs.writeFile(bodyPath, JSON.stringify(body), "utf8");

  try {
    const requestHeaders = {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
    };
    const result = await runPowerShellJson<HttpResponsePayload>(
      httpClientPrelude() + `
$headersJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:REQUEST_HEADERS_B64))
$headersObject = ConvertFrom-Json $headersJson
$body = Get-Content -LiteralPath $env:REQUEST_BODY_PATH -Raw -Encoding UTF8
$request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, $env:REQUEST_URL)
foreach ($property in $headersObject.PSObject.Properties) {
  if ($property.Name -ieq 'Content-Type') { continue }
  [void]$request.Headers.TryAddWithoutValidation($property.Name, [string]$property.Value)
}
$request.Content = [System.Net.Http.StringContent]::new($body, [System.Text.Encoding]::UTF8, 'application/json')
$response = $client.SendAsync($request).GetAwaiter().GetResult()
$content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
Write-JsonResponse ([int]$response.StatusCode) $content
`,
      {
        REQUEST_URL: url,
        REQUEST_BODY_PATH: bodyPath,
        REQUEST_HEADERS_B64: Buffer.from(JSON.stringify(requestHeaders), "utf8").toString("base64"),
      },
      330_000,
    );
    await fs.writeFile(responsePath, decodeBody(result.body), "utf8");
    const text = (await fs.readFile(responsePath, "utf8")).replace(/^\uFEFF/, "");

    if (!isSuccessfulStatus(result.status)) {
      throw new Error(`HTTP ${result.status}: ${text.slice(0, 1000)}`);
    }

    if (!text.trim()) {
      return {} as T;
    }

    return JSON.parse(text) as T;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function systemDownloadFile(url: string, outputPath: string) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const result = await runPowerShellJson<HttpResponsePayload>(
    httpClientPrelude() + `
$response = $client.GetAsync($env:REQUEST_URL).GetAwaiter().GetResult()
if ([int]$response.StatusCode -ge 200 -and [int]$response.StatusCode -lt 300) {
  $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
  [System.IO.File]::WriteAllBytes($env:OUTPUT_PATH, $bytes)
  Write-JsonResponse ([int]$response.StatusCode) ''
} else {
  $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  Write-JsonResponse ([int]$response.StatusCode) $content
}
`,
    {
      REQUEST_URL: url,
      OUTPUT_PATH: outputPath,
    },
    120_000,
  );

  if (!isSuccessfulStatus(result.status)) {
    throw new Error(`HTTP ${result.status}: ${decodeBody(result.body).slice(0, 1000) || "failed to download image."}`);
  }

  const file = await fs.stat(outputPath);

  if (file.size <= 0) {
    throw new Error(`Downloaded image is empty: ${url}`);
  }
}

type HttpResponsePayload = {
  status: number;
  body: string;
};

async function runPowerShellJson<T>(
  script: string,
  env: Record<string, string>,
  timeout: number,
): Promise<T> {
  const result = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    wrapPowerShellScript(script),
  ], {
    env: {
      ...process.env,
      ...env,
    },
    maxBuffer: 50 * 1024 * 1024,
    timeout,
    windowsHide: true,
  });
  const jsonLine = result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);

  if (!jsonLine) {
    throw new Error("PowerShell HTTP request did not return JSON.");
  }

  const parsed = JSON.parse(jsonLine) as T & { transportError?: boolean; body?: string };

  if (parsed.transportError) {
    throw new Error(`PowerShell HTTP transport error: ${decodeBody(parsed.body || "").slice(0, 1000)}`);
  }

  return parsed as T;
}

function isSuccessfulStatus(status: number) {
  return status >= 200 && status < 300;
}

function decodeBody(base64: string) {
  return Buffer.from(base64 || "", "base64").toString("utf8");
}

function httpClientPrelude() {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$handler = [System.Net.Http.HttpClientHandler]::new()
try {
  $handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate -bor [System.Net.DecompressionMethods]::Brotli
} catch {
  $handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
}
$client = [System.Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(300)
$client.DefaultRequestHeaders.UserAgent.ParseAdd('${USER_AGENT}')
function Write-JsonResponse([int]$status, [string]$content) {
  $body = if ($null -eq $content) { '' } else { $content }
  $encoded = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($body))
  @{ status = $status; body = $encoded } | ConvertTo-Json -Compress
}
`;
}

function wrapPowerShellScript(script: string) {
  return `
try {
${script}
} catch {
  $message = $_.Exception.ToString()
  $encoded = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($message))
  @{ status = 0; body = $encoded; transportError = $true } | ConvertTo-Json -Compress
}
`;
}
