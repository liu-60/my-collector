param(
  [int]$Port = 3000,
  [int]$RedisPort = 6379,
  [switch]$NoTunnel,
  [switch]$NoEdge
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root "logs"
$RedisDir = Join-Path $Root ".redis"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
New-Item -ItemType Directory -Force -Path $RedisDir | Out-Null

function Start-NamedProcess {
  param(
    [string]$Name,
    [string]$FilePath,
    [string[]]$ArgumentList,
    [string]$WorkingDirectory = $Root
  )

  $out = Join-Path $LogDir "$Name.out.log"
  $err = Join-Path $LogDir "$Name.err.log"
  Start-Process -FilePath $FilePath `
    -ArgumentList $ArgumentList `
    -WorkingDirectory $WorkingDirectory `
    -WindowStyle Hidden `
    -RedirectStandardOutput $out `
    -RedirectStandardError $err | Out-Null
  Write-Host "started $Name -> $out"
}

function Test-PortOpen {
  param([int]$TargetPort)
  $connection = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  return $null -ne $connection
}

function Test-ProcessCommandLine {
  param([string]$Pattern)
  $process = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match $Pattern } |
    Select-Object -First 1
  return $null -ne $process
}

if (-not (Test-PortOpen $RedisPort)) {
  $redisServer = Get-Command redis-server -ErrorAction SilentlyContinue
  if (-not $redisServer) {
    throw "redis-server was not found. Install Redis for Windows or add redis-server.exe to PATH."
  }

  Start-NamedProcess `
    -Name "redis" `
    -FilePath $redisServer.Source `
    -ArgumentList @(
      "--port", "$RedisPort",
      "--dir", $RedisDir,
      "--dbfilename", "dump.rdb",
      "--appendonly", "yes",
      "--appendfilename", "appendonly.aof",
      "--save", "60", "1"
    )
} else {
  Write-Host "redis already listening on port $RedisPort"
}

if (-not $NoEdge) {
  $edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $edge) {
    Start-Process -FilePath $edge -ArgumentList @(
      "--remote-debugging-port=9222",
      "--no-first-run",
      "https://mp.toutiao.com/",
      "https://baijiahao.baidu.com/",
      "https://mp.weixin.qq.com/"
    ) -WindowStyle Hidden | Out-Null
    Write-Host "started edge remote debugging on 9222"
  } else {
    Write-Warning "Microsoft Edge executable not found at $edge"
  }
}

if (-not (Test-PortOpen $Port)) {
  Start-NamedProcess -Name "next-dev" -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--port", "$Port")
} else {
  Write-Host "next dev port $Port is already in use"
}

if (-not (Test-ProcessCommandLine "scripts[\\/]+telegram-receiver\.ts|npm(\.cmd)?\s+run\s+receiver")) {
  Start-NamedProcess -Name "receiver" -FilePath "npm.cmd" -ArgumentList @("run", "receiver")
} else {
  Write-Host "telegram receiver is already running"
}

if (-not $NoTunnel) {
  $cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cloudflared) {
    if (-not (Test-ProcessCommandLine "cloudflared.*tunnel.*localhost:$Port")) {
      Start-NamedProcess -Name "tunnel" -FilePath $cloudflared.Source -ArgumentList @("tunnel", "--url", "http://localhost:$Port")
    } else {
      Write-Host "cloudflared tunnel for localhost:$Port is already running"
    }
  } else {
    Write-Warning "cloudflared was not found; skipped public tunnel."
  }
}

Write-Host ""
Write-Host "Collector stack started."
Write-Host "Local URL:  http://localhost:$Port"
Write-Host "Redis data: $RedisDir"
Write-Host "Logs:       $LogDir"
