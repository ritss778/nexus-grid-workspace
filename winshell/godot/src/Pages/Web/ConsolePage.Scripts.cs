// Windows MDM Run scripts (web: consoles/Scripts.tsx): PowerShell/batch editor, ready-made/team/Fleet libraries, instant (MeshCentral) & queued (Fleet) runs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    sealed record ScriptSnip(string Id, string Name, string Lang, string Code, string Note = "", string By = "", long At = 0, bool Builtin = false, int FleetId = 0);
    sealed class ScriptRes
    {
        public string Name = "", Key = "", State = "running", Out = "", Via = "", Exec = "";
        public int? Code;
    }

    static readonly List<ScriptSnip> ScriptTemplates = new()
    {
        new("t:Install Grandstream Wave Desktop", "Install Grandstream Wave Desktop", "powershell",
            "# Grandstream Wave Desktop — silent install for every user on this PC.\n# Downloads the official MSI from Grandstream (fw.gdms.cloud), checks it is signed by Grandstream Networks, Inc., then installs.\n$ErrorActionPreference = 'Stop'\n$ver = '1.35.8'                                   # latest from fw.gdms.cloud/wave/download — change here to roll out a newer one\n$major = $ver.Split('.')[1]\nif ([Environment]::Is64BitOperatingSystem) { $url = \"https://fw.gdms.cloud/wave/desktop/download/ucm/1.0.$major.x/win64/Wave-$ver-win-x64.msi\" }\nelse { $url = \"https://fw.gdms.cloud/wave/desktop/download/ucm/1.0.$major.x/win/Wave-$ver-win-x86.msi\" }\n$have = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue |\n  Where-Object { $_.DisplayName -like 'Wave*' -and $_.Publisher -like 'Grandstream*' } | Select-Object -First 1\nif ($have -and [version]$have.DisplayVersion -ge [version]$ver) { \"Grandstream Wave $($have.DisplayVersion) is already installed - nothing to do.\"; exit 0 }\n[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12\n$msi = Join-Path $env:TEMP \"Wave-$ver.msi\"\n\"Downloading $url\"\n$ProgressPreference = 'SilentlyContinue'\nInvoke-WebRequest -Uri $url -OutFile $msi -UseBasicParsing\n$sig = Get-AuthenticodeSignature $msi\nif ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike '*Grandstream Networks*') {\n  Remove-Item $msi -Force; throw \"Signature check failed ($($sig.Status); $($sig.SignerCertificate.Subject)) - not installing.\" }\n\"Signature OK: $($sig.SignerCertificate.Subject)\"\n$log = Join-Path $env:TEMP \"Wave-$ver-install.log\"\n$p = Start-Process msiexec.exe -ArgumentList \"/i `\"$msi`\" /qn /norestart ALLUSERS=1 /l*v `\"$log`\"\" -Wait -PassThru\nRemove-Item $msi -Force -ErrorAction SilentlyContinue\nif ($p.ExitCode -in 0, 3010) { \"Grandstream Wave $ver installed (exit $($p.ExitCode)). People sign in with their extension and Wave password.\" }\nelse { \"Install failed - msiexec exit $($p.ExitCode). Log: $log\"; exit $p.ExitCode }",
            "Softphone & chat for the UCM — official signed MSI, silent, all users", Builtin: true),
        new("t:Uninstall Grandstream Wave Desktop", "Uninstall Grandstream Wave Desktop", "powershell",
            "# Grandstream Wave Desktop — remove it from this PC (all users).\n$apps = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue |\n  Where-Object { $_.DisplayName -like 'Wave*' -and $_.Publisher -like 'Grandstream*' }\nif (-not $apps) { \"Grandstream Wave isn't installed.\"; exit 0 }\nforeach ($a in $apps) {\n  Get-Process -Name 'Wave*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue\n  if ($a.PSChildName -match '^\\{') { $p = Start-Process msiexec.exe -ArgumentList \"/x $($a.PSChildName) /qn /norestart\" -Wait -PassThru; \"Removed $($a.DisplayName) $($a.DisplayVersion) (exit $($p.ExitCode))\" }\n  else { \"$($a.DisplayName): not an MSI install - uninstall string: $($a.UninstallString)\" }\n}",
            "Removes Wave Desktop", Builtin: true),
        new("t:Who is signed in", "Who is signed in", "powershell", "query user 2>&1; Get-CimInstance Win32_ComputerSystem | Select-Object UserName, Manufacturer, Model", "Current sessions and the console user", Builtin: true),
        new("t:Uptime & last boot", "Uptime & last boot", "powershell", "$o = Get-CimInstance Win32_OperatingSystem\n\"Last boot: $($o.LastBootUpTime)\"\n\"Up: $((Get-Date) - $o.LastBootUpTime)\"", "When the PC last restarted", Builtin: true),
        new("t:Disk space", "Disk space", "powershell", "Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='Used GB';e={[math]::Round($_.Used/1GB,1)}}, @{n='Free GB';e={[math]::Round($_.Free/1GB,1)}} | Format-Table -AutoSize", "Used and free space per drive", Builtin: true),
        new("t:Clean temp files", "Clean temp files", "powershell", "$b = (Get-ChildItem $env:TEMP,C:\\Windows\\Temp -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum\nRemove-Item $env:TEMP\\*,C:\\Windows\\Temp\\* -Recurse -Force -ErrorAction SilentlyContinue\n\"Freed about $([math]::Round($b/1MB)) MB\"", "Deletes Windows and user temp files", Builtin: true),
        new("t:Group Policy update", "Group Policy update", "batch", "gpupdate /force", "Applies new Group Policy now", Builtin: true),
        new("t:Flush DNS & renew IP", "Flush DNS & renew IP", "batch", "ipconfig /flushdns\nipconfig /renew", "Fixes many 'site not found' problems", Builtin: true),
        new("t:Restart print spooler", "Restart print spooler", "powershell", "Restart-Service Spooler -Force\nGet-Service Spooler | Select-Object Status, Name", "Unsticks stuck print jobs", Builtin: true),
        new("t:Clear print queue", "Clear print queue", "batch", "net stop spooler\ndel /q /f /s %systemroot%\\System32\\spool\\PRINTERS\\*\nnet start spooler", "Deletes every waiting print job", Builtin: true),
        new("t:Windows Update scan", "Windows Update scan", "batch", "UsoClient StartScan\necho Scan started", "Asks Windows Update to look for updates", Builtin: true),
        new("t:Pending restart?", "Pending restart?", "powershell", "$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'\nif (Test-Path $k) { 'Restart needed (Windows Update)' } else { 'No restart pending' }", "Checks whether updates wait for a restart", Builtin: true),
        new("t:BitLocker status", "BitLocker status", "powershell", "Get-BitLockerVolume | Select-Object MountPoint, VolumeStatus, ProtectionStatus, EncryptionPercentage | Format-Table -AutoSize", "Encryption state of every drive", Builtin: true),
        new("t:Defender quick scan", "Defender quick scan", "powershell", "Start-MpScan -ScanType QuickScan\nGet-MpComputerStatus | Select-Object AntivirusEnabled, RealTimeProtectionEnabled, QuickScanEndTime", "Runs a Defender quick scan", Builtin: true),
        new("t:Installed apps", "Installed apps", "powershell", "Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*, HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object DisplayName | Select-Object DisplayName, DisplayVersion | Sort-Object DisplayName | Format-Table -AutoSize", "Every installed program with its version", Builtin: true),
        new("t:Network info", "Network info", "batch", "ipconfig /all | findstr /i \"IPv4 Gateway DNS Physical Description\"", "IP, gateway, DNS and MAC", Builtin: true),
        new("t:Test internet & servers", "Test internet & servers", "powershell", "foreach ($h in '1.1.1.1',$env:USERDNSDOMAIN) { $r = Test-Connection $h -Count 2 -Quiet; \"$h  $(if ($r) {'OK'} else {'NO REPLY'})\" }", "Pings the internet and the domain", Builtin: true),
        new("t:Sync time", "Sync time", "batch", "w32tm /resync /force", "Fixes clock drift (sign-in errors)", Builtin: true),
        new("t:Battery report", "Battery report", "powershell", "Get-CimInstance Win32_Battery | Select-Object Name, EstimatedChargeRemaining, BatteryStatus", "Laptop battery charge", Builtin: true),
        new("t:Show a message", "Show a message", "batch", "msg * /time:300 \"Please save your work - IT will restart this PC in 10 minutes.\"", "Pop-up for everyone signed in", Builtin: true),
    };

    bool _srLoaded, _srRunning;
    List<JsonNode>? _srDevs;
    List<ScriptSnip> _srFleet = new(), _srMine = new();
    List<ScriptRes>? _srResults;
    string _srLib = "templates", _srLq = "", _srDq = "", _srDflt = "online", _srVia = "mesh", _srOpenKey = "";
    readonly HashSet<string> _srSel = new();
    readonly JsonObject _srEditor = new() { ["lang"] = "powershell", ["name"] = "", ["code"] = "" };

    async Task LoadScripts()
    {
        var pc = Q("pc");
        if (pc != "") _srSel.Add(pc);
        var (d, derr) = await ConsoleCall("GET", "devices");
        _srDevs = derr == "" ? (d is JsonArray a ? AsArray(a) : d.Rows("devices")) : new();
        var (fl, ferr) = await ConsoleCall("GET", "list?kind=scripts");
        if (ferr == "" && fl is JsonArray fa)
        {
            _srFleet = fa.Where(x => x != null).Select(s => new ScriptSnip("f:" + s.Txt("id"), s.Txt("name"), "powershell", "", $"Fleet library · updated {FmtVal(s.Txt("updated"), "date")}", FleetId: s.Num("id"))).ToList();
        }
        var (sn, serr, _) = await Api.Call("GET", "/api/live/snippets");
        if (serr == "")
        {
            _srMine = sn.Rows("snippets").Select(x => new ScriptSnip(x.Txt("id"), x.Txt("name"), x.Txt("lang", "powershell"), x.Txt("code"), x.Txt("note"), x.Txt("by"), (long)x.Dbl("at"))).ToList();
        }
        _srLoaded = true;
        Redraw();
    }

    void DrawScripts(U u)
    {
        if (!_srLoaded) { _srLoaded = true; _ = LoadScripts(); u.Faint("Loading scripts and PCs…"); return; }
        bool can = _lvl == "full";
        var lang = _srEditor.Txt("lang", "powershell");
        var code = _srEditor.Txt("code");
        var name = _srEditor.Txt("name");

        var libSrc = _srLib == "templates" ? ScriptTemplates : _srLib == "team" ? _srMine : _srFleet;
        var lql = _srLq.Trim().ToLowerInvariant();
        var libList = libSrc.Where(s => lql == "" || $"{s.Name} {s.Note}".ToLowerInvariant().Contains(lql)).ToList();

        var pcs = (_srDevs ?? new()).Where(d => _srVia == "mesh" ? d?["mesh"] != null : d?["fleet"] != null).ToList();
        var dql = _srDq.Trim().ToLowerInvariant();
        var shownPcs = pcs.Where(d =>
            (_srDflt == "all" || (_srDflt == "online" ? d.IsOn("online") : _srDflt == "offline" ? !d.IsOn("online") : _srSel.Contains(d.Txt("key"))))
            && (dql == "" || $"{d.Txt("name")} {string.Join(" ", d?["mesh"].List("users") ?? new())} {d?["fleet"].Txt("os")} {d?["mesh"].Txt("group")}".ToLowerInvariant().Contains(dql))).ToList();
        var chosen = pcs.Where(d => _srSel.Contains(d.Txt("key"))).ToList();

        u.Cols(new[] { 1f, 2f, 1.1f }, left =>
        {
            left.Panel("Library", "", p =>
            {
                p.Add(U.Seg(_srLib, t => { _srLib = t; Redraw(); }, ("templates", "Ready-made"), ("team", $"Team · {_srMine.Count}"), ("fleet", $"Fleet · {_srFleet.Count}")));
                p.Add(p.Search("slq", "Find a script…", _srLq, s => { _srLq = s; Redraw(); }, 180));
                p.Scroller(400, s =>
                {
                    if (libList.Count == 0) { s.Faint(_srLib == "team" ? "Nothing saved yet — write a script and press Save to library." : "No script matches."); return; }
                    foreach (var sn in libList)
                    {
                        var cur = sn;
                        s.Item(cur.Name, cur.Note != "" ? cur.Note : (cur.By != "" ? $"by {cur.By}" : ""), U.Badge(cur.Lang == "batch" ? "BAT" : "PS", cur.Lang == "batch" ? "warn" : "info"),
                            () => _ = PickSnippet(cur),
                            _srLib == "team" && can ? U.Icon("lucide:trash", $"Delete {cur.Name}", () => Ask("Delete saved script", $"Delete “{cur.Name}” from the team library?", "Delete", () => SaveSnippets(_srMine.Where(x => x.Id != cur.Id).ToList(), "Deleted")), 26) : null);
                    }
                });
                var hist = LoadScriptHistory();
                if (hist.Count > 0)
                {
                    p.H("Recent runs");
                    foreach (var h in hist.Take(6))
                        p.Faint($"{h.Txt("name")} · {FmtVal(h.Dbl("at"), "epoch")} · {h.Num("n")} PC{(h.Num("n") > 1 ? "s" : "")} · {(h.Txt("via") == "mesh" ? "instant" : "queued")}");
                }
            });
        }, mid =>
        {
            mid.Panel("Script editor", "", p =>
            {
                p.Row(
                    U.Seg(lang, l => { _srEditor["lang"] = l; if (l == "batch") _srVia = "mesh"; Redraw(); }, ("powershell", "PowerShell"), ("batch", "Batch (cmd)")),
                    can ? U.Small("Save to library", () => _ = SaveCurrentSnippet(), "lucide:star") : null,
                    can && lang == "powershell" ? U.Small("To Fleet", () => _ = UploadToFleet(), "lucide:upload") : null);
                p.Fields(_srEditor,
                    F.Text("name", "Script name (to save it)", name, "Script name"),
                    F.Area("code", "Code", code, lang == "batch" ? "REM batch commands, one per line\nipconfig /flushdns" : "# PowerShell\nGet-Service | Where-Object Status -eq 'Running'"));
                p.Row(
                    U.Seg(_srVia, v => { if (v == "fleet" && lang == "batch") return; _srVia = v; Redraw(); }, ("mesh", "Instant"), ("fleet", "Queued")),
                    U.Badge($"{chosen.Count} PC{(chosen.Count == 1 ? "" : "s")} chosen", chosen.Count > 0 ? "info" : ""),
                    U.Primary(_srRunning ? "Running…" : "Run", () => ConfirmRunScript(chosen), "lucide:play", can && !_srRunning && _srEditor.Txt("code").Trim() != "" && !_srEditor.Txt("code").StartsWith("Loading") && chosen.Count > 0));
                p.Faint(_srVia == "mesh" ? "MeshCentral · online PCs · output in seconds (60 s max) · runs as SYSTEM" : "Fleet · PowerShell · waits for offline PCs · result kept");
                if (!can) p.Faint("Running scripts needs full access to Windows MDM.");
            });

            if (_srResults != null)
            {
                int okN = _srResults.Count(r => r.State == "ok"), errN = _srResults.Count(r => r.State == "err"), waitN = _srResults.Count(r => r.State is "running" or "queued");
                mid.Panel("Results", "", p =>
                {
                    p.Row(
                        U.Badge($"{okN} done", "ok"),
                        errN > 0 ? U.Badge($"{errN} failed", "crit") : null,
                        waitN > 0 ? U.Badge($"{waitN} waiting", "info") : null,
                        U.Small("Copy all", () => Copy(string.Join("\n\n", _srResults.Select(r => $"=== {r.Name} ({r.State})\n{r.Out}")), "Copied"), "lucide:copy"),
                        U.Small("Select failed", () => { _srSel.Clear(); foreach (var r in _srResults.Where(x => x.State == "err")) _srSel.Add(r.Key); Redraw(); }, "lucide:refresh-cw"),
                        U.Icon("lucide:x", "Close results", () => { _srResults = null; Redraw(); }, 28));
                    foreach (var r in _srResults)
                    {
                        var rr = r;
                        var stText = rr.State == "running" ? "running…" : rr.State == "queued" ? "queued — runs when the PC is online" : rr.State == "ok" ? $"done{(rr.Code != null ? $" · exit {rr.Code}" : "")}" : $"failed{(rr.Code != null ? $" · exit {rr.Code}" : "")}";
                        var tone = rr.State == "ok" ? "ok" : rr.State == "err" ? "crit" : "info";
                        p.Item(rr.Name, stText, U.Dot(tone, 8), () => { _srOpenKey = _srOpenKey == rr.Key ? "" : rr.Key; Redraw(); });
                        if (_srOpenKey == rr.Key || _srResults.Count == 1) p.Output(rr.Out != "" ? rr.Out : "(no output)", 160);
                    }
                });
            }
        }, right =>
        {
            right.Panel("Target PCs", $"{pcs.Count} with {(_srVia == "mesh" ? "the remote agent" : "Fleet")}", p =>
            {
                p.Add(p.Search("sdq", "Name, user, group, Windows…", _srDq, s => { _srDq = s; Redraw(); }, 180));
                p.Add(U.Seg(_srDflt, f => { _srDflt = f; Redraw(); }, ("online", "Online"), ("all", "All"), ("offline", "Offline"), ("selected", $"Chosen {_srSel.Count}")));
                p.Row(
                    U.Small("Choose shown", () => { foreach (var d in shownPcs) _srSel.Add(d.Txt("key")); Redraw(); }, "lucide:check-square"),
                    U.Small("Clear", () => { _srSel.Clear(); Redraw(); }, "lucide:x"));
                p.Scroller(420, s =>
                {
                    if (shownPcs.Count == 0) { s.Faint("No PC matches."); return; }
                    foreach (var d in shownPcs)
                    {
                        var key = d.Txt("key");
                        bool on = _srSel.Contains(key);
                        var sub = Fmt.Join(string.Join(", ", d?["mesh"].List("users") ?? new()), d?["mesh"].Txt("group") != "" ? d?["mesh"].Txt("group") : d?["fleet"].Txt("os"));
                        s.Item(d.Txt("name"), sub != "" ? sub : "—", U.Dot(d.IsOn("online") ? "ok" : "", 8), () => { if (!on) _srSel.Add(key); else _srSel.Remove(key); Redraw(); },
                            U.Badge(on ? "✓" : "○", on ? "accent" : ""));
                    }
                });
            });
        });
    }

    async Task PickSnippet(ScriptSnip s)
    {
        _srEditor["lang"] = s.Lang;
        _srEditor["name"] = s.Name;
        if (s.Lang == "batch") _srVia = "mesh";
        if (s.FleetId > 0)
        {
            _srEditor["code"] = "Loading…"; Redraw();
            var (r, err) = await ConsoleCall("GET", $"list?kind=script&id={s.FleetId}");
            if (err != "") { _srEditor["code"] = ""; Overlay.I.Toast(err, true); }
            else _srEditor["code"] = r.Txt("contents");
        }
        else _srEditor["code"] = s.Code;
        Redraw();
    }

    async Task SaveCurrentSnippet()
    {
        var nm = _srEditor.Txt("name").Trim();
        var cd = _srEditor.Txt("code");
        var lg = _srEditor.Txt("lang", "powershell");
        if (nm == "" || cd.Trim() == "") { Overlay.I.Toast("Enter a name and code first.", true); return; }
        var ex = _srMine.FirstOrDefault(m => m.Name == nm);
        var next = ex != null
            ? _srMine.Select(m => m.Id == ex.Id ? new ScriptSnip(ex.Id, nm, lg, cd, By: Api.User.Txt("username"), At: DateTimeOffset.UtcNow.ToUnixTimeSeconds()) : m).ToList()
            : _srMine.Append(new ScriptSnip("", nm, lg, cd, By: Api.User.Txt("username"), At: DateTimeOffset.UtcNow.ToUnixTimeSeconds())).ToList();
        await SaveSnippets(next, ex != null ? "Updated in the team library" : "Saved to the team library");
    }

    async Task SaveSnippets(List<ScriptSnip> list, string msg)
    {
        var arr = new JsonArray(list.Select(s => (JsonNode)new JsonObject { ["id"] = s.Id, ["name"] = s.Name, ["lang"] = s.Lang, ["code"] = s.Code, ["note"] = s.Note, ["by"] = s.By, ["at"] = s.At }).ToArray());
        var (r, err, _) = await Api.Call("PUT", "/api/live/snippets", new JsonObject { ["snippets"] = arr });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _srMine = r.Rows("snippets").Select(x => new ScriptSnip(x.Txt("id"), x.Txt("name"), x.Txt("lang", "powershell"), x.Txt("code"), x.Txt("note"), x.Txt("by"), (long)x.Dbl("at"))).ToList();
        Overlay.I.Toast(msg);
        Redraw();
    }

    async Task UploadToFleet()
    {
        var nm = _srEditor.Txt("name").Trim();
        var cd = _srEditor.Txt("code");
        if (nm == "" || cd.Trim() == "") return;
        var fn = Regex.Replace(Regex.Replace(nm, @"[^\w.-]+", "-"), @"(\.ps1)?$", ".ps1", RegexOptions.IgnoreCase);
        var (_, err) = await ConsoleCall("POST", "fleet/script/upload", new JsonObject { ["name"] = fn, ["contents"] = cd });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast("Uploaded to Fleet");
    }

    void ConfirmRunScript(List<JsonNode> chosen)
    {
        var nm = _srEditor.Txt("name").Trim();
        var cd = _srEditor.Txt("code");
        var lg = _srEditor.Txt("lang", "powershell");
        var offCount = chosen.Count(d => !d.IsOn("online"));
        var names = string.Join(", ", chosen.Take(20).Select(d => d.Txt("name"))) + (chosen.Count > 20 ? $" and {chosen.Count - 20} more" : "");
        var note = names + (_srVia == "mesh" && offCount > 0 ? $" · {offCount} offline PC(s) will be skipped" : "");
        Form.Open($"Run “{(nm != "" ? nm : "script")}” on {chosen.Count} PC{(chosen.Count > 1 ? "s" : "")}?", new[]
        {
            F.Info($"Language: {(lg == "batch" ? "Batch (cmd)" : "PowerShell")} · How: {(_srVia == "mesh" ? "Instant (MeshCentral)" : "Queued (Fleet)")} · Runs as: SYSTEM (full rights)"),
            F.Info(note),
            F.Area("preview", "Script", cd),
        }, "Run now", v => { _ = ExecuteScript(chosen); return Task.FromResult(""); }, 620, "lucide:play");
    }

    async Task ExecuteScript(List<JsonNode> chosen)
    {
        _srRunning = true;
        var nm = _srEditor.Txt("name").Trim();
        var cd = _srEditor.Txt("code");
        var lg = _srEditor.Txt("lang", "powershell");
        _srResults = chosen.Select(d => new ScriptRes { Name = d.Txt("name"), Key = d.Txt("key"), State = "running", Via = _srVia }).ToList();
        Redraw();

        try
        {
            if (_srVia == "mesh")
            {
                for (int i = 0; i < chosen.Count; i += 20)
                {
                    var ch = chosen.Skip(i).Take(20).ToList();
                    var cmds = lg == "batch" && !Regex.IsMatch(cd, @"^\s*@echo off", RegexOptions.IgnoreCase) ? "@echo off\r\n" + cd : cd;
                    var (r, err) = await ConsoleCall("POST", "mesh/run", new JsonObject
                    {
                        ["nodeids"] = new JsonArray(ch.Select(d => (JsonNode)d["mesh"].Txt("id")).ToArray()),
                        ["shell"] = lg == "batch" ? "cmd" : "powershell",
                        ["cmds"] = cmds,
                    });
                    if (err != "")
                    {
                        foreach (var d in ch) { var rs = _srResults.FirstOrDefault(x => x.Key == d.Txt("key")); if (rs != null) { rs.State = "err"; rs.Out = err; } }
                    }
                    else
                    {
                        var resultsObj = r?["results"] as JsonObject ?? new JsonObject();
                        foreach (var d in ch)
                        {
                            var mid = d["mesh"].Txt("id");
                            var tail = mid.Split('/')[^1];
                            JsonNode? x = resultsObj[mid] ?? resultsObj.FirstOrDefault(kv => kv.Key.EndsWith(tail)).Value;
                            var rs = _srResults.FirstOrDefault(y => y.Key == d.Txt("key"));
                            if (rs != null)
                            {
                                if (x.Txt("error") != "") { rs.State = "err"; rs.Out = x.Txt("error"); }
                                else { rs.State = "ok"; rs.Out = x.Txt("output"); }
                            }
                        }
                    }
                    Redraw();
                }
            }
            else
            {
                var body = new JsonObject { ["host_ids"] = new JsonArray(chosen.Select(d => d["fleet"]["id"]?.DeepClone()).ToArray()) };
                var fl = _srFleet.FirstOrDefault(f => f.Name == nm && f.FleetId > 0);
                if (fl != null && cd != "" && !cd.StartsWith("Loading")) body["contents"] = cd;
                else if (fl != null) body["script_id"] = fl.FleetId;
                else body["contents"] = cd;

                var (r, err) = await ConsoleCall("POST", "fleet/script/run", body);
                if (err != "") { Overlay.I.Toast(err, true); return; }
                var runs = r.Rows("runs");
                foreach (var x in runs)
                {
                    var d = chosen.FirstOrDefault(c => c["fleet"].Num("id") == x.Num("host_id"));
                    var rs = d != null ? _srResults.FirstOrDefault(y => y.Key == d.Txt("key")) : null;
                    if (rs != null)
                    {
                        if (x.Txt("error") != "") { rs.State = "err"; rs.Out = x.Txt("error"); }
                        else { rs.State = "queued"; rs.Exec = x.Txt("exec"); rs.Out = "Waiting for the PC…"; }
                    }
                }
                Redraw();
                _ = PollFleetResults(chosen, runs);
            }
        }
        finally
        {
            _srRunning = false;
            SaveScriptHistory(nm != "" ? nm : "Ad-hoc script", lg, _srVia, chosen.Count);
            Redraw();
        }
    }

    async Task PollFleetResults(List<JsonNode> chosen, List<JsonNode> runs)
    {
        var t0 = DateTime.UtcNow;
        await Task.Delay(3000);
        while (IsInstanceValid(this) && (DateTime.UtcNow - t0).TotalMinutes < 10)
        {
            bool left = false;
            foreach (var x in runs.Where(x => x.Txt("exec") != ""))
            {
                var d = chosen.FirstOrDefault(c => c["fleet"].Num("id") == x.Num("host_id"));
                var rs = d != null ? _srResults?.FirstOrDefault(y => y.Key == d.Txt("key")) : null;
                if (rs == null || rs.State is "ok" or "err") continue;
                var (s, err) = await ConsoleCall("GET", $"list?kind=script_result&exec={x.Txt("exec")}");
                if (err != "") { left = true; continue; }
                if (s.IsOn("pending")) left = true;
                else { rs.State = s.Num("exit_code") == 0 ? "ok" : "err"; rs.Code = s.Num("exit_code"); rs.Out = s.Txt("output") != "" ? s.Txt("output") : s.Txt("message"); }
            }
            if (IsInstanceValid(this)) Redraw();
            if (!left) break;
            await Task.Delay(4000);
        }
    }

    List<JsonNode> LoadScriptHistory()
    {
        try { return (JsonNode.Parse(Local.Get("nexus-script-runs", "[]")) as JsonArray ?? new()).Where(x => x != null).Select(x => x!).ToList(); }
        catch { return new(); }
    }

    void SaveScriptHistory(string name, string lang, string via, int n)
    {
        try
        {
            var h = LoadScriptHistory();
            h.Insert(0, new JsonObject { ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), ["name"] = name, ["lang"] = lang, ["via"] = via, ["n"] = n, ["by"] = Api.User.Txt("username") });
            Local.Set("nexus-script-runs", new JsonArray(h.Take(30).Select(x => x.DeepClone()).ToArray()).ToJsonString());
        }
        catch { }
    }
}
