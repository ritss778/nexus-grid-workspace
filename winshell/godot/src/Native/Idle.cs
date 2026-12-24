// The drawing budget. The shell draws on the graphics chip and only when something changed. Everything that moves by itself
// (KILO, moving wallpapers) steps on one shared beat, so the screen is drawn once for all of them: 30 times a second at most,
// fewer when the chip is busy or the PC runs on battery, and never while the screen is locked, hidden by a program, or nobody is
// there. A PC without a graphics chip draws with the processor: there the wallpaper stands still and KILO only moves now and then.
using System;
using System.Runtime.InteropServices;
using Godot;
using Nexus.Shell.Shell;

namespace Nexus.Shell.Native;

public static partial class Idle
{
    /// <summary>No graphics card (a virtual PC, a remote session): the processor draws, so moving things move in fewer steps.</summary>
    public static readonly bool Soft = RenderingServer.GetVideoAdapterType() is RenderingDevice.DeviceType.Cpu or RenderingDevice.DeviceType.Other || RenderingServer.GetVideoAdapterName() is var n && (n.Contains("Basic Render") || n.Contains("llvmpipe") || n.Contains("SwiftShader") || n.Contains("Microsoft Basic"));
    /// <summary>Locked, or nobody here: nothing on the desktop needs to move.</summary>
    public static bool Still { get; private set; }
    /// <summary>True in the frames where self-moving things take their next step; <see cref="Step"/> is the time since the last one.</summary>
    public static bool Beat { get; private set; }
    public static double Step { get; private set; }
    /// <summary>0 = full quality, 1 = KILO in plain resolution, 2 = half the steps as well, 3 = wallpapers stand still.</summary>
    public static int Level { get; private set; }
    static double _t = 9, _beat, _gpu, _span; static int _n; static bool _set; static ulong _touch;
    static double Rate => Soft ? 12 : Level >= 2 || Battery ? 15 : 30;
    public static bool Battery;
    /// <summary>Somebody moves the mouse or types: animations may use the display's full refresh rate.</summary>
    public static void Touched() => _touch = Time.GetTicksMsec();

    public static void Tick(double delta)
    {
        if (!_set) { _set = true; Start(); }
        Beat = false; _beat += delta; if (!Still && !ShellView.Covered && _beat >= 1 / Rate - 0.004) { Beat = true; Step = Math.Min(_beat, 0.2); _beat = 0; }
        Measure(delta); if ((_t += delta) < 0.5) return; _t = 0; bool was = Still; int sc = DisplayServer.GetPrimaryScreen(); float k = ShellView.I?.GetWindow().ContentScaleFactor ?? 1; var p = DisplayServer.ScreenGetPosition(sc); var s = DisplayServer.ScreenGetSize(sc); int top = (int)(56 * k), low = (int)(90 * k);
        ShellView.Covered = Programs.Hides(new Rect2I(p.X + (int)(Shell.Dock.InsetLeft * k), p.Y + top, s.X - (int)((Shell.Dock.InsetLeft + Shell.Dock.InsetRight) * k), s.Y - top - low)); Still = Env.Windows && (Locked() || Away() > (Soft ? 45 : 300)); Battery = OnBattery();
        bool busy = Time.GetTicksMsec() - _touch < 1500; int want = Still ? 50000 : Soft ? 16000 : busy ? 2000 : 8000; if (OS.LowProcessorUsageModeSleepUsec != want) OS.LowProcessorUsageModeSleepUsec = want;
        float hz = DisplayServer.ScreenGetRefreshRate(sc); int cap = Still ? 10 : busy ? (int)Math.Clamp(hz <= 0 ? 60 : hz, 30, 165) : 60; if (Engine.MaxFps != cap) Engine.MaxFps = cap; if (was != Still) Data.Log.I(Still ? "resting" : "awake"); if (was && !Still) Programs.Reach();
    }
    /// <summary>Keeps self-moving things under a tenth of the graphics chip's time, whatever chip it is.</summary>
    static void Measure(double delta)
    {
        if (Soft || Still) return; var vp = ShellView.I?.GetViewport().GetViewportRid(); if (vp is not { } id) return; if (Beat) { _n++; _gpu += RenderingServer.ViewportGetMeasuredRenderTimeGpu(id) + Extra; } _span += delta; if (_span < 6 || _n < 20) return;
        double ms = _gpu / _n, share = ms * Rate / 1000; _n = 0; _gpu = 0; _span = 0; int was = Level; if (share > 0.10 && Level < 3) Level++; else if (share < 0.025 && Level > 0) Level--; if (was != Level) Data.Log.I($"drawing takes {ms:0.0} ms on the graphics chip: level {Level}");
    }
    /// <summary>Time KILO's own picture took (it is drawn beside the desktop).</summary>
    public static double Extra;
    static void Start()
    {
        var vp = ShellView.I?.GetViewport().GetViewportRid(); if (vp is { } id) RenderingServer.ViewportSetMeasureRenderTime(id, !Soft);
        Data.Log.I($"drawing: {RenderingServer.GetCurrentRenderingDriverName()}, {RenderingServer.GetVideoAdapterName()}{(Soft ? " (no graphics chip)" : "")}"); Gpu.Polite();
    }

#if WINDOWS
    struct LastInput { public uint Size, Time; }
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetLastInputInfo(ref LastInput i);
    [LibraryImport("user32.dll")] private static partial IntPtr OpenInputDesktop(uint flags, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint access);
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool CloseDesktop(IntPtr d);
    struct PowerState { public byte Ac, Flag, Percent, Saver; public int Life, Full; }
    [LibraryImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool GetSystemPowerStatus(out PowerState s);
    static bool OnBattery() => GetSystemPowerStatus(out var s) && s.Ac == 0;
    static double Away() { var i = new LastInput { Size = 8 }; return GetLastInputInfo(ref i) ? unchecked((uint)System.Environment.TickCount - i.Time) / 1000.0 : 0; }
    /// <summary>While the lock or sign-in screen is up the input desktop belongs to Windows and cannot be opened from here.</summary>
    static bool Locked() { var d = OpenInputDesktop(0, false, 0x0001); if (d == IntPtr.Zero) return true; CloseDesktop(d); return false; }
#else
    static double Away() => 0;
    static bool OnBattery() => false;
    static bool Locked() => false;
#endif
}
