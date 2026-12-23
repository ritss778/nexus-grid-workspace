// Building blocks shared by the native pages, each matching a dashboard component measured at 1280x800 (desktop):
// PageHeader (.phead), Seg (.seg), SearchBox (.ga-search), Badge (.badge2), Btn (.btn), IconBtn (.ib), Glass card (.glass).
using System;
using System.Collections.Generic;
using Godot;

namespace Nexus.Shell.Ui;

public static class Parts
{
    static Palette P => Tokens.P;

    public static StyleBoxFlat GlassBox(float radius = 12, float padH = 0, float padV = 0) => K.Box(P.Glass, radius, P.Line, 1, padH, padV);

    public static Hit Btn(string label, string? icon, Action click, bool primary = false)
    {
        var bg = primary ? P.Accent : P.Btn;
        var fg = primary ? P.OnAccent : P.Text;
        var h = new Hit { Normal = K.Box(bg, 8, primary ? null : P.Line), Hover = K.Box(primary ? bg.Lightened(0.06f) : P.Card, 8, primary ? null : P.LineHi), Down = K.Box(primary ? bg.Darkened(0.06f) : P.Card, 8, primary ? null : P.LineHi) };
        var row = K.H(7);
        if (icon != null) row.AddChild(Icons.Rect(icon, 14, fg));
        row.AddChild(K.Text(label, 13, fg, 600));
        h.AddChild(K.Pad(14, 0, 14, 0, row));
        h.CustomMinimumSize = new Vector2(0, 34);
        h.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        h.Click = click;
        return h;
    }

    public static Hit IconBtn(string icon, string tip, Action click, int size = 36)
    {
        var h = new Hit { Normal = K.Box(P.Card, 8, P.Line), Hover = K.Box(P.CardSoft, 8, P.LineHi), Down = K.Box(P.Bg2, 8, P.LineHi), Tip = tip };
        var c = new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        c.AddChild(Icons.Rect(icon, 16, P.Muted));
        h.AddChild(c);
        h.CustomMinimumSize = new Vector2(size, size);
        h.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        h.Click = click;
        return h;
    }

    /// <summary>.phead: back button, icon tile, title (24 px / 650) with one line of muted text, actions and close.</summary>
    public static Control PageHeader(string title, string sub, string icon, Action? back, Control[]? actions, Action? close)
    {
        var row = K.H(14);
        if (back != null) row.AddChild(IconBtn("lucide:arrow-left", "Back", back));
        var ic = K.Panel(K.Box(P.Bg2, 10, P.Line), new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore });
        ic.GetChild<CenterContainer>(0).AddChild(Icons.Rect(icon, 20, P.Text));
        ic.AddChild(new Gloss()); ic.MoveChild(ic.GetChild(1), 0);
        ic.CustomMinimumSize = new Vector2(40, 40); ic.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        row.AddChild(ic);
        var t = K.V(4); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        t.AddChild(K.Text(title, 24, P.Text, 650));
        if (sub != "") t.AddChild(K.Text(sub, 14, P.Muted).Ellipsis());
        row.AddChild(t);
        if (actions != null) { var a = K.H(8); foreach (var x in actions) a.AddChild(x); a.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; row.AddChild(a); }
        if (close != null) row.AddChild(IconBtn("lucide:x", "Close", close));
        var card = K.Panel(GlassBox(12, 16, 14), row);
        card.CustomMinimumSize = new Vector2(0, 81);
        return card;
    }

    /// <summary>.seg: a row of options in a sunken track; the chosen one is raised (card colour, 1 px ring).</summary>
    public static Control Seg(IList<(string id, string label, string? icon)> items, string current, Action<string> pick, bool stretch = false)
    {
        var row = K.H(2);
        foreach (var (id, label, icon) in items)
        {
            bool on = id == current;
            var on1 = K.Box(P.Card, 6, P.Line, 1, 10, 4);
            on1.ShadowColor = new Color(0, 0, 0, 0.1f); on1.ShadowSize = 2; on1.ShadowOffset = new Vector2(0, 1);
            var h = new Hit { Normal = on ? on1 : K.Box(Colors.Transparent, 6, null, 0, 10, 4), Hover = on ? on1 : K.Box(Tokens.With(P.Card, 0.55f), 6, null, 0, 10, 4) };
            var r = K.H(6);
            if (icon != null) r.AddChild(Icons.Rect(icon, 14, on ? P.Text : P.Muted));
            if (label != "") r.AddChild(K.Text(label, 12, on ? P.Text : P.Muted, 600));
            h.AddChild(r);
            h.CustomMinimumSize = new Vector2(0, 25);
            if (stretch) h.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var id1 = id; h.Click = () => pick(id1);
            row.AddChild(h);
        }
        var track = K.Panel(K.Box(P.Bg2, 8, P.Line, 1, 3, 3), row);
        track.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        return track;
    }

    /// <summary>.ga-search: 40 px field, 11 px corners, search icon, "/" key hint; accent ring while focused.</summary>
    public static (Control box, LineEdit edit) SearchBox(string placeholder, Action<string> changed, string hint = "/")
    {
        var row = K.H(8);
        row.AddChild(Icons.Rect("lucide:search", 16, P.Muted));
        var e = new LineEdit { PlaceholderText = placeholder, Flat = true, CaretBlink = true, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
        e.AddThemeFontOverride("font", Fonts.Get(400)); e.AddThemeFontSizeOverride("font_size", 14);
        e.AddThemeColorOverride("font_color", P.Text); e.AddThemeColorOverride("font_placeholder_color", P.Muted); e.AddThemeColorOverride("caret_color", P.Text);
        e.AddThemeColorOverride("selection_color", Tokens.With(P.Accent, 0.35f));
        foreach (var st in new[] { "normal", "focus", "read_only" }) e.AddThemeStyleboxOverride(st, K.Empty(0, 0, 0, 0));
        row.AddChild(e);
        if (hint != "") row.AddChild(K.Panel(K.Box(Colors.Transparent, 5, P.Line, 1, 6, 1), K.Text(hint, 11, P.Muted)).Center());
        var idle = K.Box(P.Card, 11, P.Line, 1, 12, 0); idle.ContentMarginRight = 10;
        var focus = K.Box(P.Card, 11, P.Accent, 1, 12, 0); focus.ContentMarginRight = 10;
        focus.ShadowColor = Tokens.With(P.Accent, 0.22f); focus.ShadowSize = 3; focus.ShadowOffset = Vector2.Zero;
        var box = K.Panel(idle, row);
        box.CustomMinimumSize = new Vector2(0, 40);
        box.MouseFilter = Control.MouseFilterEnum.Pass;
        e.FocusEntered += () => box.AddThemeStyleboxOverride("panel", focus);
        e.FocusExited += () => box.AddThemeStyleboxOverride("panel", idle);
        e.TextChanged += t => changed(t);
        return (box, e);
    }

    public static Control Badge(string text, string tone = "")
    {
        var r = K.H(5); if (tone is "ok" or "info" or "warn" or "crit") { var d = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(6, 6), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; d.AddThemeStyleboxOverride("panel", K.Box(P.Text2, 3)); r.AddChild(d); }
        r.AddChild(K.Text(text, 11.5f, P.Text2, 700)); var b = K.Panel(K.Box(P.Bg2, 6, P.Line, 1, 7, 2), r); b.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; b.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin; b.CustomMinimumSize = new Vector2(0, 24); return b;
    }

    /// <summary>A drop-down: shows the chosen option; the list opens under it and scrolls when it is long.</summary>
    public static Hit Select(IList<(string id, string label)> options, string current, Action<string> pick, float width = 200)
    {
        var h = new Hit { Normal = K.Box(P.Card, 8, P.Line), Hover = K.Box(P.CardSoft, 8, P.LineHi) };
        var r = K.H(8); var cur = ""; foreach (var o in options) if (o.id == current) cur = o.label;
        var t = K.Text(cur, 13, P.Text, 500).Ellipsis(); r.AddChild(t); r.AddChild(Icons.Rect("lucide:chevron-down", 14, P.Muted));
        h.AddChild(K.Pad(12, 0, 10, 0, r)); h.CustomMinimumSize = new Vector2(width, 34); h.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        h.Click = () => Shell.Overlay.I.Pick(h, options, current, id => { foreach (var o in options) if (o.id == id) t.Text = o.label; current = id; pick(id); });
        return h;
    }

    /// <summary>A settings line: icon, name with a short explanation, and the control on the right.</summary>
    public static Control SetRow(string icon, string title, string sub, Control? right)
    {
        var r = K.H(14); if (icon != "") r.AddChild(Icons.Rect(icon, 18, P.Muted));
        var t = K.V(2); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; t.AddChild(K.Text(title, 14, P.Text, 600).Ellipsis()); if (sub != "") t.AddChild(K.Text(sub, 12.5f, P.Muted).Ellipsis()); r.AddChild(t);
        if (right != null) r.AddChild(right);
        var p = K.Pad(16, 10, 16, 10, r); p.CustomMinimumSize = new Vector2(0, 58); return p;
    }
    /// <summary>A glass card with a heading and rows separated by hairlines.</summary>
    public static Control Group(string title, params Control[] rows)
    {
        var v = K.V(0); if (title != "") v.AddChild(K.Pad(16, 14, 16, 8, K.Text(title, 14, P.Text, 650)));
        for (int i = 0; i < rows.Length; i++) { if (i > 0 || title != "") v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore }); v.AddChild(rows[i]); }
        return K.Panel(GlassBox(12), v);
    }

    public static string Cap(string s) => string.IsNullOrEmpty(s) ? s : char.ToUpperInvariant(s[0]) + s[1..];
}
