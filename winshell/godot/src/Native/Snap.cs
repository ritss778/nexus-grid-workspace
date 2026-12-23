// What the snipping tool needs from Windows: pictures of the screen, the windows on it, the clipboard, reading text in a picture.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Godot;

namespace Nexus.Shell.Native;

public sealed record SnapWin(Rect2I At, string Title);
public sealed record Word(string Text, Rect2 At, int Line);

public static class Snap
{
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int n);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint a);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, int data, UIntPtr extra);
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr h);
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint f, IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string n);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint f, UIntPtr n);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

    /// <summary>All displays together, in real pixels.</summary>
    public static Rect2I All => Env.Windows ? new(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79)) : new(Vector2I.Zero, (Vector2I)Shell.ShellView.I!.GetViewportRect().Size);
    public static Rect2I Display(Vector2I at) { for (int i = 0; i < DisplayServer.GetScreenCount(); i++) { var r = new Rect2I(DisplayServer.ScreenGetPosition(i), DisplayServer.ScreenGetSize(i)); if (r.HasPoint(at)) return Env.Windows ? r : All; } return All; }
    public static Vector2I Mouse { get { if (Env.Windows && GetCursorPos(out var p)) return new(p.X, p.Y); return DisplayServer.MouseGetPosition(); } }

    /// <summary>A still picture of a part of the screen. Null while Windows does not allow it (locked).</summary>
    public static Image? Shoot(Rect2I a, bool pointer = false)
    {
        a = a.Intersection(All); if (a.Size.X < 1 || a.Size.Y < 1) return null; if (!Env.Windows) { var i = Shell.ShellView.I!.GetViewport().GetTexture().GetImage(); i.Convert(Image.Format.Rgba8); return i.GetRegion(a); }
        try { using var g = new ScreenGrab(a, a.Size.X, a.Size.Y, pointer); var b = g.Take(); if (b == null) return null; Swap(b); return Image.CreateFromData(a.Size.X, a.Size.Y, false, Image.Format.Rgba8, b); } catch (Exception e) { Data.Log.W("screen picture: " + e.Message); return null; }
    }
    static void Swap(byte[] b) { var s = MemoryMarshal.Cast<byte, uint>(b.AsSpan()); for (int i = 0; i < s.Length; i++) { uint v = s[i]; s[i] = v & 0xFF00FF00 | (v & 0xFF) << 16 | v >> 16 & 0xFF; } }

    /// <summary>The programs' windows from front to back, without their invisible shadow edge.</summary>
    public static List<SnapWin> Wins()
    {
        if (!Env.Windows) return new() { new(new(300, 150, 620, 400), "Window") }; var l = new List<SnapWin>();
        foreach (var w in Programs.Windows()) if (!w.Minimized && DwmGetWindowAttribute(w.Handle, 9, out var r, 16) == 0 && r.R > r.L && r.B > r.T) l.Add(new(new Rect2I(r.L, r.T, r.R - r.L, r.B - r.T).Intersection(All), w.Title)); return l;
    }
    public static Rect2I? Active() { if (!Env.Windows) return Wins()[0].At; var h = Programs.GetForegroundWindow(); if (h == IntPtr.Zero || !Programs.Windows().Any(w => w.Handle == h) || DwmGetWindowAttribute(h, 9, out var r, 16) != 0) return null; return new Rect2I(r.L, r.T, r.R - r.L, r.B - r.T).Intersection(All); }

    /// <summary>The window is seen by people but never in a picture or recording of the screen.</summary>
    public static void Unseen(Window w) { if (Env.Windows) SetWindowDisplayAffinity(DesktopWindow.Handle(w), 0x11); }
    /// <summary>The title bar of a normal window in the shell's own colours.</summary>
    public static void Frame(Window w) { if (!Env.Windows) return; var h = DesktopWindow.Handle(w); int dark = Tokens.P.Dark ? 1 : 0; DwmSetWindowAttribute(h, 20, ref dark, 4); int c = Bgr(Tokens.P.Bg), t = Bgr(Tokens.P.Text); DwmSetWindowAttribute(h, 35, ref c, 4); DwmSetWindowAttribute(h, 36, ref t, 4); }
    static int Bgr(Color c) => c.R8 | c.G8 << 8 | c.B8 << 16;
    public static void Wheel(Vector2I at, int notches) { if (!Env.Windows) return; SetCursorPos(at.X, at.Y); mouse_event(0x0800, 0, 0, -120 * notches, UIntPtr.Zero); }
    public static void MoveMouse(Vector2I at) { if (Env.Windows) SetCursorPos(at.X, at.Y); }

    /// <summary>Copies the picture: as PNG for programs that read it, and as a plain bitmap for all others.</summary>
    public static bool Copy(Image img)
    {
        if (!Env.Windows) return true; var i = (Image)img.Duplicate(); i.Convert(Image.Format.Rgba8); int w = i.GetWidth(), h = i.GetHeight(); var px = i.GetData(); var png = i.SavePngToBuffer(); int row = (w * 3 + 3) & ~3; var dib = new byte[40 + row * h];
        BitConverter.TryWriteBytes(dib.AsSpan(0), 40); BitConverter.TryWriteBytes(dib.AsSpan(4), w); BitConverter.TryWriteBytes(dib.AsSpan(8), h); dib[12] = 1; dib[14] = 24; BitConverter.TryWriteBytes(dib.AsSpan(20), row * h);
        for (int y = 0; y < h; y++) for (int x = 0, s = y * w * 4, d = 40 + (h - 1 - y) * row; x < w; x++, s += 4, d += 3) { dib[d] = px[s + 2]; dib[d + 1] = px[s + 1]; dib[d + 2] = px[s]; }
        for (int t = 0; !OpenClipboard(IntPtr.Zero); t++) { if (t > 8) { Data.Log.W("clipboard is in use"); return false; } System.Threading.Thread.Sleep(15); }        // another program may hold it for a moment
        try { EmptyClipboard(); return Give(RegisterClipboardFormat("PNG"), png) & Give(8, dib); } finally { CloseClipboard(); }
    }
    static bool Give(uint f, byte[] b) { var h = GlobalAlloc(2, (UIntPtr)b.Length); if (h == IntPtr.Zero) return false; var p = GlobalLock(h); Marshal.Copy(b, 0, p, b.Length); GlobalUnlock(h); if (SetClipboardData(f, h) != IntPtr.Zero) return true; GlobalFree(h); return false; }

    public static string Folder(bool video = false)
    {
        var d = System.Environment.GetFolderPath(video ? System.Environment.SpecialFolder.MyVideos : System.Environment.SpecialFolder.MyPictures); if (d == "") d = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), video ? "Videos" : "Pictures"); d = System.IO.Path.Combine(d, video ? "Screen Recordings" : "Screenshots"); System.IO.Directory.CreateDirectory(d); return d;
    }
    public static string Fresh(bool video = false) { var b = System.IO.Path.Combine(Folder(video), (video ? "Screen Recording " : "Screenshot ") + DateTime.Now.ToString("yyyy-MM-dd HHmmss")); var e = video ? ".mp4" : ".png"; var f = b + e; for (int i = 2; System.IO.File.Exists(f); i++) f = $"{b} ({i}){e}"; return f; }

    /// <summary>The words in a picture, read by Windows itself on this PC; nothing is sent anywhere.</summary>
    public static async Task<(List<Word> words, string error)> Read(Image img)
    {
#if WINDOWS
        try
        {
            var i = (Image)img.Duplicate(); i.Convert(Image.Format.Rgba8); double k = 1; int max = (int)Windows.Media.Ocr.OcrEngine.MaxImageDimension, side = Math.Max(i.GetWidth(), i.GetHeight()); if (side > max) k = max / (double)side; else if (side < 1400) k = 2; if (k != 1) i.Resize((int)(i.GetWidth() * k), (int)(i.GetHeight() * k), Image.Interpolation.Cubic);
            var e = Windows.Media.Ocr.OcrEngine.TryCreateFromUserProfileLanguages() ?? Windows.Media.Ocr.OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US")); if (e == null) return (new(), "Windows has no text recognition for your language on this PC."); var px = i.GetData(); Swap(px);
            using var bmp = Windows.Graphics.Imaging.SoftwareBitmap.CreateCopyFromBuffer(System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions.AsBuffer(px), Windows.Graphics.Imaging.BitmapPixelFormat.Bgra8, i.GetWidth(), i.GetHeight(), Windows.Graphics.Imaging.BitmapAlphaMode.Ignore); var r = await e.RecognizeAsync(bmp);
            var l = new List<Word>(); int n = 0; foreach (var line in r.Lines) { foreach (var w in line.Words) l.Add(new(w.Text, new Rect2((float)(w.BoundingRect.X / k), (float)(w.BoundingRect.Y / k), (float)(w.BoundingRect.Width / k), (float)(w.BoundingRect.Height / k)), n)); n++; } return (l, "");
        }
        catch (Exception e) { Data.Log.W("text recognition: " + e.Message); return (new(), "The text could not be read."); }
#else
        await Task.CompletedTask; return (new() { new("Good", new(60, 40, 60, 24), 0), new("morning,", new(126, 40, 90, 24), 0), new("test@example.com", new(60, 80, 190, 22), 1) }, "");
#endif
    }

    // ---- a page longer than the screen ----
    /// <summary>How far the content moved up between two pictures of the same area, and the rows at the top and bottom that stay put. 0 = nothing moved or no match.
    /// Every row is compared in eight columns, so a floating button, a sticky side box or a scroll bar spoils only its own column.</summary>
    public static (int move, int top, int bottom) Moved(Image a, Image b)
    {
        int w = a.GetWidth(), h = a.GetHeight(); if (b.GetWidth() != w || b.GetHeight() != h || h < 40) return (0, 0, 0); var (ha, ia) = Rows(a); var (hb, _) = Rows(b);
        bool Same(int y) { for (int c = 0; c < Cols; c++) if (ha[y * Cols + c] != hb[y * Cols + c]) return false; return true; }
        int top = 0, bot = 0; while (top < h && Same(top)) top++; if (top == h) return (0, h, 0); while (bot < h - top && Same(h - 1 - bot)) bot++;
        if (top > h * 0.4) top = 0; if (bot > h * 0.4) bot = 0; int best = 0; double score = 0; for (int d = 1; d < h - top - bot - 12; d++) { int hit = 0, all = 0; for (int y = top; y + d < h - bot; y++) for (int c = 0; c < Cols; c++) { int i = (y + d) * Cols + c; if (!ia[i]) continue; all++; if (ha[i] == hb[y * Cols + c]) hit++; } if (all < 24) continue; double s = hit / (double)all; if (s > score + 0.001) { score = s; best = d; } if (s > 0.995) break; }
        return score >= 0.5 ? (best, top, bot) : (0, top, bot);
    }
    const int Cols = 8;
    /// <summary>One number per row and column, and whether there is any detail in it.</summary>
    static (ulong[] sum, bool[] detail) Rows(Image i)
    {
        int w = i.GetWidth(), h = i.GetHeight(); var p = i.GetData(); var s = new ulong[h * Cols]; var det = new bool[h * Cols];
        for (int y = 0; y < h; y++) for (int c = 0; c < Cols; c++) { int x0 = w * c / Cols, x1 = w * (c + 1) / Cols; ulong v = 14695981039346656037; int o = (y * w + x0) * 4; byte r0 = p[o], g0 = p[o + 1], b0 = p[o + 2]; bool d = false; for (int x = x0; x < x1; x++, o += 4) { v = (v ^ (uint)(p[o] >> 2 << 12 | p[o + 1] >> 2 << 6 | p[o + 2] >> 2)) * 1099511628211; d |= Math.Abs(p[o] - r0) + Math.Abs(p[o + 1] - g0) + Math.Abs(p[o + 2] - b0) > 24; } s[y * Cols + c] = v; det[y * Cols + c] = d; } return (s, det);
    }
    /// <summary>Joins pictures taken while scrolling down. Stops at the first pair that does not fit together.</summary>
    public static Image Join(List<Image> l)
    {
        if (l.Count == 1) return l[0]; int w = l[0].GetWidth(), h = l[0].GetHeight(); var steps = new List<(Image i, int move, int bot)>(); for (int k = 1; k < l.Count; k++) { var (m, _, bo) = Moved(l[k - 1], l[k]); if (m == 0) break; steps.Add((l[k], m, bo)); } if (steps.Count == 0) return l[0];
        int foot = steps.Min(s => s.bot), all = Math.Min(16000, h + steps.Sum(s => s.move)); var o = Image.CreateEmpty(w, all, false, Image.Format.Rgba8); o.BlitRect(l[0], new Rect2I(0, 0, w, h - foot), Vector2I.Zero); int y = h - foot;
        foreach (var (i, m, _) in steps) { o.BlitRect(i, new Rect2I(0, h - foot - m, w, m), new Vector2I(0, y)); y += m; } if (foot > 0) o.BlitRect(steps[^1].i, new Rect2I(0, h - foot, w, foot), new Vector2I(0, y)); return o;
    }
}
