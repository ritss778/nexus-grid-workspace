// Displays: arrange them by dragging, choose the main one, set resolution, refresh rate, rotation and scale, and how a second
// display is used. Changes wait for Apply; after that Windows' own rule holds: confirm within 15 seconds or everything goes back.
using System;
using System.Collections.Generic;
using System.Linq;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/pc/displays")]
public partial class DisplaysPage : Page
{
    List<PcScreen> _old = new(), _new = new(); string _sel = ""; VBoxContainer _body = null!;
    public override void Build()
    {
        AddChild(Parts.PageHeader("Displays", "Resolution, refresh rate, size and position of the screens on this PC", "lucide:monitor", () => Go?.Invoke("/"),
            new Control[] { Parts.Btn("Identify", "lucide:scan-eye", Identify), Parts.Btn("Detect", "lucide:refresh-cw", Reload) }, () => Go?.Invoke("/")));
        Gap(20); _body = K.V(16); AddChild(_body); Reload();
    }
    void Reload() { _old = Displays.All(); _new = _old.Select(s => s.Copy()).ToList(); if (!_new.Any(s => s.Device == _sel)) _sel = _new.FirstOrDefault(s => s.Primary)?.Device ?? ""; Fill(); }
    static string Key(PcScreen s) => $"{s.Device}|{s.Primary}|{s.X}|{s.Y}|{s.W}|{s.H}|{s.Hz}|{s.Turn}|{s.Scale}";
    bool Dirty => !_old.Select(Key).SequenceEqual(_new.Select(Key));

    void Fill()
    {
        foreach (var c in _body.GetChildren()) { _body.RemoveChild(c); c.QueueFree(); }
        if (_new.Count == 0) { _body.AddChild(K.Panel(Parts.GlassBox(12, 20, 20), K.Text("Windows did not report any display.", 14, P.Muted))); return; }
        var map = new ScreenMap(_new, _sel) { Pick = d => { _sel = d; Fill(); }, Moved = Fill };
        var a = K.V(12); a.AddChild(map); int plugged = Displays.Connected();
        if (plugged > 1 || _new.Count > 1)
        {
            var row = K.H(12); row.AddChild(K.Text("Use the second display to", 13, P.Muted).Center());
            row.AddChild(Parts.Seg(new List<(string, string, string?)> { ("extend", "Extend", "lucide:columns-2"), ("clone", "Duplicate", "lucide:copy"), ("internal", "This display only", "lucide:monitor"), ("external", "Second only", "lucide:monitor-off") }, Displays.CurrentTopology(), Topology)); a.AddChild(row);
        }
        _body.AddChild(K.Panel(Parts.GlassBox(12, 16, 16), a));

        var s = _new.First(x => x.Device == _sel); int num = _new.IndexOf(s) + 1; bool side = s.Turn % 2 == 1; int w0 = side ? s.H : s.W, h0 = side ? s.W : s.H;
        var sizes = s.Modes.Select(m => (m.W, m.H)).Distinct().ToList(); if (!sizes.Contains((w0, h0))) sizes.Insert(0, (w0, h0)); var best = s.Best;
        var rates = s.Modes.Where(m => m.W == w0 && m.H == h0).Select(m => m.Hz).Distinct().OrderByDescending(x => x).ToList(); if (!rates.Contains(s.Hz)) rates.Insert(0, s.Hz);
        var rows = new List<Control>
        {
            Parts.SetRow("lucide:star", "Main display", s.Primary ? "The NEXUS-GRID desktop, dock and new windows are here" : "Moves the NEXUS-GRID desktop and dock to this display", s.Primary ? Parts.Badge("Main", "ok") : Parts.Btn("Make main", null, () => { foreach (var x in _new) x.Primary = x == s; Fill(); })),
            Parts.SetRow("lucide:scaling", "Resolution", best != null && (w0, h0) != (best.W, best.H) ? $"Sharpest at {best.W} × {best.H}" : "Sharpest setting for this display", Parts.Select(sizes.Select(m => ($"{m.Item1}x{m.Item2}", $"{m.Item1} × {m.Item2}" + (best != null && m == (best.W, best.H) ? "  (recommended)" : ""))).ToList(), $"{w0}x{h0}", v => { var p = v.Split('x').Select(int.Parse).ToArray(); (s.W, s.H) = side ? (p[1], p[0]) : (p[0], p[1]); var hz = s.Modes.Where(m => m.W == p[0] && m.H == p[1]).Select(m => m.Hz).ToList(); if (hz.Count > 0 && !hz.Contains(s.Hz)) s.Hz = hz.OrderBy(x => Math.Abs(x - s.Hz)).First(); Snap(s); Fill(); }, 250)),
            Parts.SetRow("lucide:gauge", "Refresh rate", s.Hz < rates[0] ? $"This display can run at {rates[0]} Hz for smoother motion" : "Smoothest setting at this resolution", Parts.Select(rates.Select(r => (r.ToString(), $"{r} Hz")).ToList(), s.Hz.ToString(), v => { s.Hz = int.Parse(v); Fill(); }, 250)),
        };
        if (s.Scales.Length > 1) rows.Add(Parts.SetRow("lucide:a-large-small", "Size of text and apps", s.Scale == s.BestScale ? "Recommended size" : $"{s.BestScale}% is recommended", Parts.Select(s.Scales.Select(x => (x.ToString(), $"{x}%" + (x == s.BestScale ? "  (recommended)" : ""))).ToList(), s.Scale.ToString(), v => { s.Scale = int.Parse(v); Fill(); }, 250)));
        rows.Add(Parts.SetRow("lucide:rotate-cw", "Rotation", "For a screen that is turned on its side", Parts.Select(new List<(string, string)> { ("0", "Landscape"), ("1", "Portrait"), ("2", "Landscape (flipped)"), ("3", "Portrait (flipped)") }, s.Turn.ToString(), v => { int t = int.Parse(v); if (t % 2 != s.Turn % 2) (s.W, s.H) = (s.H, s.W); s.Turn = t; Snap(s); Fill(); }, 250)));
        _body.AddChild(Parts.Group($"{num}. {s.Name}", rows.ToArray()));
        _body.AddChild(Parts.Group("Night light", K.Pad(16, 14, 16, 14, new NightPanel())));
        if (Dirty)
        {
            var bar = K.H(8); bar.AddChild(K.Text("Changes are not applied yet.", 13, P.Muted).Grow()); bar.AddChild(Parts.Btn("Undo", null, Reload)); bar.AddChild(Parts.Btn("Apply", null, Apply, true)); _body.AddChild(K.Panel(Parts.GlassBox(12, 16, 10), bar));
        }
    }
    /// <summary>After a size change the displays must still touch each other without overlapping.</summary>
    void Snap(PcScreen moved) { foreach (var o in _new) if (o != moved) ScreenMap.Settle(_new, o); ScreenMap.Settle(_new, moved); }

    void Topology(string t)
    {
        if (t == Displays.CurrentTopology()) return; var old = Displays.CurrentTopology();
        if (!Displays.Topology(t) && Env.Windows) { Overlay.I.Toast("Windows could not switch the displays", true); return; }
        Ask(() => { if (old != "") Displays.Topology(old); }, () => { });
    }
    void Apply()
    {
        var old = _old.Select(s => s.Copy()).ToList(); Displays.Remember(old);
        var err = Displays.Apply(_new.Select(s => s.Copy()).ToList());
        if (err != "") { Displays.Keep(); Overlay.I.Toast(err, true); return; }
        Ask(() => { Displays.Apply(old.Select(s => s.Copy()).ToList()); Displays.Keep(); }, Displays.Keep);
    }
    void Ask(Action revert, Action keep)
    {
        var v = K.V(12); Overlay.Layer? l = null; bool done = false; int left = 15;
        v.AddChild(K.Text("Keep these display settings?", 18, P.Text, 700)); var t = K.Text("", 14, P.Text2); v.AddChild(t); void Say() => t.Text = $"Going back to the previous settings in {left} seconds."; Say();
        void End(bool ok) { if (done) return; done = true; if (ok) keep(); else revert(); l?.Close(); if (IsInstanceValid(this)) Callable.From(Reload).CallDeferred(); }
        var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.End; r.AddChild(Parts.Btn("Go back", null, () => End(false))); r.AddChild(Parts.Btn("Keep", null, () => End(true), true)); v.AddChild(K.Pad(0, 6, 0, 0, r));
        var tm = new Timer { WaitTime = 1, Autostart = true }; tm.Timeout += () => { left--; Say(); if (left <= 0) End(false); }; v.AddChild(tm);
        l = Overlay.I.Show("displays", K.Panel(Overlay.SheetBox(14, 22), v), new Rect2((Overlay.I.Size - new Vector2(440, 170)) / 2, new Vector2(440, 0)), Overlay.I.Size / 2, true, () => End(false));
    }
    void Identify()
    {
        for (int i = 0; i < _old.Count; i++)
        {
            var s = _old[i]; int sc = -1; for (int k = 0; k < DisplayServer.GetScreenCount(); k++) if (DisplayServer.ScreenGetPosition(k) == new Vector2I(s.X, s.Y)) sc = k; if (sc < 0) continue;
            var w = new Window { Borderless = true, AlwaysOnTop = true, Unfocusable = true, Transparent = true, TransparentBg = true, Size = new Vector2I(180, 180), Position = DisplayServer.ScreenGetPosition(sc) + new Vector2I(40, s.H - 220) };
            var n = K.Text((i + 1).ToString(), 96, P.Text, 700); n.HorizontalAlignment = HorizontalAlignment.Center; var p = K.Panel(Overlay.SheetBox(24), n); p.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); w.AddChild(p); GetTree().Root.AddChild(w); GetTree().CreateTimer(3).Timeout += w.QueueFree;
        }
    }
}

/// <summary>The displays drawn to scale; drag one to where it stands on the desk. They always end up touching, never overlapping.</summary>
public partial class ScreenMap : Control
{
    readonly List<PcScreen> _s; readonly string _sel; public Action<string>? Pick; public Action? Moved; PcScreen? _drag; Vector2 _grab; Vector2 _from; bool _moved; float _k; Vector2 _o; static Palette P => Tokens.P;
    public ScreenMap(List<PcScreen> s, string sel) { _s = s; _sel = sel; CustomMinimumSize = new Vector2(0, 230); MouseFilter = MouseFilterEnum.Stop; Resized += () => { Fit(); QueueRedraw(); }; }
    void Fit() { int x0 = _s.Min(s => s.X), y0 = _s.Min(s => s.Y), x1 = _s.Max(s => s.X + s.W), y1 = _s.Max(s => s.Y + s.H); _k = Math.Min(Math.Min((Size.X - 60) / (x1 - x0), (Size.Y - 30) / (y1 - y0)), 0.085f); _o = (Size - new Vector2(x1 + x0, y1 + y0) * _k) / 2; }
    Rect2 R(PcScreen s) => new(_o + new Vector2(s.X, s.Y) * _k, new Vector2(s.W, s.H) * _k);
    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b)
        {
            if (b.Pressed) { _drag = _s.LastOrDefault(s => R(s).HasPoint(b.Position)); if (_drag != null) { _grab = b.Position; _from = new Vector2(_drag.X, _drag.Y); _moved = false; } }
            else if (_drag != null) { var d = _drag; _drag = null; if (_moved) { Settle(_s, d); Pick?.Invoke(d.Device); } else Pick?.Invoke(d.Device); }
            AcceptEvent();
        }
        else if (e is InputEventMouseMotion m && _drag != null && _s.Count > 1) { var d = (m.Position - _grab); if (d.Length() > 6) _moved = true; if (_moved) { _drag.X = (int)(_from.X + d.X / _k); _drag.Y = (int)(_from.Y + d.Y / _k); QueueRedraw(); } }
        else if (e is InputEventMouseMotion mm) MouseDefaultCursorShape = _s.Any(s => R(s).HasPoint(mm.Position)) ? CursorShape.PointingHand : CursorShape.Arrow;
    }
    /// <summary>Moves a display to the nearest place that touches another one (edges and centres line up when close).</summary>
    public static void Settle(List<PcScreen> all, PcScreen s)
    {
        var o = all.Where(x => x != s).ToList(); if (o.Count == 0) return; (long d, int x, int y) best = (long.MaxValue, s.X, s.Y);
        bool Clash(int x, int y) => o.Any(a => x < a.X + a.W && a.X < x + s.W && y < a.Y + a.H && a.Y < y + s.H);
        void Try(int x, int y) { if (Clash(x, y)) return; long dx = x - s.X, dy = y - s.Y, d = dx * dx + dy * dy; if (d < best.d) best = (d, x, y); }
        static int Near(int v, int tol, params int[] to) { foreach (var t in to) if (Math.Abs(v - t) < tol) return t; return v; }
        foreach (var a in o)
        {
            int y = Near(Math.Clamp(s.Y, a.Y - s.H + 100, a.Y + a.H - 100), 160, a.Y, a.Y + a.H - s.H, a.Y + (a.H - s.H) / 2), x = Near(Math.Clamp(s.X, a.X - s.W + 100, a.X + a.W - 100), 160, a.X, a.X + a.W - s.W, a.X + (a.W - s.W) / 2);
            Try(a.X + a.W, y); Try(a.X - s.W, y); Try(x, a.Y + a.H); Try(x, a.Y - s.H);
        }
        if (best.d != long.MaxValue) (s.X, s.Y) = (best.x, best.y);
    }
    public override void _Draw()
    {
        if (_k == 0) Fit();
        for (int i = 0; i < _s.Count; i++)
        {
            var s = _s[i]; var r = R(s).Grow(-3); bool on = s.Device == _sel; DrawStyleBox(K.Box(on ? P.Card.Lerp(P.Accent, 0.2f) : P.CardSoft, 8, on ? P.Accent : P.LineHi, on ? 2 : 1), r);
            var f = Fonts.Get(700); var n = (i + 1).ToString(); var ns = f.GetStringSize(n, HorizontalAlignment.Left, -1, 30); DrawString(f, r.GetCenter() + new Vector2(-ns.X / 2, 4), n, HorizontalAlignment.Left, -1, 30, P.Text);
            var t = $"{s.W} × {s.H} · {s.Hz} Hz"; var g = Fonts.Get(500); var ts = g.GetStringSize(t, HorizontalAlignment.Left, -1, 12); if (ts.X < r.Size.X - 8) DrawString(g, new Vector2(r.GetCenter().X - ts.X / 2, r.GetCenter().Y + 24), t, HorizontalAlignment.Left, -1, 12, P.Muted);
            if (s.Primary) DrawTexture(Icons.Tex("lucide:star", 13, P.Accent), r.Position + new Vector2(9, 8));
        }
    }
}
