# Builds NEXUS Agent and the WiX v5 MSI for the exported Godot NEXUS Shell folder.
#   powershell -ExecutionPolicy Bypass -File tools\build.ps1 -Version 1.1.0 -ShellDir C:\build\shell
param(
  [string]$Version = "1.1.5",
  [Parameter(Mandatory = $true)][string]$ShellDir,
  [string]$SignInDir = "",
  [string]$AgentDir = "",          # an already built (and signed) agent
  [string]$Out = "C:\build\out"
)
$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = "1"; $env:DOTNET_NOLOGO = "1"; $env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = "1"
$dotnet = if (Test-Path C:\dotnet\dotnet.exe) { "C:\dotnet\dotnet.exe" } else { "dotnet" }
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

if (-not (Test-Path -LiteralPath $ShellDir -PathType Container)) {
  throw "Shell folder not found: $ShellDir"
}
$shellRoot = (Resolve-Path -LiteralPath $ShellDir).Path

# Fail early if any required Godot shell binary or folder is missing.
$requiredFiles = @("NexusShell.exe", "nexus_files.dll", "nexus_phone.dll", "livekit_ffi.dll")
$requiredDirs  = @("data_NexusShell_windows_x86_64", "licenses")
foreach ($f in $requiredFiles) {
  $p = Join-Path $shellRoot $f
  if (-not (Test-Path -LiteralPath $p -PathType Leaf)) {
    throw "Missing required file in ShellDir: $f ($p)"
  }
}
foreach ($d in $requiredDirs) {
  $p = Join-Path $shellRoot $d
  if (-not (Test-Path -LiteralPath $p -PathType Container)) {
    throw "Missing required folder in ShellDir: $d ($p)"
  }
}

$licenseDir = Join-Path $repo "licenses"
if (-not (Test-Path -LiteralPath (Join-Path $licenseDir "NOTICE") -PathType Leaf)) {
  throw "Missing license notice file: $licenseDir\NOTICE"
}

# Optional SignIn feature: auto-detect ..\signin\out when -SignInDir is not given.
if ([string]::IsNullOrWhiteSpace($SignInDir)) {
  $candidate = Join-Path (Split-Path -Parent $repo) "signin\out"
  if (Test-Path -LiteralPath $candidate -PathType Container) { $SignInDir = $candidate }
}
$hasSignIn = "0"
$resolvedSignInDir = ""
if (-not [string]::IsNullOrWhiteSpace($SignInDir)) {
  $sDll = Join-Path $SignInDir "NexusSignIn.dll"
  $sPak = Join-Path $SignInDir "kilo.pak"
  if ((Test-Path -LiteralPath $sDll -PathType Leaf) -and (Test-Path -LiteralPath $sPak -PathType Leaf)) {
    $resolvedSignInDir = (Resolve-Path -LiteralPath $SignInDir).Path
    $hasSignIn = "1"
    Write-Host "== SignIn feature enabled from $resolvedSignInDir"
  } else {
    Write-Warning "SignIn folder '$SignInDir' is missing NexusSignIn.dll or kilo.pak; building without SignIn feature."
  }
}

if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Out | Out-Null

# Remove legacy generated ShellFiles.wxs so WiX v5 <Files Include> does not collide with old WinUI entries.
$legacyWxs = Join-Path $repo "installer\ShellFiles.wxs"
if (Test-Path -LiteralPath $legacyWxs -PathType Leaf) {
  Remove-Item -LiteralPath $legacyWxs -Force
}

function Step($name, [scriptblock]$b) {
  Write-Host "== $name"; $t = [Diagnostics.Stopwatch]::StartNew()
  & $b
  if ($LASTEXITCODE -ne 0) { throw "$name failed (exit $LASTEXITCODE)" }
  Write-Host ("   done in {0:0}s" -f $t.Elapsed.TotalSeconds)
}

if ($AgentDir) { Copy-Item -Recurse -LiteralPath $AgentDir "$Out\agent" }
else { Step "NEXUS Agent" { & $dotnet publish src\NexusAgent\NexusAgent.csproj -c Release -r win-x64 --self-contained "-p:Version=$Version" -o "$Out\agent" -nologo -v:m } }

$agentRoot = (Resolve-Path -LiteralPath "$Out\agent").Path
Step "MSI" {
  & $dotnet build installer\NexusShell.wixproj -c Release `
    "-p:Version=$Version" `
    "-p:ShellDir=$shellRoot" `
    "-p:AgentDir=$agentRoot" `
    "-p:LicenseDir=$licenseDir" `
    "-p:SignInDir=$resolvedSignInDir" `
    "-p:HasSignIn=$hasSignIn" `
    -o "$Out\msi" -nologo -v:m
}
$msi = Get-ChildItem "$Out\msi\*.msi" | Select-Object -First 1
if (-not $msi) { throw "No MSI file was created in $Out\msi" }
$hash = (Get-FileHash $msi.FullName -Algorithm SHA256).Hash.ToLower()
@{ file = $msi.Name; version = $Version; sha256 = $hash; size = $msi.Length; built = (Get-Date).ToString("s") } | ConvertTo-Json | Set-Content "$Out\msi\latest.json"
Write-Host "MSI: $($msi.FullName) ($([math]::Round($msi.Length/1MB,1)) MB) sha256 $hash"
