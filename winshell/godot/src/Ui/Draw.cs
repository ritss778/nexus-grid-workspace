// Drawn surfaces the dashboard gets from CSS: gradient tiles (avatars, the NEXUS-GRID mark), frosted bars (backdrop-filter),
// the wallpaper (object-fit: cover) and its blurred copy that frosted surfaces sample at their screen position.
using System;
using System.Collections.Generic;
using Godot;

namespace Nexus.Shell.Ui;

static class Shaders
{
    const string Common = @"
float sd_round_box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
";
    public static readonly Shader Grad = Make(@"shader_type canvas_item;
uniform vec2 size = vec2(64.0);
uniform float radius = 8.0;
uniform vec4 c1 = vec4(1.0);
uniform vec4 c2 = vec4(1.0);
uniform float angle_deg = 145.0;
uniform vec4 border_color = vec4(0.0);
uniform float border_width = 0.0;
uniform float hilite = 0.0;
" + Common + @"
void fragment() {
    vec2 p = UV * size - size * 0.5;
    float d = sd_round_box(p, size * 0.5, radius);
    float aa = max(fwidth(d), 0.0001);
    float inside = 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, d);
    float a = radians(angle_deg);
    vec2 dir = vec2(sin(a), -cos(a));
    float len = abs(size.x * sin(a)) + abs(size.y * cos(a));
    float t = clamp(dot(p, dir) / len + 0.5, 0.0, 1.0);
    vec4 col = mix(c1, c2, t);
    if (hilite > 0.0) {
        float top = p.y + size.y * 0.5;
        float band = 1.0 - smoothstep(0.0, 1.2, top);
        col.rgb = mix(col.rgb, vec3(1.0), band * hilite);
    }
    if (border_width > 0.0) {
        float ring = smoothstep(-border_width - 0.5 * aa, -border_width + 0.5 * aa, d);
        col = mix(col, vec4(border_color.rgb, 1.0), ring * border_color.a);
    }
    COLOR = vec4(col.rgb, col.a * inside);
}");

    // Frosted surface: the blurred wallpaper at this screen position, then the surface colour on top, clipped to a rounded box.
    public static readonly Shader Frost = Make(@"shader_type canvas_item;
uniform sampler2D blurred : filter_linear;
uniform vec2 screen_px = vec2(1280.0, 800.0);
uniform vec2 size = vec2(64.0);
uniform float radius = 0.0;
uniform vec4 tint = vec4(0.0, 0.0, 0.0, 0.86);
uniform float has_wall = 1.0;
uniform vec4 part = vec4(0.0, 0.0, 1.0, 1.0);        // where this window sits on the desktop (0..1): the dock has a window of its own
" + Common + @"
void fragment() {
    vec2 p = UV * size - size * 0.5;
    float d = sd_round_box(p, size * 0.5, radius);
    float aa = max(fwidth(d), 0.0001);
    float inside = radius > 0.0 ? 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, d) : 1.0;
    vec3 under = texture(blurred, SCREEN_UV * part.zw + part.xy).rgb;
    vec3 col = mix(under, tint.rgb, has_wall > 0.5 ? tint.a : 1.0);
    COLOR = vec4(col, inside * (has_wall > 0.5 ? 1.0 : tint.a));
}");

    static Shader Make(string code) => new() { Code = code };
}

/// <summary>A rounded tile filled with a CSS-style linear gradient (angle as in CSS: 0 = to top, 90 = to right).</summary>
public partial class GradTile : Control
{
    readonly ShaderMaterial _m = new() { Shader = Shaders.Grad };
    public GradTile(Color c1, Color c2, float radius, float angle = 145, float hilite = 0, Color? border = null, float bw = 0)
    {
        Material = _m; MouseFilter = MouseFilterEnum.Ignore;
        _m.SetShaderParameter("c1", c1); _m.SetShaderParameter("c2", c2);
        _m.SetShaderParameter("radius", radius); _m.SetShaderParameter("angle_deg", angle); _m.SetShaderParameter("hilite", hilite);
        if (border is Color b) { _m.SetShaderParameter("border_color", b); _m.SetShaderParameter("border_width", bw); }
        Resized += () => _m.SetShaderParameter("size", Size);
    }
    public void SetColors(Color c1, Color c2) { _m.SetShaderParameter("c1", c1); _m.SetShaderParameter("c2", c2); }
    public override void _Draw() => DrawRect(new Rect2(Vector2.Zero, Size), Colors.White);
}

/// <summary>backdrop-filter: blur + a translucent colour. Samples the shared blurred wallpaper, so it costs one texture read per pixel.</summary>
public partial class Frost : Control
{
    readonly ShaderMaterial _m = new() { Shader = Shaders.Frost };
    public Frost(Color tint, float radius = 0)
    {
        Material = _m; MouseFilter = MouseFilterEnum.Ignore;
        _m.SetShaderParameter("tint", tint); _m.SetShaderParameter("radius", radius);
        Resized += () => _m.SetShaderParameter("size", Size);
        Wall.Changed += Rebind; Rebind();
    }
    public override void _ExitTree() => Wall.Changed -= Rebind;
    void Rebind()
    {
        if (Wall.Backdrop is Texture2D b) _m.SetShaderParameter("blurred", b);
        _m.SetShaderParameter("has_wall", Wall.Backdrop != null ? 1f : 0f);
        _m.SetShaderParameter("screen_px", Wall.ScreenPx);
    }
    public void SetTint(Color c) => _m.SetShaderParameter("tint", c);
    public void SetPart(Rect2 r) => _m.SetShaderParameter("part", new Vector4(r.Position.X, r.Position.Y, r.Size.X, r.Size.Y));
    public override void _Draw() => DrawRect(new Rect2(Vector2.Zero, Size), Colors.White);
}

/// <summary>The wallpaper: drawn like CSS object-fit: cover, plus a blurred copy (10 px, saturate 1.4) for frosted surfaces.</summary>
public static class Wall
{
    public static Image? Source { get; private set; }
    public static ImageTexture? Cover { get; private set; }
    public static ImageTexture? Blurred { get; private set; }
    /// <summary>What frosted surfaces sample: the moving blurred copy of a live wallpaper, or the blurred picture.</summary>
    public static Texture2D? Backdrop => _live ?? Blurred;
    static Texture2D? _live;
    public static void SetLive(Texture2D? t) { _live = t; Changed?.Invoke(); }
    public static Vector2 ScreenPx { get; private set; } = new(1280, 800);
    public static event Action? Changed;

    public static void Set(Image? img, Vector2 screenPx)
    {
        Source = img; ScreenPx = screenPx;
        Rebuild();
    }
    public static void Resize(Vector2 screenPx)
    {
        if ((screenPx - ScreenPx).LengthSquared() < 1) return;
        ScreenPx = screenPx; Rebuild();
    }
    static void Rebuild()
    {
        if (Source == null) { Cover = null; Blurred = null; Changed?.Invoke(); return; }
        int W = Math.Max(1, (int)ScreenPx.X), H = Math.Max(1, (int)ScreenPx.Y);
        var src = (Image)Source.Duplicate();
        if (src.IsCompressed()) src.Decompress();
        src.Convert(Image.Format.Rgba8);
        float s = Math.Max((float)W / src.GetWidth(), (float)H / src.GetHeight());
        int sw = Math.Max(W, (int)Math.Ceiling(src.GetWidth() * s)), sh = Math.Max(H, (int)Math.Ceiling(src.GetHeight() * s));
        src.Resize(sw, sh, Image.Interpolation.Cubic);
        var cover = Image.CreateEmpty(W, H, false, Image.Format.Rgba8);
        cover.BlitRect(src, new Rect2I((sw - W) / 2, (sh - H) / 2, W, H), Vector2I.Zero);
        Cover = ImageTexture.CreateFromImage(cover);
        // blur at quarter size (a 10 px CSS blur is 2.5 px there), then scale back up: smooth and cheap
        var small = (Image)cover.Duplicate();
        int qw = Math.Max(1, W / 4), qh = Math.Max(1, H / 4);
        small.Resize(qw, qh, Image.Interpolation.Bilinear);
        var data = small.GetData();
        for (int pass = 0; pass < 3; pass++) { BoxBlur(data, qw, qh, 2, true); BoxBlur(data, qw, qh, 2, false); }
        Saturate(data, 1.4f);
        var blurred = Image.CreateFromData(qw, qh, false, Image.Format.Rgba8, data);
        blurred.Resize(W, H, Image.Interpolation.Bilinear);
        Blurred = ImageTexture.CreateFromImage(blurred);
        Changed?.Invoke();
    }
    static void BoxBlur(byte[] d, int w, int h, int r, bool horiz)
    {
        var tmp = new byte[d.Length];
        int n = horiz ? w : h, m = horiz ? h : w;
        for (int j = 0; j < m; j++)
        {
            for (int c = 0; c < 3; c++)
            {
                int sum = 0;
                for (int k = -r; k <= r; k++) sum += d[Idx(Math.Clamp(k, 0, n - 1), j, c)];
                for (int i = 0; i < n; i++)
                {
                    tmp[Idx(i, j, c)] = (byte)(sum / (2 * r + 1));
                    sum += d[Idx(Math.Min(i + r + 1, n - 1), j, c)] - d[Idx(Math.Max(i - r, 0), j, c)];
                }
            }
            for (int i = 0; i < n; i++) tmp[Idx(i, j, 3)] = 255;
        }
        Buffer.BlockCopy(tmp, 0, d, 0, d.Length);
        int Idx(int i, int j, int c) => horiz ? (j * w + i) * 4 + c : (i * w + j) * 4 + c;
    }
    static void Saturate(byte[] d, float s)
    {
        // CSS saturate(): the filter-effects matrix
        float a = 0.213f + 0.787f * s, b = 0.715f - 0.715f * s, c = 0.072f - 0.072f * s;
        float e = 0.213f - 0.213f * s, f = 0.715f + 0.285f * s, g = 0.072f - 0.072f * s;
        float h = 0.213f - 0.213f * s, i2 = 0.715f - 0.715f * s, j = 0.072f + 0.928f * s;
        for (int i = 0; i < d.Length; i += 4)
        {
            float R = d[i], G = d[i + 1], B = d[i + 2];
            d[i] = (byte)Math.Clamp(a * R + b * G + c * B, 0, 255);
            d[i + 1] = (byte)Math.Clamp(e * R + f * G + g * B, 0, 255);
            d[i + 2] = (byte)Math.Clamp(h * R + i2 * G + j * B, 0, 255);
        }
    }
}

/// <summary>The light on the upper half of a page header's icon tile (.phead-ic::after).</summary>
public partial class Gloss : Control
{
    public Gloss() { MouseFilter = MouseFilterEnum.Ignore; Resized += QueueRedraw; }
    public override void _Draw()
    {
        float h = Size.Y * 0.55f; float a = Tokens.P.Dark ? 0.34f : 0.5f; int n = (int)h;
        for (int y = 0; y < n; y++) { float r = 9, dx = y < r ? r - Mathf.Sqrt(Mathf.Max(0, r * r - (r - y) * (r - y))) : 0, bx = y > n - r ? r - Mathf.Sqrt(Mathf.Max(0, r * r - (y - (n - r)) * (y - (n - r)))) : 0; var x = Mathf.Max(dx, bx); DrawRect(new Rect2(x, y, Size.X - 2 * x, 1), new Color(1, 1, 1, a * (1 - y / h))); }
    }
}
/// <summary>A box with a dashed edge: "nothing here".</summary>
public partial class DashPanel : PanelContainer
{
    readonly float _r; readonly Color _c;
    public DashPanel(float radius, Color line, Control inside, float padV = 20) { _r = radius; _c = line; MouseFilter = MouseFilterEnum.Ignore; SizeFlagsHorizontal = SizeFlags.ExpandFill; AddThemeStyleboxOverride("panel", K.Box(Tokens.With(Tokens.P.Accent, 0.05f), radius, null, 0, 16, padV)); AddChild(inside); Resized += QueueRedraw; }
    public override void _Draw()
    {
        var p = new List<Vector2>(); float w = Size.X - 1, h = Size.Y - 1, r = Mathf.Min(_r, Mathf.Min(w, h) / 2);
        void Arc(Vector2 c, float a) { for (int i = 0; i <= 8; i++) { var t = a + Mathf.Pi / 2 * i / 8; p.Add(c + new Vector2(Mathf.Cos(t), Mathf.Sin(t)) * r + new Vector2(0.5f, 0.5f)); } }
        Arc(new(w - r, h - r), 0); Arc(new(r, h - r), Mathf.Pi / 2); Arc(new(r, r), Mathf.Pi); Arc(new(w - r, r), Mathf.Pi * 1.5f); p.Add(p[0]);
        const float Dash = 3, Gap = 3; float left = Dash; bool on = true;
        for (int i = 1; i < p.Count; i++) { var a = p[i - 1]; var b = p[i]; float len = a.DistanceTo(b), at = 0; while (at < len) { float st = Mathf.Min(left, len - at); if (on) DrawLine(a.Lerp(b, at / len), a.Lerp(b, (at + st) / len), _c, 1); at += st; left -= st; if (left <= 0.001f) { on = !on; left = on ? Dash : Gap; } } }
    }
}
