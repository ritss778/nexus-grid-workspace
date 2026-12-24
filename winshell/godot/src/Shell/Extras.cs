// Small things Explorer does on a normal PC and nobody does without it: the volume and Caps Lock display, warnings about the
// battery and the network, and the month that opens from the clock.
using System;
using System.Globalization;
using System.Threading.Tasks;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

/// <summary>A small display for a second and a half after a volume key or Caps Lock. Never takes the focus.</summary>
public partial class Osd : PanelContainer
{
    static Osd? _i; Pop? _pop; double _t; HBoxContainer _row = null!; static Palette P => Tokens.P;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern short GetKeyState(int vk);
    public static void Key(string what) => _ = Go(what);
    static async Task Go(string what)
    {
        if (ShellView.I == null || StartUp.Showing) return; string icon, text; float level = -1;
        if (what == "volume") { await Task.Delay(60); await Sys.Refresh(); if (Sys.Volume < 0) return; icon = Sys.VolumeIcon; level = Sys.Muted ? 0 : Sys.Volume / 100f; text = Sys.Muted ? "Muted" : $"{Sys.Volume}%"; }
        else { bool on = Env.Windows && (GetKeyState(0x14) & 1) != 0; icon = on ? "lucide:arrow-big-up-dash" : "lucide:arrow-big-up"; text = on ? "Caps Lock is on" : "Caps Lock is off"; }
        Callable.From(() => Put(icon, text, level)).CallDeferred();
    }
    static void Put(string icon, string text, float level)
    {
        if (ShellView.I is not { } sv) return; if (_i == null || !IsInstanceValid(_i)) { _i = new Osd(); _i.AddThemeStyleboxOverride("panel", K.Box(P.Card, 16, P.Line, 1, 18, 12)); _i.AddChild(_i._row = K.H(12)); var size = new Vector2(268, 50); _i._pop = new Pop(_i, size, true, (sv.Size.X - size.X) / 2, Dock.Reserve + 26); }
        _i._t = 0; foreach (var c in _i._row.GetChildren()) { _i._row.RemoveChild(c); c.QueueFree(); } _i._row.AddChild(Icons.Rect(icon, 20, P.Text).Center());
        if (level >= 0) { var bar = new GSlider(0, 100, level * 100) { MouseFilter = MouseFilterEnum.Ignore, FocusMode = FocusModeEnum.None }; _i._row.AddChild(bar.Grow().Center()); }
        var t = K.Text(text, 13, P.Text, 600); if (level >= 0) { t.CustomMinimumSize = new Vector2(48, 0); t.HorizontalAlignment = HorizontalAlignment.Right; } _i._row.AddChild(t.Center());
    }
    public override void _Process(double d) { if ((_t += d) < 1.5 || _pop == null) return; var p = _pop; _pop = null; _i = null; p.Close(); }
}

/// <summary>Tells the person once when the battery runs low or the network goes and comes back.</summary>
public static class Watchman
{
    static int _warned = 100, _off; static bool _lost, _was;
    public static void Look()
    {
        if (StartUp.Showing || Overlay.I == null) return;
        if (Sys.Battery is var (pct, charging)) { if (charging || pct > 25) _warned = 100; else { int step = pct <= 5 ? 5 : pct <= 10 ? 10 : pct <= 20 ? 20 : 100; if (step < _warned) { _warned = step; Overlay.I.Toast($"Battery at {pct}%. Connect the charger.", true); } } }
        if (Env.Preview || Sys.Links.Count == 0) return; bool on = Sys.Link != null; if (on) { _off = 0; if (_lost) { _lost = false; Overlay.I.Toast("Connected to the network again"); } _was = true; } else if (_was && !_lost && ++_off >= 2) { _lost = true; Overlay.I.Toast("No network connection", true); }        // two looks in a row: a change of Wi-Fi is not a failure
    }
}

/// <summary>The month under the clock: week numbers, today, other months, and a way to the calendar page.</summary>
public partial class MonthSheet : PanelContainer
{
    static Palette P => Tokens.P; DateTime _m = new(DateTime.Today.Year, DateTime.Today.Month, 1); VBoxContainer _v = null!; Action _close = () => { }; const float Cell = 38;
    public static void Open(Control from)
    {
        var o = Overlay.I; if (o.IsOpen("month")) { o.CloseTop(); return; } Overlay.Layer? l = null; var g = from.GetGlobalRect(); var s = new MonthSheet(); s.AddThemeStyleboxOverride("panel", Overlay.SheetBox(18, 16)); s._close = () => l?.Close(); const float w = 8 * Cell + 34; l = o.Show("month", s, new Rect2(Mathf.Clamp(g.End.X - w, 8, o.Size.X - w - 8), 64, w, 0), g.GetCenter(), false);
    }
    public override void _Ready() { AddChild(_v = K.V(8)); Fill(); }
    public override void _GuiInput(InputEvent e) { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.WheelUp or MouseButton.WheelDown } b) { Go(b.ButtonIndex == MouseButton.WheelUp ? -1 : 1); AcceptEvent(); } }
    void Go(int by) { _m = _m.AddMonths(by); Fill(); }
    void Fill()
    {
        foreach (var c in _v.GetChildren()) { _v.RemoveChild(c); c.QueueFree(); } var en = CultureInfo.InvariantCulture; var now = DateTime.Today;
        var day = K.V(0); day.AddChild(K.Text(now.ToString("dddd", en), 12.5f, P.Muted, 600)); day.AddChild(K.Text(now.ToString("d MMMM yyyy", en), 17, P.Text, 700)); _v.AddChild(day);
        var h = K.H(2); h.AddChild(K.Text(_m.ToString("MMMM yyyy", en), 13.5f, P.Text, 650).Grow().Center()); if (_m.Year != now.Year || _m.Month != now.Month) h.AddChild(U.Small("Today", () => { _m = new(now.Year, now.Month, 1); Fill(); })); h.AddChild(U.Icon("lucide:chevron-left", "Month before", () => Go(-1), 30)); h.AddChild(U.Icon("lucide:chevron-right", "Next month", () => Go(1), 30)); _v.AddChild(h);
        var g = new GridContainer { Columns = 8, MouseFilter = MouseFilterEnum.Ignore }; g.AddThemeConstantOverride("h_separation", 0); g.AddThemeConstantOverride("v_separation", 0); _v.AddChild(g);
        Control Box(string s, Color c, int weight, StyleBox? back = null) { var t = K.Text(s, 12.5f, c, weight); t.HorizontalAlignment = HorizontalAlignment.Center; t.VerticalAlignment = VerticalAlignment.Center; var p = K.Panel(back ?? K.Empty(), t); p.CustomMinimumSize = new Vector2(Cell, 32); p.MouseFilter = MouseFilterEnum.Ignore; return p; }
        foreach (var s in new[] { "Wk", "Mo", "Tu", "We", "Th", "Fr", "Sa", "Su" }) g.AddChild(Box(s, P.Muted, 600)); var d = _m.AddDays(-(((int)_m.DayOfWeek + 6) % 7));
        for (int i = 0; i < 42; i++, d = d.AddDays(1)) { if (i % 7 == 0) g.AddChild(Box(ISOWeek.GetWeekOfYear(d).ToString(), P.Muted, 400)); bool today = d == now; g.AddChild(Box(d.Day.ToString(), today ? P.OnAccent : d.Month == _m.Month ? P.Text : Tokens.With(P.Muted, 0.55f), today ? 700 : 500, today ? K.Box(P.Accent, 10) : null)); }
        _v.AddChild(U.Btn("Open the calendar", () => { _close(); ShellView.I?.Navigate("/calendar"); }, "lucide:calendar"));
    }
}
