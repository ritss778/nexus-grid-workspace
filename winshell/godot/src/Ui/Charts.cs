// Charts drawn by the engine in the dashboard's chart colours: columns, lines, areas, rings, sparklines; values on hover.
using System;
using System.Collections.Generic;
using System.Linq;
using Godot;

namespace Nexus.Shell.Ui;

public enum ChartKind { Columns, Stacked, Line, Area }

public partial class Chart : Control
{
    public static readonly string[] Series = { "#1797c8", "#cc7208", "#b45ae8", "#22a86a", "#d6455d", "#6f7de8" };
    static Palette P => Tokens.P; readonly ChartKind _k; readonly IReadOnlyList<string> _l; readonly IReadOnlyList<(string name, double[] values)> _s; readonly Func<double, string> _f; int _hot = -1;
    public Chart(ChartKind k, IReadOnlyList<string> labels, IReadOnlyList<(string, double[])> series, Func<double, string>? fmt) { _k = k; _l = labels; _s = series; _f = fmt ?? (v => Fmt.N(v, 1)); MouseFilter = MouseFilterEnum.Pass; SizeFlagsHorizontal = SizeFlags.ExpandFill; MouseExited += () => { _hot = -1; QueueRedraw(); }; Resized += QueueRedraw; }
    const float L = 44, B = 22; float Top => _s.Count > 1 ? 24 : 8;
    float Step => (Size.X - L - 6) / Math.Max(1, _l.Count);
    public override void _GuiInput(InputEvent e) { if (e is InputEventMouseMotion m) { int i = m.Position.X < L ? -1 : (int)((m.Position.X - L) / Step); if (i >= _l.Count) i = -1; if (i != _hot) { _hot = i; QueueRedraw(); } } }
    public override void _Draw()
    {
        if (_l.Count == 0 || Size.X < 80) return; var f = Fonts.Get(400);
        double max = _k == ChartKind.Stacked ? Enumerable.Range(0, _l.Count).Max(i => _s.Sum(s => i < s.values.Length ? s.values[i] : 0)) : _s.Max(s => s.values.DefaultIfEmpty(0).Max()); bool none = max <= 0; if (none) max = 1;
        double mag = Math.Pow(10, Math.Floor(Math.Log10(max))); max = Math.Ceiling(max / mag * 2) / 2 * mag; float h = Size.Y - Top - B; float Y(double v) => Top + h - (float)(v / max) * h; float X(int i) => L + Step * i;
        for (int g = 0; g <= 4; g++) { var v = max * g / 4; float y = Mathf.Round(Y(v)) + 0.5f; DrawLine(new(L, y), new(Size.X, y), Tokens.With(P.Line, g == 0 ? 1 : 0.7f), 1); if (g % 2 == 0 && (!none || g == 0)) { var t = _f(v); DrawString(f, new(L - 8 - f.GetStringSize(t, HorizontalAlignment.Left, -1, 11).X, y + 4), t, HorizontalAlignment.Left, -1, 11, P.Muted); } }
        int every = Math.Max(1, (int)Math.Ceiling(_l.Max(x => f.GetStringSize(x, HorizontalAlignment.Left, -1, 11).X + 10) / Step));
        for (int i = 0; i < _l.Count; i += every) { var w = f.GetStringSize(_l[i], HorizontalAlignment.Left, -1, 11).X; DrawString(f, new(Mathf.Clamp(X(i) + Step / 2 - w / 2, 0, Size.X - w), Size.Y - 5), _l[i], HorizontalAlignment.Left, -1, 11, P.Muted); }
        if (_hot >= 0) DrawRect(new Rect2(X(_hot), Top, Step, h), Tokens.With(P.Text, 0.05f));
        Color C(int s) => Tokens.Hex(Series[s % Series.Length]);
        if (_k is ChartKind.Columns or ChartKind.Stacked)
            for (int i = 0; i < _l.Count; i++)
            {
                float bw = Math.Min(_k == ChartKind.Stacked ? 34 : 34f / _s.Count + 6, Step * 0.72f / (_k == ChartKind.Stacked ? 1 : _s.Count)), x0 = X(i) + (Step - bw * (_k == ChartKind.Stacked ? 1 : _s.Count)) / 2; double acc = 0;
                for (int s = 0; s < _s.Count; s++) { double v = i < _s[s].values.Length ? _s[s].values[i] : 0; if (v <= 0) continue; float y1 = Y(acc + v), y0 = Y(_k == ChartKind.Stacked ? acc : 0); if (_k == ChartKind.Stacked) acc += v; else y1 = Y(v); var sb = K.Box(C(s)); sb.CornerRadiusTopLeft = sb.CornerRadiusTopRight = 4; DrawStyleBox(sb, new Rect2(_k == ChartKind.Stacked ? x0 : x0 + s * bw + 1, y1, Math.Max(2, bw - 2), Math.Max(1, y0 - y1 - (_k == ChartKind.Stacked && s > 0 ? 1 : 0)))); }
            }
        else
            for (int s = 0; s < _s.Count; s++)
            {
                var pts = _s[s].values.Take(_l.Count).Select((v, i) => new Vector2(X(i) + Step / 2, Y(v))).ToArray(); if (pts.Length == 0) continue;
                if (_k == ChartKind.Area && pts.Length > 1) { var poly = pts.Append(new(pts[^1].X, Y(0))).Append(new(pts[0].X, Y(0))).ToArray(); var cols = poly.Select(p => Tokens.With(C(s), 0.26f * (1 - (p.Y - Top) / h))).ToArray(); if (poly.Select(p => p.Y).Distinct().Count() > 1) DrawPolygon(poly, cols); }
                if (pts.Length > 1) DrawPolyline(pts, C(s), 2, true); else DrawCircle(pts[0], 3, C(s), true, -1, true); if (_hot >= 0 && _hot < pts.Length) { DrawCircle(pts[_hot], 5, P.Card, true, -1, true); DrawCircle(pts[_hot], 3.5f, C(s), true, -1, true); }
            }
        if (_s.Count > 1) { float x = L; for (int s = 0; s < _s.Count; s++) { DrawStyleBox(K.Box(C(s), 2), new Rect2(x, 5, 9, 9)); DrawString(f, new(x + 14, 14), _s[s].name, HorizontalAlignment.Left, -1, 12, P.Text2); x += 26 + f.GetStringSize(_s[s].name, HorizontalAlignment.Left, -1, 12).X; } }
        if (_hot < 0) return; var g6 = Fonts.Get(600); var lines = _s.Select(s => (t: (_s.Count > 1 ? s.name + "  " : "") + (_hot < s.values.Length ? _f(s.values[_hot]) : "–"), 0)).Select(z => z.t).Prepend(_l[_hot]).ToList(); float tw = lines.Max(t => g6.GetStringSize(t, HorizontalAlignment.Left, -1, 12).X) + 20, th = lines.Count * 17 + 12; var at = new Vector2(Mathf.Clamp(X(_hot) + Step / 2 - tw / 2, 0, Size.X - tw), Top + 2);
        DrawStyleBox(K.Box(P.Card, 8, P.LineHi), new Rect2(at, new(tw, th))); for (int i = 0; i < lines.Count; i++) DrawString(i == 0 ? g6 : f, at + new Vector2(10, 18 + i * 17), lines[i], HorizontalAlignment.Left, -1, 12, i == 0 ? P.Text : P.Text2);
    }
}

public partial class MeterBar : Control
{
    readonly float _p; readonly Color _c;
    public MeterBar(float pct, Color c, float h) { _p = Mathf.Clamp(pct, 0, 100); _c = c; CustomMinimumSize = new Vector2(40, h); SizeFlagsHorizontal = SizeFlags.ExpandFill; SizeFlagsVertical = SizeFlags.ShrinkCenter; MouseFilter = MouseFilterEnum.Ignore; Resized += QueueRedraw; }
    public override void _Draw() { DrawStyleBox(K.Box(Tokens.With(Tokens.P.Text, 0.1f), Size.Y / 2), new Rect2(0, 0, Size.X, Size.Y)); if (_p > 0) DrawStyleBox(K.Box(_c, Size.Y / 2), new Rect2(0, 0, Math.Max(Size.Y, Size.X * _p / 100), Size.Y)); }
}
public partial class RingView : Control
{
    readonly float _p; readonly string _l; readonly string? _m; readonly Color _c;
    public RingView(float pct, string label, Color c, int size, string? middle = null) { _m = middle; _p = Mathf.Clamp(pct, 0, 100); _l = label; _c = c; CustomMinimumSize = new Vector2(size, size); SizeFlagsVertical = SizeFlags.ShrinkCenter; SizeFlagsHorizontal = SizeFlags.ShrinkCenter; MouseFilter = MouseFilterEnum.Ignore; }
    public override void _Draw() { float s = Size.X, w = s * 0.1f; var c = Size / 2; DrawArc(c, s / 2 - w / 2, 0, Mathf.Tau, 72, Tokens.With(Tokens.P.Text, 0.1f), w, true); if (_p > 0) DrawArc(c, s / 2 - w / 2, -Mathf.Pi / 2, -Mathf.Pi / 2 + Mathf.Tau * _p / 100, 72, _c, w, true); var f = Fonts.Get(700); int fs = (int)(s * (_m != null && _m.Length > 3 ? 0.2f : 0.25f)); var t = _m ?? $"{_p:0}"; var ts = f.GetStringSize(t, HorizontalAlignment.Left, -1, fs); DrawString(f, c + new Vector2(-ts.X / 2, fs * (_l == "" ? 0.36f : 0.2f)), t, HorizontalAlignment.Left, -1, fs, Tokens.P.Text); if (_l != "") { var g = Fonts.Get(500); int ls = Math.Max(10, (int)(s * (_m != null ? 0.08f : 0.11f))); var lw = g.GetStringSize(_l, HorizontalAlignment.Left, -1, ls).X; DrawString(g, c + new Vector2(-lw / 2, fs * 0.2f + ls + 3), _l, HorizontalAlignment.Left, -1, ls, Tokens.P.Muted); } }
}
public partial class SparkView : Control
{
    readonly double[] _p; readonly Color _c;
    public SparkView(double[] p, Color c) { _p = p; _c = c; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsVertical = SizeFlags.ShrinkCenter; Resized += QueueRedraw; }
    public override void _Draw() { if (_p.Length < 2) return; double lo = _p.Min(), hi = _p.Max(); if (hi - lo < 1e-9) hi = lo + 1; DrawPolyline(_p.Select((v, i) => new Vector2(Size.X * i / (_p.Length - 1), 2 + (Size.Y - 4) * (float)(1 - (v - lo) / (hi - lo)))).ToArray(), _c, 1.8f, true); }
}
