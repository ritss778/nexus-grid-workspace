// UI kit: fonts that follow the browser's font stack, the dashboard's Lucide icons, rounded panels and small builders.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Godot;

namespace Nexus.Shell.Ui;

public static class Fonts
{
    // Same order as the dashboard's CSS (--st-font): on office PCs without Inter this lands on Segoe UI, like Edge does.
    static readonly string[] Stack = { "Inter", "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", "Roboto", "Noto Sans", "DejaVu Sans", "sans-serif" };
    static readonly string[] Mono = { "Cascadia Mono", "Cascadia Code", "Consolas", "DejaVu Sans Mono", "monospace" };
    static readonly Dictionary<int, Font> Cache = new();
    static Font? _mono;

    public static Font Get(int weight = 400)
    {
        weight = System.Math.Clamp(weight, 100, 900);
        if (Cache.TryGetValue(weight, out var f)) return f;
        var sf = new SystemFont
        {
            FontNames = Stack, FontWeight = weight, FontItalic = false,
            Antialiasing = TextServer.FontAntialiasing.Gray, Hinting = TextServer.Hinting.Light,
            SubpixelPositioning = TextServer.SubpixelPositioning.OneHalf, GenerateMipmaps = false, AllowSystemFallback = true,
            MultichannelSignedDistanceField = false, ForceAutohinter = false,
        };
        Cache[weight] = sf;
        return sf;
    }
    static readonly Dictionary<int, Font> TightCache = new();
    /// <summary>Headlines and big numbers: the web sets them with letter-spacing -0.02 to -0.03 em, about one pixel closer.</summary>
    public static Font Tight(int weight, int px = -1) { int k = weight * 10 - px; if (TightCache.TryGetValue(k, out var f)) return f; var v = new FontVariation { BaseFont = Get(weight) }; v.SetSpacing(TextServer.SpacingType.Glyph, px); return TightCache[k] = v; }
    static Font? _monoBold; public static Font MonoBold => _monoBold ??= new SystemFont { FontNames = Mono, FontWeight = 700, Antialiasing = TextServer.FontAntialiasing.Gray, Hinting = TextServer.Hinting.Light };
    public static Font MonoFont => _mono ??= new SystemFont { FontNames = Mono, Antialiasing = TextServer.FontAntialiasing.Gray, Hinting = TextServer.Hinting.Light };
}

public static class Icons
{
    static Dictionary<string, string>? _svg;
    static readonly Dictionary<string, Texture2D> Cache = new();
    public static float Scale = 1f;

    static Dictionary<string, string> Svg
    {
        get
        {
            if (_svg != null) return _svg;
            using var f = FileAccess.Open("res://assets/icons/icons.json", FileAccess.ModeFlags.Read);
            _svg = JsonSerializer.Deserialize<Dictionary<string, string>>(f.GetAsText()) ?? new();
            return _svg;
        }
    }
    /// <summary>Names for the icon picker: the dashboard's own line icons.</summary>
    public static IEnumerable<string> Names => Svg.Keys.Where(k => !k.Contains(':')).OrderBy(k => k, StringComparer.Ordinal);
    public static bool Has(string name) => Svg.ContainsKey(name) || Svg.ContainsKey("lucide:" + name);

    /// <summary>The icon drawn at <paramref name="px"/> CSS pixels in one colour (the dashboard uses the name map in components/bits.tsx, then plain Lucide names).</summary>
    public static Texture2D Tex(string name, int px, Color c)
    {
        var key = $"{name}|{px}|{c.ToHtml()}|{Scale}";
        if (Cache.TryGetValue(key, out var t)) return t;
        var flat = System.Text.RegularExpressions.Regex.Replace(name, "-([0-9])", "$1");        // grid-3x3 is stored as grid3x3
        if (!Svg.TryGetValue(name, out var svg) && !Svg.TryGetValue("lucide:" + name, out svg) && !Svg.TryGetValue(flat, out svg)) svg = Svg.GetValueOrDefault("circle") ?? Svg["lucide:info"];
        var hex = "#" + c.ToHtml(false);
        svg = svg.Replace("currentColor", hex);
        if (c.A < 0.999f) svg = svg.Replace("<svg ", $"<svg opacity=\"{c.A.ToString(System.Globalization.CultureInfo.InvariantCulture)}\" ");
        var img = new Image();
        var own = System.Text.RegularExpressions.Regex.Match(svg, "^<svg[^>]*? width=\"([0-9.]+)\""); var native = own.Success && float.TryParse(own.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture, out var nw) && nw > 0 ? nw : 24f;        // the empty-page drawings are 64 wide
        img.LoadSvgFromString(svg, px * Scale / native);
        var tex = ImageTexture.CreateFromImage(img);
        Cache[key] = tex;
        return tex;
    }

    public static TextureRect Rect(string name, int px, Color c)
    {
        var r = new TextureRect
        {
            Texture = Tex(name, px, c), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepCentered,
            CustomMinimumSize = new Vector2(px, px), MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter,
        };
        return r;
    }
    /// <summary>A one-colour logo given as an SVG path on a 24×24 grid.</summary>
    public static TextureRect Shape(string path, int px, Color c)
    {
        var key = $"path:{path.GetHashCode()}|{px}|{c.ToHtml()}|{Scale}"; if (!Cache.TryGetValue(key, out var t)) { var img = new Image(); img.LoadSvgFromString($"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"24\" height=\"24\"><path d=\"{path}\" fill=\"#{c.ToHtml(false)}\"/></svg>", px * Scale / 24f); Cache[key] = t = ImageTexture.CreateFromImage(img); }
        return new TextureRect { Texture = t, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, CustomMinimumSize = new Vector2(px, px), MouseFilter = Control.MouseFilterEnum.Ignore };
    }
    public static void Clear() => Cache.Clear();
}

public static class K
{
    public static Palette P => Tokens.P;

    public static StyleBoxFlat Box(Color bg, float radius = 0, Color? border = null, int bw = 1, float padH = 0, float padV = 0)
    {
        var s = new StyleBoxFlat
        {
            BgColor = bg, AntiAliasing = true, AntiAliasingSize = 0.75f, CornerDetail = radius > 10 ? 12 : 8,
            ContentMarginLeft = padH, ContentMarginRight = padH, ContentMarginTop = padV, ContentMarginBottom = padV,
        };
        s.SetCornerRadiusAll((int)System.MathF.Round(radius));
        if (border is Color b)
        {
            s.BorderColor = b; s.SetBorderWidthAll(bw);       // CSS: the border takes room inside the box, before the padding
            s.ContentMarginLeft += bw; s.ContentMarginRight += bw; s.ContentMarginTop += bw; s.ContentMarginBottom += bw;
        }
        return s;
    }
    public static StyleBoxEmpty Empty(float l = 0, float t = 0, float r = 0, float b = 0) =>
        new() { ContentMarginLeft = l, ContentMarginTop = t, ContentMarginRight = r, ContentMarginBottom = b };

    public static Label Text(string s, float size, Color color, int weight = 400, float lineH = 0)
    {
        var l = new Label
        {
            Text = s, MouseFilter = Control.MouseFilterEnum.Ignore, VerticalAlignment = VerticalAlignment.Center,
            LabelSettings = new LabelSettings { Font = Fonts.Get(weight), FontSize = (int)System.MathF.Floor(size + 0.5f), FontColor = color },
        };
        if (lineH > 0) l.LabelSettings.LineSpacing = lineH - size * 1.2f;
        return l;
    }
    public static Label Ellipsis(this Label l) { l.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; l.ClipText = true; l.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return l; }

    public static HBoxContainer H(int gap = 0, Control.SizeFlags v = Control.SizeFlags.Fill)
    {
        var h = new HBoxContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        h.AddThemeConstantOverride("separation", gap);
        return h;
    }
    public static VBoxContainer V(int gap = 0)
    {
        var v = new VBoxContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        v.AddThemeConstantOverride("separation", gap);
        return v;
    }
    public static MarginContainer Pad(float l, float t, float r, float b, Control? child = null)
    {
        var m = new MarginContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        m.AddThemeConstantOverride("margin_left", (int)l); m.AddThemeConstantOverride("margin_top", (int)t);
        m.AddThemeConstantOverride("margin_right", (int)r); m.AddThemeConstantOverride("margin_bottom", (int)b);
        if (child != null) m.AddChild(child);
        return m;
    }
    public static PanelContainer Panel(StyleBox sb, Control? child = null)
    {
        var p = new PanelContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        p.AddThemeStyleboxOverride("panel", sb);
        if (child != null) p.AddChild(child);
        return p;
    }
    public static Control Spacer(float w = 0, float h = 0, bool expand = false)
    {
        var c = new Control { CustomMinimumSize = new Vector2(w, h), MouseFilter = Control.MouseFilterEnum.Ignore };
        if (expand) c.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        return c;
    }
    public static T Fixed<T>(this T c, float w, float h) where T : Control { c.CustomMinimumSize = new Vector2(w, h); return c; }
    /// <summary>Puts a child in and returns the parent, for one-line rows.</summary>
    public static T With<T>(this T c, Control child) where T : Control { c.AddChild(child); return c; }
    public static T Grow<T>(this T c) where T : Control { c.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return c; }
    public static T ShrinkH<T>(this T c) where T : Control { c.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; return c; }
    public static T Center<T>(this T c) where T : Control { c.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; return c; }
    public static T At<T>(this T c, float x, float y, float w, float h) where T : Control
    {
        c.Position = new Vector2(x, y); c.Size = new Vector2(w, h);
        return c;
    }
}

/// <summary>A clickable area that styles itself for normal / hover / pressed and calls back on click (the dashboard reacts on press).</summary>
public partial class Hit : PanelContainer
{
    public StyleBox? Normal, Hover, Down;
    public System.Action? Click;
    public string Tip = "";
    bool _in, _down, _ring;

    public Hit() { MouseFilter = MouseFilterEnum.Stop; MouseDefaultCursorShape = CursorShape.PointingHand; FocusMode = FocusModeEnum.All; }
    public override void _Ready()
    {
        if (Tip != "") TooltipText = Tip;
        MouseEntered += () => { _in = true; Restyle(); };
        MouseExited += () => { _in = false; _down = false; Restyle(); };
        if (Click == null) FocusMode = FocusModeEnum.None;
        FocusEntered += () => { _ring = !Input.IsMouseButtonPressed(MouseButton.Left); QueueRedraw(); };        // the ring is for the keyboard, as :focus-visible
        FocusExited += () => { _ring = false; QueueRedraw(); };
        Restyle();
    }
    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton mb && mb.ButtonIndex == MouseButton.Left)
        {
            if (mb.Pressed) { _down = true; Restyle(); }
            else if (_down) { _down = false; Restyle(); if (_in) Click?.Invoke(); }
            AcceptEvent();
        }
        else if (e is InputEventKey { Pressed: true, Echo: false, Keycode: Key.Enter or Key.KpEnter or Key.Space } && HasFocus() && Click != null) { AcceptEvent(); Click(); }
    }
    public override void _Draw()
    {
        if (!_ring) return; var r = Normal is StyleBoxFlat f ? f.CornerRadiusTopLeft : 8; DrawStyleBox(K.Box(Colors.Transparent, r + 2, Tokens.P.Accent, 2), new Rect2(-2, -2, Size.X + 4, Size.Y + 4));
    }
    public void Restyle()
    {
        var s = _down && Down != null ? Down : _in && Hover != null ? Hover : Normal;
        AddThemeStyleboxOverride("panel", s ?? new StyleBoxEmpty());
    }
}
