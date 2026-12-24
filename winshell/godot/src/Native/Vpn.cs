// The office VPN (Tailscale client, the organisation's own Headscale) signs in by itself: the client asks for a sign-in page,
// NEXUS-GRID answers that page with the person's Windows sign-in (Kerberos -> Authentik), as it does for the dashboard. No key and no
// password is stored anywhere, and Authentik alone decides who may use the VPN.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Data;

namespace Nexus.Shell.Native;

public static class Vpn
{
    /// <summary>From the server's settings (/api/me: vpn). Empty = this organisation has no VPN of its own, so nothing here does anything.</summary>
    public static string Server => Api.Me?["vpn"].Txt("server") ?? "";
    static List<string> Words(string k) => (Api.Me?["vpn"]?[k] as JsonArray)?.Select(x => x?.ToString() ?? "").Where(x => x != "").ToList() ?? new();
    static readonly string Exe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tailscale", "tailscale.exe");
    static readonly SemaphoreSlim Gate = new(1, 1); static DateTime _next = DateTime.MinValue; static bool _refused;
    public static bool Installed => Env.Windows && Server != "" && File.Exists(Exe);
    /// <summary>"on", "off" (the person switched it off), "out" (not signed in), "busy" or "" (unknown).</summary>
    public static string State { get; private set; } = "";
    public static string Ip { get; private set; } = "";
    public static string Note { get; private set; } = "";
    /// <summary>Raised on a background thread.</summary>
    public static event Action? Changed;
    static void Set(string state, string note = "") { State = state; Note = note; Changed?.Invoke(); }

    /// <summary>Called now and then: signs in when the VPN is signed out. A refusal by Authentik is not repeated until the next sign-in.</summary>
    public static void Look() { if (State == "on") _ = Task.Run(Routes); if (!Installed || !Api.SignedIn || _refused || DateTime.UtcNow < _next) return; _next = DateTime.UtcNow.AddMinutes(10); _ = Task.Run(() => Connect(false)); }

    public static async Task Connect(bool asked)
    {
        if (!Installed || !await Gate.WaitAsync(0)) return;
        try
        {
            await Read(); if (State == "on" || State == "off" && !asked) return;
            var mine = State == "off"; Set("busy", "Connecting…");
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(90)); bool answered = false; string bad = "";
            // --unattended: without it Windows drops the VPN when Tailscale's own tray program is not running
            using var p = Run($"up --login-server={Server} --unattended --accept-routes={(InOffice() ? "false" : "true")} --timeout=80s --json");
            var err = p.StandardError.ReadToEndAsync(limit.Token); var sb = new StringBuilder(); var buf = new char[2048];
            try
            {
                int n; while ((n = await p.StandardOutput.ReadAsync(buf.AsMemory(), limit.Token)) > 0)
                {
                    sb.Append(buf, 0, n); if (answered || mine) continue;
                    var m = System.Text.RegularExpressions.Regex.Match(sb.ToString(), "\"AuthURL\"\\s*:\\s*\"(https:[^\"]+)\"");
                    if (m.Success) { answered = true; bad = await Api.VpnSignIn(m.Groups[1].Value.Replace("\\u0026", "&"), limit.Token); if (bad != "") { p.Kill(); break; } }
                }
                await p.WaitForExitAsync(limit.Token);
            }
            catch (OperationCanceledException) { bad = "The VPN did not answer in time."; } finally { if (!p.HasExited) try { p.Kill(); } catch { } }
            if (bad == Api.VpnRefused) _refused = true;
            if (bad == "" && p.ExitCode != 0) { try { bad = (await err).Trim(); } catch { } Log.W("vpn: " + bad); bad = "The VPN could not connect."; }
            await Read(); if (State != "on") Set(State, bad); Log.I($"vpn: {State} {bad}");
        }
        catch (Exception e) { Set("", "The VPN could not connect."); Log.W("vpn: " + e.Message); }
        finally { Gate.Release(); }
    }

    static bool? _office;
    /// <summary>In the office the PC reaches the servers directly; sending that traffic through the VPN as well would be slower and would hide printers.</summary>
    static async Task Routes()
    {
        var o = InOffice(); if (o == _office) return; _office = o;
        try { using var p = Run($"set --accept-routes={(o ? "false" : "true")}"); await Drain(p); Log.I($"vpn: office network {(o ? "direct" : "through the VPN")} rc={p.ExitCode}"); } catch (Exception e) { _office = null; Log.W("vpn: " + e.Message); }
    }
    static bool InOffice()
    {
        var servers = Words("office_dns"); var nets = Words("office_networks").Select(x => System.Net.IPNetwork.TryParse(x, out var n) ? n : (System.Net.IPNetwork?)null).OfType<System.Net.IPNetwork>().ToList();
        try
        {
            foreach (var n in System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces())
            {
                if (n.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up || n.Name.Contains("Tailscale") || n.Description.Contains("Tailscale")) continue;
                var ip = n.GetIPProperties(); bool dns = false; foreach (var d in ip.DnsAddresses) dns |= servers.Contains(d.ToString());
                if (dns) foreach (var a in ip.UnicastAddresses) foreach (var net in nets) if (net.BaseAddress.AddressFamily == a.Address.AddressFamily && net.Contains(a.Address)) return true;
            }
        }
        catch (Exception e) { Log.W("vpn: " + e.Message); }
        return false;
    }

    public static async Task Disconnect() { if (!Installed) return; try { using var p = Run("down"); await Drain(p); await Read(); } catch (Exception e) { Log.W("vpn: " + e.Message); } }

    public static async Task Read()
    {
        if (!Installed) return;
        try
        {
            using var p = Run("status --json --peers=false"); _ = p.StandardError.ReadToEndAsync().ContinueWith(x => _ = x.Exception); using var limit = new CancellationTokenSource(10000); var j = JsonNode.Parse(await p.StandardOutput.ReadToEndAsync(limit.Token)) as JsonObject ?? new();
            var s = j.Str("BackendState"); Ip = j.Obj("Self").Arr("TailscaleIPs") is { Count: > 0 } a ? a[0]?.ToString() ?? "" : "";
            Set(s == "Running" ? "on" : s == "Stopped" ? "off" : s is "NeedsLogin" or "NoState" ? "out" : s == "Starting" ? "busy" : "", State == "on" || s == "Running" ? "" : Note);
        }
        catch (Exception e) { Log.W("vpn: " + e.Message); Set("", ""); }
    }

    /// <summary>Waits for the end and reads what it says meanwhile: a program stops when nobody empties its output.</summary>
    static async Task Drain(Process p) { using var limit = new CancellationTokenSource(30000); await Task.WhenAll(p.StandardOutput.ReadToEndAsync(limit.Token), p.StandardError.ReadToEndAsync(limit.Token), p.WaitForExitAsync(limit.Token)); }
    static Process Run(string args) => Process.Start(new ProcessStartInfo(Exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8 })!;
}
