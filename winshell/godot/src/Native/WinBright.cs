// Screen brightness and night light. A laptop panel goes through KILO-Shell Agent (WMI); monitors on a cable through DDC/CI, the
// monitor's own control channel. Night light warms the colours with the graphics card's gamma table, on every display.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Common;

namespace Nexus.Shell.Native;

public static class WinBright
{
    delegate bool MonProc(IntPtr mon, IntPtr dc, IntPtr rect, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonProc cb, IntPtr data);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PHYS { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string name; }
    [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m, out uint n);
    [DllImport("dxva2.dll")] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m, uint n, [Out] PHYS[] a);
    [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint n, PHYS[] a);
    [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint cur, out uint max);
    [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint v);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateDC(string? drv, string dev, string? port, IntPtr dm);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool SetDeviceGammaRamp(IntPtr dc, ushort[] ramp);

    static void Each(Action<IntPtr> run)
    {
        var mons = new List<IntPtr>(); MonProc p = (m, _, _, _) => { mons.Add(m); return true; }; EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, p, IntPtr.Zero); GC.KeepAlive(p);
        foreach (var m in mons)
        {
            if (!GetNumberOfPhysicalMonitorsFromHMONITOR(m, out var n) || n == 0) continue; var a = new PHYS[n]; if (!GetPhysicalMonitorsFromHMONITOR(m, n, a)) continue;
            try { foreach (var x in a) run(x.h); } finally { DestroyPhysicalMonitors(n, a); }
        }
    }
    /// <summary>0–100, or -1 when no screen lets Windows change its brightness. Slow (the monitor answers over the cable): call off the main thread.</summary>
    public static int Read()
    {
        if (!Env.Windows) return -1; int best = -1;
        try { Each(h => { if (GetMonitorBrightness(h, out var lo, out var cur, out var hi) && hi > lo) best = Math.Max(best, (int)Math.Round((cur - lo) * 100.0 / (hi - lo))); }); } catch (Exception e) { Data.Log.W("brightness: " + e.Message); }
        return best;
    }
    /// <summary>Returns "" or why it could not be changed.</summary>
    public static async Task<string> Write(int pct)
    {
        pct = Math.Clamp(pct, 5, 100); if (!Env.Windows) return ""; if (Agent.Hw.Str("brightness", "user") != "user") return "Brightness is set by IT."; bool any = false;
        await Task.Run(() => { try { Each(h => { if (GetMonitorBrightness(h, out var lo, out _, out var hi) && hi > lo) any |= SetMonitorBrightness(h, lo + (uint)Math.Round((hi - lo) * pct / 100.0)); }); } catch { } });
        var r = await Agent.Call(new JsonObject { ["op"] = "brightness", ["value"] = pct }); if (r != null && r.Bool("ok")) any = true;
        return any ? "" : r.Str("error", "This screen's brightness can't be changed from Windows.");
    }

    // ---- night light ----
    public static int Warmth { get; private set; }        // 0 = off … 100 = warmest
    public static bool SetWarmth(int w)
    {
        Warmth = Math.Clamp(w, 0, 100); if (!Env.Windows) return true; bool ok = true;
        // red stays, green and blue fall towards about 2700 K at 100
        double g = 1 - 0.32 * Warmth / 100, b = 1 - 0.62 * Warmth / 100; var ramp = new ushort[768];
        for (int i = 0; i < 256; i++) { ramp[i] = (ushort)(i * 257); ramp[256 + i] = (ushort)(i * 257 * g); ramp[512 + i] = (ushort)(i * 257 * b); }
        foreach (var s in Displays.All()) { var dc = CreateDC("DISPLAY", s.Device, null, IntPtr.Zero); if (dc == IntPtr.Zero) continue; ok &= SetDeviceGammaRamp(dc, ramp); DeleteDC(dc); }
        return ok;
    }
}
