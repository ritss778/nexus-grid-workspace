// Programs on this PC: windows that are open (for the dock and the window switcher), bringing them forward, starting the apps the
// IT policy allows, and the pictures Windows has for programs and files.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Common;

namespace Nexus.Shell.Native;

public sealed record AppWindow(IntPtr Handle, string Title, int Pid, string Process, string Path, bool Minimized);

public static class Programs
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, ref RECT r, uint c);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);

    static readonly HashSet<string> Hidden = new(StringComparer.OrdinalIgnoreCase) { "NexusShell", "TextInputHost", "SearchHost", "ShellExperienceHost", "StartMenuExperienceHost", "LockApp" };
    static readonly ConcurrentDictionary<uint, (string name, string path)> Procs = new();

    /// <summary>The windows a taskbar would show, front to back.</summary>
    public static List<AppWindow> Windows()
    {
        var list = new List<AppWindow>(); if (!Env.Windows) return list; int me = Environment.ProcessId;
        EnumProc cb = (h, _) =>
        {
            if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || ((long)GetLong(h, -20) & 0x80) != 0) return true;
            if (DwmGetWindowAttribute(h, 14, out int cloaked, 4) == 0 && cloaked != 0) return true;
            int n = GetWindowTextLength(h); if (n == 0) return true; var sb = new StringBuilder(n + 1); GetWindowText(h, sb, sb.Capacity);
            GetWindowThreadProcessId(h, out var pid); if (pid == me) return true;
            if (Environment.TickCount64 - _procsAt > 60_000) { Procs.Clear(); _procsAt = Environment.TickCount64; }          // Windows gives numbers of closed programs to new ones
            if (!Procs.TryGetValue(pid, out var p)) { try { using var pr = Process.GetProcessById((int)pid); p.name = pr.ProcessName; try { p.path = pr.MainModule?.FileName ?? ""; } catch { p.path = ""; } } catch { p = ("", ""); } if (Procs.Count > 500) Procs.Clear(); Procs[pid] = p; }
            if (Hidden.Contains(p.name)) return true;
            // without Explorer, Windows leaves a small title bar at the bottom left for a minimised program: out of sight, the dock shows it
            if (IsIconic(h) && GetWindowRect(h, out var q) && q.L > -30000) SetWindowPos(h, IntPtr.Zero, -32000, -32000, 0, 0, 0x4015);
            list.Add(new AppWindow(h, sb.ToString(), (int)pid, p.name, p.path, IsIconic(h))); return true;
        };
        EnumWindows(cb, IntPtr.Zero); GC.KeepAlive(cb); return list;
    }
    /// <summary>True when another program's window is in front of the desktop (then panels open in a window of their own on top).</summary>
    public static bool Covered() { if (!Env.Windows) return false; return Windows().Any(w => !w.Minimized); }
    /// <summary>True when one program's window hides the whole area (a maximised or full-screen program).</summary>
    public static bool Hides(Godot.Rect2I a) { if (!Env.Windows) return false; return Windows().Any(w => !w.Minimized && GetWindowRect(w.Handle, out var r) && r.L <= a.Position.X + 4 && r.T <= a.Position.Y + 4 && r.R >= a.End.X - 4 && r.B >= a.End.Y - 4); }
    /// <summary>A full-screen program (video, presentation, remote desktop) hides the dock.</summary>
    public static bool FullScreen(Godot.Rect2I screen) { if (!Env.Windows) return false; var h = GetForegroundWindow(); if (h == IntPtr.Zero || !GetWindowRect(h, out var r)) return false; GetWindowThreadProcessId(h, out var pid); return pid != Environment.ProcessId && r.L <= screen.Position.X && r.T <= screen.Position.Y && r.R >= screen.End.X && r.B >= screen.End.Y && Windows().Any(w => w.Handle == h); }

    /// <summary>Without Explorer Windows' foreground lock refuses a plain SetForegroundWindow; joining the input queue of the
    /// current foreground thread and a lone Alt tap (never seen by the person) is the documented way past it.</summary>
    public static void Front(IntPtr h)
    {
        if (!Env.Windows || h == IntPtr.Zero) return; if (IsIconic(h)) ShowWindow(h, 9);
        var fg = GetForegroundWindow(); uint other = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out _), me = GetCurrentThreadId(); bool joined = other != 0 && other != me && AttachThreadInput(me, other, true);
        try { if (!SetForegroundWindow(h)) { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); SetForegroundWindow(h); } BringWindowToTop(h); } finally { if (joined) AttachThreadInput(me, other, false); }
    }
    /// <summary>After unlocking, Windows leaves the keyboard with nobody (or with the closed lock screen): the desktop takes it, unless a program has it.</summary>
    public static void Reach()
    {
        if (!Env.Windows) return; var h = GetForegroundWindow(); string who = "";
        if (h != IntPtr.Zero) { GetWindowThreadProcessId(h, out var pid); try { using var p = System.Diagnostics.Process.GetProcessById((int)pid); who = p.ProcessName; } catch { } if (who is not ("LockApp" or "LogonUI" or "ShellExperienceHost" or "SearchHost" or "TextInputHost")) return; }
        Front((IntPtr)Godot.DisplayServer.WindowGetNativeHandle(Godot.DisplayServer.HandleType.WindowHandle)); Data.Log.I($"keyboard back on the desktop (was with {(who == "" ? "nobody" : who)})");
    }
    public static void Toggle(AppWindow w) { if (GetForegroundWindow() == w.Handle && !IsIconic(w.Handle)) ShowWindow(w.Handle, 6); else Front(w.Handle); }
    public static void Close(AppWindow w) => PostMessage(w.Handle, 0x0010, IntPtr.Zero, IntPtr.Zero);        // WM_CLOSE: the program may still ask to save
    /// <summary>Win+D: everything down, so the desktop is in view.</summary>
    public static void MinimizeAll() { var l = Windows().Where(w => !w.Minimized).ToList(); if (l.Count == 0) return; _down = l; foreach (var w in l) ShowWindow(w.Handle, 7); }
    static List<AppWindow> _down = new();
    /// <summary>Win+D pressed again: the programs come back as they were.</summary>
    public static void ToggleDesktop() { if (Covered()) { MinimizeAll(); return; } foreach (var w in Enumerable.Reverse(_down)) ShowWindow(w.Handle, 4); if (_down.Count > 0) Front(_down[0].Handle); _down = new(); }
    /// <summary>Maximised programs keep clear of the top bar and the dock.</summary>
    public static void WorkArea(Godot.Rect2I r)
    {
        if (!Env.Windows) return; if (_area.R == 0) SystemParametersInfo(0x0030, 0, ref _area, 0); var a = new RECT { L = r.Position.X, T = r.Position.Y, R = r.End.X, B = r.End.Y }; SystemParametersInfo(0x002F, 0, ref a, 0x02); var o = _area; _area = a;
        if (o.R == 0 || o.Equals(a)) return;
        // without Explorer nobody tells programs that are maximised already: move their edges by what changed (their invisible border stays as it is)
        foreach (var w in Windows()) if (!w.Minimized && ((long)GetLong(w.Handle, -16) & 0x01000000) != 0 && GetWindowRect(w.Handle, out var q) && Math.Abs(q.L - o.L) < 24 && Math.Abs(q.T - o.T) < 24 && Math.Abs(q.R - o.R) < 24 && Math.Abs(q.B - o.B) < 24)
                SetWindowPos(w.Handle, IntPtr.Zero, q.L + a.L - o.L, q.T + a.T - o.T, q.R - q.L + a.R - o.R - a.L + o.L, q.B - q.T + a.B - o.B - a.T + o.T, 0x4014);
    }
    static RECT _area;
    // ---- apps of the IT policy ----
    public static string ExePath(JsonObject app) => app.Str("kind") == "exe" ? Environment.ExpandEnvironmentVariables(app.Str("target")) : "";
    /// <summary>Starts a dock app. Returns "" or why it did not start.</summary>
    public static string Start(JsonObject app, Action<string> page)
    {
        var target = app.Str("target"); var name = app.Str("name");
        try
        {
            switch (app.Str("kind"))
            {
                case "shell": page(target switch { "files" => "/explorer", "settings" => "/pc/settings", "snip" => "snip", _ => "/" }); return "";
                case "url": if (!Uri.TryCreate(target, UriKind.Absolute, out var u) || u.Scheme != "https") return $"{name} has no valid address. Ask IT."; if (u.Host == "home.example.com") page(u.PathAndQuery); else Launch.External(target); return "";
                case "rdp": Rdp(app.Str("id"), target); return "";
                case "exe":
                    var path = ExePath(app); if (!Env.Windows) return ""; if (!File.Exists(path)) return $"{name} isn't installed on this PC. Ask IT.";
                    Process.Start(new ProcessStartInfo(path, app.Str("args")) { UseShellExecute = true, WorkingDirectory = System.IO.Path.GetDirectoryName(path) }); return "";
            }
            return $"{name} can't be opened here.";
        }
        catch (Exception e) { Data.Log.W($"start {name}: {e.Message}"); return $"{name} didn't start: {e.Message}"; }
    }
    static void Rdp(string id, string host)
    {
        if (!Env.Windows || !System.Text.RegularExpressions.Regex.IsMatch(host, @"^[A-Za-z0-9.\-]+(:\d{1,5})?$")) return;
        var dir = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NEXUS-GRID", "Shell", "rdp"); Directory.CreateDirectory(dir); var safe = new string(id.Where(c => char.IsLetterOrDigit(c) || c == '-').ToArray()); var file = System.IO.Path.Combine(dir, (safe == "" ? "erp" : safe) + ".rdp");
        File.WriteAllLines(file, new[] { "full address:s:" + host, "prompt for credentials:i:1", "screen mode id:i:2", "use multimon:i:0", "authentication level:i:2", "redirectclipboard:i:1", "redirectprinters:i:1", "drivestoredirect:s:", "audiomode:i:0", "autoreconnection enabled:i:1" });
        var p = new ProcessStartInfo(System.IO.Path.Combine(Environment.SystemDirectory, "mstsc.exe")) { UseShellExecute = false }; p.ArgumentList.Add(file); Process.Start(p);
    }
    /// <summary>Opens a file with its usual program. Programs and scripts are refused: people start those only from the dock.</summary>
    public static string OpenFile(string path)
    {
        var x = System.IO.Path.GetExtension(path).ToLowerInvariant(); if (Unsafe.Contains(x) && !Agent.Exempt) return "Programs and scripts can't be started from here. Ask IT to add the program to your dock.";
        if (!Env.Windows) return ""; try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); return ""; } catch (Exception e) { return e is System.ComponentModel.Win32Exception { NativeErrorCode: 1155 } ? "No program on this PC opens this kind of file." : e.Message; }
    }
    static readonly HashSet<string> Unsafe = new() { ".exe", ".msi", ".bat", ".cmd", ".com", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta", ".scr", ".pif", ".reg", ".lnk", ".url", ".msc", ".cpl", ".jar", ".inf", ".appref-ms", ".application", ".settingcontent-ms", ".library-ms", ".search-ms", ".diagcab", ".chm", ".iso", ".img", ".vhd", ".vhdx" };

    // ---- pictures (program icons, file thumbnails) on one STA thread, as Windows' picture handlers want ----
    [ComImport, Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE s, int flags, out IntPtr bmp); }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int w, h; }
    [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int type, w, h, stride; public short planes, bpp; public IntPtr bits; }
    [StructLayout(LayoutKind.Sequential)] struct BIH { public int size, w, h; public short planes, bpp; public int comp, img, xp, yp, used, imp; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void SHCreateItemFromParsingName(string path, IntPtr ctx, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory o);
    [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int n, out BITMAP b);
    [DllImport("gdi32.dll")] static extern int GetDIBits(IntPtr dc, IntPtr bmp, uint start, uint lines, byte[] bits, ref BIH bi, uint usage);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    static readonly BlockingCollection<Action> Jobs = new(); static Thread? _worker; static long _procsAt;

    /// <summary>The picture Windows shows for a program or file, as an engine image; null when it has none.</summary>
    public static Task<Godot.Image?> Picture(string path, int px, bool thumbnail)
    {
        if (!Env.Windows) return Task.FromResult<Godot.Image?>(null); var t = new TaskCompletionSource<Godot.Image?>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (Jobs) if (_worker == null) { _worker = new Thread(() => { foreach (var j in Jobs.GetConsumingEnumerable()) try { j(); } catch { } }) { IsBackground = true, Name = "pictures" }; _worker.SetApartmentState(ApartmentState.STA); _worker.Start(); }
        Jobs.Add(() => { Godot.Image? r = null; try { r = Grab(path, px, thumbnail); if (r != null && !thumbnail) r = Tight(r); } catch { } t.TrySetResult(r); }); return t.Task;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFileW(string n, uint access, uint share, IntPtr sa, uint mode, uint flags, IntPtr t);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool DeviceIoControl(Microsoft.Win32.SafeHandles.SafeFileHandle h, uint code, IntPtr i, int ni, byte[] o, int no, out int n, IntPtr ov);
    static readonly ConcurrentDictionary<string, string> Reals = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Store apps are started through a stand-in without content (…\WindowsApps\ms-teams.exe): the program behind it, or the path itself.</summary>
    public static string Real(string exe)
    {
        if (!Env.Windows || !exe.Contains("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase)) return exe; if (Reals.TryGetValue(exe, out var r)) return r; try
        {
            using var h = CreateFileW(exe, 0, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero); var b = new byte[16384]; if (h.IsInvalid || !DeviceIoControl(h, 0x900A8, IntPtr.Zero, 0, b, b.Length, out int n, IntPtr.Zero) || BitConverter.ToUInt32(b, 0) != 0x8000001B) return exe;
            r = System.Text.Encoding.Unicode.GetString(b, 12, n - 12).Split('\0').FirstOrDefault(x => x.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)); return r == null ? exe : Reals[exe] = r;
        }
        catch { return exe; }
    }
    /// <summary>The largest logo in a store app's own folder.</summary>
    static Godot.Image? StoreLogo(string exe)
    {
        var dir = Path.GetDirectoryName(exe); while (dir != null && !File.Exists(Path.Combine(dir, "AppxManifest.xml"))) dir = Path.GetDirectoryName(dir); if (dir == null) return null; var m = System.Xml.Linq.XDocument.Load(Path.Combine(dir, "AppxManifest.xml")); var name = Path.GetFileName(exe);
        var app = m.Descendants().FirstOrDefault(e => e.Name.LocalName == "Application" && ((string?)e.Attribute("Executable") ?? "").EndsWith(name, StringComparison.OrdinalIgnoreCase)); var logo = app?.Descendants().Select(e => (string?)e.Attribute("Square44x44Logo")).FirstOrDefault(x => x != null); if (logo == null) return null;
        var full = Path.Combine(dir, logo); var stem = Path.GetFileNameWithoutExtension(full); foreach (var end in new[] { ".targetsize-256_altform-unplated", ".altform-unplated_targetsize-256", ".targetsize-256", ".scale-400", ".scale-200", "" }) { var f = Path.Combine(Path.GetDirectoryName(full)!, stem + end + ".png"); if (File.Exists(f)) { var i = new Godot.Image(); return i.LoadPngFromBuffer(File.ReadAllBytes(f)) == Godot.Error.Ok ? i : null; } } return null;
    }
    /// <summary>A program that only has small icons: Windows puts the 32 or 48 pixel picture into the middle of a large, thinly framed one. Only the picture is wanted.</summary>
    static Godot.Image Tight(Godot.Image i)
    {
        int n = i.GetWidth(); if (n < 128 || i.GetHeight() != n) return i; var u = i.GetRegion(new Godot.Rect2I(6, 6, n - 12, n - 12)).GetUsedRect(); int m = Math.Max(u.Size.X, u.Size.Y); if (m == 0 || m > n / 3) return i;
        var c = u.Position + u.Size / 2 + new Godot.Vector2I(6, 6); int h = m / 2 + 1; return i.GetRegion(new Godot.Rect2I(Math.Max(0, c.X - h), Math.Max(0, c.Y - h), 2 * h, 2 * h));
    }
    static Godot.Image? Grab(string path, int px, bool thumbnail)
    {
        if (!thumbnail && path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && Real(path) is var real && real.Contains("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase)) { try { if (StoreLogo(real) is { } logo) return logo; } catch (Exception e) { Data.Log.W("store icon: " + e.Message); } }
        var iid = typeof(IShellItemImageFactory).GUID; SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out var f); if (f.GetImage(new SIZE { w = px, h = px }, thumbnail ? 0x8 | 0x1 : 0x4 | 0x1, out var bmp) != 0) return null;
        try
        {
            GetObject(bmp, Marshal.SizeOf<BITMAP>(), out var b); if (b.w <= 0 || b.h == 0) return null; int w = b.w, h = Math.Abs(b.h); var raw = new byte[w * h * 4]; var bi = new BIH { size = 40, w = w, h = -h, planes = 1, bpp = 32 }; var dc = GetDC(IntPtr.Zero); GetDIBits(dc, bmp, 0, (uint)h, raw, ref bi, 0); ReleaseDC(IntPtr.Zero, dc);
            bool alpha = false; for (int i = 3; i < raw.Length; i += 4) if (raw[i] != 0) { alpha = true; break; }
            for (int i = 0; i < raw.Length; i += 4) { int a = alpha ? raw[i + 3] : 255; byte Un(byte c) => a == 0 ? (byte)0 : (byte)Math.Min(255, c * 255 / a); var (bl, gr, re) = (Un(raw[i]), Un(raw[i + 1]), Un(raw[i + 2])); raw[i] = re; raw[i + 1] = gr; raw[i + 2] = bl; raw[i + 3] = (byte)a; }
            return Godot.Image.CreateFromData(w, h, false, Godot.Image.Format.Rgba8, raw);
        }
        finally { DeleteObject(bmp); }
    }
}
