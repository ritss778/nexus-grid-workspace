// The picture in the snipping tool's editor and everything drawn on it. Marks are kept as shapes, so they can be moved and
// undone; they become part of the picture only when it is copied, saved or sent.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Godot;

namespace Nexus.Shell.Ui;

public sealed class Mark
{
    public string Kind = "pen", Text = ""; public List<Vector2> Pts = new(); public Color Col; public float W = 4; public int N; public Texture2D? Blur;
    public Mark Copy() => new() { Kind = Kind, Text = Text, Pts = new(Pts), Col = Col, W = W, N = N, Blur = Blur };
    public Rect2 Box { get { if (Pts.Count == 0) return new(); var a = Pts[0]; var b = a; foreach (var p in Pts) { a = a.Min(p); b = b.Max(p); } if (Kind == "step") return new(a - Vector2.One * StepR, Vector2.One * StepR * 2); if (Kind == "text") return new(a, Fonts.Get(700).GetMultilineStringSize(Text, HorizontalAlignment.Left, -1, FontPx) + new Vector2(16, 10)); return new(a, b - a); } }
    public float StepR => 11 + W * 2.2f; public int FontPx => (int)(14 + W * 3);
    public bool Hit(Vector2 p, float near)
    {
        if (Kind is "line" or "arrow" or "pen" or "marker") { for (int i = 1; i < Pts.Count; i++) if (Geometry2D.GetClosestPointToSegment(p, Pts[i - 1], Pts[i]).DistanceTo(p) < near + W) return true; return false; }
        if (Kind is "box" or "round") return Box.Grow(near + W).HasPoint(p) && !Box.Grow(-near - W).HasPoint(p); return Box.Grow(near).HasPoint(p);
    }
}

public partial class Markup : Control
{
    public Image Pic { get; private set; } public List<Mark> Marks { get; private set; } = new(); public string Tool = "arrow"; public Color Col = Tokens.Hex("#ff3b30"); public float W = 4; public Action? Changed; public Action<Vector2, Vector2>? Typing; public List<Rect2> Found = new();
    ImageTexture _tex; readonly List<(Image pic, List<Mark> marks)> _undo = new(), _redo = new(); Mark? _now, _sel; Vector2 _from; Rect2? _crop; bool _pan, _moved; float _z = 1; Vector2 _off; bool _fit = true; readonly bool _plain;
    public Markup(Image pic, bool plain = false) { Pic = pic; _tex = ImageTexture.CreateFromImage(pic); _plain = plain; ClipContents = !plain; MouseFilter = plain ? MouseFilterEnum.Ignore : MouseFilterEnum.Stop; FocusMode = plain ? FocusModeEnum.None : FocusModeEnum.All; TextureFilter = TextureFilterEnum.LinearWithMipmaps; Resized += () => { if (_fit) Fit(); }; }
    public float Zoom => _z; public bool CanUndo => _undo.Count > 0; public bool CanRedo => _redo.Count > 0; public Rect2? CropBox => _crop; public bool Picked => _sel != null;
    Vector2 Pix => Pic.GetSize();
    public void Fit() { if (_plain) return; _fit = true; _z = Math.Min(1f / GetWindow().ContentScaleFactor, Math.Min((Size.X - 48) / Pix.X, (Size.Y - 48) / Pix.Y)); if (_z <= 0) _z = 1; _off = (Size - Pix * _z) / 2; Tell(); }
    public void ZoomBy(float k, Vector2? at = null) { var a = at ?? Size / 2; var p = (a - _off) / _z; _fit = false; _z = Mathf.Clamp(_z * k, 0.05f, 16); _off = a - p * _z; Keep(); Tell(); }
    void Keep() { var s = Pix * _z; for (int i = 0; i < 2; i++) _off[i] = s[i] <= Size[i] ? (Size[i] - s[i]) / 2 : Mathf.Clamp(_off[i], Size[i] - s[i] - 24, 24); }
    void Tell() { QueueRedraw(); Changed?.Invoke(); }
    void Save() { _undo.Add((Pic, Marks.Select(m => m.Copy()).ToList())); if (_undo.Count > 60) _undo.RemoveAt(0); _redo.Clear(); }
    public void Undo() => Swap(_undo, _redo); public void Redo() => Swap(_redo, _undo);
    void Swap(List<(Image, List<Mark>)> a, List<(Image, List<Mark>)> b) { if (a.Count == 0) return; b.Add((Pic, Marks)); var (p, m) = a[^1]; a.RemoveAt(a.Count - 1); Marks = m; _sel = null; _crop = null; Found.Clear(); Put(p); Tell(); }
    void Put(Image p) { if (ReferenceEquals(p, Pic)) return; Pic = p; _tex = ImageTexture.CreateFromImage(p); if (_fit) Fit(); else Keep(); }
    public void Delete() { if (_sel == null) return; Save(); Marks.RemoveAll(m => ReferenceEquals(m, _sel)); _sel = null; Tell(); }
    public void Pick(string tool) { Tool = tool; _sel = null; _crop = null; if (tool != "text-copy") Found.Clear(); MouseDefaultCursorShape = tool == "move" ? CursorShape.Arrow : CursorShape.Cross; Tell(); }
    public void Recolour(Color c) { Col = c; if (_sel != null) { Save(); _sel.Col = c; } Tell(); }
    public void Resize(float w) { W = w; if (_sel != null) { Save(); _sel.W = w; } Tell(); }
    public void Crop() { if (_crop is not { } c) return; var r = Whole(c); if (r.Size.X < 4 || r.Size.Y < 4) return; Save(); var p = Pic.GetRegion(r); Marks = Marks.Select(m => { var k = m.Copy(); k.Pts = k.Pts.Select(q => q - (Vector2)r.Position).ToList(); return k; }).ToList(); _crop = null; _fit = true; Put(p); Tell(); }
    Rect2I Whole(Rect2 r) { r = r.Abs(); return new Rect2I((Vector2I)r.Position.Floor(), (Vector2I)r.Size.Ceil()).Intersection(new Rect2I(Vector2I.Zero, Pic.GetSize())); }
    public void AddText(Vector2 at, string text) { if (text.Trim() == "") return; Save(); Marks.Add(new Mark { Kind = "text", Text = text.Trim(), Pts = { at }, Col = Col, W = W }); Tell(); }
    /// <summary>Covers words completely (private details found by the text reader).</summary>
    public void Hide(IEnumerable<Rect2> l) { var a = l.ToList(); if (a.Count == 0) return; Save(); foreach (var r in a) Marks.Add(new Mark { Kind = "hide", Pts = { r.Position - Vector2.One * 3, r.End + Vector2.One * 3 } }); Tell(); }
    Texture2D? Coarse(Rect2 b) { var r = Whole(b); if (r.Size.X < 2 || r.Size.Y < 2) return null; int k = Math.Max(12, (int)(W * 4)); var i = Pic.GetRegion(r); i.Resize(Math.Max(1, r.Size.X / k), Math.Max(1, r.Size.Y / k), Image.Interpolation.Trilinear); return ImageTexture.CreateFromImage(i); }

    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton b)
        {
            var p = (b.Position - _off) / _z; if (b.ButtonIndex is MouseButton.WheelUp or MouseButton.WheelDown && b.Pressed) { bool up = b.ButtonIndex == MouseButton.WheelUp; if (b.CtrlPressed || _fit) ZoomBy(up ? 1.15f : 1 / 1.15f, b.Position); else { _off += (b.ShiftPressed ? Vector2.Right : Vector2.Down) * (up ? 60 : -60); Keep(); QueueRedraw(); } AcceptEvent(); return; }
            if (b.ButtonIndex is MouseButton.Middle or MouseButton.Right) { _pan = b.Pressed; _from = b.Position; AcceptEvent(); return; } if (b.ButtonIndex != MouseButton.Left) return; GrabFocus(); AcceptEvent();
            if (b.Pressed) Begin(p, b.Position); else End();
        }
        else if (e is InputEventMouseMotion m)
        {
            if (_pan) { _fit = false; _off += m.Relative; Keep(); QueueRedraw(); return; } var p = (m.Position - _off) / _z; if (Tool == "move" && _sel != null && (m.ButtonMask & MouseButtonMask.Left) != 0) { if (!_moved) { if (p.DistanceTo(_from) * _z < 3) return; Save(); _sel = Marks.Count > 0 ? _sel : null; _moved = true; } if (_sel != null) for (int i = 0; i < _sel.Pts.Count; i++) _sel.Pts[i] += p - _from; if (_sel?.Kind == "blur") _sel.Blur = Coarse(_sel.Box); _from = p; QueueRedraw(); return; }
            if (Tool == "crop" && _crop is { } c && (m.ButtonMask & MouseButtonMask.Left) != 0) { _crop = new(c.Position, p - c.Position); QueueRedraw(); return; } if (_now == null) return; if (_now.Kind is "pen" or "marker") { if (_now.Pts[^1].DistanceTo(p) * _z > 1.5f) _now.Pts.Add(p); } else _now.Pts[1] = m.ShiftPressed ? Straight(_now, p) : p; QueueRedraw();
        }
    }
    static Vector2 Straight(Mark m, Vector2 p) { var d = p - m.Pts[0]; if (m.Kind is "line" or "arrow") { float a = Mathf.Snapped(d.Angle(), Mathf.Pi / 4); return m.Pts[0] + Vector2.FromAngle(a) * d.Length(); } float s = Math.Max(Math.Abs(d.X), Math.Abs(d.Y)); return m.Pts[0] + new Vector2(d.X < 0 ? -s : s, d.Y < 0 ? -s : s); }
    void Begin(Vector2 p, Vector2 screen)
    {
        if (Tool == "move") { _sel = Marks.LastOrDefault(m => m.Hit(p, 6 / _z)); _from = p; _moved = false; Tell(); return; } if (Tool == "crop") { _crop = new(p, Vector2.Zero); Changed?.Invoke(); return; }
        if (Tool == "text") { Typing?.Invoke(p, screen); return; } if (Tool == "step") { Save(); Marks.Add(new Mark { Kind = "step", Pts = { p }, Col = Col, W = W, N = Marks.Where(m => m.Kind == "step").Select(m => m.N).DefaultIfEmpty(0).Max() + 1 }); Tell(); return; }
        if (Tool == "text-copy") return; _now = new Mark { Kind = Tool, Col = Col, W = W, Pts = { p, p } };
    }
    void End()
    {
        if (Tool == "crop") { if (_crop is { } c) { var r = Whole(c); _crop = r.Size.X < 4 || r.Size.Y < 4 ? null : r; } Tell(); return; } if (_now is not { } m) return; _now = null;
        if (m.Kind is not ("pen" or "marker") && m.Pts[0].DistanceTo(m.Pts[1]) * _z < 3) { QueueRedraw(); return; } if (m.Kind == "blur") m.Blur = Coarse(m.Box); Save(); Marks.Add(m); Tell();
    }

    public override void _Draw()
    {
        if (!_plain) { var r = new Rect2(_off, Pix * _z); var sh = K.Box(Colors.White, 2); sh.ShadowColor = new Color(0, 0, 0, 0.35f); sh.ShadowSize = 18; sh.ShadowOffset = new(0, 6); DrawStyleBox(sh, r); DrawSetTransform(_off, 0, Vector2.One * _z); }
        DrawTexture(_tex, Vector2.Zero); foreach (var m in Marks) One(m); if (_now != null) One(_now); if (_plain) return; float px = 1 / _z;
        foreach (var f in Found) DrawRect(f.Grow(2), Tokens.With(Tokens.P.Accent, 0.28f)); if (_sel != null) DrawRect(_sel.Box.Grow(6 * px), Tokens.P.Accent, false, 1.5f * px);
        if (_crop is { } c) { c = c.Abs(); var dim = new Color(0, 0, 0, 0.55f); DrawRect(new(0, 0, Pix.X, c.Position.Y), dim); DrawRect(new(0, c.End.Y, Pix.X, Pix.Y - c.End.Y), dim); DrawRect(new(0, c.Position.Y, c.Position.X, c.Size.Y), dim); DrawRect(new(c.End.X, c.Position.Y, Pix.X - c.End.X, c.Size.Y), dim); DrawRect(c, Colors.White, false, 1.5f * px); }
    }
    void One(Mark m)
    {
        var a = m.Pts[0]; var b = m.Pts[^1]; switch (m.Kind)
        {
            case "pen": Path(m.Pts, m.Col, m.W); break;
            case "marker": if (m.Pts.Count > 1) DrawPolyline(m.Pts.ToArray(), new Color(m.Col, 0.38f), m.W * 5, true); break;
            case "line": DrawLine(a, b, m.Col, m.W, true); DrawCircle(a, m.W / 2, m.Col, true, -1, true); DrawCircle(b, m.W / 2, m.Col, true, -1, true); break;
            case "arrow": { var d = (b - a).Normalized(); float h = 9 + m.W * 3.2f, len = Math.Min(h, a.DistanceTo(b)); var n = d.Orthogonal() * len * 0.52f; DrawCircle(a, m.W / 2, m.Col, true, -1, true); DrawLine(a, b - d * len * 0.8f, m.Col, m.W, true); DrawColoredPolygon(new[] { b, b - d * len + n, b - d * len * 0.78f, b - d * len - n }, m.Col); DrawPolyline(new[] { b, b - d * len + n, b - d * len * 0.78f, b - d * len - n, b }, m.Col, 1, true); break; }
            case "box": { var s = K.Box(Colors.Transparent, Math.Min(8, m.W * 1.6f), m.Col, Math.Max(1, (int)m.W)); DrawStyleBox(s, m.Box.Grow(m.W / 2)); break; }
            case "round": { var r = m.Box; var c = r.GetCenter(); var pts = new Vector2[73]; for (int i = 0; i < 73; i++) pts[i] = c + new Vector2(Mathf.Cos(i / 72f * Mathf.Tau) * r.Size.X / 2, Mathf.Sin(i / 72f * Mathf.Tau) * r.Size.Y / 2); DrawPolyline(pts, m.Col, m.W, true); break; }
            case "hide": DrawRect(m.Box, Tokens.Hex("#111418")); break;
            case "blur": if (m.Blur != null) DrawTextureRect(m.Blur, (Rect2)Whole(m.Box), false); else DrawRect(m.Box, new Color(0.5f, 0.5f, 0.5f, 0.5f)); break;
            case "step": { var ink = Ink(m.Col); DrawCircle(a, m.StepR + 2, new Color(1, 1, 1, 0.95f), true, -1, true); DrawCircle(a, m.StepR, m.Col, true, -1, true); var f = Fonts.Get(700); int fs = (int)(m.StepR * 1.15f); var z = f.GetStringSize(m.N.ToString(), HorizontalAlignment.Left, -1, fs); DrawString(f, a + new Vector2(-z.X / 2, f.GetAscent(fs) - f.GetHeight(fs) / 2), m.N.ToString(), HorizontalAlignment.Left, -1, fs, ink); break; }
            case "text": { var f = Fonts.Get(700); DrawStyleBox(K.Box(m.Col, 6), m.Box); DrawMultilineString(f, a + new Vector2(8, 5 + f.GetAscent(m.FontPx)), m.Text, HorizontalAlignment.Left, -1, m.FontPx, -1, Ink(m.Col)); break; }
        }
    }
    static Color Ink(Color c) => c.Luminance > 0.6f ? Tokens.Hex("#111418") : Colors.White;
    void Path(List<Vector2> p, Color c, float w) { if (p.Count > 1) DrawPolyline(p.ToArray(), c, w, true); DrawCircle(p[0], w / 2, c, true, -1, true); DrawCircle(p[^1], w / 2, c, true, -1, true); }

    /// <summary>The finished picture in its own size, with all marks in it.</summary>
    public async Task<Image> Finished()
    {
        if (Marks.Count == 0) return Pic; var vp = new SubViewport { Size = Pic.GetSize(), RenderTargetUpdateMode = SubViewport.UpdateMode.Once, Disable3D = true, Msaa2D = Viewport.Msaa.Msaa4X }; var c = new Markup(Pic, true) { Marks = Marks, Size = Pic.GetSize() }; vp.AddChild(c); AddChild(vp);
        await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw); await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw); var i = vp.GetTexture().GetImage(); vp.QueueFree(); i.Convert(Image.Format.Rgba8); return i;
    }
}
