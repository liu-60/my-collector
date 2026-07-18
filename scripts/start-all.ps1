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

function Test-EdgeDebugCdp {
  param([int]$TargetPort)
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$TargetPort/json/version" -TimeoutSec 5
    return $null -ne $version.webSocketDebuggerUrl
  } catch {
    return $false
  }
}

function Resolve-ProfilePathCandidates {
  param([string]$ProfileDir)
  $candidates = New-Object System.Collections.Generic.List[string]
  if (-not $ProfileDir) {
    return $candidates
  }

  $candidates.Add($ProfileDir)
  try {
    $resolved = (Resolve-Path -LiteralPath $ProfileDir -ErrorAction Stop).Path
    if (-not $candidates.Contains($resolved)) {
      $candidates.Add($resolved)
    }
  } catch {}

  $current = $ProfileDir
  while ($current) {
    $item = Get-Item -LiteralPath $current -ErrorAction SilentlyContinue
    if ($item -and $item.LinkType -and $item.Target) {
      $targetRoot = @($item.Target)[0]
      if ($targetRoot -and $ProfileDir.StartsWith($item.FullName, [System.StringComparison]::OrdinalIgnoreCase)) {
        $suffix = $ProfileDir.Substring($item.FullName.Length).TrimStart('\')
        $targetProfile = if ($suffix) { Join-Path $targetRoot $suffix } else { $targetRoot }
        if (-not $candidates.Contains($targetProfile)) {
          $candidates.Add($targetProfile)
        }
      }
    }
    $parent = Split-Path -Parent $current
    if (-not $parent -or $parent -eq $current) {
      break
    }
    $current = $parent
  }

  return $candidates
}

function Test-UserDataDirArgument {
  param(
    [string]$CommandLine,
    [string[]]$ProfileDirs
  )
  if (-not $CommandLine) {
    return $false
  }
  foreach ($profile in $ProfileDirs) {
    $escapedProfile = [regex]::Escape($profile)
    $pattern = "(?i)(?:^|\s)--user-data-dir=(?:`"$escapedProfile`"|$escapedProfile)(?=$|\s)"
    if ($CommandLine -match $pattern) {
      return $true
    }
  }
  return $false
}

function Test-ManagedEdgeDebugProcess {
  param([string]$ProfileDir)
  $profileDirs = Resolve-ProfilePathCandidates -ProfileDir $ProfileDir
  if ($profileDirs.Count -eq 0) {
    return $false
  }
  $process = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Name -match '^msedge(\.exe)?$' -and
      $_.CommandLine -and
      $_.CommandLine -match '--remote-debugging-port=9222' -and
      $_.CommandLine -notmatch '(?:^|\s)--type=' -and
      (Test-UserDataDirArgument -CommandLine $_.CommandLine -ProfileDirs $profileDirs)
    } |
    Select-Object -First 1
  return $null -ne $process
}

function Stop-ManagedEdgeDebugProcess {
  param([string]$ProfileDir)
  $profileDirs = Resolve-ProfilePathCandidates -ProfileDir $ProfileDir
  if ($profileDirs.Count -eq 0) {
    return
  }
  $processes = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Name -match '^msedge(\.exe)?$' -and
      $_.CommandLine -and
      $_.CommandLine -match '--remote-debugging-port=9222' -and
      $_.CommandLine -notmatch '(?:^|\s)--type=' -and
      (Test-UserDataDirArgument -CommandLine $_.CommandLine -ProfileDirs $profileDirs)
    }

  foreach ($process in $processes) {
    Stop-ProcessTree -ProcessId ([int]$process.ProcessId)
    Write-Host "stopped edge-debug profile holder (pid $($process.ProcessId))"
  }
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

function Wait-PortClosed {
  param(
    [int]$TargetPort,
    [string]$Name,
    [int]$TimeoutSeconds = 15
  )
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (-not (Test-PortOpen $TargetPort)) {
      return
    }
    Start-Sleep -Milliseconds 500
  }
  throw "$Name did not release port $TargetPort within ${TimeoutSeconds}s."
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

function Get-EnabledPublishPlatforms {
  $resolver = Join-Path $Root "scripts\print-enabled-publish-platforms.ts"
  $tsx = Join-Path $Root "node_modules\.bin\tsx.cmd"
  if (-not (Test-Path $resolver) -or -not (Test-Path $tsx)) {
    throw "Unable to read enabled publish platforms: missing $resolver or $tsx"
  }
  $raw = & $tsx $resolver
  if ($LASTEXITCODE -ne 0) {
    throw "Unable to read enabled publish platforms."
  }
  $platforms = @($raw | ConvertFrom-Json)
  if ($platforms.Count -eq 0) {
    throw "No enabled publish platform is configured."
  }
  return $platforms
}

function Get-EnabledPlatformLoginUrls {
  param([string[]]$Platforms)
  $urls = @{
    wechat = "https://mp.weixin.qq.com/"
    toutiao = "https://mp.toutiao.com/"
    baijiahao = "https://baijiahao.baidu.com/"
    xiaohongshu = "https://creator.xiaohongshu.com/"
    bilibili = "https://member.bilibili.com/"
    x = "https://x.com/login"
  }
  $result = @()
  foreach ($platform in $Platforms) {
    if (-not $urls.ContainsKey($platform)) {
      throw "Unsupported enabled publish platform: $platform"
    }
    $result += $urls[$platform]
  }
  return @($result | Select-Object -Unique)
}

function Save-LtoolLoginState {
  param(
    [string]$TargetDir,
    [string[]]$Platforms
  )
  $script = Join-Path $TargetDir "Ltool\scripts\save-edge-login-state.js"
  if (-not (Test-Path $script)) {
    Write-Warning "Ltool login state saver not found: $script"
    return
  }

  $process = Start-Process -FilePath "node" `
    -ArgumentList @($script, "--platform", ($Platforms -join ","), "--timeout", "15000") `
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
  $EnabledPublishPlatforms = Get-EnabledPublishPlatforms
  $EnabledPlatformLoginUrls = Get-EnabledPlatformLoginUrls -Platforms $EnabledPublishPlatforms
  Write-Host "enabled publish platforms: $($EnabledPublishPlatforms -join ', ')"
  $edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $edge) {
    $edgeArgs = @(
      "--remote-debugging-port=9222",
      "--no-first-run"
    )
    $edgeProfileDir = ""
    $edgeExtensionDir = ""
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
    if ($RestartEdge) {
      Stop-PidFile "edge-debug" "msedge\.exe.*--remote-debugging-port=9222"
      Stop-ManagedEdgeDebugProcess -ProfileDir $edgeProfileDir
    }
    $edgeArgs += $EnabledPlatformLoginUrls
    $shouldStartEdge = $false
    if (-not (Test-PortOpen 9222)) {
      $shouldStartEdge = $true
    } elseif ((Test-EdgeDebugCdp -TargetPort 9222) -and ((-not $edgeProfileDir) -or (Test-ManagedEdgeDebugProcess -ProfileDir $edgeProfileDir))) {
      Write-Host "edge debug port 9222 is already listening with a usable Ltool CDP endpoint"
    } elseif ($edgeProfileDir -and (Test-ManagedEdgeDebugProcess -ProfileDir $edgeProfileDir)) {
      Write-Warning "edge debug port 9222 is held by a stale Ltool Edge process; restarting it."
      Stop-ManagedEdgeDebugProcess -ProfileDir $edgeProfileDir
      Wait-PortClosed -TargetPort 9222 -Name "edge debug"
      $shouldStartEdge = $true
    } else {
      throw "edge debug port 9222 is occupied, but it is not a usable Ltool Edge CDP endpoint. Stop the occupying process or rerun after freeing port 9222."
    }
    if ($shouldStartEdge) {
      $edgeProcess = Start-Process -FilePath $edge -ArgumentList $edgeArgs -WindowStyle Hidden -PassThru
      Save-PidFile -Name "edge-debug" -ProcessId $edgeProcess.Id
      Wait-PortOpen -TargetPort 9222 -Name "edge debug" -TimeoutSeconds 30
      if (-not (Test-EdgeDebugCdp -TargetPort 9222)) {
        throw "edge debug started on port 9222, but /json/version is not reachable."
      }
      Write-Host "started edge remote debugging on 9222 (pid $($edgeProcess.Id))"
      if ($edgeProfileDir) { Write-Host "edge profile: $edgeProfileDir" }
    }
    if ($ResolvedContentFactoryDir) {
      Save-LtoolLoginState -TargetDir $ResolvedContentFactoryDir -Platforms $EnabledPublishPlatforms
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
  $receiverProcess = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match "$EscapedRoot.*scripts[\\/]+telegram-receiver\.ts" } |
    Select-Object -First 1
  if ($receiverProcess) {
    Save-PidFile -Name "receiver" -ProcessId ([int]$receiverProcess.ProcessId)
  }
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
