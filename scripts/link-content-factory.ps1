param(
  [string]$Source = "",
  [string]$Target = ""
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$TargetPath = if ($Target) { $Target } else { Join-Path $Root "content-factory" }
$SourcePath = if ($Source) { $Source } else { Join-Path (Split-Path -Parent $Root) "content-factory" }

$ResolvedSource = (Resolve-Path -LiteralPath $SourcePath -ErrorAction Stop).Path
$Publisher = Join-Path $ResolvedSource "Ltool\scripts\collector-publish.js"
if (-not (Test-Path $Publisher)) {
  throw "Not a content-factory project: $ResolvedSource"
}

if (Test-Path $TargetPath) {
  $existing = Get-Item -LiteralPath $TargetPath
  if ($existing.LinkType -eq "Junction" -and $existing.Target -contains $ResolvedSource) {
    Write-Host "content-factory junction already exists: $TargetPath -> $ResolvedSource"
    exit 0
  }
  throw "Target already exists and is not the expected junction: $TargetPath"
}

New-Item -ItemType Junction -Path $TargetPath -Target $ResolvedSource | Out-Null
Write-Host "linked content-factory: $TargetPath -> $ResolvedSource"
