// Orbit diagram for Device 360 (web: components/fx.tsx Orbit): connected services circling the device core; click a node to jump.
using System;
using System.Collections.Generic;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public sealed partial class DevicesOrbit : Control
{
    public sealed record OrbitNode(string Key, string Label, string Icon, Color Color, int Value);

    readonly string _center;
    readonly float _hue;
    readonly IReadOnlyList<OrbitNode> _nodes;
    readonly Action<string>? _onPick;
    readonly List<Rect2> _hits = new();
    double _angle;
    int _hover = -1;
    bool _pointerIn;

    public DevicesOrbit(string center, float hue, IReadOnlyList<OrbitNode> nodes, Action<string>? onPick)
    {
        _center = center;
        _hue = hue;
        _nodes = nodes;
        _onPick = onPick;
        CustomMinimumSize = new Vector2(280, 220);
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        SizeFlagsVertical = SizeFlags.ShrinkCenter;
        MouseFilter = MouseFilterEnum.Stop;
        MouseDefaultCursorShape = CursorShape.Arrow;
        MouseEntered += () => { _pointerIn = true; SetProcess(false); };
        MouseExited += () =>
        {
            _pointerIn = false;
            if (_hover != -1) { _hover = -1; QueueRedraw(); }
            UpdateProcessing();
        };
        Resized += QueueRedraw;
    }

    public override void _Ready() => UpdateProcessing();

    void UpdateProcessing()
    {
        bool animate = Look.Effects != "light" && !_pointerIn && IsVisibleInTree();
        SetProcess(animate);
    }

    public override void _Notification(int what)
    {
        if (what == NotificationVisibilityChanged) UpdateProcessing();
    }

    public override void _Process(double delta)
    {
        if (Look.Effects == "light" || _pointerIn || !IsVisibleInTree())
        {
            SetProcess(false);
            return;
        }
        _angle += delta * 0.12;
        if (_angle > Mathf.Tau) _angle -= Mathf.Tau;
        QueueRedraw();
    }

    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseMotion mm)
        {
            int found = -1;
            for (int i = _hits.Count - 1; i >= 0; i--)
                if (_hits[i].HasPoint(mm.Position)) { found = i; break; }
            if (found != _hover)
            {
                _hover = found;
                MouseDefaultCursorShape = found >= 0 ? CursorShape.PointingHand : CursorShape.Arrow;
                TooltipText = found >= 0
                    ? $"{_nodes[found].Label}: {(_nodes[found].Value < 0 ? "unavailable" : _nodes[found].Value)}"
                    : "";
                QueueRedraw();
            }
        }
        else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left } mb)
        {
            for (int i = _hits.Count - 1; i >= 0; i--)
            {
                if (_hits[i].HasPoint(mb.Position))
                {
                    _onPick?.Invoke(_nodes[i].Key);
                    AcceptEvent();
                    return;
                }
            }
        }
    }

    public override void _Draw()
    {
        var p = Tokens.P;
        var sz = Size;
        if (sz.X < 100 || sz.Y < 80) return;

        var c = sz * 0.5f;
        float rx = Math.Min(sz.X * 0.42f, 155f);
        float tilt = _nodes.Count > 6 ? 0.58f : 0.46f;
        float ry = Math.Min(sz.Y * 0.38f, rx * tilt);
        var coreColor = Tokens.Hsl(_hue, 0.72, p.Dark ? 0.58 : 0.48);

        // Two elliptical orbit rings
        DrawEllipseArc(c, rx, ry, Tokens.With(coreColor, p.Dark ? 0.28f : 0.22f), 1.4f);
        DrawEllipseArc(c, rx * 0.68f, ry * 0.68f, Tokens.With(p.LineHi, 0.6f), 1f);

        // Center glowing core
        DrawCircle(c, 34, Tokens.With(coreColor, 0.14f), true, -1, true);
        DrawCircle(c, 26, Tokens.With(coreColor, 0.24f), true, -1, true);
        DrawStyleBox(K.Box(Tokens.Mix(p.Card, coreColor, 0.28f), 22, Tokens.With(coreColor, 0.7f), 2),
            new Rect2(c - new Vector2(22, 22), new Vector2(44, 44)));
        var cf = Fonts.Get(700);
        var cts = cf.GetStringSize(_center, HorizontalAlignment.Left, -1, 12);
        DrawString(cf, c + new Vector2(-cts.X * 0.5f, 4.5f), _center, HorizontalAlignment.Left, -1, 12, p.Text);

        // Sort nodes by depth (z) so nearer ones draw on top
        var order = new List<(int idx, double t, float x, float y, float z, float scale, float alpha)>(_nodes.Count);
        for (int i = 0; i < _nodes.Count; i++)
        {
            double t = _angle + (double)i / Math.Max(1, _nodes.Count) * Mathf.Tau;
            float z = (float)Math.Sin(t);
            float x = c.X + (float)Math.Cos(t) * rx;
            float y = c.Y + z * ry;
            float sc = 0.78f + (z + 1f) * 0.15f;
            float al = 0.58f + (z + 1f) * 0.21f;
            order.Add((i, t, x, y, z, sc, al));
        }
        order.Sort((a, b) => a.z.CompareTo(b.z));

        _hits.Clear();
        var hitBuffer = new Rect2[_nodes.Count];
        var bf = Fonts.Get(700);
        var lf = Fonts.Get(500);

        foreach (var item in order)
        {
            var n = _nodes[item.idx];
            bool hot = item.idx == _hover;
            float nw = 62f * item.scale;
            float nh = 50f * item.scale;
            var rect = new Rect2(item.x - nw * 0.5f, item.y - nh * 0.5f, nw, nh);
            hitBuffer[item.idx] = rect;

            float alpha = hot ? 1f : n.Value == 0 ? item.alpha * 0.78f : n.Value < 0 ? item.alpha * 0.55f : item.alpha;
            var nc = n.Color;
            var bg = Tokens.With(Tokens.Mix(p.Card, nc, hot ? 0.22f : 0.1f), alpha);
            var bd = Tokens.With(hot ? nc : Tokens.Mix(p.Line, nc, 0.4f), alpha);
            DrawStyleBox(K.Box(bg, 11 * item.scale, bd, hot ? 2 : 1), rect);

            // Icon plate inside node
            float icSize = 20f * item.scale;
            var icTex = Icons.Tex(n.Icon, Math.Max(12, (int)MathF.Round(icSize * 0.7f)), Tokens.With(nc, alpha));
            var icPos = new Vector2(rect.Position.X + 8f * item.scale, rect.Position.Y + 8f * item.scale);
            if (icTex != null)
                DrawTextureRect(icTex, new Rect2(icPos, new Vector2(icSize * 0.72f, icSize * 0.72f)), false);

            // Count value
            var valStr = n.Value < 0 ? "–" : n.Value.ToString();
            int vSize = Math.Max(10, (int)MathF.Round(12f * item.scale));
            DrawString(bf, new Vector2(rect.End.X - bf.GetStringSize(valStr, HorizontalAlignment.Left, -1, vSize).X - 8f * item.scale,
                rect.Position.Y + 20f * item.scale), valStr, HorizontalAlignment.Left, -1, vSize, Tokens.With(p.Text, alpha));

            // Label
            int lSize = Math.Max(9, (int)MathF.Round(10f * item.scale));
            var lText = n.Label.Length > 10 ? n.Label[..9] + "…" : n.Label;
            var ls = lf.GetStringSize(lText, HorizontalAlignment.Left, -1, lSize);
            DrawString(lf, new Vector2(rect.Position.X + (rect.Size.X - ls.X) * 0.5f, rect.End.Y - 8f * item.scale),
                lText, HorizontalAlignment.Left, -1, lSize, Tokens.With(p.Muted, alpha));
        }

        _hits.AddRange(hitBuffer);
    }

    void DrawEllipseArc(Vector2 center, float rx, float ry, Color col, float width)
    {
        const int segs = 64;
        var pts = new Vector2[segs + 1];
        for (int i = 0; i <= segs; i++)
        {
            float a = (float)i / segs * Mathf.Tau;
            pts[i] = new Vector2(center.X + MathF.Cos(a) * rx, center.Y + MathF.Sin(a) * ry);
        }
        DrawPolyline(pts, col, width, true);
    }
}
