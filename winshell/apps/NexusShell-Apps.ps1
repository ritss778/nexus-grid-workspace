# Installs the standard programs on a NEXUS Shell PC and sets up both browsers. Runs as SYSTEM (scheduled task "NEXUS-GRID Apps",
# made by the start-up script). Safe to run again: whatever is present is left alone, updates come from the programs' own updaters.
#   Programs come from winget: every installer is checked against the SHA-256 in the winget manifest before it runs.
#   Brave is the default browser, Firefox the second one; both get uBlock Origin and the company settings by policy.
#   Edge is taken off the PC and kept off. WebView2 stays: Outlook, Teams and Office need it.
param([string[]]$Only)
$Only = @($Only | Where-Object { $_ } | ForEach-Object { $_ -split ',' })       # powershell.exe -File passes a list as one text
$ErrorActionPreference = 'Continue'; $ProgressPreference = 'SilentlyContinue'
$dir = Join-Path $env:ProgramData 'NEXUS-GRID'; New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir 'apps.log'; $state = 'HKLM:\SOFTWARE\NexusGrid\Apps'
if (-not (Test-Path $state)) { New-Item -Force $state | Out-Null }
function Log([string]$m) { Add-Content -Path $log -Value ('{0:s} {1}' -f (Get-Date), $m) }
function Want([string]$n) { $Only.Count -eq 0 -or $Only -contains $n }
function Reg([string]$key, [string]$name, $value, [string]$type = 'DWord') { if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }; New-ItemProperty -Path $key -Name $name -Value $value -PropertyType $type -Force | Out-Null }

# one run at a time
$mutex = New-Object System.Threading.Mutex($false, 'Global\NexusApps'); if (-not $mutex.WaitOne(0)) { Log 'another run is active'; exit 0 }

# ── winget as SYSTEM: the runtime libraries have to be on the PATH ──
$wa = "$env:ProgramFiles\WindowsApps"
$winget = Get-ChildItem "$wa\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\winget.exe" -EA SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if ($winget) { $env:PATH = ((Get-ChildItem $wa -Directory | Where-Object Name -Match 'VCLibs\.140\.00(\.UWPDesktop)?_.*x64').FullName + $winget.DirectoryName -join ';') + ';' + $env:PATH } else { Log 'winget is missing: programs are skipped' }

$programs = @(
  @{ key = 'brave';      id = 'Brave.Brave';                there = "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe" }
  @{ key = 'firefox';    id = 'Mozilla.Firefox';            there = "$env:ProgramFiles\Mozilla Firefox\firefox.exe" }
  @{ key = 'vlc';        id = 'VideoLAN.VLC';               there = "$env:ProgramFiles\VideoLAN\VLC\vlc.exe" }
  @{ key = 'imageglass'; id = 'DuongDieuPhap.ImageGlass';   appx = '*ImageGlass*'; there = "$env:ProgramFiles\ImageGlass\ImageGlass.exe" }
  @{ key = 'obs';        id = 'OBSProject.OBSStudio';       there = "$env:ProgramFiles\obs-studio\bin\64bit\obs64.exe" }
  @{ key = 'pdf';        id = 'ONLYOFFICE.DesktopEditors';  there = "$env:ProgramFiles\ONLYOFFICE\DesktopEditors\DesktopEditors.exe" }
  @{ key = 'teams';      id = 'Microsoft.Teams';            appx = 'MSTeams'; there = '' }
)
function Present($p) { ($p.there -and (Test-Path $p.there)) -or ($p.appx -and (Get-AppxPackage -AllUsers $p.appx -EA SilentlyContinue)) }
foreach ($p in $programs) {
  if (-not (Want $p.key)) { continue }
  if (Present $p) { Log "$($p.key): present"; continue }
  if (-not $winget) { continue }
  $a = @('install', '--id', $p.id, '-e', '--source', 'winget', '--scope', 'machine', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
  $out = & $winget.FullName @a 2>&1 | Out-String; $code = $LASTEXITCODE
  if (-not (Present $p) -and $code -ne 0) { $a = $a | Where-Object { $_ -notin '--scope', 'machine' }; $out = & $winget.FullName @a 2>&1 | Out-String; $code = $LASTEXITCODE }
  if (Present $p) { Log "$($p.key): installed" } else { Log ("{0}: FAILED 0x{1:X8} {2}" -f $p.key, $code, (($out -split "`n" | Where-Object { $_.Trim().Length -gt 8 } | Select-Object -Last 2) -join ' ').Trim()) }
}

# ── Microsoft 365 apps (desktop Outlook, Excel, PowerPoint, Word). They ask for the person's Microsoft 365 sign-in. ──
$office = "$env:ProgramFiles\Microsoft Office\root\Office16\OUTLOOK.EXE"
if (Want 'office') {
  if (Test-Path $office) { Log 'office: present' }
  else {
    $od = Join-Path $dir 'office'; New-Item -ItemType Directory -Force $od | Out-Null
    @'
<Configuration>
  <Add OfficeClientEdition="64" Channel="MonthlyEnterprise">
    <Product ID="O365BusinessRetail">
      <Language ID="en-us" />
      <ExcludeApp ID="Access" /><ExcludeApp ID="Groove" /><ExcludeApp ID="Lync" /><ExcludeApp ID="OneNote" />
      <ExcludeApp ID="Publisher" /><ExcludeApp ID="Teams" /><ExcludeApp ID="OutlookForWindows" /><ExcludeApp ID="Bing" />
    </Product>
  </Add>
  <Property Name="AUTOACTIVATE" Value="0" /><Property Name="FORCEAPPSHUTDOWN" Value="FALSE" />
  <Updates Enabled="TRUE" /><RemoveMSI /><Display Level="None" AcceptEULA="TRUE" />
</Configuration>
'@ | Set-Content -Encoding UTF8 "$od\nexus.xml"
    try {
      Invoke-WebRequest -UseBasicParsing 'https://officecdn.microsoft.com/pr/wsus/setup.exe' -OutFile "$od\setup.exe"
      $sig = Get-AuthenticodeSignature "$od\setup.exe"
      if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { Log 'office: the installer is not signed by Microsoft, stopped' }
      else { $r = Start-Process "$od\setup.exe" -ArgumentList '/configure', "`"$od\nexus.xml`"" -Wait -PassThru; if (Test-Path $office) { Log 'office: installed' } else { Log "office: FAILED $($r.ExitCode)" } }
    } catch { Log "office: $($_.Exception.Message)" }
  }
}
# "Outlook" means the desktop program: the web-based "new Outlook" is taken off and not offered
Get-AppxProvisionedPackage -Online | Where-Object DisplayName -eq 'Microsoft.OutlookForWindows' | ForEach-Object { try { Remove-AppxProvisionedPackage -Online -PackageName $_.PackageName -EA Stop | Out-Null } catch {} }
Get-AppxPackage -AllUsers 'Microsoft.OutlookForWindows' | ForEach-Object { try { Remove-AppxPackage -Package $_.PackageFullName -AllUsers -EA Stop; Log 'new Outlook removed' } catch { Log "new Outlook: $($_.Exception.Message)" } }

# ── Brave ──
$b = 'HKLM:\SOFTWARE\Policies\BraveSoftware\Brave'
$site = ([uri]((Get-ItemProperty 'HKLM:\SOFTWARE\NexusGrid\Shell' -EA SilentlyContinue).DashboardUrl, 'https://home.example.com' -ne $null)[0]).Host      # what the installer or the policy set
$sso = 'sso' + $site.Substring($site.IndexOf('.'))
foreach ($k in 'BraveRewardsDisabled', 'BraveWalletDisabled', 'BraveVPNDisabled', 'TorDisabled', 'BraveNewsDisabled', 'BraveTalkDisabled') { Reg $b $k 1 }
foreach ($k in 'BraveAIChatEnabled', 'BraveP3AEnabled', 'BraveStatsPingEnabled', 'BraveWebDiscoveryEnabled', 'MetricsReportingEnabled', 'BackgroundModeEnabled', 'PromotionsEnabled') { Reg $b $k 0 }
Reg $b 'DefaultBrowserSettingEnabled' 0                                   # Windows' own setting below decides
Reg $b 'HomepageLocation' "https://$site/" 'String'; Reg $b 'HomepageIsNewTabPage' 0; Reg $b 'ShowHomeButton' 1
Reg $b 'AuthServerAllowlist' $sso 'String'                  # Windows sign-in for the dashboard
Reg $b 'DnsOverHttpsMode' 'off' 'String'                                  # the company DNS rules stay in force
Reg $b 'ExtensionManifestV2Availability' 2
Reg "$b\ExtensionInstallForcelist" '1' 'ddkjiahejlhfcafbddmgiahcphecmpfh;https://clients2.google.com/service/update2/crx' 'String'     # uBlock Origin Lite
Reg "$b\RestoreOnStartupURLs" '1' "https://$site/" 'String'; Reg $b 'RestoreOnStartup' 5
$first = '{"distribution":{"skip_first_run_ui":true,"show_welcome_page":false,"make_chrome_default":false,"import_bookmarks":false},"brave":{"has_seen_brave_welcome_page":true},"first_run_tabs":["https://' + $site + '/"]}'      # no welcome tour
$bd = "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application"; if (Test-Path $bd) { foreach ($n in 'initial_preferences', 'master_preferences') { [IO.File]::WriteAllText("$bd\$n", $first) } }
Log 'brave: policies set'

# ── Firefox ──
$f = 'HKLM:\SOFTWARE\Policies\Mozilla\Firefox'
foreach ($k in 'DisableTelemetry', 'DisableFirefoxStudies', 'DisablePocket', 'DontCheckDefaultBrowser', 'NoDefaultBookmarks') { Reg $f $k 1 }
Reg $f 'OverrideFirstRunPage' '' 'String'; Reg $f 'OverridePostUpdatePage' '' 'String'
Reg "$f\Homepage" 'URL' "https://$site/" 'String'; Reg "$f\Homepage" 'StartPage' 'homepage' 'String'
Reg "$f\DNSOverHTTPS" 'Enabled' 0; Reg "$f\DNSOverHTTPS" 'Locked' 1
Reg "$f\Authentication\SPNEGO" '1' $sso 'String'
Reg "$f\Certificates" 'ImportEnterpriseRoots' 1
Reg "$f\EnableTrackingProtection" 'Value' 1; Reg "$f\EnableTrackingProtection" 'Cryptomining' 1; Reg "$f\EnableTrackingProtection" 'Fingerprinting' 1
$u = "$f\ExtensionSettings\uBlock0@raymondhill.net"
Reg $u 'installation_mode' 'force_installed' 'String'; Reg $u 'install_url' 'https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi' 'String'; Reg $u 'private_browsing' 1
Log 'firefox: policies set'

# ── which program opens what ──
if (Want 'defaults') {
  $cap = @{}                                                              # extension or scheme -> [ProgId, name], read from what the programs registered
  function Caps([string]$root, [string]$name) { foreach ($s in 'FileAssociations', 'URLAssociations') { $k = "$root\$s"; if (Test-Path $k) { $i = Get-Item $k; foreach ($v in $i.GetValueNames()) { $cap["$name|$($v.ToLower())"] = $i.GetValue($v) } } } }
  $ra = Get-Item 'HKLM:\SOFTWARE\RegisteredApplications'
  foreach ($v in $ra.GetValueNames()) { $path = 'HKLM:\' + $ra.GetValue($v); if ($v -match '^Brave') { Caps $path 'brave' } elseif ($v -match 'VLC') { Caps $path 'vlc' } elseif ($v -match 'ImageGlass') { Caps $path 'ig' } elseif ($v -match 'ONLYOFFICE|DesktopEditors') { Caps $path 'pdf' } }
  $x = New-Object System.Collections.ArrayList
  function Set1([string]$what, [string]$app, [string]$title, [string]$fallback = '') { $id = $cap["$app|$what"]; if (-not $id) { $id = $fallback }; if ($id) { [void]$x.Add("  <Association Identifier=`"$what`" ProgId=`"$([Security.SecurityElement]::Escape($id))`" ApplicationName=`"$title`" />") } }
  foreach ($e in 'http', 'https', '.htm', '.html', '.xhtml', '.shtml', '.svg') { Set1 $e 'brave' 'Brave' 'BraveHTML' }
  foreach ($e in '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.m4v', '.mpg', '.mpeg', '.flv', '.3gp', '.ts', '.mp3', '.wav', '.flac', '.m4a', '.ogg', '.opus', '.aac', '.wma') { Set1 $e 'vlc' 'VLC media player' "VLC$e" }
  # ImageGlass comes as a store-style package that claims no file types, so the picture type is registered here
  $gp = 'HKLM:\SOFTWARE\Classes\Nexus.Picture'; Reg $gp '(default)' 'Picture' 'String'; Reg $gp 'FriendlyTypeName' 'Picture' 'String'
  Reg "$gp\Application" 'ApplicationName' 'ImageGlass' 'String'; Reg "$gp\DefaultIcon" '(default)' '%SystemRoot%\System32\imageres.dll,-72' 'ExpandString'
  Reg "$gp\shell\open\command" '(default)' '"%LOCALAPPDATA%\Microsoft\WindowsApps\ImageGlass.exe" "%1"' 'ExpandString'
  foreach ($e in '.png', '.jpg', '.jpeg', '.jpe', '.jfif', '.gif', '.bmp', '.webp', '.tif', '.tiff', '.ico', '.heic', '.heif', '.avif', '.jxl', '.dds', '.tga', '.psd') { Set1 $e 'ig' 'ImageGlass' 'Nexus.Picture' }
  Set1 '.pdf' 'pdf' 'ONLYOFFICE' 'ASC.Pdf'
  $xml = "<?xml version=`"1.0`" encoding=`"UTF-8`"?>`r`n<DefaultAssociations>`r`n" + ($x -join "`r`n") + "`r`n</DefaultAssociations>"
  Set-Content -Encoding UTF8 -Path "$dir\defaults.xml" -Value $xml
  Reg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'DefaultAssociationsConfiguration' "$dir\defaults.xml" 'String'
  Log "defaults: $($x.Count) types"
}
# ── Microsoft Edge off the PC (the browser only). WebView2 is a separate program and stays: Teams, Outlook and Office need it. ──
if (Want 'edge') {
  $eu = 'HKLM:\SOFTWARE\Policies\Microsoft\EdgeUpdate'; $edgeId = '{56EB18F8-B008-4CBD-B6D2-8C97FE7E9062}'; $viewId = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  $brave = Test-Path ($programs | Where-Object key -eq 'brave').there; $view = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" -EA SilentlyContinue
  $app = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application"
  if (-not $brave) { Log 'edge: kept, because Brave is not installed' }
  elseif (-not $view) { Log 'edge: kept, because WebView2 is not installed on its own' }
  else {
    foreach ($k in "Install$edgeId", "Update$edgeId", 'CreateDesktopShortcutDefault') { Reg $eu $k 0 }       # not installed again by its updater
    Reg $eu "Install$viewId" 1; Reg $eu "Update$viewId" 1                                                     # WebView2 keeps its security updates
    if (Test-Path "$app\msedge.exe") {
      $setup = Get-ChildItem "$app\*\Installer\setup.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
      Reg 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdateDev' 'AllowUninstall' '' 'String'
      Get-Process msedge -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue
      # Edge's uninstaller only works outside the EEA when it finds the old Edge app's folder: an empty placeholder, removed afterwards
      $old = "$env:SystemRoot\SystemApps\Microsoft.MicrosoftEdge_8wekyb3d8bbwe"; $made = -not (Test-Path $old); if ($made) { New-Item -ItemType Directory -Force $old | Out-Null; New-Item -ItemType File -Force "$old\MicrosoftEdge.exe" | Out-Null }
      if ($setup) { $r = Start-Process $setup.FullName -ArgumentList '--uninstall', '--system-level', '--force-uninstall', '--verbose-logging' -Wait -PassThru -WindowStyle Hidden; Start-Sleep 5; if (Test-Path "$app\msedge.exe") { Log "edge: still there (code $($r.ExitCode))" } else { Log 'edge: removed' } }
      if ($made) { Remove-Item $old -Recurse -Force -EA SilentlyContinue }
    } else { Log 'edge: not on this PC' }
    Get-AppxPackage -AllUsers 'Microsoft.MicrosoftEdge.Stable' | ForEach-Object { try { Remove-AppxPackage -Package $_.PackageFullName -AllUsers -EA Stop } catch { Log "edge package: $($_.Exception.Message)" } }
    foreach ($l in "$env:PUBLIC\Desktop\Microsoft Edge.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Microsoft Edge.lnk") { Remove-Item $l -Force -EA SilentlyContinue }
    if (-not (Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" -EA SilentlyContinue)) { Log 'edge: WARNING, WebView2 is missing now' }
  }
}
$mutex.ReleaseMutex()
