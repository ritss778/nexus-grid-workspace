// The desktop windows stay behind all programs, out of Alt+Tab, without a frame, and never take the focus away by themselves.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Godot;

namespace Nexus.Shell.Native;

public static class DesktopWindow
{
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int n);
    delegate IntPtr Proc(IntPtr h, uint msg, IntPtr w, IntPtr l, UIntPtr id, UIntPtr data);
    [DllImport("comctl32.dll")] static extern bool SetWindowSubclass(IntPtr h, Proc p, UIntPtr id, UIntPtr data);
    [DllImport("comctl32.dll")] static extern IntPtr DefSubclassProc(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct WINDOWPOS { public IntPtr hwnd, after; public int x, y, cx, cy; public uint flags; }
    static readonly Proc Bottom = Pin; static readonly HashSet<IntPtr> Done = new();
    static readonly IntPtr HWND_BOTTOM = new(1);

    public static IntPtr Handle(Window w) => (IntPtr)DisplayServer.WindowGetNativeHandle(DisplayServer.HandleType.WindowHandle, w.GetWindowId());
    public static void Prepare(Window w)
    {
        if (!Env.Windows) return; var h = Handle(w); if (h == IntPtr.Zero || !Done.Add(h)) return;
        w.TreeExiting += () => Done.Remove(h);
        SetLong(h, -20, (IntPtr)(((long)GetLong(h, -20) | 0x80L) & ~0x40000L));             // tool window: not in Alt+Tab
        int none = unchecked((int)0xFFFFFFFE), square = 1; DwmSetWindowAttribute(h, 34, ref none, 4); DwmSetWindowAttribute(h, 33, ref square, 4);
        SetWindowSubclass(h, Bottom, (UIntPtr)1, UIntPtr.Zero);
        SetWindowPos(h, HWND_BOTTOM, 0, 0, 0, 0, 0x13 | 0x20);
    }
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    /// <summary>A window of the shell that lies over programs (dock, panels): not in Alt+Tab, no frame, no Windows 11 border.</summary>
    public static void Tool(Window w, bool focus)
    {
        if (!Env.Windows) return; var h = Handle(w); if (h == IntPtr.Zero) return;
        SetLong(h, -20, (IntPtr)(((long)GetLong(h, -20) | 0x80L | (focus ? 0 : 0x08000000L)) & ~0x40000L)); int none = unchecked((int)0xFFFFFFFE), square = 1; DwmSetWindowAttribute(h, 34, ref none, 4); DwmSetWindowAttribute(h, 33, ref square, 4);
        SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13 | 0x20);
    }
    static IntPtr Pin(IntPtr h, uint msg, IntPtr w, IntPtr l, UIntPtr id, UIntPtr data)
    {
        if (msg == 0x0046) { var p = Marshal.PtrToStructure<WINDOWPOS>(l); if ((p.flags & 4) == 0) { p.after = HWND_BOTTOM; Marshal.StructureToPtr(p, l, false); } }
        return DefSubclassProc(h, msg, w, l);
    }
}
