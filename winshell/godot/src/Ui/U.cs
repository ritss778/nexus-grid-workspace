// The page builder. A page describes itself with these blocks each time its data changes, like the web pages do; every block is
// a dashboard component measured at 1280 px (panel, tile, row, table, form field, badge, chart). Blocks reflow by width, so the
// same page works from 1024 px to 4K.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Godot;

namespace Nexus.Shell.Ui;

public sealed partial class U
{
    public readonly BoxContainer Box; public readonly Live? Pg;
    static Palette P => Tokens.P;
    public U(BoxContainer box, Live? page) { Box = box; Pg = page; }
    public T Add<T>(T c) where T : Control { Box.AddChild(c); return c; }
    /// <summary>True inside a panel, card or drawer: rows are flat there with a line under each, like .bk-mine; outside they are cards of their own.</summary>
    public bool Inner;
    public U In(BoxContainer b, bool? inner = null) => new(b, Pg) { Inner = inner ?? Inner };
    static ColorRect Line() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore };

    // ---- structure ----
    public void Gap(float h = 4) => Add(K.Spacer(0, h));
    public void Header(string title, string sub, string icon, params Control?[] actions) =>
        Add(K.Pad(0, 0, 0, 20, Parts.PageHeader(title, sub, icon, () => Pg?.Back(), actions.Where(a => a != null).Select(a => a!).ToArray(), () => Pg?.Leave())));
    /// <summary>.panel.glass: a heading with a small note and actions on the right, then the content.</summary>
    public void Panel(string title, string small, Action<U> body, params Control?[] right) => Add(PanelOf(title, small, body, right));
    public Control PanelOf(string title, string small, Action<U> body, params Control?[] right)
    {
        var v = K.V(10); var acts = right.Where(r => r != null).ToList();
        if (title != "" || acts.Count > 0)
        {
            var h = K.H(10); h.AddChild(K.Text(title, 14, P.Text, 650)); if (small != "") h.AddChild(K.Text(small, 11.5f, P.SubText).Ellipsis()); else h.AddChild(K.Spacer(0, 0, true)); foreach (var a in acts) h.AddChild(a); v.AddChild(h);
        }
        body(In(v, true)); var p = K.Panel(Parts.GlassBox(12, 14, 12), v); p.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return p;
    }
    /// <summary>A plain card inside a panel or grid; clickable when <paramref name="click"/> is given.</summary>
    public Control Card(Action<U> body, Action? click = null, string tone = "")
    {
        var v = K.V(6); body(In(v, true)); var c = Tone(tone); var n = K.Box(c is Color t ? Tokens.Mix(P.CardSoft, t, 0.08f) : P.CardSoft, 12, c is Color b ? Tokens.With(b, 0.4f) : P.Line);
        if (click == null) { n.ContentMarginLeft = n.ContentMarginRight = 14; n.ContentMarginTop = n.ContentMarginBottom = 12; var pc = K.Panel(n, v); pc.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return pc; }
        var h = new Hit { Normal = n, Hover = K.Box(P.CardSoft.Lightened(0.03f), 12, P.LineHi), Click = click }; h.AddChild(K.Pad(13, 11, 13, 11, v)); h.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return h;
    }
    public void Cols(float[] weights, params Action<U>[] cells) { var c = new Columns2(weights); foreach (var f in cells) { var v = K.V(12); v.SizeFlagsVertical = Control.SizeFlags.Fill; f(In(v)); c.AddChild(v); } Add(c); }
    public void Grid(float min, IEnumerable<Control> cells, int gap = 12) { var g = new AutoGrid(min, gap); foreach (var c in cells) g.AddChild(c); Add(g); }
    public void Row(params Control?[] items) => Add(RowOf(items));
    public static Control RowOf(params Control?[] items) { var f = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore }; f.AddThemeConstantOverride("h_separation", 8); f.AddThemeConstantOverride("v_separation", 8); foreach (var i in items) if (i != null) f.AddChild(i); return f; }
    /// <summary>One line: left part grows, the rest sits on the right.</summary>
    public void Bar(Control left, params Control?[] right) { var h = K.H(8); if (left is Label or BoxContainer or MarginContainer or FlowContainer) left.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; h.AddChild(left); if (left is not (Label or BoxContainer or MarginContainer or FlowContainer)) h.AddChild(K.Spacer(0, 0, true)); foreach (var r in right) if (r != null) h.AddChild(r); Add(h); }
    public void Toolbar(params Control?[] items) { var h = K.H(10); foreach (var i in items) if (i != null) h.AddChild(i.Center()); Add(K.Panel(Parts.GlassBox(12, 12, 7), h)); }

    // ---- text ----
    public static Label Wrap(string s, float size = 14, Color? c = null, int w = 400) { var l = K.Text(s, size, c ?? P.Text2, w); l.AutowrapMode = TextServer.AutowrapMode.WordSmart; l.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; l.CustomMinimumSize = new Vector2(40, 0); return l; }
    public void Text(string s, float size = 14, int weight = 400) => Add(Wrap(s, size, P.Text2, weight));
    public void H(string s, string small = "") { var h = K.H(8); h.AddChild(K.Text(s, 14, P.Text, 650)); if (small != "") h.AddChild(K.Text(small, 11.5f, P.SubText).Ellipsis()); Add(h); }
    public void Faint(string s) => Add(Wrap(s, 13, P.Muted));
    public void Mono(string s) { var l = Wrap(s, 12.5f); l.LabelSettings.Font = Fonts.MonoFont; Add(K.Panel(K.Box(P.Bg2, 8, P.Line, 1, 10, 8), l)); }
    /// <summary>The dashed "nothing here" box.</summary>
    public void Empty(string text, string sub = "", string icon = "", Control? action = null)
    {
        if (icon == "" && sub == "" && action == null) { var t = Wrap(text, 14, P.Muted); t.HorizontalAlignment = HorizontalAlignment.Center; Add(new DashPanel(14, P.LineHi, t)); return; }
        var v = K.V(8); var k = "empty:" + icon.Replace("lucide:", ""); var art = Icons.Rect(Icons.Has(k) ? k : "empty:inbox", 56, Tokens.With(P.Muted, 0.82f)); art.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; v.AddChild(K.Pad(0, 0, 0, 4, art));
        var a = Wrap(text, 14.5f, P.Text, 650); a.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(a);
        if (sub != "") { var b = Wrap(sub, 13, P.Muted); b.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(new MaxWidth(328, b)); } if (action != null) { action.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; v.AddChild(K.Pad(0, 8, 0, 0, action)); }
        Add(K.Pad(20, 32, 20, 32, v));
    }
    /// <summary>.empty: a centred message in its own quiet box, with a small icon above when given.</summary>
    public void EmptyBox(string text, string icon = "")
    {
        var v = K.V(10); if (icon != "") { var i = Icons.Rect(icon, 26, P.Muted); i.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; v.AddChild(i); } var t = Wrap(text, 14, icon != "" ? P.SubText : P.Muted); t.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(t); Add(K.Panel(K.Box(Tokens.With(P.Bg2, 0.78f), 18, null, 0, 24, 22), v));
    }
    /// <summary>One line of a side list (.tk-side): the chosen one on an accent tint, a count at the end.</summary>
    public void NavRow(string label, string count, bool on, Action click, string icon = "", float indent = 0)
    {
        var h = new Hit { Normal = on ? K.Box(Tokens.With(P.Accent, 0.22f), 14) : K.Empty(), Hover = K.Box(on ? Tokens.With(P.Accent, 0.28f) : Tokens.With(P.Text, 0.07f), 14), Click = click, CustomMinimumSize = new Vector2(0, 36) }; var r = K.H(8); if (icon != "") r.AddChild(Icons.Rect(icon, 15, P.Muted));
        r.AddChild(K.Text(label, 14, P.Text, on ? 600 : 400).Ellipsis()); if (count != "") r.AddChild(K.Text(count, 11.7f, P.SubText, on ? 600 : 400)); h.AddChild(K.Pad(12 + indent, 0, 12, 0, r)); Add(h);
    }
    /// <summary>A small heading in capitals inside a side list.</summary>
    public void NavHead(string text) => Add(K.Pad(8, 12, 8, 4, K.Text(text.ToUpperInvariant(), 12, P.Muted, 700)));
    /// <summary>The height left for a pane that reaches the bottom of the window, given what is above it.</summary>
    public static float Room(float above, float least = 420) => Math.Max(least, Overlay.I.Size.Y - above);
    public void Note(string text, string tone = "info", Control? action = null)
    {
        var c = Tone(tone) ?? P.Info; var h = K.H(10); h.AddChild(Icons.Rect(tone is "crit" or "warn" ? "lucide:triangle-alert" : tone == "ok" ? "lucide:circle-check" : "lucide:info", 16, c)); h.AddChild(Wrap(text, 13, P.Text)); if (action != null) h.AddChild(action);
        Add(K.Panel(K.Box(Tokens.With(c, 0.08f), 10, Tokens.With(c, 0.34f), 1, 13, 10), h));
    }
    public static Color? Tone(string t) => t switch { "ok" or "good" or "green" => P.Ok, "warn" or "warning" or "amber" => P.Warn, "crit" or "critical" or "err" or "bad" or "red" => P.Crit, "info" or "blue" => P.Info, "accent" => P.Accent, _ => null };

    // ---- buttons ----
    public static Hit Btn(string label, Action act, string icon = "", string kind = "", bool on = true, string tip = "")
    {
        bool pri = kind.Contains("primary"), dng = kind.Contains("danger"); bool sm = kind.Contains("sm");
        var fg = pri ? P.OnAccent : dng ? P.Crit : P.Text; var bg = pri ? P.Accent : dng ? P.Card : P.Btn; Color? bd = pri ? null : dng ? Tokens.With(P.Crit, 0.4f) : P.Line;
        var h = new Hit { Normal = K.Box(bg, 8, bd), Hover = K.Box(pri ? bg.Lightened(0.06f) : P.Card.Lightened(P.Dark ? 0.04f : 0), 8, pri ? null : dng ? P.Crit : P.LineHi), Down = K.Box(bg.Darkened(0.06f), 8, bd), Tip = tip };
        var r = K.H(sm ? 6 : 7); if (icon != "") r.AddChild(Icons.Rect(icon, sm ? 13 : 14, fg)); if (label != "") r.AddChild(K.Text(label, sm ? 12.5f : 13, fg, 600));
        h.AddChild(K.Pad(sm ? 10 : 13, 0, sm ? 10 : 13, 0, r)); h.CustomMinimumSize = new Vector2(0, sm ? 30 : 34); h.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; h.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin; r.Alignment = BoxContainer.AlignmentMode.Center;
        if (on) h.Click = act; else { h.Modulate = new Color(1, 1, 1, 0.45f); h.MouseDefaultCursorShape = Control.CursorShape.Arrow; h.Hover = h.Normal; h.Down = h.Normal; }
        return h;
    }
    public static Hit Primary(string label, Action act, string icon = "", bool on = true) => Btn(label, act, icon, "primary", on);
    public static Hit Small(string label, Action act, string icon = "", string kind = "") => Btn(label, act, icon, "sm " + kind);
    public static Hit Icon(string icon, string tip, Action act, int size = 34) => Parts.IconBtn(icon, tip, act, size);
    public static Control Badge(string t, string tone = "") => Parts.Badge(t, tone is "good" ? "ok" : tone is "warning" ? "warn" : tone is "critical" or "err" or "bad" ? "crit" : tone);
    public static Label T(string s, float size = 14, int w = 400, Color? c = null) => K.Text(s, size, c ?? P.Text, w);
    public static Label M(string s, float size = 13) => K.Text(s, size, P.Muted);

    // ---- tabs, chips, search, choices ----
    public void Tabs(string cur, Action<string> pick, params (string id, string label, string? icon)[] items)
    {
        var seg = Parts.Seg(items, cur, pick); seg.AddThemeStyleboxOverride("panel", K.Empty(3, 3, 3, 3)); var r = K.H(0); r.AddChild(seg); r.AddChild(K.Spacer(0, 0, true));
        var sc = new ScrollContainer { VerticalScrollMode = ScrollContainer.ScrollMode.Disabled, HorizontalScrollMode = ScrollContainer.ScrollMode.ShowNever, CustomMinimumSize = new Vector2(0, 31) }; sc.AddThemeStyleboxOverride("panel", new StyleBoxEmpty()); r.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; sc.AddChild(r);
        Add(K.Panel(K.Box(P.Bg2, 8, P.Line), sc));
    }
    /// <summary>Round choices with the chosen one in the accent colour (.nt-modes, .im-seg, .tabs-h); <paramref name="bar"/> puts them on a soft strip.</summary>
    public static Control Pills(string cur, Action<string> pick, bool bar, params (string id, string label, string? icon)[] items)
    {
        var r = K.H(4); foreach (var (id, label, icon) in items)
        {
            bool on = id == cur; var rad = bar ? 9 : 15; var h = new Hit { Normal = on ? K.Box(P.Accent, rad) : bar ? K.Empty() : K.Box(P.Bg2, rad, P.Line), Hover = K.Box(on ? P.Accent : Tokens.With(P.Text, 0.07f), rad), Click = () => pick(id), CustomMinimumSize = new Vector2(0, bar ? 32 : 29) };
            var x = K.H(6); if (icon != null) x.AddChild(Icons.Rect(icon, 14, on ? P.OnAccent : P.Muted)); x.AddChild(K.Text(label, bar ? 13 : 12, on ? P.OnAccent : bar ? P.Muted : P.Text2, 600)); h.AddChild(K.Pad(bar ? 14 : 12, 0, bar ? 14 : 12, 0, x)); r.AddChild(h);
        }
        if (!bar) return r; var p = K.Panel(K.Box(Tokens.With(P.Text, 0.05f), 12, null, 0, 4, 4), r); p.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin; return p;
    }
    /// <summary>Label on the left, value on the right of it (.tb-dl).</summary>
    public void Dl(params (string k, string v)[] kv) { foreach (var (k, v) in kv) { if (v == "") continue; var r = K.H(10); var l = K.Text(k, 14, Tokens.With(P.Text, 0.6f)); l.CustomMinimumSize = new Vector2(110, 0); l.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; r.AddChild(l); var t = Wrap(v, 14, P.Text); t.LabelSettings.Font = Fonts.MonoFont; r.AddChild(t); Add(r); } }
    public static Control Seg(string cur, Action<string> pick, params (string id, string label)[] items) => Parts.Seg(items.Select(i => (i.id, i.label, (string?)null)).ToList(), cur, pick);
    public static Control Chips(string cur, Action<string> pick, IEnumerable<(string id, string label)> items)
    {
        var f = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore }; f.AddThemeConstantOverride("h_separation", 6); f.AddThemeConstantOverride("v_separation", 6);
        foreach (var (id, label) in items) { bool on = id == cur; var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.14f) : P.Bg2, 6, on ? Tokens.Mix(P.Line, P.Accent, 0.4f) : P.Line), Hover = K.Box(on ? Tokens.With(P.Accent, 0.18f) : P.CardSoft, 6, P.LineHi) }; h.AddChild(K.Pad(10, 0, 10, 0, K.Text(label, 12.5f, on ? Tokens.Mix(P.Accent, P.Text, 0.35f) : P.Text2, 600))); h.CustomMinimumSize = new Vector2(0, 28); var i = id; h.Click = () => pick(i); f.AddChild(h); }
        return f;
    }
    /// <summary>A search field that keeps the caret while the page redraws. The key tells fields apart on one page.</summary>
    public Control Search(string key, string placeholder, string value, Action<string> changed, float width = 300, double wait = 0.18)
    {
        var (box, e) = Parts.SearchBox(placeholder, _ => { }, ""); e.Text = value; box.CustomMinimumSize = new Vector2(width, 38); var tm = new Godot.Timer { OneShot = true, WaitTime = wait }; box.AddChild(tm);
        e.TextChanged += _ => { Pg?.Keep(key, e); tm.Start(); }; tm.Timeout += () => { Pg?.Keep(key, e); changed(e.Text); }; e.TextSubmitted += _ => { tm.Stop(); Pg?.Keep(key, e); changed(e.Text); }; e.FocusExited += () => Pg?.Unkeep(key); Pg?.Refocus(key, e); return box;
    }
    /// <summary>A search field across the whole page (.input.n2-search).</summary>
    public void BigSearch(string key, string placeholder, string value, Action<string> changed, double wait = 0.3)
    {
        var e = new Field1(placeholder, 17, value); e.Boxed(); var n = K.Box(P.Bg, 8, P.Line, 1, 12, 8); var fo = K.Box(P.Bg, 8, P.Accent, 1, 12, 8); fo.ShadowColor = Tokens.With(P.Accent, 0.22f); fo.ShadowSize = 3; e.AddThemeStyleboxOverride("normal", n); e.AddThemeStyleboxOverride("focus", fo); e.CustomMinimumSize = new Vector2(0, 48);
        var tm = new Godot.Timer { OneShot = true, WaitTime = wait }; e.AddChild(tm); e.TextChanged += _ => { Pg?.Keep(key, e); tm.Start(); }; tm.Timeout += () => { Pg?.Keep(key, e); changed(e.Text); }; e.TextSubmitted += _ => { tm.Stop(); Pg?.Keep(key, e); changed(e.Text); }; e.FocusExited += () => Pg?.Unkeep(key); Pg?.Refocus(key, e); Add(e);
    }
    public static Hit Select(string cur, IEnumerable<(string id, string label)> items, Action<string> pick, float width = 180) => Parts.Select(items.ToList(), cur, pick, width);

    /// <summary>.wf-chain: the steps of a request as small chips that wrap.</summary>
    public static Control Chain(IEnumerable<(string name, string who, bool cond)> steps)
    {
        var f = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; f.AddThemeConstantOverride("h_separation", 6); f.AddThemeConstantOverride("v_separation", 6);
        foreach (var (name, who, cond) in steps) { var r = K.H(4); r.AddChild(K.Text(name, 11.5f, P.Text2, 600)); if (who != "") r.AddChild(K.Text($"({who})", 10.5f, P.Muted)); f.AddChild(K.Panel(K.Box(P.Bg2, 6, cond ? P.LineHi : P.Line, 1, 7, 2), r)); }
        return f;
    }

    // ---- numbers ----
    /// <summary>.tile2: value over a label.</summary>
    public static Control Tile(string label, string value, string tone = "", string hint = "", Action? click = null, int nth = 0)
    {
        // without a tone the web gives the tiles of a row their own colours in turn
        var c = Tone(tone); var fg = c is Color t ? Tokens.Mix(t, P.Text, tone == "info" ? 0.42f : 0.25f) : nth <= 0 ? P.Text : P.Dark ? Tokens.Hex(((string[])["#9fe3ff", "#dda9fb", "#ffcc94", "#a0e8a7"])[(nth - 1) % 4]) : Tokens.Hex(((string[])["#0369a1", "#7a2fa8", "#8f3f05", "#04694b"])[(nth - 1) % 4]); var h = new Hit { Normal = K.Box(P.Card, 22, P.Line), Hover = click == null ? null : K.Box(P.CardSoft, 22, P.LineHi), Tip = hint, Click = click }; if (click == null) h.MouseDefaultCursorShape = Control.CursorShape.Arrow;
        var v = K.V(2); v.AddChild(K.Text(value, 24, fg, 700).Ellipsis()); v.AddChild(K.Text(label, 12, P.Muted).Ellipsis()); h.AddChild(K.Pad(12, 9, 12, 9, v)); h.CustomMinimumSize = new Vector2(0, 75); return h;
    }
    public void Tiles(params (string label, string value, string tone, string hint)[] t) { if (t.Any(x => x.hint != "")) { Kpis(t.Select(x => (x.label, x.value, x.hint, x.tone)).ToArray()); return; } var g = new AutoGrid(132, 8, 99, true); int n = 0; foreach (var x in t) g.AddChild(Tile(x.label, x.value, x.tone, x.hint, null, ++n)); Add(g); }
    public void Tiles(IEnumerable<Control> t, float min = 132) => Grid(min, t, 8);
    /// <summary>.st-kpi-card / .h2-tile: one glass card for each figure (label, big figure, small line).</summary>
    public void Kpis(params (string label, string value, string small, string tone)[] k) { var g = new AutoGrid(k.Length > 4 ? 170 : 200, 12, 99, true); foreach (var x in k) g.AddChild(Kpi(x.label, x.value, x.small, x.tone)); Add(g); }
    public static Control Kpi(string label, string value, string small = "", string tone = "", Action? click = null)
    {
        var v = K.V(4); v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis()); v.AddChild(K.Text(value, value.Length > 8 ? 18 : 26, Tone(tone) ?? P.Text, 800).Ellipsis()); if (small != "") v.AddChild(K.Text(small, 12, P.Muted).Ellipsis());
        var h = new Hit { Normal = Parts.GlassBox(12), Hover = click == null ? null : K.Box(P.CardSoft, 12, P.LineHi), Click = click }; if (click == null) h.MouseDefaultCursorShape = Control.CursorShape.Arrow; h.AddChild(K.Pad(17, 15, 17, 15, v)); return h;
    }
    /// <summary>.glass.empty: a title, one line and a button in a dashed glass box.</summary>
    public void Locked(string title, string sub, Control? action = null)
    {
        var v = K.V(8); var a = Wrap(title, 17, P.Muted, 700); a.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(a); var b = Wrap(sub, 14, P.Text2); b.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(K.Pad(0, 7, 0, 7, b));
        if (action != null) { action.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; v.AddChild(action); } var h = new Hit { Normal = Parts.GlassBox(12), MouseDefaultCursorShape = Control.CursorShape.Arrow }; h.AddChild(K.Pad(32, 32, 32, 32, v)); Add(h);
    }
    public void Kv(params (string k, string v)[] kv) { var g = new AutoGrid(220, 10); foreach (var (k, v) in kv) { if (v == "") continue; var b = K.V(2); b.AddChild(K.Text(k, 12, P.Muted)); b.AddChild(Wrap(v, 13.5f, P.Text, 500)); g.AddChild(b); } Add(g); }
    public static Control Meter(double pct, string tone = "accent", float h = 6) => new MeterBar((float)pct, Tone(tone) ?? P.Accent, h);
    public void Progress(string label, double pct, string right = "", string tone = "accent") { var v = K.V(5); var r = K.H(8); r.AddChild(K.Text(label, 13, P.Text2).Ellipsis()); r.AddChild(K.Text(right != "" ? right : $"{pct:0}%", 12, P.Muted)); v.AddChild(r); v.AddChild(Meter(pct, tone)); Add(v); }

    // ---- lists ----
    /// <summary>.bk-mine / .n1-row: bold line, small line, then badges and buttons.</summary>
    public Control Item(string title, string sub, Control? left = null, Action? click = null, params Control?[] right)
    {
        var h = Inner ? new Hit { Normal = K.Empty(), Hover = click == null ? null : K.Box(P.CardSoft, 6), Click = click } : new Hit { Normal = Parts.GlassBox(12), Hover = click == null ? null : K.Box(P.CardSoft, 12, P.LineHi), Click = click }; if (click == null) h.MouseDefaultCursorShape = Control.CursorShape.Arrow;
        var r = K.H(10); if (left != null) r.AddChild(left.Center()); var t = K.V(sub == "" ? 0 : 1); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; t.AddChild(K.Text(title, Inner && sub == "" ? 13.5f : 14, P.Text, sub == "" && Inner ? 500 : 700).Ellipsis()); if (sub != "") t.AddChild(sub.Length > 110 ? Wrap(sub, 11.5f, P.SubText) : K.Text(sub, 11.5f, P.SubText).Ellipsis()); r.AddChild(t);
        foreach (var x in right) if (x != null) r.AddChild(x.Center()); h.AddChild(Inner ? K.Pad(0, 8, 0, 8, r) : K.Pad(13, 11, 13, 11, r));
        if (!Inner) { h.CustomMinimumSize = new Vector2(0, 46); return Add(h); }
        var v = K.V(0); v.AddChild(h); v.AddChild(Line()); Add(v); return h;
    }
    public void Items(IEnumerable<JsonNode> rows, Action<U, JsonNode> each, string none = "Nothing here yet.") { var v = K.V(Inner ? 2 : 8); var u = In(v); int n = 0; foreach (var r in rows) { each(u, r); n++; } if (n == 0) Empty(none); else Add(v); }
    /// <summary>The same for a list of records of the page's own type.</summary>
    public void Each<T>(IEnumerable<T> rows, Action<U, T> each, string none = "Nothing here yet.") { var v = K.V(Inner ? 2 : 8); var u = In(v); int n = 0; foreach (var r in rows) { each(u, r); n++; } if (n == 0) Empty(none); else Add(v); }
    public static Control Face(string name, string login, int size = 32, string photo = "") => Avatar.Make(name, login, photo == "" ? null : photo, size, true);
    public static Control Dot(string tone, int size = 8) { var d = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(size, size), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; d.AddThemeStyleboxOverride("panel", K.Box(Tone(tone) ?? P.Muted, size / 2f)); return d; }

    /// <summary>A table with sorting (click a heading) and "Show more" for long lists. The key remembers the sorting.</summary>
    public void Table(string key, IReadOnlyList<JsonNode> rows, Col[] cols, Action<JsonNode>? click = null, string none = "Nothing matches.", int page = 60, bool glass = false)
    {
        if (rows.Count == 0) { Empty(none); return; }
        var st = Pg?.TableState(key) ?? new Live.TState(); var list = rows.ToList();
        if (st.Col >= 0 && st.Col < cols.Length)
        {
            var c = cols[st.Col]; object? V(JsonNode r) { var v = (c.Sort ?? c.Val)(r); return v is Control k ? TextOf(k) : v; } var keyed = list.Select(r => (r, v: V(r))).ToList();
            bool num = keyed.All(x => x.v is null or double or int or long or "" || x.v is string s && double.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, out _)); double Nm(object? o) => o switch { double d => d, int i => i, long l => l, string s when double.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, out var d) => d, _ => double.MinValue };
            var o = num ? keyed.OrderBy(x => Nm(x.v)) : keyed.OrderBy(x => x.v?.ToString() ?? "", StringComparer.CurrentCultureIgnoreCase); list = (st.Desc ? o.Reverse() : o).Select(x => x.r).ToList();
        }
        var v = K.V(0); var hd = new CellRow(cols, 34);
        for (int i = 0; i < cols.Length; i++)
        {
            int n = i; var c = cols[i]; var h = new Hit { Normal = K.Empty(), Click = () => { if (st.Col == n) st.Desc = !st.Desc; else { st.Col = n; st.Desc = false; } Pg?.Redraw(); } }; var r = K.H(4); if (c.Right) r.Alignment = BoxContainer.AlignmentMode.End;
            r.AddChild(K.Text(c.Title, 12, P.Muted, 600)); if (st.Col == i) r.AddChild(Icons.Rect(st.Desc ? "lucide:chevron-down" : "lucide:chevron-up", 12, P.Muted)); h.AddChild(r); hd.AddChild(h);
        }
        v.AddChild(K.Panel(K.Box(P.Bg2, 0), hd));
        foreach (var r in list.Take(Math.Max(page, st.Shown)))
        {
            v.AddChild(Line()); var row = new CellRow(cols, 42);
            foreach (var c in cols) { var x = c.Val(r); if (x is Control k) { var w = K.H(6); if (c.Right) w.Alignment = BoxContainer.AlignmentMode.End; w.AddChild(k); row.AddChild(w); } else { var l = K.Text(x switch { null => "", double d => Fmt.N(d, 2), _ => x.ToString()! }, 13, c.Muted ? P.Muted : P.Text, c.Weight).Ellipsis(); if (c.Right) l.HorizontalAlignment = HorizontalAlignment.Right; l.TooltipText = ""; row.AddChild(l); } }
            if (click != null) { var h = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, P.Dark ? 0.04f : 0.03f)), Click = () => click(r) }; h.AddChild(row); v.AddChild(h); } else v.AddChild(row);
        }
        int left = list.Count - Math.Max(page, st.Shown); if (left > 0) { v.AddChild(Line()); v.AddChild(K.Pad(12, 8, 12, 8, Small($"Show {Math.Min(left, 100)} more of {left}", () => { st.Shown = Math.Max(page, st.Shown) + 100; Pg?.Redraw(); }))); }
        var box = K.Box(glass ? P.Glass : P.Card, 10, P.Line); var p = K.Panel(box, v); p.ClipContents = true; Add(p);
    }
    static string TextOf(Control c) { if (c is Label l) return l.Text; foreach (var k in c.GetChildren()) if (k is Control kc) { var t = TextOf(kc); if (t != "") return t; } return ""; }

    // ---- charts ----
    public void Bars(IReadOnlyList<(string label, double value, string right)> d, string tone = "accent") { double max = d.Count == 0 ? 1 : Math.Max(1e-9, d.Max(x => x.value)); foreach (var x in d) Progress(x.label, x.value / max * 100, x.right != "" ? x.right : Fmt.N(x.value, 1), tone); }
    public void Chart(ChartKind kind, IReadOnlyList<string> labels, IReadOnlyList<(string name, double[] values)> series, float height = 190, Func<double, string>? fmt = null) => Add(new Chart(kind, labels, series, fmt) { CustomMinimumSize = new Vector2(0, height) });
    public static Control Ring(double pct, string label, string tone = "", int size = 96, string? middle = null) => new RingView((float)pct, label, Tone(tone) ?? (pct >= 85 ? P.Ok : pct >= 65 ? P.Warn : P.Crit), size, middle);
    public static Control Spark(double[] pts, string tone = "accent", float w = 120, float h = 30) => new SparkView(pts, Tone(tone) ?? P.Accent) { CustomMinimumSize = new Vector2(w, h) };
}
