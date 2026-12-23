// Live and still wallpapers, the same set as the web (components/LiveWallpaper.tsx + studio.css .st-wall):
//   off · living · aurora · waves · network · stars · slideshow · media:<file> (picture or video) · url:<https picture>
// Whatever is shown is also rendered small and blurred, for the frosted surfaces above it. Videos play from the .ogv copy the
// dashboard makes (POST /media/wall/shell), kept in the Windows profile so they are downloaded once.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Godot;

namespace Nexus.Shell.Ui;

public partial class WallView : Control
{
    string _mode = "";
    bool _calm;
    Control _main = null!;
    ColorRect _dim = null!;
    Field? _field;
    VideoStreamPlayer? _video;
    TextureRect? _videoRect;
    readonly List<SubViewport> _vps = new();
    List<string> _slides = new();
    int _slide;
    double _slideT;
    CancellationTokenSource _cts = new();

    /// <summary>False on the second and further displays: they show the same wallpaper but feed no frosted surfaces.</summary>
    public bool Main { get; init; } = true;
    static WallView? _first;
    void SetWall(Image? img) { if (Main) Wall.Set(img, Physical()); }

    public static bool IsVideo(string f) => Regex.IsMatch(f, "\\.(mp4|webm|mov|m4v|mkv)(\\?|$)", RegexOptions.IgnoreCase);

    public override void _Ready()
    {
        if (Main) _first = this;
        SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); MouseFilter = MouseFilterEnum.Ignore;
        _main = new Control { MouseFilter = MouseFilterEnum.Ignore }; _main.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); AddChild(_main);
        _dim = new ColorRect { Color = new Color(0, 0, 0, Look.Dim), MouseFilter = MouseFilterEnum.Ignore }; _dim.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); AddChild(_dim);
        Resized += () => { if (_mode is "network" or "stars" or "waves") Set(_mode, true); };
    }
    public override void _ExitTree() { _cts.Cancel(); }
    public void SetDim(float v) => _dim.Color = new Color(0, 0, 0, v);

    /// <summary>Shows a wallpaper. Called again after a theme or accent change so the drawn ones pick up the colours.</summary>
    public void Set(string mode, bool force = false)
    {
        bool calm = Look.Effects == "light";
        if (!force && mode == _mode && calm == _calm) return;
        bool sameMedia = mode == _mode && (mode.StartsWith("media:") || mode == "slideshow" || mode.StartsWith("url:"));
        _mode = mode; _calm = calm; _still = 0;
        if (sameMedia) return;                                       // a picture or video does not depend on the theme
        _cts.Cancel(); _cts = new CancellationTokenSource();
        Clear();
        switch (mode)
        {
            case "living": case "aurora": Live(() => new Sky(mode == "aurora", _calm)); break;
            case "waves": case "network": case "stars":
                _field = new Field(mode, Size, _calm);
                Live(() => new FieldView(_field)); break;
            case "slideshow": _ = Slideshow(_cts.Token); break;
            default:
                if (mode.StartsWith("media:")) _ = Media(mode[6..], _cts.Token);
                else if (mode.StartsWith("url:https://")) _ = FromUrl(mode[4..], _cts.Token);
                else SetWall(null);
                break;
        }
    }

    Vector2 Physical() => GetViewportRect().Size * GetWindow().ContentScaleFactor;

    void Clear()
    {
        foreach (var c in _main.GetChildren()) c.QueueFree();
        foreach (var v in _vps) v.QueueFree();
        _vps.Clear(); _field = null; _video = null; _videoRect = null; _slides = new();
        if (Main) Wall.SetLive(null);
    }

    // ---- pictures ----
    async Task Media(string file, CancellationToken ct)
    {
        if (!Regex.IsMatch(file, "^[a-f0-9]{16}p?\\.(jpg|mp4)$")) { SetWall(null); return; }
        if (IsVideo(file)) { await PlayVideo(file[..16], ct); return; }
        Picture(await Api.Bytes("/app/svc/media/wall/f/" + file, ct), ct);
    }
    async Task FromUrl(string url, CancellationToken ct)
    {
        // an outside picture: fetched without the dashboard session, 40 MB at most
        try
        {
            using var h = new System.Net.Http.HttpClient { Timeout = TimeSpan.FromSeconds(30), MaxResponseContentBufferSize = 40 << 20 };
            Picture(await h.GetByteArrayAsync(url, ct), ct);
        }
        catch (Exception e) { Log.W("wallpaper url: " + e.Message); }
    }
    static Image? Decode(byte[] b)
    {
        var img = new Image();
        var e = b.Length < 12 ? Error.FileCorrupt : b[0] == 0xFF ? img.LoadJpgFromBuffer(b) : b[0] == 0x89 ? img.LoadPngFromBuffer(b) : img.LoadWebpFromBuffer(b);
        return e == Error.Ok ? img : null;
    }
    void Picture(byte[]? b, CancellationToken ct)
    {
        if (ct.IsCancellationRequested || !IsInstanceValid(this) || b == null || Decode(b) is not Image img) return;
        SetWall(img); var own = Main ? null : ImageTexture.CreateFromImage(img);
        var old = _main.GetChildren().OfType<TextureRect>().ToList();
        var t = new TextureRect { Texture = own ?? Wall.Cover, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = MouseFilterEnum.Ignore };
        t.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _main.AddChild(t);
        if (own == null) {
        void Swap() { if (IsInstanceValid(t)) t.Texture = Wall.Cover; }
        Wall.Changed += Swap; t.TreeExited += () => Wall.Changed -= Swap; }
        if (old.Count == 0) return;
        t.Modulate = new Color(1, 1, 1, 0);                          // slideshow: cross-fade, then drop the previous picture
        var tw = CreateTween(); tw.TweenProperty(t, "modulate:a", 1f, 0.6);
        tw.TweenCallback(Callable.From(() => { foreach (var o in old) if (IsInstanceValid(o)) o.QueueFree(); }));
    }
    async Task Slideshow(CancellationToken ct)
    {
        var d = await Api.Get("/app/svc/media/wall/list", ct);
        if (ct.IsCancellationRequested) return;
        _slides = d.List("items").Where(i => i.Txt("kind") != "video" && i.Txt("url") != "").Select(i => i.Txt("url").Split('/')[^1]).ToList();
        _slide = 0; _slideT = 0;
        if (_slides.Count > 0) await Media(_slides[0], ct); else SetWall(null);
    }

    // ---- video ----
    async Task PlayVideo(string id, CancellationToken ct)
    {
        // the still picture first, so the desktop is never empty while the video arrives
        Picture(await Api.Bytes($"/app/svc/media/wall/f/{id}p.jpg", ct), ct);
        if (!Main)
        {
            // one decoder for all displays: wait for the main display's video and show the same frames
            while (!ct.IsCancellationRequested && IsInstanceValid(this) && (_first?._video == null || _first._videoRect == null)) await Task.Delay(500, ct).ContinueWith(_ => { });
            if (ct.IsCancellationRequested || !IsInstanceValid(this)) return;
            _videoRect = new TextureRect { Texture = _first!._video!.GetVideoTexture(), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = MouseFilterEnum.Ignore };
            _videoRect.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _main.AddChild(_videoRect); return;
        }
        var dir = ProjectSettings.GlobalizePath("user://wall"); System.IO.Directory.CreateDirectory(dir);
        var file = System.IO.Path.Combine(dir, id + ".ogv");
        if (!System.IO.File.Exists(file))
        {
            for (int i = 0; i < 400 && !ct.IsCancellationRequested; i++)
            {
                var r = await Api.Media("shell", new System.Net.Http.StringContent(new JsonObject { ["id"] = id }.ToJsonString(), Encoding.UTF8, "application/json"), ct);
                if (r.Txt("status") == "ready") { if (!await Api.Download($"/app/svc/media/wall/f/{id}.ogv", file, ct)) return; break; }
                if (r.Txt("error") != "") return;
                await Task.Delay(3000, ct).ContinueWith(_ => { });
            }
            Prune(dir, file);
        }
        if (ct.IsCancellationRequested || !IsInstanceValid(this) || !System.IO.File.Exists(file)) return;
        _video = new VideoStreamPlayer { Stream = new VideoStreamTheora { File = "user://wall/" + id + ".ogv" }, Loop = true, VolumeDb = -80, MouseFilter = MouseFilterEnum.Ignore, Modulate = Colors.Transparent, Size = new Vector2(2, 2), Expand = true };
        _main.AddChild(_video); _video.Play();
        await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame); await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
        if (ct.IsCancellationRequested || !IsInstanceValid(_video)) return;
        TextureRect Rect() { var t = new TextureRect { Texture = _video!.GetVideoTexture(), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = MouseFilterEnum.Ignore }; t.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); return t; }
        _videoRect = Rect(); _main.AddChild(_videoRect);
        Blur(Rect());
        if (_calm) _video.Paused = true;
        Log.I("live wallpaper playing");
    }
    static void Prune(string dir, string keep)
    {
        // at most four videos stay on the PC
        try { foreach (var f in new System.IO.DirectoryInfo(dir).GetFiles("*.ogv").Where(f => f.FullName != keep).OrderByDescending(f => f.LastWriteTimeUtc).Skip(3)) f.Delete(); } catch { }
    }

    // ---- drawn wallpapers ----
    void Live(Func<Control> make)
    {
        SetWall(null);
        var c = make(); c.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); c.MouseFilter = MouseFilterEnum.Ignore; _main.AddChild(c);
        if (!Main) return;
        var copy = make(); copy.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        Blur(copy);
    }
    /// <summary>Renders the wallpaper again at quarter size and blurs it (10 px, saturate 1.4): the moving backdrop for Frost.</summary>
    void Blur(Control content)
    {
        var small = new Vector2I(Math.Max(64, (int)Size.X / 4), Math.Max(40, (int)Size.Y / 4));
        SubViewport Vp(Control child, Vector2I? logical = null)
        {
            var v = new SubViewport { Size = small, Disable3D = true, GuiDisableInput = true, RenderTargetUpdateMode = _calm ? SubViewport.UpdateMode.Once : SubViewport.UpdateMode.Always, TransparentBg = false };
            if (logical is Vector2I l) { v.Size2DOverride = l; v.Size2DOverrideStretch = true; }
            v.AddChild(child); AddChild(v); _vps.Add(v); return v;
        }
        var a = Vp(content, new Vector2I((int)Size.X, (int)Size.Y));
        ColorRect Pass(Texture2D src, Vector2 dir, float sat)
        {
            var m = new ShaderMaterial { Shader = BlurShader }; m.SetShaderParameter("src", src); m.SetShaderParameter("step_uv", dir / (Vector2)small); m.SetShaderParameter("sat", sat);
            var r = new ColorRect { Material = m }; r.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); return r;
        }
        var b = Vp(Pass(a.GetTexture(), new Vector2(1, 0), 1));
        var c = Vp(Pass(b.GetTexture(), new Vector2(0, 1), 1.4f));
        Wall.SetLive(c.GetTexture());
    }
    static readonly Shader BlurShader = new() { Code = @"shader_type canvas_item;
uniform sampler2D src : filter_linear, repeat_disable; uniform vec2 step_uv; uniform float sat = 1.0;
void fragment() {
  vec3 s = vec3(0.0); float w = 0.0;
  for (int i = -7; i <= 7; i++) { float g = exp(-float(i * i) / 12.5); s += texture(src, UV + step_uv * float(i)).rgb * g; w += g; }
  s /= w;
  if (sat != 1.0) { mat3 m = mat3(vec3(0.213 + 0.787 * sat, 0.213 - 0.213 * sat, 0.213 - 0.213 * sat), vec3(0.715 - 0.715 * sat, 0.715 + 0.285 * sat, 0.715 - 0.715 * sat), vec3(0.072 - 0.072 * sat, 0.072 - 0.072 * sat, 0.072 + 0.928 * sat)); s = clamp(m * s, 0.0, 1.0); }
  COLOR = vec4(s, 1.0);
}" };

    /// <summary>Hold still while another program covers the screen: no work for a picture nobody sees.</summary>
    public bool Covered => ShellView.Covered || Native.Idle.Still; int _still;
    public override void _Process(double delta)
    {
        bool due = Native.Idle.Beat; delta = Native.Idle.Step; bool rest = Covered || Native.Idle.Soft || Native.Idle.Level >= 3; if (Native.Idle.Soft && _still < (_video != null ? 40 : 3)) { _still++; due = true; rest = false; }        // without a graphics chip: a few frames, then a still picture
        if (_video != null && IsInstanceValid(_video) && !_calm) _video.Paused = rest;
        if (due && !rest && _videoRect != null && IsInstanceValid(_videoRect)) _videoRect.QueueRedraw();
        foreach (var v in _vps) if (rest || !due) { if (!_calm && v.RenderTargetUpdateMode == SubViewport.UpdateMode.Always) v.RenderTargetUpdateMode = SubViewport.UpdateMode.Once; } else if (!_calm) v.RenderTargetUpdateMode = SubViewport.UpdateMode.Once;        // set only when needed: every change draws the desktop again
        if (due && _field != null && !_calm && !rest) { _field.Step(delta, GetLocalMousePosition()); }
        if (_mode == "slideshow" && _slides.Count > 1 && !Covered && due)
        {
            _slideT += delta;
            if (_slideT >= 18) { _slideT = 0; _slide = (_slide + 1) % _slides.Count; _ = Media(_slides[_slide], _cts.Token); }
        }
    }
}

/// <summary>Living Sky and Soft Aurora: CSS gradients with three large soft circles that drift.</summary>
public partial class Sky : ColorRect
{
    readonly ShaderMaterial _m = new() { Shader = SkyShader };
    readonly bool _aurora, _calm;
    double _t;
    public Sky(bool aurora, bool calm) { _aurora = aurora; _calm = calm; Material = _m; Color = Colors.White; }
    public override void _Ready()
    {
        var p = Tokens.P;
        int h = DateTime.Now.Hour; bool evening = h < 6 || h >= 18;
        // background layers from studio.css: linear gradient (3 stops) plus two radial glows in the dark theme
        (string a, string b, string c, float mid, float angle) g = (_aurora, p.Dark) switch
        {
            (false, true) => ("#091534", "#1d1646", "#0c1b2e", 0.52f, 155), (true, true) => ("#090d28", "#24144b", "#0f2c3f", 0.50f, 145),
            (false, false) => evening ? ("#c7d2fe", "#e9d5ff", "#fbcfe8", 0.50f, 155) : ("#bfdbfe", "#e0e7ff", "#fae8ff", 0.45f, 155),
            (true, false) => ("#bae6fd", "#ddd6fe", "#fbcfe8", 0.50f, 145),
        };
        _m.SetShaderParameter("g1", Tokens.Hex(g.a)); _m.SetShaderParameter("g2", Tokens.Hex(g.b)); _m.SetShaderParameter("g3", Tokens.Hex(g.c));
        _m.SetShaderParameter("mid", g.mid); _m.SetShaderParameter("angle", g.angle);
        if (p.Dark)
        {
            _m.SetShaderParameter("r1", _aurora ? new Color(192 / 255f, 132 / 255f, 252 / 255f, 0.34f) : new Color(56 / 255f, 189 / 255f, 248 / 255f, 0.28f));
            _m.SetShaderParameter("r2", _aurora ? new Color(45 / 255f, 212 / 255f, 191 / 255f, 0.28f) : new Color(168 / 255f, 85 / 255f, 247 / 255f, 0.28f));
            _m.SetShaderParameter("p1", _aurora ? new Vector3(0.75f, 0.25f, 0.50f) : new Vector3(0.20f, 0.25f, 0.52f));
            _m.SetShaderParameter("p2", _aurora ? new Vector3(0.25f, 0.70f, 0.52f) : new Vector3(0.80f, 0.70f, 0.55f));
        }
        _m.SetShaderParameter("o1", Tokens.With(p.Accent, 0.55f * 0.92f)); _m.SetShaderParameter("o2", Tokens.With(p.Accent2, 0.52f * 0.92f)); _m.SetShaderParameter("o3", Tokens.With(p.Ok, 0.42f * 0.92f));
        Place();
    }
    void Place()
    {
        var s = Size; float vmax = Math.Max(s.X, s.Y) / 100, vh = s.Y / 100;
        // st-drift: there and back with ease-in-out, 18 / 24 / 28 s each way, moving (6, 4) vmax and growing to 1.1
        float K(float dur) { double x = _t / dur % 2; if (x > 1) x = 2 - x; return _calm ? 0 : Ease(x); }
        Vector4 Orb(float cx, float cy, float d, float dur) { float k = K(dur); return new Vector4(cx + 6 * vmax * k, cy + 4 * vmax * k, d / 2 * (1 + 0.1f * k), 0); }
        _m.SetShaderParameter("size", s);
        _m.SetShaderParameter("c1", Orb(-10 * vmax + 29 * vmax, 4 * vh + 29 * vmax, 58 * vmax, 18));
        _m.SetShaderParameter("c2", Orb(s.X + 8 * vmax - 27 * vmax, 34 * vh + 27 * vmax, 54 * vmax, 24));
        _m.SetShaderParameter("c3", Orb(10 * vmax + 28 * vmax, s.Y - 2 * vh - 28 * vmax, 56 * vmax, 28));
    }
    // cubic-bezier(.42, 0, .58, 1)
    static float Ease(double x)
    {
        double t = x;
        for (int i = 0; i < 6; i++) { double u = 1 - t, f = 3 * u * u * t * 0.42 + 3 * u * t * t * 0.58 + t * t * t - x, d = 3 * u * u * 0.42 + 6 * u * t * 0.16 + 3 * t * t * 0.42; t -= f / Math.Max(d, 1e-4); }
        return (float)(3 * (1 - t) * t * t + t * t * t);
    }
    public override void _Process(double delta) { if (_calm && _t > 0 || !Native.Idle.Beat || Native.Idle.Level >= 3 || Native.Idle.Soft && _t > 0) return; _t += Native.Idle.Step; Place(); }
    static readonly Shader SkyShader = new() { Code = @"shader_type canvas_item;
uniform vec2 size = vec2(1280.0, 800.0);
uniform vec4 g1; uniform vec4 g2; uniform vec4 g3; uniform float mid = 0.5; uniform float angle = 155.0;
uniform vec4 r1 = vec4(0.0); uniform vec4 r2 = vec4(0.0); uniform vec3 p1 = vec3(0.0); uniform vec3 p2 = vec3(0.0);
uniform vec4 o1; uniform vec4 o2; uniform vec4 o3; uniform vec4 c1; uniform vec4 c2; uniform vec4 c3;
vec3 radial(vec3 base, vec2 px, vec4 col, vec3 pos) {
  if (col.a <= 0.0) return base;
  vec2 c = pos.xy * size; vec2 far = max(c, size - c);
  float t = clamp(distance(px, c) / (length(far) * pos.z), 0.0, 1.0);
  return mix(base, col.rgb, col.a * (1.0 - t));
}
float soft(float d, float r) { float x = (r - d) / (56.0 * 1.41421356); float t = 1.0 / (1.0 + 0.47047 * abs(x)); float e = 1.0 - (t * (0.3480242 + t * (-0.0958798 + t * 0.7478556))) * exp(-x * x); return 0.5 + 0.5 * sign(x) * e; }
void fragment() {
  vec2 px = UV * size; float a = radians(angle); vec2 dir = vec2(sin(a), -cos(a));
  float len = abs(size.x * sin(a)) + abs(size.y * cos(a));
  float t = clamp(dot(px - size * 0.5, dir) / len + 0.5, 0.0, 1.0);
  vec3 c = t < mid ? mix(g1.rgb, g2.rgb, t / mid) : mix(g2.rgb, g3.rgb, (t - mid) / (1.0 - mid));
  c = radial(c, px, r2, p2); c = radial(c, px, r1, p1);
  c = mix(c, o1.rgb, o1.a * soft(distance(px, c1.xy), c1.z));
  c = mix(c, o2.rgb, o2.a * soft(distance(px, c2.xy), c2.z));
  c = mix(c, o3.rgb, o3.a * soft(distance(px, c3.xy), c3.z));
  float n = fract(sin(dot(FRAGCOORD.xy, vec2(12.9898, 78.233))) * 43758.5453);   // half a colour step of noise: no banding
  COLOR = vec4(c + (n - 0.5) / 255.0, 1.0);
}" };
}

/// <summary>State of the canvas wallpapers (waves, network, stars), stepped at the speeds the web draws them (60 steps a second).</summary>
public sealed class Field
{
    public struct Node { public Vector2 P, V; public float R, A; }
    public readonly string Kind; public readonly Vector2 Size; public readonly Node[] N; public double Tick; public int Rev;
    public Field(string kind, Vector2 size, bool calm)
    {
        Kind = kind; Size = size; Tick = 0.012;
        var r = new Random(); bool st = kind == "stars"; float sp = st ? 0.14f : 0.32f;
        N = kind == "waves" ? Array.Empty<Node>() : Enumerable.Range(0, st ? 95 : 44).Select(_ => new Node
        {
            P = new Vector2(r.NextSingle() * size.X, r.NextSingle() * size.Y), V = new Vector2((r.NextSingle() - 0.5f) * sp, (r.NextSingle() - 0.5f) * sp),
            R = st ? 0.8f + r.NextSingle() * 1.9f : 2 + r.NextSingle() * 2.2f, A = 0.28f + r.NextSingle() * 0.52f,
        }).ToArray();
    }
    public void Step(double delta, Vector2 mouse)
    {
        float f = (float)Math.Min(delta * 60, 3); Tick += 0.012 * f; Rev++;
        for (int i = 0; i < N.Length; i++)
        {
            ref var n = ref N[i]; n.P += n.V * f;
            if (Kind == "stars") { if (n.P.X < 0) n.P.X = Size.X; if (n.P.X > Size.X) n.P.X = 0; if (n.P.Y < 0) n.P.Y = Size.Y; if (n.P.Y > Size.Y) n.P.Y = 0; continue; }
            if (n.P.X < 0 || n.P.X > Size.X) n.V.X *= -1;
            if (n.P.Y < 0 || n.P.Y > Size.Y) n.V.Y *= -1;
            var d = mouse - n.P; float l = d.Length();
            if (l > 0 && l < 170) n.P -= d / l * 0.22f * f;
        }
    }
}

public partial class FieldView : Control
{
    readonly Field _f; int _rev = -1;
    public FieldView(Field f) { _f = f; }
    public override void _Process(double delta) { if (_rev != _f.Rev) { _rev = _f.Rev; QueueRedraw(); } }
    public override void _Draw()
    {
        var p = Tokens.P; var s = _f.Size;
        DrawRect(new Rect2(Vector2.Zero, s), p.Bg);
        // radial-gradient(circle at 50% 35%, accent 18%, transparent 65%)
        var c = new Vector2(s.X * 0.5f, s.Y * 0.35f); float R = new Vector2(Math.Max(c.X, s.X - c.X), Math.Max(c.Y, s.Y - c.Y)).Length() * 0.65f;
        Fan(c, R, Tokens.With(p.Accent, 0.18f), Tokens.With(p.Accent, 0));
        if (_f.Kind == "waves")
        {
            for (int r = 0; r < 4; r++)
            {
                float baseY = s.Y * (0.36f + r * 0.15f), amp = 26 + r * 9;
                var col = Tokens.With(r % 2 == 0 ? p.Accent : p.Accent2, p.Dark ? 0.22f + r * 0.05f : 0.16f + r * 0.04f);
                var pts = new List<Vector2>();
                for (float x = 0; x <= s.X + 32; x += 32)
                    pts.Add(new Vector2(x, baseY + (float)(Math.Sin(x * 0.0032 + _f.Tick * (0.7 + r * 0.18) + r * 1.3) * amp + Math.Cos(x * 0.0017 - _f.Tick * 0.45 + r) * (amp * 0.45))));
                pts.Add(new Vector2(pts[^1].X, s.Y)); pts.Add(new Vector2(0, s.Y));
                DrawColoredPolygon(pts.ToArray(), col);
            }
        }
        else if (_f.Kind == "stars")
            foreach (var n in _f.N) DrawCircle(n.P, n.R * 1.15f, Tokens.With(p.Dark ? Tokens.Hex("#f8fafc") : p.Accent, p.Dark ? Math.Min(1, n.A + 0.35f) : Math.Min(1, n.A * 0.75f)), true, -1, true);
        else
        {
            for (int i = 0; i < _f.N.Length; i++)
                for (int j = i + 1; j < _f.N.Length; j++)
                {
                    float d = _f.N[i].P.DistanceTo(_f.N[j].P);
                    if (d < 155) DrawLine(_f.N[i].P, _f.N[j].P, Tokens.With(p.Accent, (1 - d / 155) * (p.Dark ? 0.45f : 0.34f)), 1.25f, true);
                }
            foreach (var n in _f.N) DrawCircle(n.P, n.R, Tokens.With(p.Accent, p.Dark ? 0.78f : 0.62f), true, -1, true);
        }
    }
    void Fan(Vector2 c, float r, Color inner, Color outer)
    {
        const int N = 72; var pts = new Vector2[N * 3]; var cols = new Color[N * 3]; var idx = new int[N * 3];
        for (int i = 0; i < N; i++)
        {
            float a = Mathf.Tau * i / N, b = Mathf.Tau * (i + 1) / N;
            pts[i * 3] = c; pts[i * 3 + 1] = c + Vector2.FromAngle(a) * r; pts[i * 3 + 2] = c + Vector2.FromAngle(b) * r;
            cols[i * 3] = inner; cols[i * 3 + 1] = outer; cols[i * 3 + 2] = outer; for (int k = 0; k < 3; k++) idx[i * 3 + k] = i * 3 + k;
        }
        RenderingServer.CanvasItemAddTriangleArray(GetCanvasItem(), idx, pts, cols);
    }
}
