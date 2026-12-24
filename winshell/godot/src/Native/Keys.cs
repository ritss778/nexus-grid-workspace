// The keyboard of a kiosk desktop. The Windows key opens the launcher and the few Win+ combinations of App/Shortcuts.cs keep
// their usual meaning; combinations that would open parts of Windows that are switched off here (Win+R, Win+X menu ...) do
// nothing. Everything else passes untouched to the program in front: Alt+Tab, Win+L, Win+P, Win+arrows,
// Ctrl+Alt+Del. PrtScn and Win+Shift+S open the shell's snipping tool.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Nexus.Shell.Native;

public static class Keys
{
    delegate IntPtr Proc(int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Proc fn, IntPtr mod, uint tid);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string? name);
    [StructLayout(LayoutKind.Sequential)] struct KBD { public uint vk, scan, flags, time; public UIntPtr extra; }
    static readonly UIntPtr Mine = new(0x474C4F52); static readonly Proc Fn = Hook; static IntPtr _hook;
    /// <summary>Runs on the main thread, inside the key event: only queue work here.</summary>
    public static Action<string>? Pressed;
    /// <summary>False while IT has unlocked the PC (emergency exit) and for IT admins: then Windows keeps every key but the emergency one.</summary>
    public static bool Locked = true;
    static bool _win, _alone;

    // what the hook answers itself: name → what it does; the rest of the Win combinations go on to Windows
    static readonly Dictionary<uint, string> Answer = new() { [0x45] = "Win+E", [0x44] = "Win+D", [0x53] = "Win+S", [0x51] = "Win+Q", [0x49] = "Win+I", [0x41] = "Win+A", [0x4E] = "Win+N", [0x58] = "Win+X" };
    static readonly HashSet<uint> Off = new() { 0x52, 0x57, 0x42, 0x54 };        // Win+R (Run), Win+W (widgets), Win+B and Win+T (taskbar): their targets do not exist here

    public static void Install() { if (Env.Windows && _hook == IntPtr.Zero) { _hook = SetWindowsHookEx(13, Fn, GetModuleHandle(null), 0); if (_hook == IntPtr.Zero) Data.Log.W("keyboard hook not installed: " + Marshal.GetLastWin32Error()); } }
    public static void Remove() { if (_hook != IntPtr.Zero) { UnhookWindowsHookEx(_hook); _hook = IntPtr.Zero; } }
    static bool _snip;
    /// <summary>Keys that Windows keeps, but shows nothing for without Explorer: the shell shows the new volume or Caps Lock.</summary>
    static string? Shown(uint vk) => vk is 0xAD or 0xAE or 0xAF ? "volume" : vk == 0x14 ? "caps" : null;
    /// <summary>The snipping overlay is up: Esc closes it, whichever window has the focus.</summary>
    public static volatile bool Modal;
    static string? Snip(uint vk)
    {
        if (vk is not (0x2C or 0x53 or 0x52 or 0x54)) return null; bool win = Down(0x5B) || Down(0x5C), shift = Down(0x10), alt = Down(0x12), ctrl = Down(0x11);
        if (vk == 0x2C) return ctrl || shift ? null : win ? "Win+PrintScreen" : alt ? "Alt+PrintScreen" : "PrintScreen"; return !win || !shift || ctrl || alt ? null : vk == 0x53 ? "Win+Shift+S" : vk == 0x52 ? "Win+Shift+R" : "Win+Shift+T";
    }
    static bool Down(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;
    static IntPtr Hook(int code, IntPtr w, IntPtr l)
    {
        if (code < 0) return CallNextHookEx(_hook, code, w, l);
        var k = Marshal.PtrToStructure<KBD>(l); if (k.extra == Mine) return CallNextHookEx(_hook, code, w, l); bool down = w == 0x100 || w == 0x104;
        // left Ctrl + left Alt + Shift + E: right Alt (AltGr) types letters on many keyboards and must stay free
        if (down && k.vk == 0x45 && Down(0xA2) && Down(0xA4) && !Down(0xA5) && Down(0x10)) { Pressed?.Invoke("emergency"); return 1; }
        if (Modal && k.vk == 0x1B) { if (down) Pressed?.Invoke("Esc"); return 1; }
        if (Snip(k.vk) is { } snip) { if (down && !_snip) Pressed?.Invoke(snip); _snip = down; _alone = false; return 1; }
        if (Shown(k.vk) is { } show) { if (!down) Pressed?.Invoke(show); return CallNextHookEx(_hook, code, w, l); }
        if (!Locked) { _win = false; return CallNextHookEx(_hook, code, w, l); }
        if (k.vk is 0x5B or 0x5C)
        {
            if (down) { if (!_win) _alone = true; _win = true; }
            else { _win = false; if (_alone) { _alone = false; keybd_event(0xE8, 0, 0, Mine); keybd_event(0xE8, 0, 2, Mine); Pressed?.Invoke("Win"); } }        // an unused key in between tells Windows this was not a lone Windows key
            return CallNextHookEx(_hook, code, w, l);
        }
        if (_win && down)
        {
            _alone = false; bool more = Down(0x10) || Down(0x11) || Down(0x12);
            if (!more && Answer.TryGetValue(k.vk, out var name)) { Pressed?.Invoke(name); return 1; }
            if (!more && Off.Contains(k.vk)) return 1;
            if (!more && k.vk is >= 0x31 and <= 0x39) { Pressed?.Invoke("app:" + (k.vk - 0x30)); return 1; }        // Win+1 to Win+9: the apps of the dock, as on the taskbar
        }
        if (_win && !down && (Answer.ContainsKey(k.vk) || Off.Contains(k.vk) || k.vk is >= 0x31 and <= 0x39) && !Down(0x10) && !Down(0x11)) return 1;
        return CallNextHookEx(_hook, code, w, l);
    }
}
