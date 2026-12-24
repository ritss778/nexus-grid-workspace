// KILO Store on this PC: installs the programs IT put into the repository folder, for people without administrator rights.
// The shell only names an app by its number. What is run, from where and with which switches comes from the dashboard, asked with this
// PC's secret; the file must match its published SHA-256. Only programs installed by the store can be removed through it.
using System.Diagnostics;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Nexus.Common;
using Microsoft.Win32;

namespace Nexus.Agent;

sealed class Store
{
    readonly Link _link; readonly SemaphoreSlim _gate = new(1, 1); readonly object _lock = new();
    int _id; string _what = "", _step = "", _name = ""; int _percent; readonly Dictionary<int, string> _errors = new();
    JsonArray _done = new();
    public Store(Link link) { _link = link; Load(); }

    // Only SYSTEM and administrators can write here. It is kept apart from Program Files\NEXUS-GRID, which the virus scanner leaves alone: files from the store are scanned like any other.
    static string Home => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "KILO Store");
    static string Ledger => Path.Combine(Home, "installed.json");
    void Load() { try { _done = JsonNode.Parse(File.ReadAllText(Ledger)) as JsonArray ?? new(); } catch { _done = new(); } }
    void Save() { Directory.CreateDirectory(Home); File.WriteAllText(Ledger + ".new", _done.ToJsonString()); File.Move(Ledger + ".new", Ledger, true); }
    static bool Mine(JsonObject r, string user) => r.Str("user") == "" || r.Str("user").Equals(user, StringComparison.OrdinalIgnoreCase);
    JsonObject? Rec(int id, string user) => _done.OfType<JsonObject>().FirstOrDefault(r => r.Int("id") == id && Mine(r, user));

    // ---------------------------------------------------------------- what the shell shows
    /// <summary>Programs from the store that this person can open: they join the dock and the app list.</summary>
    public JsonArray Apps(string user)
    {
        lock (_lock) return new JsonArray(_done.OfType<JsonObject>().Where(r => Mine(r, user) && r.Str("open") != "" && Seen(r, user) && File.Exists(r.Str("open")))
            .Select(r => (JsonNode)new JsonObject { ["id"] = "store:" + r.Int("id"), ["name"] = r.Str("name"), ["kind"] = "exe", ["target"] = r.Str("open"), ["args"] = r.Str("open_args"), ["icon"] = "package" }).ToArray());
    }
    public JsonObject State(string user)
    {
        lock (_lock)
        {
            var items = new JsonArray();
            foreach (var r in _done.OfType<JsonObject>().Where(r => Mine(r, user)))
                items.Add(new JsonObject { ["id"] = r.Int("id"), ["name"] = r.Str("name"), ["version"] = r.Str("version"), ["open"] = File.Exists(r.Str("open")) ? r.Str("open") : "", ["here"] = Seen(r, user), ["removable"] = !r.Bool("was_there") });
            var err = new JsonObject(); foreach (var (k, v) in _errors) err[k.ToString()] = v;
            return new JsonObject { ["ok"] = true, ["items"] = items, ["busy"] = _id, ["what"] = _what, ["step"] = _step, ["percent"] = _percent, ["errors"] = err };
        }
    }
    /// <summary>Is it still on the PC? Somebody may have removed it from Windows itself.</summary>
    static bool Seen(JsonObject r, string user)
    {
        if (r.Str("folder") != "") return Directory.Exists(r.Str("folder"));
        if (r.Str("key") == "") return r.Str("open") == "" || File.Exists(r.Str("open"));
        if (r.Str("sid") != "") { using var u = Registry.Users.OpenSubKey(r.Str("sid")); if (u == null) return true; }      // their registry is not loaded: nothing to go by
        using var k = OpenKey(r); return k != null;
    }

    // ---------------------------------------------------------------- the two jobs
    public JsonObject Begin(string what, int id, uint session, string user, bool allowed)
    {
        if (!allowed) return No("This PC is set up as a public terminal. Ask IT to install programs here.");
        if (id <= 0 || session == 0 || user == "") return No("Nobody is signed in.");
        if (Config.DeviceId == "" || Config.Secret == "") return No("This PC is not enrolled yet. Ask IT.");
        if (!_gate.Wait(0)) return No($"One moment: {_name} is still being {(_what == "remove" ? "removed" : "installed")}.");
        lock (_lock) { _id = id; _what = what; _step = what == "remove" ? "Removing" : "Starting"; _percent = 0; _name = "another app"; _errors.Remove(id); }
        _ = Task.Run(async () =>
        {
            string name = "", ver = "", err = "";
            try { (name, ver) = what == "remove" ? await Remove(id, session, user) : await Install(id, session, user); }
            catch (StoreError e) { err = e.Message; name = _name; }
            catch (Exception e) { err = what == "remove" ? "It could not be removed. Ask IT." : "It could not be installed. Ask IT."; name = _name; Log.Write($"store: {what} {id}: {e}"); }
            lock (_lock) { if (err != "") _errors[id] = err; _id = 0; _what = _step = ""; }
            Log.Write($"store: {what} {name} {ver} for {user}: {(err == "" ? "done" : err)}"); _gate.Release();
            try { await _link.EventAsync("store_app", new JsonObject { ["what"] = what, ["app"] = name, ["version"] = ver, ["result"] = err == "" ? "done" : err }); } catch { }
        });
        return State(user);
    }
    static JsonObject No(string e) => new() { ["ok"] = false, ["error"] = e };
    sealed class StoreError(string m) : Exception(m);
    void Step(string s, int p = 0) { lock (_lock) { _step = s; _percent = p; } }

    async Task<(string, string)> Install(int id, uint session, string user)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromMinutes(60)); var ct = stop.Token;
        JsonObject? a;
        using (var res = await SelfUpdate.Fetch("/app/api/winctl/agent/store", "/store", "store", ct))
        {
            if (!res.IsSuccessStatusCode) throw new StoreError("KILO Store did not answer. Try again in a moment.");
            a = (JsonNode.Parse(await res.Content.ReadAsStringAsync(ct)) as JsonObject ?? new()).Arr("items").OfType<JsonObject>().FirstOrDefault(x => x.Int("id") == id);
        }
        if (a == null) throw new StoreError("This app is no longer offered.");
        string name = a.Str("name"), ver = a.Str("version"), sha = a.Str("sha256").ToLowerInvariant(), kind = a.Str("kind"), ext = a.Str("ext"), args = a.Str("args"); long size = a.Long("size");
        lock (_lock) _name = name;
        if (!Regex.IsMatch(sha, "^[0-9a-f]{64}$") || ext is not ("exe" or "msi")) throw new StoreError("The store sent something this PC does not understand. Ask IT.");
        var root = new DriveInfo(Path.GetPathRoot(Home)!); if (root.AvailableFreeSpace < size * 3 + 500_000_000) throw new StoreError("There is not enough free space on this PC.");
        var dir = Path.Combine(Home, "Downloads"); Directory.CreateDirectory(dir); foreach (var old in Directory.GetFiles(dir)) try { File.Delete(old); } catch { }
        var f = Path.Combine(dir, $"{Slug(name)}-{sha[..8]}.{ext}");
        try
        {
            Step("Downloading");
            using (var get = await SelfUpdate.Fetch("/app/api/winctl/agent/store/file?app=" + id, "/store/file?app=" + id, "store/" + id, ct))
            {
                if (!get.IsSuccessStatusCode) throw new StoreError("The download did not start. Try again in a moment.");
                await using var from = await get.Content.ReadAsStreamAsync(ct); await using var to = File.Create(f); var buf = new byte[1 << 18]; long done = 0; int n;
                while ((n = await from.ReadAsync(buf, ct)) > 0) { await to.WriteAsync(buf.AsMemory(0, n), ct); done += n; if (done > size) throw new StoreError("The download is not the file that was published. Ask IT."); Step("Downloading", (int)(done * 100 / Math.Max(1, size))); }
            }
            await using (var s = File.OpenRead(f)) if (Convert.ToHexString(await SHA256.HashDataAsync(s, ct)).ToLowerInvariant() != sha) throw new StoreError("The download arrived damaged. Try again.");
            Step(kind == "portable" ? "Copying" : "Installing");
            var rec = new JsonObject { ["id"] = id, ["name"] = name, ["version"] = ver, ["kind"] = kind, ["user"] = "", ["at"] = DateTime.UtcNow.ToString("s") };
            if (kind == "portable")
            {
                var folder = Path.Combine(Home, "Apps", Slug(name)); Directory.CreateDirectory(folder); var exe = Path.Combine(folder, Slug(name) + ".exe");
                try { File.Copy(f, exe, true); } catch (IOException) { throw new StoreError($"{name} is open. Close it and try again."); }
                rec["folder"] = folder; rec["open"] = exe;
            }
            else
            {
                bool own = a.Str("scope") == "user" && ext == "exe"; string sid = own ? Sid(session) : "", start = own ? Win32.UserStartMenu(session) : "";
                var keys = Programs(sid); var links = Links(start); JsonObject? before; lock (_lock) before = Rec(id, user);
                int code = own ? await RunAs(session, f, args, ct) : ext == "msi" ? await Run(Msi, $"/i \"{f}\" {args}", ct) : await Run(f, args, ct);
                if (code == 1618) throw new StoreError("Windows is busy with another installation. Try again in a few minutes.");
                if (code is not (0 or 3010 or 1641)) { Log.Write($"store: {name} ended with code {code}"); throw new StoreError($"The installer stopped with code {code}. Ask IT."); }
                var now = Programs(sid); for (int i = 0; i < 20 && Fresh(keys, now).Count == 0 && before == null; i++) { await Task.Delay(1000, ct); now = Programs(sid); }       // some installers finish in the background
                var entry = Fresh(keys, now).OrderByDescending(p => Alike(p.Name, name)).FirstOrDefault() ?? now.OrderByDescending(p => Alike(p.Name, name)).FirstOrDefault(p => Alike(p.Name, name) >= 1);
                if (entry != null) { rec["key"] = entry.Key; rec["wow"] = entry.Wow; rec["sid"] = entry.Sid; }
                rec["was_there"] = before?.Bool("was_there") ?? (entry != null && keys.Any(k => k.Key == entry.Key && k.Wow == entry.Wow && k.Sid == entry.Sid));
                if (own) rec["user"] = user;
                var (open, oargs) = Opener(name, entry, links, Links(start)); if (open == "" && before != null && File.Exists(before.Str("open"))) (open, oargs) = (before.Str("open"), before.Str("open_args"));
                rec["open"] = open; rec["open_args"] = oargs;
            }
            lock (_lock) { if (Rec(id, user) is { } old) _done.Remove(old); _done.Add(rec); Save(); }
            return (name, ver);
        }
        finally { try { File.Delete(f); } catch { } }
    }

    async Task<(string, string)> Remove(int id, uint session, string user)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromMinutes(20)); var ct = stop.Token;
        JsonObject r; lock (_lock) r = Rec(id, user) ?? throw new StoreError("This app was not installed from KILO Store."); string name = r.Str("name"); lock (_lock) _name = name;
        if (r.Bool("was_there")) throw new StoreError("This app was already on the PC before the store. Ask IT to remove it.");
        if (r.Str("folder") != "")
        {
            var f = Path.GetFullPath(r.Str("folder")); if (!f.StartsWith(Path.Combine(Home, "Apps") + "\\", StringComparison.OrdinalIgnoreCase)) throw new StoreError("Ask IT to remove this app.");
            try { if (Directory.Exists(f)) Directory.Delete(f, true); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new StoreError($"{name} is open. Close it and try again."); }
        }
        else if (Seen(r, user) && r.Str("key") != "")
        {
            string cmd; using (var k = OpenKey(r)) cmd = k?.GetValue("QuietUninstallString") as string is { Length: > 0 } q ? q : k?.GetValue("UninstallString") as string ?? "";
            string exe, args; bool own = r.Str("sid") != "";
            if (Regex.IsMatch(r.Str("key"), @"^\{[0-9A-Fa-f-]{36}\}$") && cmd.Contains("msiexec", StringComparison.OrdinalIgnoreCase)) (exe, args) = (Msi, $"/x {r.Str("key")} /qn /norestart");
            else
            {
                (exe, args) = Split(cmd); var quiet = r.Str("kind") switch { "inno" => "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART", "nsis" => "/S", "burn" => "/uninstall /quiet /norestart", "squirrel" => "--uninstall -s", _ => "" };
                using (var k = OpenKey(r)) if (k?.GetValue("QuietUninstallString") == null) { if (quiet == "") throw new StoreError("This app can only be removed by IT."); args = quiet; }
                if (!File.Exists(exe)) throw new StoreError("Its own uninstaller is missing. Ask IT.");
            }
            // a person's own registry could name any program: what is found there runs with their rights, never with the agent's
            int code = own ? await RunAs(session, exe, args, ct) : await Run(exe, args, ct); if (code is not (0 or 3010 or 1641 or 1605)) Log.Write($"store: removing {name} ended with code {code}");
            for (int i = 0; i < 90 && Seen(r, user); i++) await Task.Delay(1000, ct);              // NSIS uninstallers go on after they return
            if (Seen(r, user)) throw new StoreError($"{name} is still there. Close it and try again, or ask IT.");
        }
        lock (_lock) { _done.Remove(r); Save(); }
        return (name, r.Str("version"));
    }

    // ---------------------------------------------------------------- running it
    static string Msi => Path.Combine(Environment.SystemDirectory, "msiexec.exe");
    static async Task<int> Run(string exe, string args, CancellationToken ct)
    {
        using var p = Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(exe) ?? "" }) ?? throw new StoreError("The installer did not start.");
        return await Wait(p, ct);
    }
    static async Task<int> RunAs(uint session, string exe, string args, CancellationToken ct) { using var p = Process.GetProcessById(Win32.StartAsUser(session, exe, args)); _ = p.Handle; return await Wait(p, ct); }
    static async Task<int> Wait(Process p, CancellationToken ct)
    {
        using var t = CancellationTokenSource.CreateLinkedTokenSource(ct); t.CancelAfter(TimeSpan.FromMinutes(15));
        try { await p.WaitForExitAsync(t.Token); return p.ExitCode; }
        catch (OperationCanceledException) { try { p.Kill(true); } catch { } throw new StoreError("The installer took too long and was stopped. It may need a different switch: ask IT."); }
    }
    static string Sid(uint session) { using var tok = Win32.UserToken(session) ?? throw new StoreError("Nobody is signed in."); using var w = new WindowsIdentity(tok.DangerousGetHandle()); return w.User!.Value; }
    static string Slug(string s) { s = Regex.Replace(s, @"[^A-Za-z0-9 ._+-]+", "").Trim(' ', '.'); return s == "" ? "app" : s[..Math.Min(60, s.Length)].Trim(' ', '.'); }
    static (string, string) Split(string cmd)
    {
        cmd = Environment.ExpandEnvironmentVariables(cmd.Trim()); if (cmd.StartsWith('"')) { int e = cmd.IndexOf('"', 1); return e < 0 ? ("", "") : (cmd[1..e], cmd[(e + 1)..].Trim()); }
        int x = cmd.IndexOf(".exe", StringComparison.OrdinalIgnoreCase); return x < 0 ? ("", "") : (cmd[..(x + 4)], cmd[(x + 4)..].Trim());
    }

    // ---------------------------------------------------------------- what an installer left behind
    sealed record Prog(string Key, bool Wow, string Sid, string Name, string Version, string Icon, string Folder);
    const string Un = @"Microsoft\Windows\CurrentVersion\Uninstall";
    static RegistryKey? OpenKey(JsonObject r) => Base(r.Str("sid"), r.Bool("wow"))?.OpenSubKey(r.Str("key"));
    static RegistryKey? Base(string sid, bool wow) => sid != "" ? Registry.Users.OpenSubKey($@"{sid}\Software\{Un}") : Registry.LocalMachine.OpenSubKey((wow ? @"SOFTWARE\WOW6432Node\" : @"SOFTWARE\") + Un);
    static List<Prog> Programs(string sid)
    {
        var l = new List<Prog>();
        foreach (var (s, wow) in sid == "" ? new[] { ("", false), ("", true) } : new[] { ("", false), ("", true), (sid, false) })
        {
            using var b = Base(s, wow); if (b == null) continue;
            foreach (var n in b.GetSubKeyNames())
            {
                using var k = b.OpenSubKey(n); var name = k?.GetValue("DisplayName") as string ?? ""; if (name == "" || k!.GetValue("SystemComponent")?.ToString() == "1" || k.GetValue("ParentKeyName") != null) continue;
                l.Add(new Prog(n, wow, s, name, k.GetValue("DisplayVersion") as string ?? "", k.GetValue("DisplayIcon") as string ?? "", k.GetValue("InstallLocation") as string ?? ""));
            }
        }
        return l;
    }
    static List<Prog> Fresh(List<Prog> before, List<Prog> now) => now.Where(p => !before.Any(b => b.Key == p.Key && b.Wow == p.Wow && b.Sid == p.Sid && b.Version == p.Version)).ToList();
    static string[] Words(string s) => Regex.Replace(s.ToLowerInvariant(), "[^a-z0-9+#]+", " ").Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => !Regex.IsMatch(w, @"^(\d+|x64|x86|bit|edition|version|for|the|windows)$")).ToArray();
    /// <summary>How well two program names agree: 1 and more means every word of the wanted name is there.</summary>
    static double Alike(string a, string wanted) { var w = Words(wanted); if (w.Length == 0) return 0; var h = Words(a); int n = w.Count(h.Contains); return n == w.Length ? 1 + 1.0 / (1 + h.Length) : (double)n / w.Length * 0.9; }
    static Dictionary<string, DateTime> Links(string userMenu)
    {
        var d = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        foreach (var m in new[] { Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu), Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), userMenu })
            if (m != "") try { foreach (var f in Directory.EnumerateFiles(m, "*.lnk", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint })) d[f] = File.GetLastWriteTimeUtc(f); } catch { }
        return d;
    }
    static bool Side(string n) => Regex.IsMatch(n, @"uninstall|unins\d|\bhelp\b|read ?me|manual|documentation|release notes|licen[cs]e|website|web site|homepage|\bfaq\b|\bsetup\b.*\bremove\b|\brepair\b", RegexOptions.IgnoreCase);
    /// <summary>The program to start: the new shortcut that fits the app's name best, else the program its Windows entry shows as its picture.</summary>
    static (string, string) Opener(string name, Prog? e, Dictionary<string, DateTime> before, Dictionary<string, DateTime> now)
    {
        var fresh = now.Where(l => !before.TryGetValue(l.Key, out var t) || t != l.Value).Select(l => l.Key).ToList(); bool isNew = fresh.Count > 0; if (!isNew) fresh = now.Keys.ToList();
        foreach (var l in fresh.Where(l => !Side(Path.GetFileNameWithoutExtension(l))).Select(l => (l, s: Alike(Path.GetFileNameWithoutExtension(l), name))).Where(x => isNew || x.s >= 1).OrderByDescending(x => x.s).ThenBy(x => x.l.Length))
        {
            var (t, a) = Follow(l.l); if (t == "") continue;
            if (t.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(t) && !Side(Path.GetFileNameWithoutExtension(t))) return t.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows) + "\\", StringComparison.OrdinalIgnoreCase) ? (l.l, "") : (t, a);
        }
        var icon = e == null ? "" : Regex.Replace(e.Icon.Trim(), @",\s*-?\d+$", "").Trim('"');
        if (icon.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(icon) && !Side(Path.GetFileNameWithoutExtension(icon)) && !icon.Contains(@"\Package Cache\", StringComparison.OrdinalIgnoreCase)) return (icon, "");
        return ("", "");
    }
    static (string, string) Follow(string lnk)
    {
        try
        {
            var t = Type.GetTypeFromProgID("WScript.Shell"); if (t == null) return ("", ""); dynamic sh = Activator.CreateInstance(t)!; dynamic s = sh.CreateShortcut(lnk);
            return ((string)s.TargetPath, (string)s.Arguments);
        }
        catch (Exception e) { Log.Write($"store: {Path.GetFileName(lnk)}: {e.Message}"); return ("", ""); }
    }
}
