// Applies the dashboard's device policy as SYSTEM: USB storage, camera, microphone, Bluetooth, Wi-Fi networks, printing,
// sleep, brightness, Windows Update ring, and the per-person restrictions (hidden C:, Task Manager, Run, command prompt,
// registry editor, Settings). IT admins signed in to the PC are never restricted. The emergency exit lifts the per-person
// restrictions for 15 minutes.
using System.Diagnostics;
using System.Management;
using System.Net.NetworkInformation;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text.Json.Nodes;
using Nexus.Common;
using Microsoft.Win32;

namespace Nexus.Agent;

sealed class PolicyEngine
{
    public JsonObject Current { get; private set; } = new();
    public List<string> Errors { get; } = new();
    public string[] Problems() { lock (_gate) return Errors.ToArray(); }
    readonly object _gate = new();
    public DateTime BreakGlassUntil { get; private set; } = DateTime.MinValue;
    public bool BreakGlass => DateTime.UtcNow < BreakGlassUntil;

    static readonly string[] AdminGroups = { "sg-dashboard-admins", "domain admins", "enterprise admins", "sg-owners" };

    public PolicyEngine()
    {
        var cached = Config.Get("PolicyJson");
        if (!string.IsNullOrEmpty(cached))
            try { Current = JsonNode.Parse(cached) as JsonObject ?? new(); } catch { }
    }

    // ------------------------------------------------------------------------------------------------ who is exempt
    public static bool IsExempt(uint session)
    {
        using var tok = Win32.UserToken(session);
        if (tok == null) return true;                          // nobody signed in: nothing to restrict
        foreach (var sid in Win32.TokenGroups(tok))
        {
            if (sid.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid) || sid.Value.EndsWith("-512") || sid.Value.EndsWith("-519")) return true;
            try
            {
                var name = sid.Translate(typeof(NTAccount)).Value.ToLowerInvariant();
                var shortName = name.Contains('\\') ? name[(name.IndexOf('\\') + 1)..] : name;
                if (AdminGroups.Contains(shortName)) return true;
            }
            catch { }
        }
        return false;
    }

    public static string? UserSid(uint session)
    {
        using var tok = Win32.UserToken(session);
        if (tok == null) return null;
        using var id = new WindowsIdentity(tok.DangerousGetHandle());
        return id.User?.Value;
    }

    // ------------------------------------------------------------------------------------------------ apply
    public void Apply(JsonObject pol)
    {
        lock (_gate)
        {
            Errors.Clear();
            var exitHash = pol.Obj("exit").Str("pin_hash");
            if (!string.IsNullOrEmpty(exitHash)) Config.Set("ExitPinHash", exitHash);
            var clean = (JsonObject)pol.DeepClone();
            clean.Remove("exit");                              // the hash never leaves this protected key
            Current = clean;
            Config.Set("PolicyJson", clean.ToJsonString());
            var hw = pol.Obj("hardware");
            var sw = pol.Obj("software");
            Try("usb", () => Usb(hw.Str("usb_storage", "allowed")));
            Try("camera", () => Privacy("webcam", "LetAppsAccessCamera", hw.Str("camera", "allowed") == "blocked", @"SOFTWARE\Policies\Microsoft\Camera", "AllowCamera"));
            Try("microphone", () => Privacy("microphone", "LetAppsAccessMicrophone", hw.Str("microphone", "allowed") == "blocked", null, null));
            Try("bluetooth", () => Service("bthserv", hw.Str("bluetooth", "user") == "off" ? ServiceStartMode.Disabled : ServiceStartMode.Manual));
            Try("printers", () => Service("Spooler", hw.Str("printers", "allowed") == "blocked" ? ServiceStartMode.Disabled : ServiceStartMode.Automatic));
            Try("wifi", () => Wifi(hw.Str("wifi", "user"), hw.Arr("wifi_allowed_ssids").Select(x => x?.GetValue<string>() ?? "").Where(x => x != "").ToList()));
            Try("power", () => Power(hw.Int("sleep_minutes", 30), hw.Int("screen_off_minutes", 10)));
            Try("brightness", () => { if (hw.Str("brightness", "user") == "fixed") SetBrightness(hw.Int("brightness_value", 80)); });
            Try("updates", () => UpdateRing(sw.Str("update_ring", "default")));
            Try("settings-pages", () => SettingsPages(hw.Str("bluetooth_pairing", "allowed") == "locked", hw.Str("wifi", "user") != "user"));
            ApplyUser();
        }
    }

    void Try(string what, Action a)
    {
        try { a(); }
        catch (Exception e) { Errors.Add($"{what}: {e.Message}"); Log.Write($"policy {what}: {e.Message}"); }
    }

    static void SetDword(string path, string name, int value)
    {
        using var k = Registry.LocalMachine.CreateSubKey(path, true)!;
        k.SetValue(name, value, RegistryValueKind.DWord);
    }
    static void DelValue(string path, string name)
    {
        using var k = Registry.LocalMachine.OpenSubKey(path, true);
        k?.DeleteValue(name, false);
    }

    const string RemovableDisks = @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}";
    const string WpdDevices = @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{6AC27878-A6FA-4155-BA85-F98F491D4F33}";

    static void Usb(string mode)
    {
        // Removable disks and phones (WPD). "blocked": no reading or writing; "readonly": read only.
        foreach (var key in new[] { RemovableDisks, WpdDevices })
        {
            if (mode == "blocked") { SetDword(key, "Deny_Read", 1); SetDword(key, "Deny_Write", 1); }
            else if (mode == "readonly") { DelValue(key, "Deny_Read"); SetDword(key, "Deny_Write", 1); }
            else { DelValue(key, "Deny_Read"); DelValue(key, "Deny_Write"); }
        }
    }

    static void Privacy(string capability, string appPolicy, bool block, string? extraKey, string? extraValue)
    {
        // Block = Windows privacy switch off for everyone (apps and desktop programs) + the Group Policy equivalent. Never records anything.
        using (var k = Registry.LocalMachine.CreateSubKey($@"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{capability}", true)!)
            k.SetValue("Value", block ? "Deny" : "Allow", RegistryValueKind.String);
        if (block) SetDword(@"SOFTWARE\Policies\Microsoft\Windows\AppPrivacy", appPolicy, 2);
        else DelValue(@"SOFTWARE\Policies\Microsoft\Windows\AppPrivacy", appPolicy);
        if (extraKey != null && extraValue != null)
        {
            if (block) SetDword(extraKey, extraValue, 0); else DelValue(extraKey, extraValue);
        }
    }

    static void Service(string name, ServiceStartMode mode)
    {
        using var s = new ServiceController(name);
        ServiceStartMode cur;
        try { cur = s.StartType; } catch (InvalidOperationException) { return; }   // not installed on this PC
        if (cur == mode && !(mode == ServiceStartMode.Disabled && s.Status != ServiceControllerStatus.Stopped)) return;
        int start = mode switch { ServiceStartMode.Disabled => 4, ServiceStartMode.Automatic => 2, _ => 3 };
        SetDword($@"SYSTEM\CurrentControlSet\Services\{name}", "Start", start);
        if (mode == ServiceStartMode.Disabled && s.Status != ServiceControllerStatus.Stopped)
        {
            try { s.Stop(); s.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(20)); } catch { }
        }
        else if (mode == ServiceStartMode.Automatic && s.Status == ServiceControllerStatus.Stopped)
        {
            try { s.Start(); } catch { }
        }
    }

    static string Run(string exe, string args)
    {
        using var p = Process.Start(new ProcessStartInfo(exe, args) { CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true })!;
        var o = p.StandardOutput.ReadToEndAsync(); var e = p.StandardError.ReadToEndAsync();       // both at once: a full pipe would stop the program for ever
        if (!p.WaitForExit(30000)) { try { p.Kill(true); } catch { } return ""; }
        return Task.WaitAll(new Task[] { o, e }, 5000) ? o.Result + e.Result : "";
    }

    const string FilterKey = @"SOFTWARE\NexusGrid\Agent\WifiFilters";

    static void Wifi(string mode, List<string> ssids)
    {
        var wlan = NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211);
        if (wlan == null) return;                                                   // no Wi-Fi adapter
        if (mode is "on" or "off")
            Run("netsh.exe", $"interface set interface name=\"{wlan.Name.Replace("\"", "")}\" admin={(mode == "on" ? "enabled" : "disabled")}");
        // Allowed networks: only filters this agent added are ever removed again
        using var k = Registry.LocalMachine.CreateSubKey(FilterKey, true)!;
        var mine = (k.GetValue("Allowed") as string[] ?? Array.Empty<string>()).ToList();
        var want = ssids.Where(s => s.Length is > 0 and <= 32 && !s.Contains('"')).Distinct().ToList();
        foreach (var s in mine.Except(want)) Run("netsh.exe", $"wlan delete filter permission=allow ssid=\"{s}\" networktype=infrastructure");
        foreach (var s in want.Except(mine)) Run("netsh.exe", $"wlan add filter permission=allow ssid=\"{s}\" networktype=infrastructure");
        if (want.Count > 0) Run("netsh.exe", "wlan add filter permission=denyall networktype=infrastructure");
        else if ((k.GetValue("DenyAll") as int?) == 1) Run("netsh.exe", "wlan delete filter permission=denyall networktype=infrastructure");
        k.SetValue("Allowed", want.ToArray(), RegistryValueKind.MultiString);
        k.SetValue("DenyAll", want.Count > 0 ? 1 : 0, RegistryValueKind.DWord);
    }

    static void Power(int sleepMin, int screenMin)
    {
        foreach (var (what, v) in new[] { ("standby-timeout", sleepMin), ("monitor-timeout", screenMin) })
            foreach (var src in new[] { "ac", "dc" })
                Run("powercfg.exe", $"/change {what}-{src} {Math.Clamp(v, 0, 600)}");
    }

    public static void SetBrightness(int value)
    {
        using var s = new ManagementObjectSearcher(@"root\WMI", "SELECT * FROM WmiMonitorBrightnessMethods");
        using var r = s.Get();
        foreach (ManagementObject o in r) using (o) o.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, (byte)Math.Clamp(value, 0, 100) });
    }

    const string WU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";

    static void UpdateRing(string ring)
    {
        (int feat, int qual, bool defer) = ring switch
        {
            "fast" => (0, 0, true),
            "deferred-30" => (30, 7, true),
            "deferred-90" => (90, 14, true),
            "paused" => (365, 30, true),
            _ => (0, 0, false),
        };
        if (!defer)
        {
            foreach (var v in new[] { "DeferFeatureUpdates", "DeferFeatureUpdatesPeriodInDays", "DeferQualityUpdates", "DeferQualityUpdatesPeriodInDays" }) DelValue(WU, v);
            return;
        }
        SetDword(WU, "DeferFeatureUpdates", 1); SetDword(WU, "DeferFeatureUpdatesPeriodInDays", feat);
        SetDword(WU, "DeferQualityUpdates", 1); SetDword(WU, "DeferQualityUpdatesPeriodInDays", qual);
    }

    static void SettingsPages(bool hideBluetooth, bool hideWifi)
    {
        const string key = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer";
        var hide = new List<string>();
        if (hideBluetooth) hide.Add("bluetooth");
        if (hideWifi) hide.AddRange(new[] { "network-wifi", "network-wifisettings" });
        using var k = Registry.LocalMachine.CreateSubKey(key, true)!;
        if (hide.Count == 0) { if ((k.GetValue("SettingsPageVisibility") as string ?? "").StartsWith("hide:") && (k.GetValue("NexusSet") as int?) == 1) { k.DeleteValue("SettingsPageVisibility", false); k.DeleteValue("NexusSet", false); } }
        else { k.SetValue("SettingsPageVisibility", "hide:" + string.Join(";", hide), RegistryValueKind.String); k.SetValue("NexusSet", 1, RegistryValueKind.DWord); }
    }

    // ------------------------------------------------------------------------------------------------ per-person restrictions
    static readonly (string path, string name, string flag, int value)[] UserValues =
    {
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoDrives", "hide_os_drive", 4),
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoViewOnDrive", "hide_os_drive", 4),
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoRun", "block_run", 1),
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoControlPanel", "block_settings", 1),
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\System", "DisableTaskMgr", "block_task_manager", 1),
        (@"Software\Microsoft\Windows\CurrentVersion\Policies\System", "DisableRegistryTools", "block_registry", 1),
        (@"Software\Policies\Microsoft\Windows\System", "DisableCMD", "block_cmd", 2),      // 2: interactive prompt off, logon scripts still run
    };

    public void ApplyUser()
    {
        var (session, user) = Win32.ConsoleUser();
        if (session == 0 || user == "") return;
        var sid = UserSid(session);
        if (sid == null) return;
        var sw = Current.Obj("software");
        bool restrict = !IsExempt(session) && !BreakGlass && sw.Str("kiosk", "standard") != "off";
        using var hku = Registry.Users.OpenSubKey(sid, true);
        if (hku == null) return;
        using var mineKey = Registry.LocalMachine.CreateSubKey(@"SOFTWARE\NexusGrid\Agent\UserValues", true)!;
        var mine = new HashSet<string>(mineKey.GetValue(sid) as string[] ?? Array.Empty<string>());
        foreach (var (path, name, flag, value) in UserValues)
        {
            var id = path + "|" + name;
            try
            {
                if (restrict && sw.Bool(flag, true))
                {
                    using var k = hku.CreateSubKey(path, true)!;
                    k.SetValue(name, value, RegistryValueKind.DWord);
                    mine.Add(id);
                }
                else if (mine.Contains(id))
                {
                    using var k = hku.OpenSubKey(path, true);
                    k?.DeleteValue(name, false);
                    mine.Remove(id);
                }
            }
            catch (Exception e) { Errors.Add($"user {name}: {e.Message}"); }
        }
        mineKey.SetValue(sid, mine.ToArray(), RegistryValueKind.MultiString);
    }

    public void StartBreakGlass(TimeSpan span)
    {
        BreakGlassUntil = DateTime.UtcNow + span;
        lock (_gate) ApplyUser();
    }

    public void EndBreakGlassIfDue()
    {
        if (BreakGlassUntil != DateTime.MinValue && !BreakGlass)
        {
            BreakGlassUntil = DateTime.MinValue;
            lock (_gate) ApplyUser();
            Log.Write("emergency exit window ended: restrictions back on");
        }
    }

    // ------------------------------------------------------------------------------------------------ programs people may not start
    static readonly string[] AlwaysBlocked = { "cmd", "powershell", "pwsh", "powershell_ise", "regedit", "regedt32", "taskmgr", "mmc", "wscript", "cscript", "mshta", "msconfig", "windowsterminal", "wt" };
    static readonly string[] EarlyBlocked = { "regedit", "regedt32", "taskmgr", "mmc", "msconfig" };    // first minutes: logon scripts may use cmd/powershell
    readonly Dictionary<string, DateTime> _reported = new();
    DateTime _sessionSeen = DateTime.MinValue; uint _sessionId;

    public IEnumerable<(string name, int pid)> Enforce()
    {
        var (session, user) = Win32.ConsoleUser();
        if (session == 0 || user == "") { _sessionId = 0; yield break; }
        if (session != _sessionId) { _sessionId = session; _sessionSeen = DateTime.UtcNow; }
        var sw = Current.Obj("software");
        var kiosk = sw.Str("kiosk", "standard");
        if (kiosk == "off" || BreakGlass || IsExempt(session)) yield break;
        var early = DateTime.UtcNow - _sessionSeen < TimeSpan.FromMinutes(3);
        var blocked = new HashSet<string>(early ? EarlyBlocked : AlwaysBlocked, StringComparer.OrdinalIgnoreCase);
        if (!sw.Bool("block_settings", true)) blocked.Remove("control");
        else if (!early) { blocked.Add("control"); }
        bool shellRunning = Win32.Runs("NexusShell", session);
        if (kiosk == "strict" && shellRunning && !early) blocked.Add("explorer");
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                if (p.SessionId != session || !blocked.Contains(p.ProcessName)) continue;
                bool killed = false;
                try { p.Kill(); killed = true; } catch { }
                if (killed) yield return (p.ProcessName, p.Id);
            }
        }
    }

    public bool ShouldReport(string name)
    {
        if (_reported.TryGetValue(name, out var t) && DateTime.UtcNow - t < TimeSpan.FromMinutes(1)) return false;
        _reported[name] = DateTime.UtcNow;
        return true;
    }
}
