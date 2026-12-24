// KILO-Shell keeps itself up to date from our own update server (reached through the dashboard with this PC's secret).
// A new installer is accepted only when it is newer, its SHA-256 is the published one and it is signed with the same certificate as this agent.
// It is installed when nobody is signed in, when the screen has been locked for a while, or when the person asks for it.
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Nexus.Common;
using Microsoft.Win32;

namespace Nexus.Agent;

sealed class SelfUpdate
{
    /// <summary>The certificate this agent itself is signed with: only an installer with the same one is accepted. Unsigned builds never update themselves.</summary>
    static readonly Lazy<string> Publisher = new(() => Environment.ProcessPath is { } me ? Signer(me) : "");
    static readonly TimeSpan LockedFor = TimeSpan.FromMinutes(20);
    // inside Program Files\NEXUS-GRID: only SYSTEM and administrators can write here, so nobody can swap the file after it was checked
    static string Dir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "NEXUS-GRID", "Updates");
    static readonly SemaphoreSlim Gate = new(1, 1);
    DateTime _next = DateTime.UtcNow.AddSeconds(90 + Random.Shared.Next(0, 240)), _alone = DateTime.MaxValue;
    string _file = "", _version = "", _notes = "", _error = ""; bool _started;

    /// <summary>Group Policy can switch the automatic part off (AutoUpdate = "0"); asking for it by hand still works.</summary>
    static bool Automatic { get { using var k = Registry.LocalMachine.OpenSubKey(Config.GpoPath); return k?.GetValue("AutoUpdate")?.ToString() != "0"; } }
    static Version Mine => Version.TryParse(Config.Version, out var v) ? v : new Version(0, 0, 0);

    public bool Busy => _started;
    public JsonObject State() => new() { ["ok"] = true, ["version"] = Config.Version, ["ready"] = _file != "" ? _version : "", ["notes"] = _notes, ["installing"] = _started, ["automatic"] = Automatic, ["error"] = _error };

    public void Tick(uint session, string user, CancellationToken ct)
    {
        if (_started) return;
        if (DateTime.UtcNow >= _next) { _next = DateTime.UtcNow.AddHours(4).AddMinutes(Random.Shared.Next(0, 30)); _ = Task.Run(() => CheckAsync(ct), ct); }
        if (_file == "" || !Automatic) return;
        if (session == 0 || user == "") { if (_alone == DateTime.MaxValue) _alone = DateTime.UtcNow; if (DateTime.UtcNow - _alone > TimeSpan.FromMinutes(1) && Uptime() > TimeSpan.FromMinutes(3)) _ = Task.Run(() => Install("nobody is signed in"), ct); return; }
        _alone = DateTime.MaxValue; if (LockedSince(session) is { } t && DateTime.Now - t > LockedFor) _ = Task.Run(() => Install("the screen is locked"), ct);          // apart from the watch loop: it takes minutes
    }
    static TimeSpan Uptime() => TimeSpan.FromMilliseconds(Environment.TickCount64);
    /// <summary>LogonUI runs in a person's session only while the sign-in or lock screen is up.</summary>
    static DateTime? LockedSince(uint session) { DateTime? at = null; Win32.Runs("LogonUI", session, p => { at = p.StartTime; return true; }); return at; }

    /// <summary>The dashboard's public address: Group Policy first, then what the installer wrote.</summary>
    static string Public
    {
        get
        {
            foreach (var key in new[] { Config.GpoPath, @"SOFTWARE\NexusGrid\Shell" })
            {
                using var k = Registry.LocalMachine.OpenSubKey(key);
                if (k?.GetValue("DashboardUrl") is string s && s.Trim().StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return s.Trim().TrimEnd('/') + "/app/api/winctl/outside";
            }
            return Config.Server + "/app/api/winctl/outside";
        }
    }
    /// <summary>In the office (or on the VPN) the dashboard server itself is asked: its own key is pinned and this PC's secret is shown to nobody else.
    /// Elsewhere the public address is used with ordinary certificate checks; the secret stays here and only signs the request.</summary>
    static Task<HttpResponseMessage> Get(string v, CancellationToken ct) => Fetch("/app/api/winctl/agent/update" + (v == "" ? "" : "/file?v=" + v), "/update" + (v == "" ? "" : "/file?v=" + v), v == "" ? "update" : "update/" + v, ct);
    internal static async Task<HttpResponseMessage> Fetch(string office, string outside, string what, CancellationToken ct)
    {
        try { using var o = new HttpRequestMessage(HttpMethod.Get, Config.Server + office); o.Headers.TryAddWithoutValidation("Authorization", $"NexusDevice {Config.DeviceId}.{Config.Secret}"); return await Office.SendAsync(o, HttpCompletionOption.ResponseHeadersRead, ct); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested) { }
        string t = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var key = System.Text.Encoding.ASCII.GetBytes(Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Config.Secret))).ToLowerInvariant());
        using var q = new HttpRequestMessage(HttpMethod.Get, Public + outside);
        q.Headers.Add("X-Nexus-PC", Config.DeviceId); q.Headers.Add("X-Nexus-Time", t); q.Headers.UserAgent.ParseAdd("NexusAgent/" + Config.Version);
        q.Headers.Add("X-Nexus-Sign", Convert.ToHexString(HMACSHA256.HashData(key, System.Text.Encoding.UTF8.GetBytes($"nexus-update|{Config.DeviceId}|{t}|{what}"))).ToLowerInvariant());
        Log.Write($"{what.Split('/')[0]}: the office server is not in reach, asking over the internet"); return await Outside.SendAsync(q, HttpCompletionOption.ResponseHeadersRead, ct);
    }
    // one of each for the life of the agent; the connections are renewed so a moved server is found
    static readonly HttpClient Office = new(new SocketsHttpHandler { SslOptions = new() { RemoteCertificateValidationCallback = Pin.Check }, ConnectTimeout = TimeSpan.FromSeconds(8), AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(10) }) { Timeout = TimeSpan.FromMinutes(30) };
    static readonly HttpClient Outside = new(new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(20), AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(10) }) { Timeout = TimeSpan.FromMinutes(60) };

    public async Task<JsonObject> CheckAsync(CancellationToken ct)
    {
        if (Config.DeviceId == "" || Config.Secret == "") { _error = "This PC is not enrolled yet."; return State(); }
        if (!await Gate.WaitAsync(0, ct)) return State();
        try
        {
            _error = "";
            using var res = await Get("", ct);
            if (!res.IsSuccessStatusCode) { _error = $"The update server answered {(int)res.StatusCode}."; Log.Write("update: " + _error); return State(); }
            var j = JsonNode.Parse(await res.Content.ReadAsStringAsync(ct)) as JsonObject ?? new();
            string v = j.Str("version"), sha = j.Str("sha256").ToLowerInvariant();
            if (!Regex.IsMatch(v, @"^\d{1,3}\.\d{1,3}\.\d{1,4}$") || !Regex.IsMatch(sha, "^[0-9a-f]{64}$") || Version.Parse(v) <= Mine) { Clean(""); _file = _version = ""; return State(); }
            if (Tries(v) >= 3) { _error = $"KILO-Shell {v} could not be installed. IT can see why in the agent's log."; return State(); }
            Directory.CreateDirectory(Dir); var f = Path.Combine(Dir, $"KILO-Shell-{v}.msi");
            if (!File.Exists(f) || await Hash(f, ct) != sha)
            {
                using var get = await Get(v, ct); get.EnsureSuccessStatusCode();
                await using (var o = File.Create(f + ".part")) await get.Content.CopyToAsync(o, ct);
                if (await Hash(f + ".part", ct) != sha) { File.Delete(f + ".part"); throw new InvalidDataException("the download does not match its published checksum"); }
                File.Move(f + ".part", f, true);
            }
            if (!Signed(f)) { File.Delete(f); throw new InvalidDataException("the installer is not signed with this agent's certificate"); }
            if (_version != v) Log.Write($"update: KILO-Shell {v} is ready (this PC has {Config.Version})");
            Clean(f); _notes = j.Str("notes"); _version = v; _file = f;
        }
        catch (Exception e) when (e is not OperationCanceledException) { _error = "The update could not be downloaded."; Log.Write("update: " + e.Message); }
        finally { Gate.Release(); }
        return State();
    }

    static async Task<string> Hash(string f, CancellationToken ct) { await using var s = File.OpenRead(f); return Convert.ToHexString(await SHA256.HashDataAsync(s, ct)).ToLowerInvariant(); }
    static void Clean(string keep) { try { foreach (var f in Directory.GetFiles(Dir)) if (!f.Equals(keep, StringComparison.OrdinalIgnoreCase) && !f.EndsWith(".log")) File.Delete(f); } catch { } }
    static int Tries(string v) { var t = Config.Get("UpdateTries").Split(' '); return t.Length == 2 && t[0] == v && int.TryParse(t[1], out var n) ? n : 0; }

    readonly object _one = new();
    public bool Install(string why)
    {
        lock (_one) { if (_started || _file == "" || !File.Exists(_file)) return false; _started = true; }
        Config.Set("UpdateTries", $"{_version} {Tries(_version) + 1}"); Log.Write($"update: installing KILO-Shell {_version} ({why})");
        try
        {
            foreach (var p in Process.GetProcessesByName("NexusShell")) using (p) try { p.Kill(); p.WaitForExit(5000); } catch { }      // its files must be free; the new agent starts it again
            var signIn = File.Exists(Path.Combine(Path.GetDirectoryName(Dir)!, "SignIn", "NexusSignIn.dll")) ? " SIGNIN=1" : "";
            // Windows Installer does the work in its own service, so it goes on when this agent is stopped and replaced
            using var inst = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "msiexec.exe"), $"/i \"{_file}\"{signIn} /qn /norestart /l*v \"{Path.Combine(Dir, "install.log")}\"") { UseShellExecute = false, CreateNoWindow = true })!;
            inst.WaitForExit(600_000);
            Log.Write("update: the installer ended without replacing the agent"); _started = false; _error = "The update was not installed."; _file = ""; return false;
        }
        catch (Exception e) { Log.Write("update: " + e.Message); _started = false; return false; }
    }

    // ---- is it signed with our certificate, and is the signature good? ----
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct FileInfoW { public uint Size; public string Path; public IntPtr File, Subject; }
    [StructLayout(LayoutKind.Sequential)] struct TrustData { public uint Size; public IntPtr Policy, Sip; public uint Ui, Revocation, Choice; public IntPtr File; public uint Action; public IntPtr State, Url; public uint Flags, Context; public IntPtr Settings; }
    [DllImport("wintrust.dll")] static extern int WinVerifyTrust(IntPtr wnd, ref Guid action, ref TrustData d);
    static string Signer(string f)
    {
#pragma warning disable SYSLIB0057
        try { using var c = new X509Certificate2(X509Certificate.CreateFromSignedFile(f)); return c.Thumbprint; } catch (CryptographicException) { return ""; }
#pragma warning restore SYSLIB0057
    }
    static bool Signed(string f)
    {
        var fi = new FileInfoW { Size = (uint)Marshal.SizeOf<FileInfoW>(), Path = f }; var p = Marshal.AllocHGlobal((int)fi.Size); Marshal.StructureToPtr(fi, p, false);
        try
        {
            var d = new TrustData { Size = (uint)Marshal.SizeOf<TrustData>(), Ui = 2, Choice = 1, File = p, Flags = 0x1000 };   // no windows, check a file, no download of lists
            var act = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE"); int r = WinVerifyTrust(new IntPtr(-1), ref act, ref d);
            if (r != 0) { Log.Write($"update: signature check 0x{r:X8}"); return false; }
#pragma warning disable SYSLIB0057
            using var c = new X509Certificate2(X509Certificate.CreateFromSignedFile(f));
#pragma warning restore SYSLIB0057
            return Publisher.Value != "" && c.Thumbprint.Equals(Publisher.Value, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception e) { Log.Write("update: " + e.Message); return false; }
        finally { Marshal.DestroyStructure<FileInfoW>(p); Marshal.FreeHGlobal(p); }
    }
}
