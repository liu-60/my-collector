param(
  [int]$Port = 3000,
  [int]$RedisPort = 6379,
  [string]$ContentFactoryDir = "",
  [switch]$NoTunnel,
  [switch]$NoEdge,
  [switch]$NoContentFactoryCheck,
  [switch]$RestartEdge,
  [switch]$Stop
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root "logs"
$RedisDir = Join-Path $Root ".redis"
$RuntimeDir = Join-Path $Root ".runtime"
$DefaultContentFactoryChild = Join-Path $Root "content-factory"
$DefaultContentFactorySibling = Join-Path (Split-Path -Parent $Root) "content-factory"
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

function Resolve-ContentFactoryDir {
  if ($ContentFactoryDir) {
    return (Resolve-Path -LiteralPath $ContentFactoryDir -ErrorAction Stop).Path
  }
  if ($env:CONTENT_FACTORY_DIR) {
    return (Resolve-Path -LiteralPath $env:CONTENT_FACTORY_DIR -ErrorAction Stop).Path
  }
  if (Test-Path (Join-Path $DefaultContentFactoryChild "Ltool\scripts\collector-publish.js")) {
    return (Resolve-Path -LiteralPath $DefaultContentFactoryChild).Path
  }
  if (Test-Path (Join-Path $DefaultContentFactorySibling "Ltool\scripts\collector-publish.js")) {
    return (Resolve-Path -LiteralPath $DefaultContentFactorySibling).Path
  }
  throw "content-factory was not found. Run npm run content-factory:link or pass -ContentFactoryDir."
}

function Test-ContentFactoryReady {
  param([string]$TargetDir)
  $publisher = Join-Path $TargetDir "Ltool\scripts\collector-publish.js"
  $packageJson = Join-Path $TargetDir "package.json"
  if (-not (Test-Path $publisher)) {
    throw "content-factory collector publisher not found: $publisher"
  }
  if (-not (Test-Path $packageJson)) {
    throw "content-factory package.json not found: $packageJson"
  }
  if (-not (Test-Path (Join-Path $TargetDir "node_modules"))) {
    Write-Warning "content-factory node_modules not found. Run npm install in $TargetDir before publishing."
  }
  Write-Host "content-factory: $TargetDir"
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

function Save-LtoolLoginState {
  param([string]$TargetDir)
  $script = Join-Path $TargetDir "Ltool\scripts\save-edge-login-state.js"
  if (-not (Test-Path $script)) {
    Write-Warning "Ltool login state saver not found: $script"
    return
  }

  $process = Start-Process -FilePath "node" `
    -ArgumentList @($script, "--timeout", "15000") `
    -WorkingDirectory $TargetDir `
    -WindowStyle Hidden `
    -Wait `
    -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir "edge-login-state.out.log") `
    -RedirectStandardError (Join-Path $LogDir "edge-login-state.err.log")
  if ($process.ExitCode -eq 0) {
    Write-Host "saved Ltool Edge login state"
  } else {
    Write-Warning "Ltool Edge login state was not saved. Check logs\edge-login-state.err.log."
  }
}

if ($Stop) {
  Stop-CollectorStack
  exit 0
}

if (-not $NoContentFactoryCheck) {
  $ResolvedContentFactoryDir = Resolve-ContentFactoryDir
  Test-ContentFactoryReady -TargetDir $ResolvedContentFactoryDir
  $env:CONTENT_FACTORY_DIR = $ResolvedContentFactoryDir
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
    if ($RestartEdge) {
      Stop-PidFile "edge-debug" "msedge\.exe.*--remote-debugging-port=9222"
      Stop-MatchingCommandLine "edge-debug" "msedge\.exe.*--remote-debugging-port=9222.*ltool-edge-profile"
    }
    $edgeArgs = @(
      "--remote-debugging-port=9222",
      "--no-first-run"
    )
    if ($ResolvedContentFactoryDir) {
      $edgeProfileDir = Join-Path $ResolvedContentFactoryDir ".playwright\ltool-edge-profile"
      $edgeExtensionDir = Join-Path $ResolvedContentFactoryDir "Ltool\extension"
      New-Item -ItemType Directory -Force -Path $edgeProfileDir | Out-Null
      $edgeArgs += "--user-data-dir=$edgeProfileDir"
      if (Test-Path $edgeExtensionDir) {
        $edgeArgs += "--disable-extensions-except=$edgeExtensionDir"
        $edgeArgs += "--load-extension=$edgeExtensionDir"
      }
    }
    $edgeArgs += @(
      "https://mp.toutiao.com/",
      "https://baijiahao.baidu.com/",
      "https://mp.weixin.qq.com/"
    )
    if (-not (Test-PortOpen 9222)) {
      $edgeProcess = Start-Process -FilePath $edge -ArgumentList $edgeArgs -WindowStyle Hidden -PassThru
      Save-PidFile -Name "edge-debug" -ProcessId $edgeProcess.Id
      Wait-PortOpen -TargetPort 9222 -Name "edge debug" -TimeoutSeconds 30
      Write-Host "started edge remote debugging on 9222 (pid $($edgeProcess.Id))"
      if ($edgeProfileDir) { Write-Host "edge profile: $edgeProfileDir" }
    } else {
      Write-Host "edge debug port 9222 is already listening"
    }
    if ($ResolvedContentFactoryDir) {
      Save-LtoolLoginState -TargetDir $ResolvedContentFactoryDir
    }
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
if ($ResolvedContentFactoryDir) { Write-Host "Content factory: $ResolvedContentFactoryDir" }
Write-Host "Redis data: $RedisDir"
Write-Host "Logs:       $LogDir"
