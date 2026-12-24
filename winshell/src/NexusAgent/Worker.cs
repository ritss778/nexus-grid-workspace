// KILO-Shell Agent main loop: live link, policy, enforcement, the shell watchdog and the local pipe that KILO-Shell talks to.
using System.Diagnostics;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json.Nodes;
using Nexus.Common;
using Microsoft.Extensions.Hosting;
using Microsoft.Win32;

namespace Nexus.Agent;

sealed class Worker : BackgroundService
{
    readonly PolicyEngine _pe = new();
    readonly UpdatesManager _updates = new();
    readonly DriversManager _drivers = new();
    readonly SelfUpdate _self = new();
    Link _link = null!;
    Store _store = null!;
    JsonObject _shellPerf = new();
    string _shellVer = "";
    readonly System.Collections.Concurrent.ConcurrentDictionary<uint, (int fails, DateTime until)> _pinFails = new();
    readonly SemaphoreSlim _pinGate = new(1, 1);
    readonly List<DateTime> _shellStarts = new();

    static string ShellExe => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "NEXUS-GRID", "Shell", "NexusShell.exe");

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { Config.Protect(); } catch (Exception e) { Log.Write($"protect settings: {e.Message}"); }
        Log.Write($"KILO-Shell Agent {Config.Version} starting; server {Config.Server}");
        if (_pe.Current.Count > 0) _pe.Apply(_pe.Current);
        _link = new Link(OnRequest, OnPolicy, Hello, Heartbeat, Inv);
        _store = new Store(_link);
        var tasks = new[]
        {
            Task.Run(() => _link.RunAsync(ct), ct),
            Task.Run(() => PipeLoop(ct), ct),
            Task.Run(() => Loop(ct), ct),
        };
        await Task.WhenAll(tasks.Select(t => t.ContinueWith(_ => { })));
    }

    // ------------------------------------------------------------------------------------------------ what the server sees
    JsonObject Hello()
    {
        var (_, user) = Win32.ConsoleUser();
        return new JsonObject
        {
            ["t"] = "hello", ["user"] = user, ["os"] = Inventory.OsName(), ["agent_ver"] = Config.Version, ["shell_ver"] = ShellVersion(),
            ["info"] = Inventory.Info(), ["hw"] = Hw(), ["applied"] = Applied(),
        };
    }

    JsonObject Heartbeat()
    {
        var (_, user) = Win32.ConsoleUser();
        return new JsonObject { ["t"] = "hb", ["user"] = user, ["hw"] = Hw(), ["shell_ver"] = ShellVersion() };
    }

    JsonObject Inv() => new() { ["t"] = "inv", ["apps"] = Inventory.Apps(), ["info"] = Inventory.Info() };

    JsonObject Hw()
    {
        var hw = Inventory.Hardware(_pe);
        var (session, user) = Win32.ConsoleUser();
        hw["shell_running"] = session != 0 && Win32.Runs("NexusShell", session);
        hw["user_exempt"] = session != 0 && user != "" && PolicyEngine.IsExempt(session);
        hw["breakglass"] = _pe.BreakGlass;
        hw["updates"] = _updates.Summary();
        if (_shellPerf.Count > 0) hw["perf"] = _shellPerf.DeepClone();
        return hw;
    }

    JsonObject Applied() => new() { ["ver"] = _pe.Current.Str("ver"), ["errors"] = new JsonArray(_pe.Problems().Select(e => (JsonNode)JsonValue.Create(e)!).ToArray()) };

    string ShellVersion()
    {
        if (_shellVer != "") return _shellVer;
        try { if (File.Exists(ShellExe)) _shellVer = FileVersionInfo.GetVersionInfo(ShellExe).ProductVersion?.Split('+')[0] ?? ""; } catch { }
        return _shellVer;
    }

    async Task OnPolicy(JsonObject pol)
    {
        _pe.Apply(pol);
        // Only update/clear the updates policy when the server explicitly includes the "updates" key.
        if (pol.TryGetPropertyValue("updates", out var uNode))
            _updates.ApplyPolicy(uNode as JsonObject);
        Log.Write($"policy {pol.Str("ver")} applied{(_pe.Errors.Count > 0 ? " with " + _pe.Errors.Count + " problem(s)" : "")}");
        await _link.SendAsync(new JsonObject { ["t"] = "hb", ["applied"] = Applied(), ["hw"] = Hw() }, CancellationToken.None);
    }

    // ------------------------------------------------------------------------------------------------ requests from the dashboard
    static readonly string[] Critical = { "system", "idle", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "svchost", "fontdrvhost", "dwm", "registry", "memory compression", "secure system", "nexusagent", "msmpeng" };

    async Task<JsonNode?> OnRequest(JsonObject m)
    {
        var op = m.Str("op");
        var a = m.Obj("args");
        if (op.StartsWith("fs.")) return await Task.Run(() => FileBridge.Handle(op, a));
        switch (op)
        {
            case "processes": return await Task.Run(Processes);
            case "kill":
            {
                int pid = a.Int("pid");
                using var p = Process.GetProcessById(pid);
                if (Critical.Contains(p.ProcessName.ToLowerInvariant()) || p.SessionId == 0 && p.ProcessName.Equals("explorer", StringComparison.OrdinalIgnoreCase))
                    throw new OpError(403, "Windows needs that process; it can't be ended from here.");
                var want = a.Str("name");
                if (want != "" && !p.ProcessName.Equals(want, StringComparison.OrdinalIgnoreCase)) throw new OpError(409, "That process has already ended.");
                p.Kill();
                return new JsonObject { ["killed"] = pid };
            }
            case "refresh":
                await _link.SendAsync(Inv(), CancellationToken.None);
                await _link.SendAsync(Heartbeat(), CancellationToken.None);
                return new JsonObject();
            case "lock":
            {
                var (s, _) = Win32.ConsoleUser();
                if (s == 0) throw new OpError(409, "Nobody is signed in.");
                Win32.WTSDisconnectSession(Win32.WTS_CURRENT_SERVER, s, false);
                return new JsonObject();
            }
            case "message":
            {
                var (s, _) = Win32.ConsoleUser();
                if (s == 0) throw new OpError(409, "Nobody is signed in.");
                var text = a.Str("text");
                const string title = "Message from IT";
                _ = Task.Run(() => Win32.WTSSendMessage(Win32.WTS_CURRENT_SERVER, s, title, title.Length * 2, text, text.Length * 2, 0x40, 300, out _, false));
                return new JsonObject();
            }
            case "updates_state":
                return _updates.State(forNormalUser: false);
            case "updates_list":
                return await _updates.SearchAsync(forNormalUser: false);
            case "updates_install":
            {
                var ids = a.Arr("ids").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                return await _updates.InstallAsync(ids, requireApproved: false);
            }
            case "updates_cancel":
                _updates.Cancel();
                return new JsonObject { ["ok"] = true };
            case "updates_policy":
                _updates.ApplyPolicy(a.Obj("policy"));
                return _updates.State(forNormalUser: false);
            case "updates_restart_postpone":
                return _updates.PostponeRestart(a.Int("minutes", 60));
            case "updates_restart_now":
                return _updates.RestartNow();
            case "drivers_list":
                return await Task.Run(() => _drivers.ListDevicesAndDrivers());
            case "drivers_prepare":
                return await _drivers.EnsureSdioAsync(CancellationToken.None);
            case "drivers_install":
                return await _drivers.InstallDriversAsync(a.Bool("dry"), CancellationToken.None);
        }
        throw new OpError(404, "Unknown request");
    }

    static JsonNode Processes()
    {
        var users = new Dictionary<int, string>();
        var before = new Dictionary<int, TimeSpan>();
        var procs = Process.GetProcesses();
        foreach (var p in procs) { try { before[p.Id] = p.TotalProcessorTime; } catch { } }
        Thread.Sleep(600);
        var list = new List<JsonObject>();
        double cores = Environment.ProcessorCount;
        foreach (var p in procs)
        {
            using (p)
            {
                try
                {
                    double cpu = 0;
                    try { if (before.TryGetValue(p.Id, out var t0)) cpu = (p.TotalProcessorTime - t0).TotalMilliseconds / (600 * cores) * 100; } catch { }
                    string path = "";
                    try { path = p.MainModule?.FileName ?? ""; } catch { }
                    list.Add(new JsonObject
                    {
                        ["pid"] = p.Id, ["name"] = p.ProcessName, ["session"] = p.SessionId, ["mem_mb"] = Math.Round(p.WorkingSet64 / 1048576.0, 1),
                        ["cpu"] = Math.Round(cpu, 1), ["path"] = path, ["title"] = p.MainWindowTitle,
                        ["critical"] = Critical.Contains(p.ProcessName.ToLowerInvariant()),
                    });
                }
                catch { }
            }
        }
        var top = list.OrderByDescending(o => o.Long("mem_mb")).Take(300);
        return new JsonObject { ["items"] = new JsonArray(top.Select(o => (JsonNode)o).ToArray()) };
    }

    // ------------------------------------------------------------------------------------------------ every few seconds
    async Task Loop(CancellationToken ct)
    {
        uint lastSession = 0; string lastUser = ""; int tick = 0, missing = 0; bool seen = false; var since = DateTime.UtcNow;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(3), ct);
                tick++;
                _pe.EndBreakGlassIfDue();
                if (tick % 20 == 1 || _updates.CountingDown) _updates.TickRestartPolicy();
                if (tick % 100 == 50) _ = Task.Run(_updates.TickAutoInstall, ct);
                var (session, user) = Win32.ConsoleUser();
                if (tick % 5 == 0) _self.Tick(session, user, ct);
                if (session != lastSession || user != lastUser)
                {
                    lastSession = session; lastUser = user; missing = 0; seen = false; since = DateTime.UtcNow;
                    _pe.ApplyUser();
                    await _link.SendAsync(Heartbeat(), ct);           // server answers with this person's policy
                }
                foreach (var (name, pid) in _pe.Enforce())
                    if (_pe.ShouldReport(name)) await _link.EventAsync("blocked_launch", new JsonObject { ["program"] = name, ["pid"] = pid });
                if (tick % 20 == 0 && _pe.Current.Obj("hardware").Str("brightness") == "fixed")
                    try { PolicyEngine.SetBrightness(_pe.Current.Obj("hardware").Int("brightness_value", 80)); } catch { }
                // watchdog: KILO-Shell is this person's desktop: bring it back if it closed or crashed
                if (!_self.Busy && session != 0 && user != "" && Win32.SessionActive(session) && ShellIsTheirDesktop(session) && File.Exists(ShellExe))
                {
                    bool running = Win32.Runs("NexusShell", session);
                    seen |= running;
                    missing = running ? 0 : missing + 1;
                    if (missing >= 3 && (seen || DateTime.UtcNow - since > TimeSpan.FromSeconds(60) || SignedInLongAgo(session)))      // right after signing in Windows itself is still starting it
                    {
                        missing = 0;
                        _shellStarts.RemoveAll(t => DateTime.UtcNow - t > TimeSpan.FromMinutes(10));
                        if (_shellStarts.Count < 5)
                        {
                            _shellStarts.Add(DateTime.UtcNow);
                            try { Win32.StartAsUser(session, ShellExe, "--watchdog"); Log.Write("watchdog: started KILO-Shell again"); }
                            catch (Exception e) { Log.Write($"watchdog: {e.Message}"); }
                        }
                        else if (_shellStarts.Count == 5)
                        {
                            _shellStarts.Add(DateTime.UtcNow);
                            var fallback = false;
                            if (!Win32.Runs("explorer", session))
                                try
                                {
                                    Win32.StartAsUser(session, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "");
                                    fallback = true; Log.Write("watchdog: KILO-Shell keeps stopping; started Windows Explorer as a fallback desktop");
                                }
                                catch (Exception e) { Log.Write($"watchdog fallback: {e.Message}"); }
                            await _link.EventAsync("shell_crash", new JsonObject
                            {
                                ["note"] = fallback ? "KILO-Shell stopped 5 times in 10 minutes; Windows Explorer started as a fallback desktop"
                                                    : "KILO-Shell stopped 5 times in 10 minutes; watchdog paused",
                            });
                        }
                    }
                }
            }
            catch (OperationCanceledException) { break; }
            catch (Exception e) { Log.Write($"loop: {e.Message}"); }
        }
    }

    /// <summary>An older session that was unlocked or switched back to: Windows does not start the shell there again, so nobody has to wait.</summary>
    static bool SignedInLongAgo(uint session)
    {
        return Win32.Runs("sihost", session, p => DateTime.Now - p.StartTime > TimeSpan.FromSeconds(90));
    }

    async Task<JsonObject> BreakGlass(JsonObject req, uint session, string user)
    {
        if (_pinFails.TryGetValue(session, out var f) && f.until > DateTime.UtcNow)
            return new JsonObject { ["ok"] = false, ["error"] = $"Too many wrong PINs. Try again after {f.until.ToLocalTime():HH:mm}." };
        var stored = Config.Get("ExitPinHash");
        if (stored == "") return new JsonObject { ["ok"] = false, ["error"] = "No emergency PIN is set for this PC. Ask IT." };
        var pin = req.Str("pin");
        await Task.Delay(400);                               // slow every attempt down a little
        if (!PinOk(pin, stored))
        {
            var fails = (_pinFails.TryGetValue(session, out var g) ? g.fails : 0) + 1;
            var until = fails >= 5 ? DateTime.UtcNow.AddMinutes(15) : DateTime.MinValue;
            _pinFails[session] = (fails >= 5 ? 0 : fails, until);
            Log.Write($"emergency exit: wrong PIN ({fails}) in session {session}");
            if (fails >= 5) await _link.EventAsync("breakglass_failed", new JsonObject { ["attempts"] = 5 });
            return new JsonObject { ["ok"] = false, ["error"] = fails >= 5 ? "Too many wrong PINs. Locked for 15 minutes; IT has been told." : "Wrong PIN." };
        }
        _pinFails.TryRemove(session, out _);
        _pe.StartBreakGlass(TimeSpan.FromMinutes(15));
        Log.Write($"emergency exit used by {user} in session {session}");
        await _link.EventAsync("breakglass", new JsonObject { ["minutes"] = 15, ["action"] = req.Str("action", "unlock") });
        return new JsonObject { ["ok"] = true, ["minutes"] = 15 };
    }

    static bool ShellIsTheirDesktop(uint session)
    {
        var sid = PolicyEngine.UserSid(session);
        if (sid == null) return false;
        using var k = Registry.Users.OpenSubKey($@"{sid}\Software\Microsoft\Windows\CurrentVersion\Policies\System");
        var shell = k?.GetValue("Shell") as string ?? "";
        return shell.Contains("NexusShell.exe", StringComparison.OrdinalIgnoreCase);
    }

    // ------------------------------------------------------------------------------------------------ the local pipe (KILO-Shell only)
    async Task PipeLoop(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            NamedPipeServerStream? pipe = null;
            try
            {
                var sec = new PipeSecurity();
                sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
                sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
                sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
                sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.InteractiveSid, null), PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
                pipe = NamedPipeServerStreamAcl.Create(PipeProto.Name, PipeDirection.InOut, 8, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, sec);
                await pipe.WaitForConnectionAsync(ct);
                var p = pipe; pipe = null;
                _ = Task.Run(() => Serve(p, ct), ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception e) { Log.Write($"pipe: {e.Message}"); pipe?.Dispose(); await Task.Delay(2000, ct).ContinueWith(_ => { }); }
        }
    }

    async Task Serve(NamedPipeServerStream pipe, CancellationToken ct)
    {
        using (pipe)
        {
            try
            {
                if (!Win32.GetNamedPipeClientProcessId(pipe.SafePipeHandle.DangerousGetHandle(), out var pid)) return;
                Win32.ProcessIdToSessionId(pid, out var session);
                string exe = "";
                try { using var proc = Process.GetProcessById((int)pid); exe = proc.MainModule?.FileName ?? ""; } catch { }
                if (!exe.Equals(ShellExe, StringComparison.OrdinalIgnoreCase)) { Log.Write($"pipe: refused client {exe} (pid {pid})"); return; }
                while (!ct.IsCancellationRequested)
                {
                    var req = await PipeProto.ReadAsync(pipe, ct);
                    if (req == null) break;
                    var res = await Local(req, session);
                    await PipeProto.WriteAsync(pipe, res, ct);
                }
            }
            catch (IOException) { }
            catch (Exception e) { Log.Write($"pipe client: {e.Message}"); }
        }
    }

    async Task<JsonObject> Local(JsonObject req, uint session)
    {
        var op = req.Str("op");
        var (console, user) = Win32.ConsoleUser();
        switch (op)
        {
            case "hello":
            {
                var pol = (JsonObject)_pe.Current.DeepClone();
                return new JsonObject
                {
                    ["ok"] = true, ["policy"] = pol, ["exempt"] = PolicyEngine.IsExempt(session), ["user"] = user, ["host"] = Environment.MachineName,
                    ["online"] = _link.Connected, ["breakglass"] = _pe.BreakGlass, ["pin_set"] = Config.Get("ExitPinHash") != "",
                    ["division"] = Config.Get("Division"), ["store_apps"] = _store.Apps(user),
                };
            }
            case "breakglass":
            {
                await _pinGate.WaitAsync();                          // one try at a time, or eight at once would count as one
                try { return await BreakGlass(req, session, user); } finally { _pinGate.Release(); }
            }
            case "breakglass_action":
                if (!_pe.BreakGlass) return new JsonObject { ["ok"] = false, ["error"] = "The emergency window has ended." };
                await _link.EventAsync("breakglass", new JsonObject { ["action"] = req.Str("action") });
                return new JsonObject { ["ok"] = true };
            case "brightness":
                if (_pe.Current.Obj("hardware").Str("brightness", "user") != "user") return new JsonObject { ["ok"] = false, ["error"] = "Brightness is set by IT." };
                try { PolicyEngine.SetBrightness(req.Int("value", 80)); return new JsonObject { ["ok"] = true }; }
                catch { return new JsonObject { ["ok"] = false, ["error"] = "This screen's brightness can't be changed from Windows." }; }
            case "wifi":
            {
                if (_pe.Current.Obj("hardware").Str("wifi", "user") != "user") return new JsonObject { ["ok"] = false, ["error"] = "Wi-Fi is set by IT." };
                var wlan = System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Wireless80211);
                if (wlan == null) return new JsonObject { ["ok"] = false, ["error"] = "This PC has no Wi-Fi." };
                using var p = Process.Start(new ProcessStartInfo("netsh.exe", $"interface set interface name=\"{wlan.Name.Replace("\"", "")}\" admin={(req.Bool("on") ? "enabled" : "disabled")}") { CreateNoWindow = true, UseShellExecute = false })!;
                p.WaitForExit(15000);
                return new JsonObject { ["ok"] = p.ExitCode == 0 };
            }
            case "perf":
                _shellPerf = (JsonObject)req.Obj("metrics").DeepClone();
                return new JsonObject { ["ok"] = true };
            case "event":
            {
                var kind = req.Str("kind");
                if (kind is "shell_start" or "shell_crash") await _link.EventAsync(kind, (JsonObject)req.Obj("detail").DeepClone());
                return new JsonObject { ["ok"] = true };
            }
            case "store_state": return _store.State(user);
            case "store_install": case "store_remove":
                return _store.Begin(op[6..], req.Int("id"), session, user, PolicyEngine.IsExempt(session) || _pe.Current.Obj("software").Str("kiosk", "standard") != "strict");
            case "nexus_update": return req.Bool("check") ? await _self.CheckAsync(CancellationToken.None) : _self.State();
            case "nexus_update_now":
            {
                var st = await _self.CheckAsync(CancellationToken.None); if (st.Str("ready") == "") return st;
                Log.Write($"update: asked for by {user}"); _ = Task.Run(async () => { await Task.Delay(1500); _self.Install("asked for"); }); st["installing"] = true; return st;
            }
            case "updates_state":
            {
                bool normalUser = !PolicyEngine.IsExempt(session);
                return _updates.State(forNormalUser: normalUser);
            }
            case "updates_list":
            {
                bool normalUser = !PolicyEngine.IsExempt(session);
                return await _updates.SearchAsync(forNormalUser: normalUser);
            }
            case "updates_install":
            {
                bool normalUser = !PolicyEngine.IsExempt(session);
                var ids = req.Arr("ids").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                // The agent decides: a signed-in normal person may install approved updates only.
                var res = await _updates.InstallAsync(ids, requireApproved: normalUser);
                await _link.EventAsync("updates_install", new JsonObject { ["user"] = user, ["count"] = ids.Count, ["approved_only"] = normalUser });
                return res;
            }
            case "updates_restart_postpone":
                return _updates.PostponeRestart(req.Int("minutes", 60));
            case "updates_restart_now":
                return _updates.RestartNow();
            case "drivers_list":
                return await Task.Run(() => _drivers.ListDevicesAndDrivers());
            case "drivers_install":
            {
                if (!PolicyEngine.IsExempt(session))
                    return new JsonObject { ["ok"] = false, ["error"] = "Only IT administrators can install drivers with the optional driver tool." };
                return await _drivers.InstallDriversAsync(false, CancellationToken.None);
            }
        }
        return new JsonObject { ["ok"] = false, ["error"] = "unknown" };
    }

    static bool PinOk(string pin, string stored)
    {
        try
        {
            var parts = stored.Split('$');
            if (parts.Length != 4 || parts[0] != "pbkdf2-sha256") return false;
            int it = int.Parse(parts[1]);
            var salt = Convert.FromBase64String(parts[2]);
            var want = Convert.FromBase64String(parts[3]);
            var got = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pin ?? ""), salt, it, HashAlgorithmName.SHA256, want.Length);
            return CryptographicOperations.FixedTimeEquals(got, want);
        }
        catch { return false; }
    }
}
