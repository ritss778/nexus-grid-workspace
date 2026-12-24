// Small windows of the desktop that stay visible over programs: a new message, somebody calling, the call itself.
// On Windows each is its own borderless window on top; the Linux preview puts it inside the desktop.
using System;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public sealed partial class Pop
{
    readonly Control _c; readonly PopWindow? _w; Vector2 _size; public bool Open { get; private set; } = true; readonly Margins _edge;
    readonly record struct Margins(float Right, float Bottom);
    /// <summary>Shows <paramref name="c"/> at the bottom right, above the dock. <paramref name="quiet"/>: it does not take the keyboard until it is clicked.</summary>
    public Pop(Control c, Vector2 size, bool quiet, float right = -1, float bottom = -1)
    {
        _c = c; _size = size; _edge = new(right < 0 ? 18 + Dock.InsetRight : right, bottom < 0 ? Dock.Reserve + 14 : bottom); var sv = ShellView.I!;
        if (Env.Windows) { _w = new PopWindow(c, quiet); sv.GetTree().Root.AddChild(_w); } else { c.ZIndex = 120; sv.AddChild(c); }
        Place(size); c.PivotOffset = size; c.Scale = new(0.97f, 0.97f); c.Modulate = new Color(1, 1, 1, 0); var t = c.CreateTween().SetParallel().SetEase(Tween.EaseType.Out).SetTrans(Tween.TransitionType.Cubic); t.TweenProperty(c, "scale", Vector2.One, 0.22); t.TweenProperty(c, "modulate:a", 1f, 0.18);
    }
    static float Scale => ShellView.I!.GetTree().Root.ContentScaleFactor;
    public Vector2 Room => ShellView.I!.Size;
    /// <summary>Moves it to its corner with a new size; <paramref name="full"/> fills the desktop except a margin.</summary>
    public void Place(Vector2 size, bool full = false)
    {
        _size = size; var room = Room; if (full) _size = new(room.X - 36 - Dock.InsetLeft - Dock.InsetRight, room.Y - Dock.Reserve - 30); var at = full ? new Vector2(18 + Dock.InsetLeft, 18) : new Vector2(room.X - _size.X - _edge.Right, room.Y - _size.Y - _edge.Bottom);
        if (_w == null) { _c.Position = at; _c.Size = _size; return; }
        int sc = DisplayServer.GetPrimaryScreen(); var o = DisplayServer.ScreenGetPosition(sc); _w.ContentScaleFactor = Scale; _w.Size = (Vector2I)(_size * Scale); _w.Position = o + (Vector2I)(at * Scale); if (!_w.Visible) _w.Appear();
    }
    /// <summary>Fills one whole display (a call in full screen).</summary>
    public void Screen() { if (_w == null) { _c.Position = Vector2.Zero; _c.Size = Room; return; } int sc = DisplayServer.WindowGetCurrentScreen(_w.GetWindowId()); _w.Position = DisplayServer.ScreenGetPosition(sc); _w.Size = DisplayServer.ScreenGetSize(sc); }
    public void Drag() { if (_w != null) _w.StartDrag(); }
    public void Focus() => _w?.GrabFocus();
    public void Close()
    {
        if (!Open) return; Open = false; var t = _c.CreateTween(); t.TweenProperty(_c, "modulate:a", 0f, 0.14); t.TweenCallback(Callable.From(() => { if (_w != null) _w.QueueFree(); else _c.QueueFree(); }));
    }

    sealed partial class PopWindow : Window
    {
        readonly bool _quiet;
        public PopWindow(Control c, bool quiet) { _quiet = quiet; Title = "KILO-Shell"; Borderless = true; Unresizable = true; Transparent = true; TransparentBg = true; AlwaysOnTop = true; Unfocusable = quiet; Transient = false; Visible = false; c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(c); MouseEntered += () => { if (Unfocusable) { Unfocusable = false; DesktopWindow.Tool(this, true); } }; }
        public void Appear() { Show(); DesktopWindow.Tool(this, !_quiet); }
    }
}
