#Requires -RunAsAdministrator
param(
    [switch]$Install,
    [switch]$Remove,
    [string]$SourceDir = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'

$Clsid = '{CE1E8581-B9B5-5A6C-9708-FA76213D443E}'
$InstallDir = 'C:\Program Files\NexusGrid\SignIn'
$DllPath = Join-Path $InstallDir 'NexusSignIn.dll'
$PakPath = Join-Path $InstallDir 'kilo.pak'

$ProviderKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Authentication\Credential Providers\$Clsid"
$ClsidKey = "HKLM:\SOFTWARE\Classes\CLSID\$Clsid"
$InprocKey = "$ClsidKey\InprocServer32"
$NexusKey = 'HKLM:\SOFTWARE\NexusGrid\SignIn'

if ($Install -eq $Remove) {
    Write-Host 'Please pass either -Install or -Remove.'
    exit 1
}

if ($Install) {
    $srcDll = Join-Path $SourceDir 'NexusSignIn.dll'
    $srcPak = Join-Path $SourceDir 'kilo.pak'

    if (-not (Test-Path $srcDll)) {
        throw "Could not find NexusSignIn.dll in $SourceDir."
    }
    if (-not (Test-Path $srcPak)) {
        throw "Could not find kilo.pak in $SourceDir."
    }

    if (-not (Test-Path $InstallDir)) {
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    }

    # Only SYSTEM and Administrators may write; normal users may read and run. Set ACLs before copying binaries.
    & icacls.exe $InstallDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not set folder permissions on $InstallDir (exit code $LASTEXITCODE)."
    }

    # Windows may have the old files open: move them aside (deleted next time) and skip files that are already the same.
    Get-ChildItem $InstallDir -Filter '*.old' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    foreach ($pair in @(@($srcDll, $DllPath), @($srcPak, $PakPath))) {
        if ((Test-Path $pair[1]) -and (Get-FileHash $pair[0]).Hash -eq (Get-FileHash $pair[1]).Hash) { continue }
        if (Test-Path $pair[1]) { Move-Item -Path $pair[1] -Destination ($pair[1] + '.' + [guid]::NewGuid().ToString('N') + '.old') -Force }
        Copy-Item -Path $pair[0] -Destination $pair[1] -Force
    }

    New-Item -Path $ProviderKey -Force | Out-Null
    Set-ItemProperty -Path $ProviderKey -Name '(default)' -Value 'NEXUS-GRID sign-in'

    New-Item -Path $ClsidKey -Force | Out-Null
    Set-ItemProperty -Path $ClsidKey -Name '(default)' -Value 'NEXUS-GRID sign-in'

    New-Item -Path $InprocKey -Force | Out-Null
    Set-ItemProperty -Path $InprocKey -Name '(default)' -Value $DllPath
    Set-ItemProperty -Path $InprocKey -Name 'ThreadingModel' -Value 'Apartment'

    if (-not (Test-Path $NexusKey)) {
        New-Item -Path $NexusKey -Force | Out-Null
    }
    New-ItemProperty -Path $NexusKey -Name 'Fails' -PropertyType DWord -Value 0 -Force | Out-Null

    Write-Host 'NEXUS-GRID sign-in is now installed.'
    exit 0
}

if ($Remove) {
    if (Test-Path $ProviderKey) {
        Remove-Item -Path $ProviderKey -Recurse -Force
    }
    if (Test-Path $ClsidKey) {
        Remove-Item -Path $ClsidKey -Recurse -Force
    }
    if (Test-Path $InstallDir) {
        try {
            Remove-Item -Path $InstallDir -Recurse -Force
        } catch {
            Write-Warning "Could not remove $InstallDir right now because Windows may still be using it. Restart the computer and delete it if it is still there."
        }
    }

    Write-Host 'NEXUS-GRID sign-in has been removed.'
    exit 0
}
