// All displays of the PC. The desktop itself lives on the main display; every other display gets the same wallpaper with a
// clock, so nothing is left black. Displays that are plugged in, removed, moved or changed are picked up within a second.
using System;
using System.Collections.Generic;
using System.Linq;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Screens : Node
{
    readonly ShellView _shell; readonly List<SideScreen> _side = new(); string _state = ""; double _t = 1;
    static Screens? _i; public Screens(ShellView shell) { _shell = shell; _i = this; }
    /// <summary>Measures the displays again, after the text size changed.</summary>
    public static void Again() { if (IsInstanceValid(_i)) { _i!._state = ""; _i._t = 1; } }

    /// <summary>Fills one display with a window, at that display's own scale.</summary>
    public static void Fit(Window w, int screen)
    {
        w.Mode = Window.ModeEnum.Windowed; w.Borderless = true;
        w.Position = DisplayServer.ScreenGetPosition(screen); w.Size = DisplayServer.ScreenGetSize(screen);
        var s = Mathf.Clamp(DisplayServer.ScreenGetDpi(screen) / 96f, 1f, 4f); if (Env.Preview) s = 1; s *= Look.Size;
        if (w.ContentScaleFactor != s) w.ContentScaleFactor = s;
    }
    static string State() => DisplayServer.GetPrimaryScreen() + ";" + string.Join(";", Enumerable.Range(0, DisplayServer.GetScreenCount()).Select(i => $"{DisplayServer.ScreenGetPosition(i)}{DisplayServer.ScreenGetSize(i)}{DisplayServer.ScreenGetDpi(i)}"));

    public override void _Process(double delta)
    {
        _t += delta; if (_t < 1) return; _t = 0;
        if (!Env.Windows && !Env.Args.ContainsKey("screens")) return;
        var now = State(); if (now == _state) return; _state = now;
        int main = DisplayServer.GetPrimaryScreen(), n = DisplayServer.GetScreenCount(); Log.I($"displays: {n}, main {main}, {State()}");
        var win = GetWindow(); var before = win.ContentScaleFactor; Fit(win, main);
        if (before != win.ContentScaleFactor) { Icons.Scale = win.ContentScaleFactor; _shell.Rescale(); }
        _shell.Refit(); foreach (var s in _side) s.QueueFree(); _side.Clear();
        for (int i = 0; i < n; i++)
        {
            if (i == main || !Env.Preview && DisplayServer.ScreenGetPosition(i) == DisplayServer.ScreenGetPosition(main)) continue;      // duplicated displays share a position
            var s = new SideScreen(i); AddChild(s); _side.Add(s);
        }
    }
    public void Refresh() { foreach (var s in _side) s.Refresh(); }
}

public partial class SideScreen : Window
{
    readonly int _screen; WallView _wall = null!; Label _time = null!, _date = null!; ColorRect _bg = null!; double _t = 1;
    public SideScreen(int screen) { _screen = screen; Title = "KILO-Shell display"; Borderless = true; Unresizable = true; Transient = false; }
    public override void _Ready()
    {
        Screens.Fit(this, _screen); Nexus.Shell.Native.DesktopWindow.Prepare(this);
        _bg = new ColorRect { MouseFilter = Control.MouseFilterEnum.Ignore }; _bg.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(_bg);
        _wall = new WallView { Main = false }; AddChild(_wall);
        var v = K.V(0); v.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.BottomLeft); v.GrowVertical = Control.GrowDirection.Begin; v.OffsetLeft = 48; v.OffsetBottom = -44; AddChild(v);
        _time = K.Text("", 64, Colors.White, 650); _date = K.Text("", 18, new Color(1, 1, 1, 0.86f), 500);
        foreach (var l in new[] { _time, _date }) { l.LabelSettings.ShadowColor = new Color(0, 0, 0, 0.45f); l.LabelSettings.ShadowSize = 8; l.LabelSettings.ShadowOffset = new Vector2(0, 2); v.AddChild(l); }
        Look.Changed += Refresh; TreeExiting += () => Look.Changed -= Refresh; Refresh();
    }
    public void Refresh() { _bg.Color = Tokens.P.Bg; _wall.Set(Look.Wallpaper, Look.Wallpaper is "living" or "aurora" or "waves" or "network" or "stars"); _wall.SetDim(Look.Dim); }
    public override void _Process(double d) { _t += d; if (_t < 1) return; _t = 0; var n = DateTime.Now; _time.Text = n.ToString("HH:mm"); _date.Text = n.ToString("dddd, d MMMM"); }
}
