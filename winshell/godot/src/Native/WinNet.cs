// Network: what the PC is connected with, and Wi-Fi (scan, connect with a password, forget) through Windows' own WLAN service.
// Passwords go straight into the person's Windows Wi-Fi profile; the shell never stores or logs them.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security;
using System.Text;
using System.Threading.Tasks;

namespace Nexus.Shell.Native;

public sealed record WifiNet(string Ssid, int Signal, bool Secured, bool Connected, bool Known, int Auth, string Profile)
{
    public string Security => Auth switch { 1 when !Secured => "Open", 9 => "WPA3", 7 => "WPA2", 3 or 4 => "WPA", 6 or 8 or 11 => "Company sign-in", 10 => "Enhanced open", _ => Secured ? "Secured" : "Open" };
    public bool Company => Auth is 3 or 6 or 8 or 11;
    public string Icon => Signal >= 67 ? "lucide:wifi" : Signal >= 34 ? "lucide:wifi-high" : "lucide:wifi-low";
}
public sealed record NetLink(string Name, string Kind, bool Up, string Ip, string Gateway, string Dns, string Mac, long Speed);

public static class WinNet
{
    // ---- cards ----
    static bool Real(NetworkInterface n) => !System.Text.RegularExpressions.Regex.IsMatch(n.Name, @"-\d{4}$") && n.NetworkInterfaceType != NetworkInterfaceType.Loopback && n.NetworkInterfaceType != NetworkInterfaceType.Tunnel && !n.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) && !n.Description.Contains("Bluetooth", StringComparison.OrdinalIgnoreCase) && !n.Name.Contains("vEthernet");
    public static List<NetLink> Links()
    {
        var l = new List<NetLink>();
        try
        {
            foreach (var n in NetworkInterface.GetAllNetworkInterfaces().Where(Real))
            {
                var p = n.GetIPProperties(); string Ip(IEnumerable<System.Net.IPAddress> a) => a.FirstOrDefault(x => x.AddressFamily == AddressFamily.InterNetwork && !x.Equals(System.Net.IPAddress.Any))?.ToString() ?? "";
                var kind = n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? "Wi-Fi" : n.Description.Contains("Tailscale") || n.Description.Contains("WireGuard") || n.Description.Contains("TAP") ? "VPN" : "Cable";
                l.Add(new NetLink(n.Name, kind, n.OperationalStatus == OperationalStatus.Up, Ip(p.UnicastAddresses.Select(x => x.Address)), Ip(p.GatewayAddresses.Select(x => x.Address)), string.Join(", ", p.DnsAddresses.Where(x => x.AddressFamily == AddressFamily.InterNetwork).Take(3)), string.Join(":", n.GetPhysicalAddress().GetAddressBytes().Select(b => b.ToString("X2"))), n.Speed));
            }
        }
        catch (Exception e) { Data.Log.W("network: " + e.Message); }
        return l.OrderByDescending(x => x.Up).ThenByDescending(x => x.Gateway != "").ToList();
    }
    public static bool HasWifi => Env.Windows && Card() != Guid.Empty;

    // ---- WLAN service ----
    [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint ver, IntPtr r, out uint neg, out IntPtr h);
    [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
    [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
    [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr ssid, IntPtr ie, IntPtr r);
    [DllImport("wlanapi.dll")] static extern int WlanGetAvailableNetworkList(IntPtr h, ref Guid g, uint flags, IntPtr r, out IntPtr list);
    [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern int WlanSetProfile(IntPtr h, ref Guid g, uint flags, string xml, string? sec, bool overwrite, IntPtr r, out uint reason);
    [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern int WlanDeleteProfile(IntPtr h, ref Guid g, string name, IntPtr r);
    [DllImport("wlanapi.dll")] static extern int WlanConnect(IntPtr h, ref Guid g, ref CONNECT p, IntPtr r);
    [DllImport("wlanapi.dll")] static extern int WlanDisconnect(IntPtr h, ref Guid g, IntPtr r);
    [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct IFINFO { public Guid guid; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string desc; public int state; }
    [StructLayout(LayoutKind.Sequential)] struct CONNECT { public int mode; [MarshalAs(UnmanagedType.LPWStr)] public string profile; public IntPtr ssid, bssids; public int bss; public uint flags; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NETWORK
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string profile; public uint ssidLen; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] ssid;
        public int bss; public uint bssids; public int connectable; public uint reason, phys; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 8)] public int[] phy; public int morePhy; public uint quality; public int secured, auth, cipher; public uint flags, reserved;
    }
    static T With<T>(Func<IntPtr, T> run, T none) { if (!Env.Windows) return none; try { if (WlanOpenHandle(2, IntPtr.Zero, out _, out var h) != 0) return none; try { return run(h); } finally { WlanCloseHandle(h, IntPtr.Zero); } } catch (DllNotFoundException) { return none; } }
    static Guid _card; static DateTime _cardAt;
    static Guid Card()
    {
        if (DateTime.UtcNow - _cardAt < TimeSpan.FromSeconds(20)) return _card; _cardAt = DateTime.UtcNow;
        return _card = With(h => { if (WlanEnumInterfaces(h, IntPtr.Zero, out var l) != 0) return Guid.Empty; try { return Marshal.ReadInt32(l) == 0 ? Guid.Empty : Marshal.PtrToStructure<IFINFO>(l + 8).guid; } finally { WlanFreeMemory(l); } }, Guid.Empty);
    }

    /// <summary>The networks in range, the connected one first. <paramref name="error"/> says why when Windows refuses the list.</summary>
    public static List<WifiNet> Networks(out string error)
    {
        string err = ""; var g = Card(); if (g == Guid.Empty) { error = "This PC has no Wi-Fi."; return new(); }
        var res = With(h =>
        {
            var all = new List<WifiNet>(); int rc = WlanGetAvailableNetworkList(h, ref g, 0, IntPtr.Zero, out var l);
            if (rc != 0) { err = rc == 5 ? "Windows hides nearby networks until location access is on for desktop apps." : rc == 0x32 || rc == 0x139F ? "Wi-Fi is off." : $"Windows could not list networks (code {rc})."; return all; }
            try
            {
                int n = Marshal.ReadInt32(l), size = Marshal.SizeOf<NETWORK>();
                for (int i = 0; i < n; i++) { var x = Marshal.PtrToStructure<NETWORK>(l + 8 + i * size); var s = Encoding.UTF8.GetString(x.ssid, 0, (int)Math.Min(x.ssidLen, 32)); if (s.Trim('\0') == "") continue; all.Add(new WifiNet(s, (int)x.quality, x.secured != 0, (x.flags & 1) != 0, (x.flags & 2) != 0 || x.profile != "", x.auth, x.profile)); }
            }
            finally { WlanFreeMemory(l); }
            return all;
        }, new List<WifiNet>());
        error = err; return res.GroupBy(x => x.Ssid).Select(q => q.OrderByDescending(x => x.Connected).ThenByDescending(x => x.Known).ThenByDescending(x => x.Signal).First()).OrderByDescending(x => x.Connected).ThenByDescending(x => x.Known).ThenByDescending(x => x.Signal).ToList();
    }
    public static void Scan() { var g = Card(); if (g != Guid.Empty) With(h => WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero), 0); }

    static string X(string s) => SecurityElement.Escape(s) ?? "";
    static string ProfileXml(WifiNet n, string key)
    {
        var (auth, enc) = n.Auth switch { 9 => ("WPA3SAE", "AES"), 10 => ("OWE", "AES"), 4 => ("WPAPSK", "AES"), _ => n.Secured ? ("WPA2PSK", "AES") : ("open", "none") };
        var hex = Convert.ToHexString(Encoding.UTF8.GetBytes(n.Ssid)); var shared = n.Secured && n.Auth != 10 ? $"<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>{X(key)}</keyMaterial></sharedKey>" : "";
        return $"<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\"><name>{X(n.Ssid)}</name><SSIDConfig><SSID><hex>{hex}</hex><name>{X(n.Ssid)}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security><authEncryption><authentication>{auth}</authentication><encryption>{enc}</encryption><useOneX>false</useOneX></authEncryption>{shared}</security></MSM></WLANProfile>";
    }
    /// <summary>Joins a network and waits until Windows says it is connected. "" when it worked, "password" when one is needed.</summary>
    public static async Task<string> Connect(WifiNet n, string? password)
    {
        var g = Card(); if (g == Guid.Empty) return "This PC has no Wi-Fi."; if (n.Company && !n.Known) return "This network signs in with a company account. Ask IT to set it up.";
        var made = false;
        if (password != null || !n.Known)
        {
            if (n.Secured && n.Auth != 10 && string.IsNullOrEmpty(password)) return "password"; if (n.Secured && n.Auth != 10 && password!.Length is < 8 or > 63) return "A Wi-Fi password has 8 to 63 characters.";
            int rc = With(h => WlanSetProfile(h, ref g, 0, ProfileXml(n, password ?? ""), null, true, IntPtr.Zero, out _), -1); if (rc == 5) rc = With(h => WlanSetProfile(h, ref g, 2, ProfileXml(n, password ?? ""), null, true, IntPtr.Zero, out _), -1);
            if (rc != 0) return rc == 5 ? "IT policy doesn't allow new Wi-Fi networks on this PC." : $"Windows didn't accept this network (code {rc})."; made = true;
        }
        var name = made || n.Profile == "" ? n.Ssid : n.Profile; int c = With(h => { var p = new CONNECT { mode = 0, profile = name, bss = 1 }; return WlanConnect(h, ref g, ref p, IntPtr.Zero); }, -1); if (c != 0) return $"Windows couldn't start the connection (code {c}).";
        for (int i = 0; i < 24; i++) { await Task.Delay(500); if (await Task.Run(() => Networks(out _).Any(x => x.Ssid == n.Ssid && x.Connected))) return ""; }
        if (made) With(h => WlanDeleteProfile(h, ref g, n.Ssid, IntPtr.Zero), 0);        // a wrong password must not stay behind as a "known" network
        return made && n.Secured ? "It didn't connect. Check the password and try again." : "It didn't connect. The network may be out of range.";
    }
    public static bool Disconnect() { var g = Card(); return g != Guid.Empty && With(h => WlanDisconnect(h, ref g, IntPtr.Zero), -1) == 0; }
    public static bool Forget(WifiNet n) { var g = Card(); return g != Guid.Empty && With(h => WlanDeleteProfile(h, ref g, n.Profile == "" ? n.Ssid : n.Profile, IntPtr.Zero), -1) == 0; }
}
