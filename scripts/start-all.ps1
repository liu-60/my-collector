param(
  [int]$Port = 3000,
  [int]$RedisPort = 6379,
  [switch]$NoTunnel,
  [switch]$NoEdge,
  [switch]$Stop
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root "logs"
$RedisDir = Join-Path $Root ".redis"
$RuntimeDir = Join-Path $Root ".runtime"
$EscapedRoot = [regex]::Escape($Root)
$EscapedRedisDir = [regex]::Escape($RedisDir)
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
New-Item -ItemType Directory -Force -Path $RedisDir | Out-Null
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

function Start-NamedProcess {
  param(
    [string]$Name,
    [string]$FilePath,
    [string[]]$ArgumentList,
    [string]$WorkingDirectory = $Root
  )

  $out = Join-Path $LogDir "$Name.out.log"
  $err = Join-Path $LogDir "$Name.err.log"
  $process = Start-Process -FilePath $FilePath `
    -ArgumentList $ArgumentList `
    -WorkingDirectory $WorkingDirectory `
    -WindowStyle Hidden `
    -RedirectStandardOutput $out `
    -RedirectStandardError $err `
    -PassThru
  Save-PidFile -Name $Name -ProcessId $process.Id
  Write-Host "started $Name (pid $($process.Id)) -> $out"
  return $process
}

function Save-PidFile {
  param(
    [string]$Name,
    [int]$ProcessId
  )
  @{
    pid = $ProcessId
    startedAt = (Get-Date).ToString("o")
  } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $RuntimeDir "$Name.pid.json") -Encoding ASCII
}

function Test-PortOpen {
  param([int]$TargetPort)
  $connection = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  return $null -ne $connection
}

function Wait-PortOpen {
  param(
    [int]$TargetPort,
    [string]$Name,
    [int]$TimeoutSeconds = 30
  )
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-PortOpen $TargetPort) {
      return
    }
    Start-Sleep -Milliseconds 500
  }
  throw "$Name did not start listening on port $TargetPort within ${TimeoutSeconds}s."
}

function Resolve-RedisServerPath {
  $command = Get-Command redis-server -ErrorAction SilentlyContinue
  $candidates = @()
  if ($command) {
    $candidates += $command.Source
  }
  $packageRoot = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
  if (Test-Path $packageRoot) {
    $candidates += Get-ChildItem -Path $packageRoot -Recurse -Filter redis-server.exe -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty FullName
  }

  foreach ($candidate in $candidates | Select-Object -Unique) {
    $version = & $candidate --version 2>$null
    if ($LASTEXITCODE -eq 0 -and $version) {
      return $candidate
    }
  }

  return ""
}

function Test-ProcessCommandLine {
  param([string]$Pattern)
  $process = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match $Pattern } |
    Select-Object -First 1
  return $null -ne $process
}

function Stop-PidFile {
  param(
    [string]$Name,
    [string]$ExpectedCommandLine = ""
  )
  $pidPath = Join-Path $RuntimeDir "$Name.pid.json"
  if (-not (Test-Path $pidPath)) {
    return
  }

  $record = Get-Content -LiteralPath $pidPath -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json -ErrorAction SilentlyContinue
  $processId = $record.pid
  if ($processId) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
    if ($process) {
      $commandLine = if ($process.CommandLine) { $process.CommandLine } else { "" }
      if ($ExpectedCommandLine -and $commandLine -notmatch $ExpectedCommandLine) {
        Write-Warning "Skipped $Name pid $processId because its command line no longer matches the collector process."
      } else {
        Stop-ProcessTree -ProcessId ([int]$processId)
        Write-Host "stopped $Name (pid $processId)"
      }
    }
  }
  Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
}

function Stop-ProcessTree {
  param([int]$ProcessId)
  $children = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ParentProcessId -eq $ProcessId }

  foreach ($child in $children) {
    Stop-ProcessTree -ProcessId ([int]$child.ProcessId)
  }

  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

function Stop-MatchingCommandLine {
  param(
    [string]$Name,
    [string]$Pattern
  )
  $processes = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match $Pattern }

  foreach ($process in $processes) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "stopped $Name residual process (pid $($process.ProcessId))"
  }
}

function Stop-CollectorStack {
  Stop-PidFile "tunnel" "cloudflared.*tunnel.*localhost:$Port"
  Stop-PidFile "receiver" "npm(\.cmd)?|cmd\.exe|node(\.exe)?"
  Stop-PidFile "next-dev" "npm(\.cmd)?|cmd\.exe|node(\.exe)?"
  Stop-PidFile "edge-debug" "msedge\.exe.*--remote-debugging-port=9222"
  Stop-PidFile "redis" "redis-server.*--dir.*$EscapedRedisDir"
  Stop-MatchingCommandLine "redis" "redis-server.*--dir.*$EscapedRedisDir"
  Stop-MatchingCommandLine "receiver" "$EscapedRoot.*scripts[\\/]+telegram-receiver\.ts"
  Stop-MatchingCommandLine "next-dev" "$EscapedRoot.*next[\\/]dist[\\/]bin[\\/]next.*dev"
  Stop-MatchingCommandLine "cloudflared" "cloudflared.*tunnel.*localhost:$Port"
  Write-Host "Collector stack stopped."
}

if ($Stop) {
  Stop-CollectorStack
  exit 0
}

if (-not (Test-PortOpen $RedisPort)) {
  $redisServer = Resolve-RedisServerPath
  if (-not $redisServer) {
    throw "redis-server was not found. Install Redis for Windows or add redis-server.exe to PATH."
  }

  Start-NamedProcess `
    -Name "redis" `
    -FilePath $redisServer `
    -ArgumentList @(
      "--port", "$RedisPort",
      "--dir", $RedisDir,
      "--dbfilename", "dump.rdb",
      "--appendonly", "yes",
      "--appendfilename", "appendonly.aof",
      "--save", "60", "1"
    ) | Out-Null
  Wait-PortOpen -TargetPort $RedisPort -Name "redis"
} else {
  Write-Host "redis already listening on port $RedisPort"
}

if (-not $NoEdge) {
  $edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $edge) {
    $edgeProcess = Start-Process -FilePath $edge -ArgumentList @(
      "--remote-debugging-port=9222",
      "--no-first-run",
      "https://mp.toutiao.com/",
      "https://baijiahao.baidu.com/",
      "https://mp.weixin.qq.com/"
    ) -WindowStyle Hidden -PassThru
    Save-PidFile -Name "edge-debug" -ProcessId $edgeProcess.Id
    Write-Host "started edge remote debugging on 9222 (pid $($edgeProcess.Id))"
  } else {
    Write-Warning "Microsoft Edge executable not found at $edge"
  }
}

if (-not (Test-PortOpen $Port)) {
  Start-NamedProcess -Name "next-dev" -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--port", "$Port") | Out-Null
  Wait-PortOpen -TargetPort $Port -Name "next dev" -TimeoutSeconds 60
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
