// Displays of this PC: list, resolution, refresh rate, rotation, scale, main display, arrangement, extend / duplicate.
// Everything runs as the signed-in person through Windows' own display functions, the same ones Windows Settings uses.
// Before a change the old set-up is written to a file; if the change is not confirmed (or the shell stops), it is put back.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Nexus.Shell.Data;

namespace Nexus.Shell.Native;

public sealed record ScreenMode(int W, int H, int Hz);
public sealed class PcScreen
{
    public string Device { get; set; } = "";      // \\.\DISPLAY1
    public string Name { get; set; } = "";
    public bool Primary { get; set; }
    public bool BuiltIn { get; set; }
    public int X { get; set; }
    public int Y { get; set; }
    public int W { get; set; }                    // as shown, after rotation
    public int H { get; set; }
    public int Hz { get; set; }
    public int Turn { get; set; }                 // 0 landscape, 1 portrait, 2 landscape flipped, 3 portrait flipped
    public int Scale { get; set; } = 100;
    [System.Text.Json.Serialization.JsonIgnore] public List<ScreenMode> Modes = new();      // unrotated
    [System.Text.Json.Serialization.JsonIgnore] public int[] Scales = { 100 };
    [System.Text.Json.Serialization.JsonIgnore] public int BestScale = 100;
    public PcScreen Copy() => (PcScreen)MemberwiseClone();
    /// <summary>The largest mode is the panel's own resolution.</summary>
    public ScreenMode? Best => Modes.OrderByDescending(m => m.W * m.H).ThenByDescending(m => m.Hz).FirstOrDefault();
}

public static class Displays
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DEVMODE
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public uint dmFields; public int dmPositionX, dmPositionY; public uint dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public ushort dmLogPixels; public uint dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DISPLAY_DEVICE
    {
        public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public uint StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string? dev, uint i, ref DISPLAY_DEVICE d, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsExW(string dev, int mode, ref DEVMODE m, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string? dev, ref DEVMODE m, IntPtr hwnd, uint flags, IntPtr p);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string? dev, IntPtr m, IntPtr hwnd, uint flags, IntPtr p);
    [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
    [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] p, ref uint modes, byte[] m, IntPtr topology);
    [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] p, ref uint modes, byte[] m, out uint topology);
    [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(byte[] packet);
    [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(byte[] packet);
    [DllImport("user32.dll")] static extern int SetDisplayConfig(uint np, IntPtr p, uint nm, IntPtr m, uint flags);

    const uint UpdateRegistry = 1, Test = 2, SetPrimary = 0x10, NoReset = 0x10000000;
    const uint FPosition = 0x20, FOrientation = 0x80, FWidth = 0x80000, FHeight = 0x100000, FHz = 0x400000;
    static readonly int[] Steps = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };
    static DEVMODE New() => new() { dmDeviceName = "", dmFormName = "", dmSize = (ushort)Marshal.SizeOf<DEVMODE>() };

    /// <summary>Preview build only: a made-up pair of screens, so the page can be laid out.</summary>
    static List<PcScreen>? _demo;
    static List<PcScreen> Demo()
    {
        if (_demo != null) return _demo.Select(s => s.Copy()).ToList();
        List<ScreenMode> M(int w, int h, params int[] hz) => new[] { (w, h), (2560, 1440), (1920, 1080), (1680, 1050), (1600, 900), (1366, 768), (1280, 720) }.Where(x => x.Item1 <= w && x.Item2 <= h).Distinct().SelectMany(x => hz.Select(z => new ScreenMode(x.Item1, x.Item2, z))).ToList();
        _demo = new() { new() { Device = "1", Name = "Dell P2723D", Primary = true, W = 2560, H = 1440, Hz = 60, Modes = M(2560, 1440, 60, 75), Scales = new[] { 100, 125, 150 }, Scale = 100, BestScale = 100 }, new() { Device = "2", Name = "Built-in display", BuiltIn = true, X = 2560, Y = 360, W = 1920, H = 1080, Hz = 144, Modes = M(1920, 1080, 60, 120, 144), Scales = new[] { 100, 125, 150 }, Scale = 125, BestScale = 125 } };
        return Demo();
    }

    public static List<PcScreen> All()
    {
        if (!Env.Windows) return Env.Preview ? Demo() : new();
        var l = new List<PcScreen>();
        try
        {
            var info = Targets();
            for (uint i = 0; ; i++)
            {
                var d = new DISPLAY_DEVICE { cb = Marshal.SizeOf<DISPLAY_DEVICE>() }; if (!EnumDisplayDevicesW(null, i, ref d, 0)) break;
                if ((d.StateFlags & 1) == 0) continue;                                              // not part of the desktop
                var m = New(); if (!EnumDisplaySettingsExW(d.DeviceName, -1, ref m, 0)) continue;
                var s = new PcScreen { Device = d.DeviceName, Primary = (d.StateFlags & 4) != 0, X = m.dmPositionX, Y = m.dmPositionY, W = (int)m.dmPelsWidth, H = (int)m.dmPelsHeight, Hz = (int)m.dmDisplayFrequency, Turn = (int)m.dmDisplayOrientation };
                bool side = s.Turn % 2 == 1; var seen = new HashSet<ScreenMode>();
                for (int n = 0; ; n++)
                {
                    var x = New(); if (!EnumDisplaySettingsExW(d.DeviceName, n, ref x, 0)) break;
                    if (x.dmBitsPerPel < 32 || x.dmPelsWidth < 800 || x.dmPelsHeight < 600) continue;
                    var sm = side ? new ScreenMode((int)x.dmPelsHeight, (int)x.dmPelsWidth, (int)x.dmDisplayFrequency) : new ScreenMode((int)x.dmPelsWidth, (int)x.dmPelsHeight, (int)x.dmDisplayFrequency);
                    seen.Add(sm);
                }
                s.Modes = seen.OrderByDescending(x => x.W).ThenByDescending(x => x.H).ThenByDescending(x => x.Hz).ToList();
                if (info.TryGetValue(d.DeviceName, out var t))
                {
                    s.BuiltIn = t.builtIn; s.Name = t.builtIn ? "Built-in display" : t.name; var (cur, best, all) = GetScale(t.adapter, t.source); s.Scale = cur; s.BestScale = best; s.Scales = all;
                }
                if (s.Name == "") { var mon = new DISPLAY_DEVICE { cb = Marshal.SizeOf<DISPLAY_DEVICE>() }; s.Name = EnumDisplayDevicesW(d.DeviceName, 0, ref mon, 0) && mon.DeviceString != "" ? mon.DeviceString : "Display"; }
                l.Add(s);
            }
        }
        catch (Exception e) { Log.W("displays: " + e.Message); }
        return l.OrderBy(s => s.Device, StringComparer.Ordinal).ToList();
    }

    // DISPLAYCONFIG_PATH_INFO is 72 bytes: source {adapter 8, id 4, ...} at 0, target {adapter 8, id 4, mode 4, technology 4, ...} at 20
    static Dictionary<string, (string name, bool builtIn, long adapter, uint source)> Targets()
    {
        var r = new Dictionary<string, (string, bool, long, uint)>();
        if (GetDisplayConfigBufferSizes(2, out var np, out var nm) != 0) return r;
        var p = new byte[np * 72]; var m = new byte[nm * 64];
        if (QueryDisplayConfig(2, ref np, p, ref nm, m, IntPtr.Zero) != 0) return r;
        for (int i = 0; i < np; i++)
        {
            int o = i * 72; long ad = BitConverter.ToInt64(p, o); uint src = BitConverter.ToUInt32(p, o + 8); long tad = BitConverter.ToInt64(p, o + 20); uint tid = BitConverter.ToUInt32(p, o + 28), tech = BitConverter.ToUInt32(p, o + 36);
            var s = Packet(1, 84, ad, src); if (DisplayConfigGetDeviceInfo(s) != 0) continue; var dev = Str(s, 20, 64);
            var t = Packet(2, 420, tad, tid); var name = DisplayConfigGetDeviceInfo(t) == 0 ? Str(t, 36, 128) : "";
            r.TryAdd(dev, (name, tech is 0x80000000 or 11 or 6, ad, src));
        }
        return r;
    }
    static byte[] Packet(int type, int size, long adapter, uint id) { var b = new byte[size]; BitConverter.GetBytes(type).CopyTo(b, 0); BitConverter.GetBytes(size).CopyTo(b, 4); BitConverter.GetBytes(adapter).CopyTo(b, 8); BitConverter.GetBytes(id).CopyTo(b, 16); return b; }
    static string Str(byte[] b, int at, int len) { var s = Encoding.Unicode.GetString(b, at, len); var z = s.IndexOf('\0'); return z < 0 ? s : s[..z]; }

    // Per-display scale. Microsoft does not document packet types -3 / -4, but Windows Settings uses them; the answer is checked
    // before it is trusted, and without it the page simply does not offer the choice.
    static (int cur, int best, int[] all) GetScale(long adapter, uint source)
    {
        var b = Packet(-3, 32, adapter, source); if (DisplayConfigGetDeviceInfo(b) != 0) return (100, 100, Array.Empty<int>());
        int min = BitConverter.ToInt32(b, 20), cur = BitConverter.ToInt32(b, 24), max = BitConverter.ToInt32(b, 28), rec = -min;
        if (rec < 0 || rec + max >= Steps.Length || rec + cur < 0 || rec + cur >= Steps.Length || max < 0) return (100, 100, Array.Empty<int>());
        return (Steps[rec + cur], Steps[rec], Steps[..(rec + max + 1)]);
    }
    static void SetScale(string device, int scale)
    {
        if (!Targets().TryGetValue(device, out var t)) return; var (cur, best, all) = GetScale(t.adapter, t.source); if (cur == scale || !all.Contains(scale)) return;
        var b = Packet(-4, 24, t.adapter, t.source); BitConverter.GetBytes(Array.IndexOf(Steps, scale) - Array.IndexOf(Steps, best)).CopyTo(b, 20); DisplayConfigSetDeviceInfo(b);
    }

    /// <summary>Applies a whole set-up at once. Returns "" or what went wrong; nothing changes unless every display accepts its settings.</summary>
    public static string Apply(List<PcScreen> want)
    {
        if (want.Count(s => s.Primary) != 1) return "Choose one main display.";
        var main = want.First(s => s.Primary); int ox = main.X, oy = main.Y;                          // Windows keeps the main display at 0, 0
        foreach (var s in want) { s.X -= ox; s.Y -= oy; }
        if (!Env.Windows) { if (Env.Preview) _demo = want.Select(s => s.Copy()).ToList(); return ""; }
        try
        {
            DEVMODE Make(PcScreen s) { var m = New(); m.dmFields = FPosition | FOrientation | FWidth | FHeight | FHz; m.dmPositionX = s.X; m.dmPositionY = s.Y; m.dmPelsWidth = (uint)s.W; m.dmPelsHeight = (uint)s.H; m.dmDisplayFrequency = (uint)s.Hz; m.dmDisplayOrientation = (uint)s.Turn; return m; }
            foreach (var s in want) { var m = Make(s); if (ChangeDisplaySettingsExW(s.Device, ref m, IntPtr.Zero, Test, IntPtr.Zero) != 0) return $"{s.Name} does not accept {s.W} × {s.H} at {s.Hz} Hz."; }
            foreach (var s in want.OrderByDescending(s => s.Primary)) { var m = Make(s); var rc = ChangeDisplaySettingsExW(s.Device, ref m, IntPtr.Zero, UpdateRegistry | NoReset | (s.Primary ? SetPrimary : 0), IntPtr.Zero); if (rc != 0) return $"Windows refused the change for {s.Name} ({rc})."; }
            ChangeDisplaySettingsExW(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
            foreach (var s in want) SetScale(s.Device, s.Scale);
            return "";
        }
        catch (Exception e) { Log.W("display change: " + e.Message); return "Windows refused the change."; }
    }

    /// <summary>internal, clone, extend or external: what Win+P offers.</summary>
    public static bool Topology(string t) => Env.Windows && SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, 0x80u | t switch { "internal" => 1u, "clone" => 2u, "extend" => 4u, _ => 8u }) == 0;
    public static string CurrentTopology()
    {
        if (!Env.Windows) return "extend";
        try
        {
            if (GetDisplayConfigBufferSizes(4, out var np, out var nm) != 0) return ""; var p = new byte[np * 72]; var m = new byte[nm * 64];
            return QueryDisplayConfig(4, ref np, p, ref nm, m, out var t) != 0 ? "" : t switch { 1 => "internal", 2 => "clone", 4 => "extend", 8 => "external", _ => "" };
        }
        catch { return ""; }
    }
    /// <summary>How many monitors are plugged in, also when only one is in use.</summary>
    public static int Connected()
    {
        if (!Env.Windows) return Env.Preview ? 2 : 1; int n = 0;
        try { if (GetDisplayConfigBufferSizes(1, out var np, out var nm) != 0) return 1; var p = new byte[np * 72]; var m = new byte[nm * 64]; if (QueryDisplayConfig(1, ref np, p, ref nm, m, IntPtr.Zero) != 0) return 1; var seen = new HashSet<(long, uint)>(); for (int i = 0; i < np; i++) if (BitConverter.ToUInt32(p, i * 72 + 60) != 0 && seen.Add((BitConverter.ToInt64(p, i * 72 + 20), BitConverter.ToUInt32(p, i * 72 + 28)))) n++; } catch { }
        return Math.Max(1, n);
    }

    // ---- put back an unconfirmed change ----
    static string Pending => Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.LocalApplicationData), "NEXUS-GRID", "display-undo.json");
    public static void Remember(List<PcScreen> old) { try { Directory.CreateDirectory(Path.GetDirectoryName(Pending)!); File.WriteAllText(Pending, JsonSerializer.Serialize(old)); } catch (Exception e) { Log.W("display undo: " + e.Message); } }
    public static void Keep() { try { File.Delete(Pending); } catch { } }
    /// <summary>At start-up: a change that was never confirmed is undone.</summary>
    public static void UndoLeftover()
    {
        try { if (!File.Exists(Pending)) return; var old = JsonSerializer.Deserialize<List<PcScreen>>(File.ReadAllText(Pending)); Keep(); var now = All().Select(s => s.Device).ToHashSet(); if (old != null && old.Count > 0 && old.All(s => now.Contains(s.Device))) Apply(old); }
        catch (Exception e) { Log.W("display undo: " + e.Message); }
    }
}
