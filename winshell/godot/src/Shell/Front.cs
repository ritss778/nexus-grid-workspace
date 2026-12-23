// The desktop lies behind all programs. When a panel opens while a program is in front (from the dock, a Windows-key shortcut or
// the emergency keys), the whole layer of panels moves into this clear full-screen window on top, and back when it closes.
using System;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Front : Window
{
    static Front? _i; Node _home = null!;
    public Front() { Title = "NEXUS-GRID panels"; Borderless = true; Unresizable = true; Transparent = true; TransparentBg = true; AlwaysOnTop = true; Transient = false; Visible = false; }
    public static bool Active => _i is { Visible: true };

    /// <summary>Called before the first panel (or message) opens. <paramref name="passive"/>: only a message, clicks go to the program below.</summary>
    public static void Raise(Overlay o, bool passive)
    {
        if (!Env.Windows || Active && !passive == !_i!.MousePassthrough || !Active && !Programs.Covered()) return;
        if (_i == null) { _i = new Front(); o.GetTree().Root.AddChild(_i); _i.FocusExited += () => { if (Active && !_i.MousePassthrough) o.CloseAll(); }; }
        var main = o.GetTree().Root; int sc = DisplayServer.GetPrimaryScreen(); _i.MousePassthrough = passive; _i.Unfocusable = passive;
        if (o.GetParent() != _i) { _i._home = o.GetParent(); _i.ContentScaleFactor = main.ContentScaleFactor; _i.Position = DisplayServer.ScreenGetPosition(sc); _i.Size = DisplayServer.ScreenGetSize(sc); o.Reparent(_i, false); o.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); }
        if (!_i.Visible) _i.Show(); DesktopWindow.Tool(_i, !passive); if (!passive) { Programs.Front(DesktopWindow.Handle(_i)); _i.GrabFocus(); }
    }
    /// <summary>The last panel has closed: back to the desktop window.</summary>
    public static void Lower(Overlay o)
    {
        if (_i == null || o.GetParent() != _i) return; _i.Hide(); o.Reparent(_i._home, false); o.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); ShellView.I?.OverlayBack();
    }
}
