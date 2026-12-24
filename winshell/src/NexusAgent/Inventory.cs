// What the dashboard shows about a PC: hardware, Windows, disks, addresses, installed programs, live device state.
using System.Management;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text.Json.Nodes;
using Nexus.Common;
using Microsoft.Win32;

namespace Nexus.Agent;

static class Inventory
{
    static string Wmi(string cls, string prop, string scope = @"root\cimv2")
    {
        try
        {
            using var s = new ManagementObjectSearcher(scope, $"SELECT {prop} FROM {cls}");
            using var r = s.Get();
            foreach (ManagementObject o in r) using (o) return Convert.ToString(o[prop])?.Trim() ?? "";
        }
        catch { }
        return "";
    }

    public static string OsName()
    {
        using var k = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
        var build = k?.GetValue("CurrentBuildNumber") as string ?? "";
        var ubr = k?.GetValue("UBR")?.ToString() ?? "";
        var disp = k?.GetValue("DisplayVersion") as string ?? "";
        var caption = Wmi("Win32_OperatingSystem", "Caption");
        if (string.IsNullOrEmpty(caption)) caption = "Windows";
        return $"{caption.Replace("Microsoft ", "")} {disp} (build {build}.{ubr})".Trim();
    }

    public static JsonObject Info()
    {
        var o = new JsonObject
        {
            ["manufacturer"] = Wmi("Win32_ComputerSystem", "Manufacturer"),
            ["model"] = Wmi("Win32_ComputerSystem", "Model"),
            ["serial"] = Wmi("Win32_BIOS", "SerialNumber"),
            ["cpu"] = Wmi("Win32_Processor", "Name"),
            ["os"] = OsName(),
            ["uptime_h"] = Math.Round(Environment.TickCount64 / 3_600_000.0, 1),
        };
        if (double.TryParse(Wmi("Win32_ComputerSystem", "TotalPhysicalMemory"), out var ram)) o["ram_gb"] = Math.Round(ram / 1073741824.0, 1);
        var disks = new JsonArray();
        foreach (var d in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed && d.IsReady))
            disks.Add(new JsonObject { ["name"] = d.Name.TrimEnd('\\'), ["size_gb"] = Math.Round(d.TotalSize / 1e9, 1), ["free_gb"] = Math.Round(d.AvailableFreeSpace / 1e9, 1) });
        o["disks"] = disks;
        var ips = new JsonArray();
        foreach (var n in NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback))
            foreach (var a in n.GetIPProperties().UnicastAddresses.Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork))
                ips.Add(a.Address.ToString());
        o["ips"] = ips;
        var gpus = new JsonArray();
        try
        {
            using var s = new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController");
            using var r = s.Get();
            foreach (ManagementObject g in r) using (g) gpus.Add(Convert.ToString(g["Name"]) ?? "");
        }
        catch { }
        o["gpu"] = gpus;
        return o;
    }

    public static JsonArray Apps()
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var list = new JsonArray();
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            using var hk = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
            using var un = hk.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall");
            if (un == null) continue;
            foreach (var name in un.GetSubKeyNames())
            {
                using var k = un.OpenSubKey(name);
                var dn = k?.GetValue("DisplayName") as string;
                if (string.IsNullOrWhiteSpace(dn) || k!.GetValue("SystemComponent") is int sc && sc == 1 || k.GetValue("ParentKeyName") != null) continue;
                var ver = k.GetValue("DisplayVersion") as string ?? "";
                if (!seen.Add(dn + "|" + ver)) continue;
                list.Add(new JsonObject { ["name"] = dn, ["version"] = ver, ["publisher"] = k.GetValue("Publisher") as string ?? "" });
            }
        }
        return list;
    }

    [StructLayout(LayoutKind.Sequential)] struct SPS { public byte ac, flag, pct, saver; public int life, full; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SPS s);

    static string Svc(string name)
    {
        try { using var s = new ServiceController(name); return s.StartType == ServiceStartMode.Disabled ? "disabled" : s.Status.ToString().ToLowerInvariant(); }
        catch { return "absent"; }
    }

    public static JsonObject Hardware(PolicyEngine pe)
    {
        var o = new JsonObject();
        var wifi = NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211);
        o["wifi"] = wifi == null ? "absent" : wifi.OperationalStatus == OperationalStatus.Up ? "connected" : "on";
        o["bluetooth"] = Svc("bthserv");
        o["printing"] = Svc("Spooler");
        o["usb_storage"] = pe.Current.Obj("hardware").Str("usb_storage", "allowed");
        o["camera"] = pe.Current.Obj("hardware").Str("camera", "allowed");
        o["microphone"] = pe.Current.Obj("hardware").Str("microphone", "allowed");
        var b = Wmi("WmiMonitorBrightness", "CurrentBrightness", @"root\WMI");
        if (int.TryParse(b, out var bi)) o["brightness"] = bi;
        if (GetSystemPowerStatus(out var s) && s.flag != 128 && s.pct != 255) { o["battery"] = (int)s.pct; o["charging"] = s.ac == 1; }
        return o;
    }
}
