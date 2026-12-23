// Form controls drawn like the dashboard's: slider, colour swatch, gradient dot, dashed ring, scroll area, text field, switch.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Godot;

namespace Nexus.Shell.Ui;

public partial class GSlider : Control
{
    public float Min, Max = 100, Value; public Action<float>? Changed; public Action<float>? Released;
    bool _drag, _hover; static Palette P => Tokens.P;
    public GSlider(float min, float max, float value, Action<float>? changed = null, Action<float>? released = null)
    { Min = min; Max = max; Value = value; Changed = changed; Released = released; CustomMinimumSize = new Vector2(60, 24); MouseFilter = MouseFilterEnum.Stop; MouseDefaultCursorShape = CursorShape.PointingHand; FocusMode = FocusModeEnum.All; MouseEntered += () => { _hover = true; QueueRedraw(); }; MouseExited += () => { _hover = false; QueueRedraw(); }; FocusEntered += QueueRedraw; FocusExited += QueueRedraw; }
    void Set(float v) { v = Mathf.Clamp(Mathf.Round(v), Min, Max); if (v == Value) return; Value = v; QueueRedraw(); Changed?.Invoke(v); }
    public override void _GuiInput(InputEvent e)
    {
        float At(float x) => Min + (Max - Min) * Mathf.Clamp((x - 8) / Math.Max(1, Size.X - 16), 0, 1);
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b) { _drag = b.Pressed; if (b.Pressed) { GrabFocus(); Set(At(b.Position.X)); } else Released?.Invoke(Value); QueueRedraw(); AcceptEvent(); }
        else if (e is InputEventMouseMotion m && _drag) { Set(At(m.Position.X)); AcceptEvent(); }
        else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.WheelUp } && HasFocus()) { Set(Value + (Max - Min) / 50); Released?.Invoke(Value); AcceptEvent(); }
        else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.WheelDown } && HasFocus()) { Set(Value - (Max - Min) / 50); Released?.Invoke(Value); AcceptEvent(); }
        else if (e is InputEventKey { Pressed: true } k && k.Keycode is Key.Left or Key.Right) { Set(Value + (((InputEventKey)e).Keycode == Key.Right ? 1 : -1) * Math.Max(1, (Max - Min) / 50)); Released?.Invoke(Value); AcceptEvent(); }
    }
    public override void _Draw()
    {
        float y = Size.Y / 2, x = 8 + (Size.X - 16) * (Value - Min) / Math.Max(0.001f, Max - Min);
        DrawStyleBox(K.Box(P.LineHi, 3), new Rect2(0, y - 3, Size.X, 6));
        DrawStyleBox(K.Box(P.Accent, 3), new Rect2(0, y - 3, x, 6));
        if (HasFocus()) DrawCircle(new Vector2(x, y), 12, Tokens.With(P.Accent, 0.22f), true, -1, true);
        DrawCircle(new Vector2(x, y), _drag || _hover ? 9 : 8, P.Accent, true, -1, true);
    }
}

public partial class Field1 : LineEdit
{
    public Field1(string placeholder, float size = 14, string text = "", bool secret = false)
    {
        var P = Tokens.P; PlaceholderText = placeholder; Text = text; Secret = secret; CaretBlink = true; SizeFlagsHorizontal = SizeFlags.ExpandFill;
        AddThemeFontOverride("font", Fonts.Get(400)); AddThemeFontSizeOverride("font_size", (int)size);
        AddThemeColorOverride("font_color", P.Text); AddThemeColorOverride("font_placeholder_color", P.Muted); AddThemeColorOverride("caret_color", P.Text); AddThemeColorOverride("selection_color", Tokens.With(P.Accent, 0.35f));
    }
    public Field1 Bare() { foreach (var st in new[] { "normal", "focus", "read_only" }) AddThemeStyleboxOverride(st, K.Empty(0, 0, 0, 0)); return this; }
    public Field1 Boxed()
    {
        var P = Tokens.P; AddThemeStyleboxOverride("normal", K.Box(P.Card, 8, P.Line, 1, 10, 7)); AddThemeStyleboxOverride("read_only", K.Box(P.Bg2, 8, P.Line, 1, 10, 7));
        var f = K.Box(P.Card, 8, P.Accent, 1, 10, 7); f.ShadowColor = Tokens.With(P.Accent, 0.22f); f.ShadowSize = 3; AddThemeStyleboxOverride("focus", f); CustomMinimumSize = new Vector2(0, 36); return this;
    }
}

public partial class Scroll : ScrollContainer
{
    public Scroll(Control content)
    {
        HorizontalScrollMode = ScrollMode.Disabled; SizeFlagsVertical = SizeFlags.ExpandFill; SizeFlagsHorizontal = SizeFlags.ExpandFill; ScrollDeadzone = 8;
        AddThemeStyleboxOverride("panel", new StyleBoxEmpty()); Style(GetVScrollBar()); content.SizeFlagsHorizontal = SizeFlags.ExpandFill; AddChild(content);
    }
    public static void Style(ScrollBar b)
    {
        var g = Tokens.P.Dark ? Tokens.Hex("#4b4f55") : Tokens.Hex("#c1c8d2");
        b.AddThemeStyleboxOverride("scroll", K.Empty()); b.AddThemeStyleboxOverride("scroll_focus", K.Empty());
        b.AddThemeStyleboxOverride("grabber", K.Box(g, 4)); b.AddThemeStyleboxOverride("grabber_highlight", K.Box(g.Lightened(0.15f), 4)); b.AddThemeStyleboxOverride("grabber_pressed", K.Box(g.Lightened(0.25f), 4));
        b.CustomMinimumSize = new Vector2(8, 0);
    }
}

public partial class Toggle : Control
{
    public bool On; public Action<bool>? Changed; float _k; static Palette P => Tokens.P;
    public Toggle(bool on, Action<bool>? changed) { On = on; Changed = changed; _k = on ? 1 : 0; CustomMinimumSize = new Vector2(40, 24); MouseFilter = MouseFilterEnum.Stop; MouseDefaultCursorShape = CursorShape.PointingHand; SizeFlagsVertical = SizeFlags.ShrinkCenter; }
    public override void _GuiInput(InputEvent e) { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left }) { On = !On; Changed?.Invoke(On); AcceptEvent(); QueueRedraw(); } }
    public override void _Process(double d) { float t = On ? 1 : 0; if (_k == t) return; _k = Mathf.MoveToward(_k, t, (float)d * 7); QueueRedraw(); }
    public override void _Draw() { DrawStyleBox(K.Box(P.LineHi.Lerp(P.Accent, _k), 12), new Rect2(0, 0, 40, 24)); DrawCircle(new Vector2(12 + 16 * _k, 12), 9, Colors.White, true, -1, true); }
}

/// <summary>A dashboard app tile (.ga-ic): the app's colour at 20% on the card, a thin ring, and the icon 30% lighter.</summary>
/// <summary>Known values in a list under a text field while typing (the web's datalist). Arrows and Enter pick one; other text is allowed too.</summary>
public sealed partial class Known : PanelContainer
{
    static Palette P => Tokens.P; Field1 _e = null!; List<string> _all = new(); Action<string> _pick = null!; VBoxContainer _v = null!; List<string> _now = new(); int _at = -1; bool _set;
    public static void Attach(Field1 e, List<string> all, Action<string> pick)
    {
        if (all.Count == 0) return; Known? k = null;
        void Show() { if (k == null || !GodotObject.IsInstanceValid(k)) { k = new Known { _e = e, _all = all, _pick = pick, TopLevel = true, ZIndex = 60 }; k.AddThemeStyleboxOverride("panel", Shell.Overlay.SheetBox(10, 5)); k._v = K.V(0); k.AddChild(k._v); e.AddChild(k); } k.Fill(); }
        e.FocusEntered += Show; e.TextChanged += _ => Show(); e.FocusExited += () => { if (k != null && GodotObject.IsInstanceValid(k)) k.GetTree()?.CreateTimer(0.15).Connect("timeout", Callable.From(() => { if (GodotObject.IsInstanceValid(k)) k.Visible = false; })); };
        e.GuiInput += ev => { if (k is not { Visible: true } || ev is not InputEventKey { Pressed: true } key) return; if (key.Keycode is Key.Down or Key.Up) { k._at = Math.Clamp(k._at + (key.Keycode == Key.Down ? 1 : -1), 0, k._now.Count - 1); k.Rows(); e.AcceptEvent(); } else if (key.Keycode is Key.Enter or Key.KpEnter && k._at >= 0) { k.Take(k._now[k._at]); e.AcceptEvent(); } else if (key.Keycode == Key.Escape) { k.Visible = false; e.AcceptEvent(); } };
    }
    void Take(string s) { _set = true; _e.Text = s; _e.CaretColumn = s.Length; _pick(s); _set = false; Visible = false; }
    void Fill() { if (_set) return; var q = _e.Text.Trim(); _now = _all.Where(x => q == "" || x.Contains(q, StringComparison.OrdinalIgnoreCase)).Where(x => x != q).Take(8).ToList(); _at = -1; Visible = _now.Count > 0; if (Visible) Rows(); }
    void Rows()
    {
        foreach (var c in _v.GetChildren()) { _v.RemoveChild(c); c.QueueFree(); }
        for (int i = 0; i < _now.Count; i++) { var s = _now[i]; var h = new Hit { Normal = i == _at ? K.Box(P.CardSoft, 6) : K.Empty(), Hover = K.Box(P.CardSoft, 6), Click = () => Take(s), CustomMinimumSize = new Vector2(0, 32) }; h.AddChild(K.Pad(10, 0, 10, 0, K.Text(s, 13, P.Text).Ellipsis())); _v.AddChild(h); h.FocusMode = FocusModeEnum.None; }
        var g = _e.GetGlobalRect(); Size = new Vector2(g.Size.X, 0); CustomMinimumSize = new Vector2(g.Size.X, 0); float hgt = _now.Count * 32 + 12; var vp = GetViewportRect().Size; GlobalPosition = new Vector2(g.Position.X, g.End.Y + 4 + hgt > vp.Y ? g.Position.Y - 4 - hgt : g.End.Y + 4);
    }
}

/// <summary>An app's tile (web: icons/AppIcon.tsx): its product's logo, the 3D picture or a line icon, on a plate in the app's colour. The Icon settings page decides which.</summary>
public static class AppTile
{
    static readonly Dictionary<string, Texture2D?> Pics = new();
    static JsonObject? _own; static string _raw = "?";
    /// <summary>The person's own choice for single apps: {id: {kind, name|key, colour}}.</summary>
    public static JsonObject Own { get { var r = Data.Local.Get("ga-icon-own"); if (r != _raw) { _raw = r; try { _own = JsonNode.Parse(r) as JsonObject; } catch { _own = null; } } return _own ??= new(); } }
    public static void Choose(string id, JsonObject? pick) { var o = Own; if (pick == null) o.Remove(id); else o[id] = pick; Data.Local.Set("ga-icon-own", _raw = o.ToJsonString()); }
    /// <param name="id">The app's address as the launcher knows it (/today, ext:https://…); "" = a plain line icon.</param>
    public static Control Make(string icon, Color hue, int size, string id = "", JsonNode? pick = null)
    {
        var P = Tokens.P; var o = pick ?? (id == "" ? null : Own[id]); var t = id == "" ? null : Data.Nav.Model?["tiles"]?[id]; string logos = Data.Local.Get("ga-icon-logos", "theme"), pack = Data.Local.Get("ga-icon-pack", "line"), tint = Data.Local.Get("ga-icon-tint", "app");
        string brand = o.Txt("kind") == "brand" ? o.Txt("key") : o == null && logos != "off" ? t.Txt("brand") : "", d3 = o.Txt("kind") == "3d" ? (Data.Nav.Icons?["d3"]).Txt(o.Txt("name")) : o == null && brand == "" && (pack == "3d" || pack == "auto" && P.Dark) ? t.Txt("d3") : "";
        if (o.Txt("kind") == "line") icon = o.Txt("name", icon); if (tint == "accent") hue = P.Accent; else if (tint == "mono") hue = P.Muted;
        var fg = tint == "mono" ? P.Text2 : P.Dark ? Tokens.Mix(hue, Colors.White, 0.3f) : Tokens.Mix(P.Text, hue, 0.82f); var b = brand == "" ? null : Data.Nav.Icons?["brands"]?[brand]; bool colour = b != null && (logos == "brand" || b.Txt("path") == "" || o.IsOn("colour")), own = colour || d3 != "";
        var bg = tint == "mono" ? P.CardSoft : own ? Tokens.Mix(P.Dark ? P.Card : P.CardSoft, hue, P.Dark ? 0.17f : 0.07f) : Tokens.Mix(P.Card, hue, P.Dark ? 0.2f : 0.13f);
        var p = K.Panel(K.Box(bg, size * 0.28f, tint == "mono" ? P.Line : Tokens.With(hue, P.Dark ? 0.3f : 0.2f)), new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }); var c = p.GetChild(0);
        if (d3 != "") c.AddChild(Pic($"/app/icons/3d/{d3}.webp", size * 0.74f));
        else if (colour && b.Txt("color") != "") c.AddChild(Pic("/app" + b.Txt("color"), size * 0.6f));
        else if (b != null && b.Txt("path") != "") c.AddChild(Icons.Shape(b.Txt("path"), Mathf.RoundToInt(size * 0.5f), colour && b.Txt("hex") != "" ? Tokens.Hex(b.Txt("hex")) : fg));
        else c.AddChild(Icons.Rect(icon, Mathf.RoundToInt(size * 0.46f), fg));
        return p.Fixed(size, size).Center().ShrinkH();
    }
    /// <summary>A picture from the dashboard at a fixed size, loaded once and kept.</summary>
    public static TextureRect Pic(string path, float px)
    {
        var r = new TextureRect { ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, CustomMinimumSize = new Vector2(px, px), MouseFilter = Control.MouseFilterEnum.Ignore };
        if (Pics.TryGetValue(path, out var have)) r.Texture = have; else _ = Fetch(path, px, r); return r;
    }
    static async Task Fetch(string path, float px, TextureRect r)
    {
        var d = await Data.Api.Bytes(path); if (d == null) return; var img = new Image(); if (path.EndsWith(".svg")) { var txt = System.Text.Encoding.UTF8.GetString(d); var m = System.Text.RegularExpressions.Regex.Match(txt, "viewBox=\"[-\\d.]+[ ,]+[-\\d.]+[ ,]+([\\d.]+)"); float w = m.Success ? float.Parse(m.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture) : 24; txt = System.Text.RegularExpressions.Regex.Replace(txt, "(<svg[^>]*?) (?:width|height)=\"[^\"]*\"", "$1"); txt = System.Text.RegularExpressions.Regex.Replace(txt, "(<svg[^>]*?) (?:width|height)=\"[^\"]*\"", "$1"); if (img.LoadSvgFromString(txt, px * 2 * Icons.Scale / Math.Max(w, 1)) != Error.Ok) return; }
        else if ((path.EndsWith(".webp") ? img.LoadWebpFromBuffer(d) : img.LoadPngFromBuffer(d)) != Error.Ok) return; else img.GenerateMipmaps();
        var t = ImageTexture.CreateFromImage(img); Pics[path] = t; if (GodotObject.IsInstanceValid(r)) r.Texture = t;
    }
}
