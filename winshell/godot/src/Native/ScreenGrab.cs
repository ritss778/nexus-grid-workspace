// Pictures of the screen (Windows GDI, works without a graphics card): screen sharing in calls and the snipping tool.
using System;
using System.Runtime.InteropServices;
using Godot;

namespace Nexus.Shell.Native;

public sealed unsafe class ScreenGrab : IDisposable
{
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int m);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int sw, int sh, uint rop);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER bi, uint use, out IntPtr bits, IntPtr sec, uint off);
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO c);
    [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr h, out ICONINFO i);
    [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr dc, int x, int y, IntPtr icon, int w, int h, uint step, IntPtr brush, uint flags);
    [StructLayout(LayoutKind.Sequential)] struct BITMAPINFOHEADER { public int size, w, h; public short planes, bits; public int comp, img, xp, yp, used, imp; }
    [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int size, flags; public IntPtr cursor; public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct ICONINFO { public bool icon; public int hx, hy; public IntPtr mask, color; }

    readonly Rect2I _a; readonly int _w, _h; readonly bool _cursor; readonly IntPtr _dc, _mem, _bmp, _old, _bits; readonly byte[] _px; int _n;
    /// <summary>The largest even size with the same shape whose long side is at most <paramref name="max"/>.</summary>
    public static (int w, int h) Fit(int w, int h, int max) { if (w < 2 || h < 2) return (1280, 720); double k = Math.Min(1, max / (double)Math.Max(w, h)); return ((int)Math.Round(w * k) & ~1, (int)Math.Round(h * k) & ~1); }
    /// <summary><paramref name="area"/> in real screen pixels; the picture is scaled to w x h.</summary>
    public ScreenGrab(Rect2I area, int w, int h, bool cursor)
    {
        _a = area; _w = w; _h = h; _cursor = cursor; _px = new byte[w * h * 4]; if (!Env.Windows) return; _dc = GetDC(IntPtr.Zero); _mem = CreateCompatibleDC(_dc);
        var bi = new BITMAPINFOHEADER { size = 40, w = w, h = -h, planes = 1, bits = 32 }; _bmp = CreateDIBSection(_dc, ref bi, 0, out _bits, IntPtr.Zero, 0); _old = SelectObject(_mem, _bmp); SetStretchBltMode(_mem, 4);
    }
    /// <summary>One picture as B, G, R, A bytes, or null when Windows does not allow it (locked screen).</summary>
    public byte[]? Take()
    {
        if (!Env.Windows) { _n++; for (int y = 0; y < _h; y++) for (int x = 0; x < _w; x++) { int o = (y * _w + x) * 4; bool win = x > _w / 6 && x < _w * 5 / 6 && y > _h / 6 && y < _h * 5 / 6; _px[o] = (byte)(win ? 245 : 120); _px[o + 1] = (byte)(win ? 240 : 60); _px[o + 2] = (byte)(win ? (x + _n * 8) % 200 : 20); _px[o + 3] = 255; } return _px; }
        const uint copy = 0x00CC0020 | 0x40000000; bool ok = _a.Size.X == _w && _a.Size.Y == _h ? BitBlt(_mem, 0, 0, _w, _h, _dc, _a.Position.X, _a.Position.Y, copy) : StretchBlt(_mem, 0, 0, _w, _h, _dc, _a.Position.X, _a.Position.Y, _a.Size.X, _a.Size.Y, copy); if (!ok) return null; if (_cursor) Pointer();
        Marshal.Copy(_bits, _px, 0, _px.Length); fixed (byte* p = _px) for (int i = 3; i < _px.Length; i += 4) p[i] = 255; return _px;
    }
    void Pointer()
    {
        var c = new CURSORINFO { size = Marshal.SizeOf<CURSORINFO>() }; if (!GetCursorInfo(ref c) || c.flags != 1 || !GetIconInfo(c.cursor, out var i)) return; if (i.mask != IntPtr.Zero) DeleteObject(i.mask); if (i.color != IntPtr.Zero) DeleteObject(i.color);
        double k = (double)_w / _a.Size.X; DrawIconEx(_mem, (int)((c.x - _a.Position.X) * k) - i.hx, (int)((c.y - _a.Position.Y) * k) - i.hy, c.cursor, 0, 0, 0, IntPtr.Zero, 3);
    }
    public void Dispose() { if (!Env.Windows) return; SelectObject(_mem, _old); DeleteObject(_bmp); DeleteDC(_mem); ReleaseDC(IntPtr.Zero, _dc); }
}
