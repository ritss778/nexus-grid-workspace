// Containers the web gets from CSS grid: equal columns that wrap by width, and table rows with shared column widths.
using System;
using System.Collections.Generic;
using System.Linq;
using Godot;

namespace Nexus.Shell.Ui;

/// <summary>grid-template-columns: repeat(auto-fill, minmax(min, 1fr)). Each row is as tall as its tallest cell.</summary>
public partial class AutoGrid : Container
{
    readonly float _min; readonly int _gap, _max; readonly bool _fit; float _h;
    public AutoGrid(float min, int gap = 12, int max = 99, bool fit = false) { _min = min; _gap = gap; _max = max; _fit = fit; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsHorizontal = SizeFlags.ExpandFill; }
    public int Columns(int kids) { int c = Math.Clamp((int)((Size.X + _gap) / (_min + _gap)), 1, _max); return _fit ? Math.Max(1, Math.Min(c, kids)) : c; }
    public override Vector2 _GetMinimumSize() => new(0, _h);
    public override void _Notification(int what)
    {
        if (what != NotificationSortChildren) return;
        var kids = GetChildren().OfType<Control>().Where(c => c.Visible && !c.IsQueuedForDeletion()).ToList(); if (kids.Count == 0) { if (_h != 0) { _h = 0; UpdateMinimumSize(); } return; }
        int cols = Columns(kids.Count); float w = (Size.X - _gap * (cols - 1)) / cols, y = 0;
        for (int i = 0; i < kids.Count; i += cols)
        {
            var row = kids.Skip(i).Take(cols).ToList(); foreach (var c in row) if (Math.Abs(c.Size.X - w) > 0.5f) c.Size = new Vector2(w, 0);      // let wrapped text find its height first
            float h = row.Max(c => c.GetCombinedMinimumSize().Y); for (int k = 0; k < row.Count; k++) FitChildInRect(row[k], new Rect2(k * (w + _gap), y, w, h)); y += h + _gap;
        }
        y -= _gap; if (Math.Abs(y - _h) > 0.5f) { _h = y; UpdateMinimumSize(); }
    }
}

/// <summary>max-width: the child is centred and never wider than <c>max</c>, and it may get narrower than that.</summary>
public partial class MaxWidth : Container
{
    readonly float _max; float _h;
    public MaxWidth(float max, Control child) { _max = max; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsHorizontal = SizeFlags.ExpandFill; AddChild(child); }
    public override Vector2 _GetMinimumSize() => new(0, _h);
    public override void _Notification(int what)
    {
        if (what != NotificationSortChildren || GetChildCount() == 0 || GetChild(0) is not Control c) return; float w = Math.Min(_max, Size.X); if (Math.Abs(c.Size.X - w) > 0.5f) c.Size = new Vector2(w, 0);
        float h = c.GetCombinedMinimumSize().Y; FitChildInRect(c, new Rect2((Size.X - w) / 2, 0, w, h)); if (Math.Abs(h - _h) > 0.5f) { _h = h; UpdateMinimumSize(); }
    }
}

/// <summary>Side by side with weights ("2fr 1fr"); under each other when there is less than <c>stack</c> px.</summary>
public partial class Columns2 : Container
{
    readonly float[] _w; readonly int _gap; readonly float _stack; float _h;
    public Columns2(float[] weights, int gap = 12, float stack = 640) { _w = weights; _gap = gap; _stack = stack; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsHorizontal = SizeFlags.ExpandFill; }
    public override Vector2 _GetMinimumSize() => new(0, _h);
    public override void _Notification(int what)
    {
        if (what != NotificationSortChildren) return;
        var kids = GetChildren().OfType<Control>().Where(c => c.Visible && !c.IsQueuedForDeletion()).ToList(); float y = 0;
        if (Size.X < _stack) foreach (var c in kids) { if (Math.Abs(c.Size.X - Size.X) > 0.5f) c.Size = new Vector2(Size.X, 0); float h = c.GetCombinedMinimumSize().Y; FitChildInRect(c, new Rect2(0, y, Size.X, h)); y += h + _gap; }
        else
        {
            float total = _w.Take(kids.Count).Sum(), free = Size.X - _gap * (kids.Count - 1), x = 0; var ws = kids.Select((_, i) => free * _w[i] / total).ToList();
            for (int i = 0; i < kids.Count; i++) if (Math.Abs(kids[i].Size.X - ws[i]) > 0.5f) kids[i].Size = new Vector2(ws[i], 0);
            if (Nexus.Shell.Env.Preview) for (int i = 0; i < kids.Count; i++) Wide(kids[i], ws[i]);
            float h = kids.Count == 0 ? 0 : kids.Max(c => c.GetCombinedMinimumSize().Y);
            for (int i = 0; i < kids.Count; i++) { FitChildInRect(kids[i], new Rect2(x, 0, ws[i], (kids[i].SizeFlagsVertical & SizeFlags.Fill) != 0 ? h : kids[i].GetCombinedMinimumSize().Y)); x += ws[i] + _gap; }
            y = h + _gap;
        }
        y -= _gap; if (y < 0) y = 0; if (Math.Abs(y - _h) > 0.5f) { _h = y; UpdateMinimumSize(); }
    }
    /// <summary>Preview only: names the innermost control that pushes a column wider than it may be.</summary>
    static void Wide(Control c, float w)
    {
        if (c.GetCombinedMinimumSize().X <= w + 1) return; var x = c; string path = "";
        while (x.GetChildren().OfType<Control>().Where(k => k.Visible).OrderByDescending(k => k.GetCombinedMinimumSize().X).FirstOrDefault() is { } n && n.GetCombinedMinimumSize().X > w * 0.5f) { x = n; path += "/" + n.GetType().Name; }
        Nexus.Shell.Data.Log.W($"too wide: {c.GetCombinedMinimumSize().X:0} in {w:0} px: {path} {(x is Label l ? l.Text : "")} min {x.CustomMinimumSize}");
    }
}

/// <summary>One table row: cells take the column widths (px when fixed, the rest shared by weight).</summary>
public partial class CellRow : Container
{
    readonly Col[] _c; public float MinH;
    public CellRow(Col[] c, float minH) { _c = c; MinH = minH; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsHorizontal = SizeFlags.ExpandFill; }
    public static float[] Widths(Col[] c, float total)
    {
        float fix = c.Where(x => x.W > 0).Sum(x => x.W), flex = c.Where(x => x.W <= 0).Sum(x => x.Flex), left = Math.Max(0, total - fix);
        float k = fix > total && fix > 0 ? total / fix : 1; return c.Select(x => x.W > 0 ? x.W * k : left * x.Flex / Math.Max(0.01f, flex)).ToArray();
    }
    public override Vector2 _GetMinimumSize() { float h = MinH; foreach (var c in GetChildren().OfType<Control>()) h = Math.Max(h, c.GetCombinedMinimumSize().Y + 12); return new(0, h); }
    public override void _Notification(int what)
    {
        if (what != NotificationSortChildren) return; var w = Widths(_c, Size.X); float x = 0; var k = GetChildren().OfType<Control>().ToList();
        for (int i = 0; i < k.Count && i < w.Length; i++) { float ch = k[i].GetCombinedMinimumSize().Y; FitChildInRect(k[i], new Rect2(x + 12, (Size.Y - ch) / 2, Math.Max(8, w[i] - 16), ch)); x += w[i]; }
    }
}

/// <summary>A table column. Val gives text, a number (sorted as a number) or a Control.</summary>
public sealed record Col(string Title, Func<System.Text.Json.Nodes.JsonNode, object?> Val, float W = 0, float Flex = 1, bool Right = false, Func<System.Text.Json.Nodes.JsonNode, object?>? Sort = null, int Weight = 400, bool Muted = false);
