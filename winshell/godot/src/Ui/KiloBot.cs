// KILO, the robot, as a native 3D control. KiloModel builds the body from the owner's reference sheets; this file moves it: moods,
// springs, props, hover light and the animated visor face. It draws into its own transparent viewport and slows its frame rate on
// PCs without a graphics card.
using System;
using System.Collections.Generic;
using System.Linq;
using Nexus.Shell.Data;
using Godot;

namespace Nexus.Shell.Ui;

public partial class KiloBot : Control
{
    public static readonly string[] Skits = { "nerd", "tap", "juggle", "hat", "hum", "dance", "spin", "peek", "antenna", "point", "fun", "help" };
    static readonly Dictionary<string, string> FaceOf = new() { ["idle"] = "happy", ["hover"] = "joy", ["attentive"] = "alert", ["think"] = "think", ["celebrate"] = "star", ["sleepy"] = "sleep", ["nerd"] = "focus", ["tap"] = "happy", ["juggle"] = "joy", ["hat"] = "happy", ["hum"] = "joy", ["dance"] = "wink", ["dizzy"] = "spiral", ["shy"] = "joy", ["spin"] = "joy", ["peek"] = "alert", ["antenna"] = "happy", ["point"] = "alert", ["alert"] = "alert", ["fun"] = "wink", ["done"] = "star", ["help"] = "happy", ["fly"] = "happy", ["wave"] = "happy", ["shop"] = "joy" };

    struct Pose
    {
        public float Sz, Sx, Tw, Ez, Ex, Ft, Wx, Curl, Idx, Thumb, Wz;
        public static Pose New(float sz = 0.40f, float sx = 0.04f, float tw = 0, float ez = -0.20f, float ex = 0.30f, float ft = -0.55f, float wx = 0, float curl = 0.35f, float idx = -1, float thumb = 0, float wz = 0) => new() { Sz = sz, Sx = sx, Tw = tw, Ez = ez, Ex = ex, Ft = ft, Wx = wx, Curl = curl, Idx = idx, Thumb = thumb, Wz = wz };
    }
    sealed class Arm { public KiloModel.Arm M = null!; public Pose P = Pose.New(); }
    sealed class Puffed { public Sprite3D S = null!; public Vector3 V; public float Life, Max; }

    readonly SubViewport _vp = new() { TransparentBg = true, OwnWorld3D = true, Msaa3D = Viewport.Msaa.Msaa4X, HandleInputLocally = false, GuiDisableInput = true, RenderTargetUpdateMode = SubViewport.UpdateMode.Disabled };
    readonly SubViewport _fvp = new() { Size = new Vector2I(Face.W, Face.H), Disable3D = true, GuiDisableInput = true, RenderTargetUpdateMode = SubViewport.UpdateMode.Once };
    readonly Face _face = new(); readonly TextureRect _view = new() { MouseFilter = MouseFilterEnum.Ignore, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.Scale };
    KiloModel _m = null!; Node3D _root = null!, _body = null!; readonly List<Arm> _arms = new(); readonly List<MeshInstance3D> _cubes = new(); readonly List<Puffed> _puffs = new();
    readonly List<ShaderMaterial> _glow = new(); StandardMaterial3D _halo = null!; MeshInstance3D _shadow = null!, _floor = null!; StandardMaterial3D _shadowM = null!, _floorM = null!; OmniLight3D _bounce = null!; Camera3D _cam = null!;
    MultiMesh _parts = null!, _confetti = null!; readonly (Vector3 p, Vector3 v, Vector3 r)[] _bits = new (Vector3, Vector3, Vector3)[30]; float _bitLife; readonly float[] _life = Enumerable.Range(0, 26).Select(_ => (float)Random.Shared.NextDouble()).ToArray();
    string _mood = "idle"; float _t, _mt, _blink, _nextBlink = 2; Vector2 _pointer, _eye;
    float _y, _lean, _yaw, _pitch, _roll, _spin, _scale = 1, _hatS, _bagS, _tabS, _glassS, _bubS, _flame, _bank, _sq, _sqV, _ant, _antV, _antX, _antXV, _vy, _py, _pyaw; bool _ready; double _acc;
    /// <summary>Frames per second at most (0 = every frame). The sign-in screen and the corner robot use 40.</summary>
    public int MaxFps = 40; public bool Shadow = true; /// <summary>Turns the whole robot (a side or rear view), in radians.</summary>
    public float Turn; public string Mood => _mood; bool Calm => Look.Effects == "light";

    public override void _Ready()
    {
        MouseFilter = MouseFilterEnum.Ignore; _fvp.AddChild(_face); AddChild(_fvp); AddChild(_vp); _view.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _view.Texture = _vp.GetTexture(); AddChild(_view);
        // The viewport holds colours that are already multiplied by their alpha.
        _view.Material = new CanvasItemMaterial { BlendMode = CanvasItemMaterial.BlendModeEnum.PremultAlpha };
        try { BuildScene(); _ready = true; } catch (Exception e) { Log.W("KILO: " + e.Message); }
        Resized += Fit; Fit(); if (_ready) { Frame(0.016f); _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Once; }
    }
    void Fit() { var s = Size * GetViewport().GetScreenTransform().Scale; if (s.X < 2 || s.Y < 2) return; s *= _q == 2 ? 1.5f : 1; _vp.Size = new Vector2I((int)s.X, (int)s.Y); }        // a little sharper than the screen where there is a graphics card
    static bool Soft => Native.Idle.Soft;

    // ---------- scene ----------
    static ShaderMaterial Mat(Shader s, params (string, Variant)[] p) { var m = new ShaderMaterial { Shader = s }; foreach (var (k, v) in p) m.SetShaderParameter(k, v); return m; }
    void BuildScene()
    {
        var env = new Godot.Environment { BackgroundMode = Godot.Environment.BGMode.ClearColor, AmbientLightSource = Godot.Environment.AmbientSource.Sky, ReflectedLightSource = Godot.Environment.ReflectionSource.Sky, AmbientLightEnergy = 1f, AmbientLightSkyContribution = 1, TonemapMode = Godot.Environment.ToneMapper.Aces, TonemapExposure = 1.05f, TonemapWhite = 6 };
        env.Sky = new Godot.Sky { SkyMaterial = new ShaderMaterial { Shader = Studio }, RadianceSize = Godot.Sky.RadianceSizeEnum.Size128, ProcessMode = Godot.Sky.ProcessModeEnum.Quality }; _vp.AddChild(new WorldEnvironment { Environment = env });
        _cam = new Camera3D { Fov = 34, Near = 0.1f, Far = 60 }; _vp.AddChild(_cam); _cam.LookAtFromPosition(new Vector3(0, 0.90f, 8.85f), new Vector3(0, 0.58f, 0), Vector3.Up); _cam.Current = true;
        void Sun(uint c, float e, Vector3 at) { var l = new DirectionalLight3D { LightColor = Hex(c), LightEnergy = e / Mathf.Pi, SkyMode = DirectionalLight3D.SkyModeEnum.LightOnly, LightSpecular = 0.7f }; _vp.AddChild(l); l.LookAtFromPosition(at, Vector3.Zero, Vector3.Up); }
        Sun(0xfffaf0, 2.0f, new(3.2f, 4.5f, 5.2f)); Sun(0xdbeafe, 1.15f, new(-3.8f, 1.5f, 4)); Sun(0x9be2ff, 2.2f, new(-3.5f, 2.8f, -3.5f)); Sun(0xffe8c8, 0.75f, new(3.2f, 1.2f, -3));

        _m = new KiloModel(_fvp.GetTexture()); _root = _m.Root; _body = _m.Body; _vp.AddChild(_root); foreach (var a in _m.Arms) _arms.Add(new Arm { M = a });
        _bounce = new OmniLight3D { LightColor = Hex(0x48d8ff), LightEnergy = 0.7f, OmniRange = 3.6f, OmniAttenuation = 1.4f, Position = new(0, -1.05f, 0.35f) }; _root.AddChild(_bounce);
        _halo = Flat(Radial("#58d0ff", 0.75f), false); _halo.BillboardMode = BaseMaterial3D.BillboardModeEnum.Enabled; _m.AntennaTip.AddChild(new MeshInstance3D { Mesh = new QuadMesh { Size = new(0.34f, 0.34f) }, MaterialOverride = _halo });
        // hover glow: two soft cones, rising particles, a glow and a shadow on the floor
        foreach (var (rt, rb, h, col, inten) in new[] { (0.23f, 0.40f, 0.62f, 0x38c8f8u, 0.55f), (0.17f, 0.24f, 0.42f, 0xa8f2ffu, 0.8f) }) { var m = Mat(Cone, ("col", Hex(col)), ("inten", inten)); _glow.Add(m); _body.AddChild(new MeshInstance3D { Mesh = new CylinderMesh { TopRadius = rt, BottomRadius = rb, Height = h, RadialSegments = 40, Rings = 1, CapTop = false, CapBottom = false }, MaterialOverride = m, Position = new(0, -0.985f - h / 2, 0) }); }
        var pm = Flat(Radial("#ffffff"), true); pm.VertexColorUseAsAlbedo = true; pm.BillboardMode = BaseMaterial3D.BillboardModeEnum.Enabled; _parts = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, UseColors = true, Mesh = new QuadMesh { Size = new(0.034f, 0.034f), Material = pm }, InstanceCount = _life.Length }; _body.AddChild(new MultiMeshInstance3D { Multimesh = _parts });
        _shadowM = Flat(Radial("#1e3a5a", 0.42f), false); _shadow = new MeshInstance3D { Mesh = new PlaneMesh { Size = new(1.6f, 1.6f) }, MaterialOverride = _shadowM, Position = new(0, -1.62f, 0), Visible = Shadow }; _vp.AddChild(_shadow);
        _floorM = Flat(Radial("#50d2ff", 0.9f), true); _floor = new MeshInstance3D { Mesh = new PlaneMesh { Size = new(1.1f, 1.1f) }, MaterialOverride = _floorM, Position = new(0, -1.61f, 0) }; _vp.AddChild(_floor);
        // props
        var bit = new StandardMaterial3D { ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded, VertexColorUseAsAlbedo = true, VertexColorIsSrgb = true, Transparency = BaseMaterial3D.TransparencyEnum.Alpha, CullMode = BaseMaterial3D.CullModeEnum.Disabled }; _confetti = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, UseColors = true, Mesh = new QuadMesh { Size = new(0.075f, 0.04f), Material = bit }, InstanceCount = _bits.Length, VisibleInstanceCount = 0 }; _root.AddChild(new MultiMeshInstance3D { Multimesh = _confetti });
        foreach (var c in new[] { 0x67e8f9u, 0xf5c021u, 0xff6a88u }) { var m = new MeshInstance3D { Mesh = new BoxMesh { Size = new(0.15f, 0.15f, 0.15f) }, Visible = false, MaterialOverride = new StandardMaterial3D { AlbedoColor = Hex(c), EmissionEnabled = true, Emission = Hex(c), EmissionEnergyMultiplier = 0.9f, Roughness = 0.3f } }; _body.AddChild(m); _cubes.Add(m); }
    }
    static Color Hex(uint c) => new(((c >> 16) & 255) / 255f, ((c >> 8) & 255) / 255f, (c & 255) / 255f);
    static StandardMaterial3D Flat(Texture2D t, bool add) => new() { AlbedoTexture = t, ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded, Transparency = BaseMaterial3D.TransparencyEnum.Alpha, BlendMode = add ? BaseMaterial3D.BlendModeEnum.Add : BaseMaterial3D.BlendModeEnum.Mix, DepthDrawMode = BaseMaterial3D.DepthDrawModeEnum.Disabled, DisableReceiveShadows = true };
    static GradientTexture2D Radial(string c, float a = 1) { var k = Tokens.Hex(c); var g = new Gradient(); g.SetColor(0, Tokens.With(k, a)); g.SetColor(1, Tokens.With(k, 0)); return new GradientTexture2D { Gradient = g, Width = 128, Height = 128, Fill = GradientTexture2D.FillEnum.Radial, FillFrom = new(0.5f, 0.5f), FillTo = new(1, 0.5f) }; }
    /// <summary>A photo studio for the reflections: bright room, a wide lamp above, soft boxes on both sides, a darker floor.</summary>
    static readonly Shader Studio = new() { Code = @"shader_type sky;
float box(vec3 d, vec3 n, vec2 s, float soft) { float k = dot(d, n); if (k <= 0.02) return 0.0; vec3 u = normalize(cross(abs(n.y) > 0.9 ? vec3(1,0,0) : vec3(0,1,0), n)); vec3 v = cross(n, u); vec2 p = vec2(dot(d, u), dot(d, v)) / k; vec2 q = smoothstep(s + soft, s - soft, abs(p)); return q.x * q.y; }
void sky() { float h = EYEDIR.y; vec3 c = mix(vec3(0.27, 0.285, 0.315), vec3(0.60, 0.63, 0.68), smoothstep(-0.65, 0.6, h));
  c += vec3(5.2) * box(EYEDIR, vec3(0,1,0), vec2(0.55, 0.42), 0.12); c += vec3(3.4, 3.5, 3.7) * box(EYEDIR, normalize(vec3(-1.0,0.25,0.5)), vec2(0.28, 0.75), 0.1); c += vec3(3.2, 3.0, 2.7) * box(EYEDIR, normalize(vec3(1.0,0.35,0.45)), vec2(0.3, 0.7), 0.1);
  c += vec3(1.5) * box(EYEDIR, normalize(vec3(0.15,0.55,1.0)), vec2(0.5, 0.22), 0.1); COLOR = c; }" };
    const string ConeCode = "uniform vec4 col : source_color; uniform float inten = 0.5;\nvoid fragment() { float f = abs(dot(NORMAL, VIEW)); ALBEDO = col.rgb; ALPHA = pow(clamp(1.0 - UV.y * 2.0, 0.0, 1.0), 2.2) * pow(f, 1.6) * inten; }";
    static readonly Shader Cone = new() { Code = "shader_type spatial;\nrender_mode unshaded, cull_disabled, depth_draw_never;\n" + ConeCode };

    // ---------- what others call ----------
    public void SetMood(string m)
    {
        if (Calm && m is "dance" or "juggle" or "tap" or "hum" or "spin" && Calm) m = "hover"; if (m == _mood || !FaceOf.ContainsKey(m)) return; _mood = m; _mt = 0;
        if (m is "celebrate" or "done") Confetti(); if (m == "celebrate") { Puff(new[] { "🏆", "✅", "🪙" }[Random.Shared.Next(3)]); Puff("⭐", 3); }
    }
    void Confetti() { _bitLife = 1; for (int i = 0; i < _bits.Length; i++) { float a = Rnd() * Mathf.Tau, f = 0.5f + Rnd() * 0.9f; _bits[i] = (new(Mathf.Cos(a) * 0.2f, -0.6f, Mathf.Sin(a) * 0.2f + 0.3f), new(Mathf.Cos(a) * f, 1.2f + Rnd() * 2.2f, Mathf.Sin(a) * f * 0.6f), new(Rnd() * 9, Rnd() * 9, Rnd() * 9)); } }
    static readonly Color[] BitColors = { Hex(0x7dd3fc), Hex(0xf9a8d4), Hex(0x5eead4), Hex(0xfcd34d), Hex(0x818cf8) };
    public void Poke() => _sqV += Calm ? 1.5f : 5;
    /// <summary>Where the eyes look, from -1.5 to 1.5.</summary>
    public void Look2(Vector2 p) => _pointer = p.Clamp(-1.5f, 1.5f);
    static readonly Dictionary<string, Texture2D> Glyphs = new();
    public void Puff(string glyph, int n = 1)
    {
        if (!_ready) return; for (int i = 0; i < n; i++)
        {
            bool z = glyph == "Z"; if (!Glyphs.TryGetValue(glyph, out var tex)) { var v = new SubViewport { Size = new(128, 128), TransparentBg = true, Disable3D = true, RenderTargetUpdateMode = SubViewport.UpdateMode.Once }; var l = K.Text(glyph, z ? 96 : 84, z ? Tokens.Hex("#6ea8ff") : Colors.White, 900); l.HorizontalAlignment = HorizontalAlignment.Center; l.VerticalAlignment = VerticalAlignment.Center; l.Size = new(128, 128); if (z) { l.LabelSettings.OutlineSize = 10; l.LabelSettings.OutlineColor = Tokens.Hex("#1e3a8a"); } v.AddChild(l); GetTree().Root.CallDeferred(Godot.Node.MethodName.AddChild, v); Glyphs[glyph] = tex = v.GetTexture(); }
            var s = new Sprite3D { Texture = tex, PixelSize = (z ? 0.36f : 0.4f) / 128f, Billboard = BaseMaterial3D.BillboardModeEnum.Enabled, Shaded = false, Position = new((Rnd() - 0.5f) * 0.7f + (z ? 0.7f : 0), 2.1f + Rnd() * 0.2f, 0.4f) }; _root.AddChild(s); _puffs.Add(new Puffed { S = s, V = new((Rnd() - 0.5f) * 0.6f + (z ? 0.3f : 0), 0.6f + Rnd() * 0.5f, 0), Max = z ? 2.4f : 1.8f });
        }
    }
    static float Rnd() => (float)Random.Shared.NextDouble();

    // ---------- motion ----------
    public override void _Process(double delta)
    {
        if (!_ready || !IsVisibleInTree() || Env.Args.ContainsKey("nokilo")) return; _acc += delta; if (!Native.Idle.Beat && !AlwaysMoves) return;
        // Drawn by the processor: he keeps still and moves for a moment now and then, or when he has something to say.
        if (Soft && !AlwaysMoves) { if (_mood != _last || _puffs.Count > 0 || _pointer.DistanceTo(_seen) > 0.35f) { _last = _mood; _seen = _pointer; _awake = _mood is "idle" or "sleepy" or "attentive" ? 1.6 : 6; } _rest += _acc; if (_rest > 25) { _rest = 0; _awake = 2.2; } _awake -= _acc; if (_awake <= 0) { _acc = 0; return; } }
        if (_acc < 1.0 / Math.Max(1, MaxFps) - 0.004) return; int q = Soft ? 0 : Native.Idle.Level > 0 ? 1 : 2; if (q != _q) { _q = q; _vp.Msaa3D = q == 0 ? Viewport.Msaa.Msaa2X : Viewport.Msaa.Msaa4X; RenderingServer.ViewportSetMeasureRenderTime(_vp.GetViewportRid(), !Soft); Fit(); }
        Native.Idle.Extra = Soft ? 0 : RenderingServer.ViewportGetMeasuredRenderTimeGpu(_vp.GetViewportRid()); Frame((float)Math.Min(0.1, _acc)); _acc = 0; _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Once;
    }
    /// <summary>One step of exact length, for making the picture series of the sign-in screen.</summary>
    public void Bake(float dt) { Frame(dt); _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Once; }
    public Image Picture => _vp.GetTexture().GetImage();
    /// <summary>For the sign-in and start-up screens, where he is the show.</summary>
    public bool AlwaysMoves; /// <summary>Holds the shopping bag up close (the store icon).</summary>
    public bool BagUp;
    string _last = "?"; Vector2 _seen; double _awake = 3, _rest; int _q = -1;
    static float Damp(float c, float t, float k, float dt) => c + (t - c) * (1 - Mathf.Exp(-k * dt));
    static float Sin(float x) => Mathf.Sin(x);
    bool Every(float s, float dt) => Mathf.FloorToInt(_mt / s) != Mathf.FloorToInt((_mt - dt) / s);
    static void Rot(Node3D n, float x, float y, float z) => n.Basis = Basis.FromEuler(new Vector3(x, y, z), EulerOrder.Xyz);
    static void RotS(Node3D n, float x, float y, float z, Vector3 s) => n.Basis = Basis.FromEuler(new Vector3(x, y, z), EulerOrder.Xyz) * Basis.FromScale(s);

    void DoPose(Arm a, Pose g, float dt)
    {
        const float k = 11; float sd = a.M.Side; ref var p = ref a.P;
        p.Sz = Damp(p.Sz, g.Sz, k, dt); p.Sx = Damp(p.Sx, g.Sx, k, dt); p.Tw = Damp(p.Tw, g.Tw, k, dt); p.Ez = Damp(p.Ez, g.Ez, k, dt); p.Ex = Damp(p.Ex, g.Ex, k, dt); p.Ft = Damp(p.Ft, g.Ft, k, dt); p.Wx = Damp(p.Wx, g.Wx, k, dt); p.Curl = Damp(p.Curl, g.Curl, k, dt); p.Idx = Damp(p.Idx, g.Idx, k, dt); p.Thumb = Damp(p.Thumb, g.Thumb, k, dt); p.Wz = Damp(p.Wz, g.Wz, k, dt);
        var m = a.M; Rot(m.Sh, -p.Sx, 0, sd * p.Sz); Rot(m.Up, 0, sd * p.Tw, 0); Rot(m.El, -p.Ex, 0, sd * p.Ez); Rot(m.Fo, 0, sd * p.Ft * Mathf.Pi / 2, 0); Rot(m.Wr, p.Wx, 0, p.Wz * sd);
        for (int i = 0; i < 3; i++) { float c = i == 0 && g.Idx >= 0 ? p.Idx : p.Curl; Rot(m.Fingers[i].a, 0, 0, -sd * c * 1.35f); Rot(m.Fingers[i].b, 0, 0, -sd * c * 1.5f); }
        Rot(m.Thumb, -0.55f - p.Thumb * 1.05f, 0, -sd * p.Curl * 1.55f * Math.Max(0, 1 - Math.Abs(p.Thumb) * 2)); m.Thumb.Position = new(0, -0.11f * Math.Clamp(-p.Thumb * 2, 0, 1), 0); Rot(m.ThumbB, 0.25f * (1 - Math.Abs(p.Thumb)), 0, 0);
    }

    static readonly Pose ThumbUp = Pose.New(sz: 0.62f, ez: 1.62f, sx: 0.12f, ft: 1, curl: 1, thumb: -0.52f);
    void Frame(float dt)
    {
        _t += dt; _mt += dt; float t = _t, mt = _mt, R = Calm ? 0.25f : 1; const float Tau = Mathf.Tau;
        _nextBlink -= dt; if (_nextBlink <= 0) { _blink = 1; _nextBlink = 2.4f + Rnd() * 3.6f; } _blink = Math.Max(0, _blink - dt * 7); float bl = _blink > 0.5f ? (1 - _blink) * 2 : _blink * 2;
        float y = (Sin(t * 1.6f) * 0.045f + Sin(t * 0.67f + 1) * 0.025f) * R, lean = 0, roll = Sin(t * 0.9f) * 0.025f * R, yaw = -0.2f + _pointer.X * 0.42f, pitch = _pointer.Y * 0.22f, scale = 1, spin = 0;
        var L = Pose.New(); var Rt = Pose.New(); bool list = false;
        switch (_mood)
        {
            case "hover" or "wave" or "alert": y += 0.10f; roll += 0.10f; scale = 1.02f; L = Pose.New(sz: 1.30f, ez: 1.25f, ft: 1, curl: 0.06f, wx: 0, wz: Sin(t * 8) * 0.38f * R); Rt = Pose.New(sz: 0.46f); break;
            case "attentive": y += 0.08f; scale = 1.02f; pitch -= 0.04f; L = Pose.New(sz: 0.55f, sx: 0.35f, ex: 0.9f, ft: 0.8f, curl: 0.12f); Rt = L; break;
            case "think": y += 0.05f; yaw = 0.05f; pitch = -0.10f; roll = 0.08f; Rt = Pose.New(sz: 0, sx: 0.95f, ez: -0.66f, ex: 1.42f, ft: 0, curl: 0.80f, idx: 0.10f, thumb: 0.3f); break;
            case "sleepy": y = -0.14f + Sin(t * 0.9f) * 0.035f; pitch = 0.26f + Sin(t * 0.9f) * 0.06f; roll = 0.1f; yaw = -0.1f; L = Pose.New(sz: 0.05f, sx: 1.32f, ez: -1.05f, ex: 0.42f, ft: 0, curl: 0.45f); Rt = Pose.New(sz: 0.05f, sx: 0.98f, ez: -1.05f, ex: 0.62f, ft: 0, curl: 0.45f); if (Every(1.1f, dt)) Puff("Z"); break;
            case "nerd": yaw = 0.15f; pitch = 0.10f; Rt = Pose.New(sz: 0.42f, sx: 0.45f, ex: 1.25f, tw: 0.15f, ft: 0.2f, curl: 0.62f, thumb: 0.2f); L = Pose.New(sz: 0.30f, ex: 0.35f); break;
            case "tap": { list = true; float tap = Math.Max(0, Sin(mt * 7)); yaw = 0.15f; pitch = 0.08f; Rt = Pose.New(sz: 0.42f, sx: 0.40f, ex: 1.15f, tw: 0.15f, ft: 0.2f, curl: 0.62f, thumb: 0.2f); L = Pose.New(sz: 0.05f, sx: 1.20f + tap * 0.10f, ez: -1.0f, ex: 0.55f, ft: 0, curl: 0.95f, idx: 0, thumb: 0.1f); break; }
            case "celebrate": { float j = Math.Max(0, Sin(mt * 7)); y += j * 0.42f * R; spin = Calm ? 0 : Math.Min(1, mt / 1.1f) * Tau; scale = 1.05f; L = Pose.New(sz: 1.32f + j * 0.2f, ez: 1.05f, ft: 1, curl: 1, thumb: 0.05f); Rt = L; if (mt < 2.2f && Every(0.35f, dt)) Puff(Rnd() < 0.5f ? "⭐" : "✨"); break; }
            case "juggle": pitch = -0.25f; L = Pose.New(sx: 0.6f, ex: 1.2f + Sin(t * 8) * 0.4f, ft: 1, curl: 0.2f); Rt = Pose.New(sx: 0.6f, ex: 1.2f + Sin(t * 8 + Mathf.Pi) * 0.4f, ft: 1, curl: 0.2f); for (int i = 0; i < 3; i++) { float a = t * 4 + i * Tau / 3; _cubes[i].Position = new(Mathf.Cos(a) * 0.55f, 2.25f + Math.Abs(Sin(a)) * 0.55f, 0.5f); Rot(_cubes[i], t * 3 + i, t * 2, 0); } break;
            case "hat": roll = Sin(t * 3) * 0.05f; yaw = 0; L = Pose.New(sz: 0.34f, sx: 0.30f, ex: 1.30f, tw: -0.25f, ft: 0.1f, curl: 0.75f, thumb: 0.3f); Rt = ThumbUp; break;
            case "hum": roll = Sin(t * 3) * 0.14f * R; yaw = -0.2f + Sin(t * 1.5f) * 0.3f; if (Every(0.8f, dt)) Puff("🎵"); break;
            case "dance": y += Math.Abs(Sin(t * 6)) * 0.16f * R; roll = Sin(t * 6) * 0.2f * R + 0.1f; lean = Sin(t * 3) * 0.08f; L = Pose.New(sz: 0.9f + Sin(t * 6) * 0.5f, ez: 0.9f, ft: 1, curl: 0.05f); Rt = Pose.New(sz: 0.9f - Sin(t * 6) * 0.5f, ez: 0.9f, ft: 1, curl: 0.05f); if (Every(0.7f, dt)) Puff("🎵"); break;
            case "shy": yaw = -1.05f; pitch = 0.05f + Sin(t * 1.3f) * 0.02f; roll = -0.06f; y += 0.03f; L = Pose.New(sz: 0.10f, sx: 1.05f, ez: -0.95f, ex: 0.55f, ft: 0, curl: 0.45f); Rt = Pose.New(sz: 0.10f, sx: 0.80f, ez: -0.95f, ex: 0.60f, ft: 0, curl: 0.45f); break;        // looks away while a password is typed
            case "dizzy": roll = Sin(t * 9) * 0.26f * R; yaw = Mathf.Cos(t * 7) * 0.3f * R; y -= 0.05f; L = Pose.New(sz: 0.7f, ez: 0.4f); Rt = L; break;
            case "spin": spin = Math.Min(1, mt / 1.6f) * Tau; y += Sin(Math.Min(1, mt / 1.6f) * Mathf.Pi) * 0.2f; L = Pose.New(sz: 0.8f); Rt = L; break;
            case "peek": { float side = Sin(mt * 1.4f) > 0 ? 1 : -1; roll = side * 0.28f; yaw = side * 0.55f; break; }
            case "antenna": L = Pose.New(sz: 2.45f, ez: 0.75f, ft: 1, curl: 0.6f, idx: 0.3f, wx: Sin(t * 7) * 0.2f); pitch = -0.08f; roll = 0.12f; if (Every(0.5f, dt)) _antV += 3; break;
            case "point": yaw = -0.35f; roll = 0.12f; L = Pose.New(sz: 1.45f, ez: 0.22f, curl: 0.95f, idx: 0, thumb: 0.1f, ft: 0.35f); Rt = Pose.New(sz: 0.75f, ez: -0.15f, ex: 0.25f); break;
            case "fun": roll = Sin(t * 3.5f) * 0.08f * R; y += 0.05f; L = Pose.New(sz: 1.02f, ez: 1.15f, ft: 1, curl: 0.10f, wz: 0.45f + Sin(t * 3.5f) * 0.12f); Rt = L; if (Every(1.1f, dt)) Puff(new[] { "⚡", "✨", "💡" }[Random.Shared.Next(3)]); break;
            case "done": y += Math.Max(0, Sin(mt * 5)) * 0.10f * R; yaw = 0; L = ThumbUp; Rt = L; break;
            case "help": yaw *= 0.5f; roll = Sin(t * 1.4f) * 0.04f; L = Pose.New(sz: 0.58f, sx: 0.22f, ez: 0.42f, ex: 0.45f, ft: 1, curl: 0.14f, wx: -0.30f, wz: 0.2f); Rt = L; break;
            case "shop": y += 0.06f; yaw = 0.10f; roll = 0.05f + Sin(t * 1.6f) * 0.03f * R; L = Pose.New(sz: 1.05f, ez: 1.30f, ft: 1, curl: 0.06f, wz: Sin(t * 6) * 0.25f * R); Rt = Pose.New(sz: 0.34f, sx: 0.62f, ex: 0.95f, ez: -0.10f, ft: 0, curl: 0.95f, thumb: 0.05f); if (BagUp) { L = Pose.New(sz: 0.30f); Rt = Pose.New(sz: 0.42f, sx: 0.98f, ex: 1.42f, ez: -0.05f, ft: 0, curl: 0.95f, thumb: 0.05f); } break;
            case "fly": y += 0.12f; lean = 0; roll = 0.42f * R; yaw = 0.30f; L = Pose.New(sz: 0.62f, sx: -0.35f, ex: 0.45f); Rt = Pose.New(sz: 0.55f, sx: -0.10f, ex: 0.55f); break;
        }
        foreach (var c in _cubes) c.Visible = _mood == "juggle"; _m.TabletMat.SetShaderParameter("list", list ? 1f : 0f);
        float k = Calm ? 5 : 8; _y = Damp(_y, y, k, dt); _lean = Damp(_lean, lean, k, dt); _yaw = Damp(_yaw, yaw, 5, dt); _pitch = Damp(_pitch, pitch, 6, dt); _roll = Damp(_roll, roll, 6, dt); _scale = Damp(_scale, scale, 8, dt); _spin = spin != 0 ? spin : Damp(_spin % Tau, 0, 6, dt);
        float yv = (_yaw - _pyaw) / dt; _pyaw = _yaw; _bank = Damp(_bank, Mathf.Clamp(-yv * 0.12f, -0.25f, 0.25f), 6, dt); float vy = (_y - _py) / dt, ay = (vy - _vy) / dt; _py = _y; _vy = vy;
        _sqV += (-170 * _sq - 9 * _sqV) * dt; _sq += _sqV * dt; _antV += (-80 * _ant - 4 * _antV - ay * 0.06f * R - yv * 0.8f * R) * dt; _ant = Mathf.Clamp(_ant + _antV * dt, -0.5f, 0.5f); _antXV += (-80 * _antX - 4 * _antXV + ay * 0.04f * R) * dt; _antX = Mathf.Clamp(_antX + _antXV * dt, -0.4f, 0.4f);
        float sq = Mathf.Clamp(_sq, -0.25f, 0.25f); _root.Position = new(0, _y, 0); _root.Basis = Basis.FromScale(new(_scale * (1 + sq * 0.5f), _scale * (1 - sq), _scale * (1 + sq * 0.5f)));
        Rot(_body, _lean * 0.6f, _spin + _yaw * 0.4f + Turn, _roll * 0.45f + _bank); Rot(_m.Head, _pitch, _yaw * 0.6f, _roll * 0.6f); Rot(_m.Antenna, _antX - 0.03f, 0, 0.02f + _ant); DoPose(_arms[0], L, dt); DoPose(_arms[1], Rt, dt);

        float lift = Math.Max(0, _y), pulse = 0.85f + Sin(t * 2.4f) * 0.12f, sh = 1 - lift * 0.45f; _glow[0].SetShaderParameter("inten", 0.85f * pulse); _glow[1].SetShaderParameter("inten", 0.95f * pulse); _m.Thruster.SetShaderParameter("power", 1.0f + Sin(t * 3) * 0.12f); _m.Led.SetShaderParameter("power", 0.95f + Sin(t * 2.2f) * 0.07f); _bounce.LightEnergy = 0.65f + Sin(t * 2.4f) * 0.12f; _halo.AlbedoColor = new(1, 1, 1, 0.55f + Sin(t * 4) * 0.2f);
        _shadow.Scale = new(sh, 1, 0.55f * sh); _shadowM.AlbedoColor = new(1, 1, 1, Math.Max(0, 1 - lift * 0.8f)); _floor.Scale = new(sh, 1, 0.5f * sh); _floorM.AlbedoColor = new(1, 1, 1, Math.Max(0, (0.55f - lift * 0.5f) * pulse));
        for (int i = 0; i < _life.Length; i++) { float l = _life[i] + dt * (0.35f + i % 5 * 0.06f) * (Calm ? 0.4f : 1); if (l > 1) l -= 1; _life[i] = l; float ang = i * 2.39996f, rad = 0.08f + (1 - l) * 0.22f + i % 3 * 0.04f, f = Sin(l * Mathf.Pi) * 0.9f; _parts.SetInstanceTransform(i, new Transform3D(Basis.Identity, new(Mathf.Cos(ang + t * 0.3f) * rad, -1.62f + l * 0.60f, Sin(ang + t * 0.3f) * rad))); _parts.SetInstanceColor(i, new(0.45f, 0.85f, 1, f)); }
        _hatS = Damp(_hatS, _mood == "hat" ? 1 : 0, 8, dt); _tabS = Damp(_tabS, _mood is "nerd" or "tap" ? 1 : 0, 7, dt); _glassS = Damp(_glassS, _mood == "nerd" ? 1 : 0, 8, dt); _bubS = Damp(_bubS, _mood == "alert" ? 1 : 0, 9, dt);
        _m.Hat.Visible = _hatS > 0.02f; _m.Hat.Position = new(0, KiloModel.HeadY + 0.79f + (1 - _hatS) * 0.9f, 0.02f); _m.Hat.Scale = Vector3.One * Math.Max(0.01f, _hatS * 1.36f); _m.Glasses.Visible = _glassS > 0.02f; _m.Glasses.Position = new(0, KiloModel.HeadY + 0.01f + (1 - _glassS) * 0.5f, 0); _m.Glasses.Scale = Vector3.One * Math.Max(0.01f, _glassS);
        Vector3 Hand(int i) { var n = _m.Arms[i].Grip; var q = Vector3.Zero; for (Node3D? w = n; w != null && w != _body; w = w.GetParent() as Node3D) q = w.Transform * q; return q; }
        _m.Clipboard.Visible = _hatS > 0.02f; if (_m.Clipboard.Visible) { RotS(_m.Clipboard, -0.10f, 0.22f, 0.16f, Vector3.One * Math.Max(0.01f, _hatS)); _m.Clipboard.Position = Hand(0) + new Vector3(0.10f, 0.05f, 0.21f); }
        _m.Tablet.Visible = _tabS > 0.02f; if (_m.Tablet.Visible) { RotS(_m.Tablet, -0.12f, -0.38f, 0.10f, Vector3.One * Math.Max(0.01f, _tabS)); _m.Tablet.Position = Hand(1) + new Vector3(0.10f, 0.36f + Sin(t * 2) * 0.015f, 0.10f); }
        _bagS = Damp(_bagS, _mood == "shop" ? 1 : 0, 8, dt); _m.Bag.Visible = _bagS > 0.02f; if (_m.Bag.Visible) { RotS(_m.Bag, 0, 0, -_roll * 0.45f + Sin(t * 1.6f + 0.6f) * 0.05f * R, Vector3.One * Math.Max(0.01f, _bagS * (BagUp ? 1.22f : 1))); _m.Bag.Position = Hand(1) + new Vector3(0, 0.02f, 0.06f); }
        _m.Bubble.Visible = _bubS > 0.02f; _m.Bubble.Scale = Vector3.One * Math.Max(0.01f, _bubS * (1 + Math.Max(0, Sin(t * 5)) * 0.05f)); _m.Bubble.Position = new(1.32f, 2.02f + Sin(t * 2.2f) * 0.03f, 0.2f);
        if (_bitLife > 0) { _bitLife -= dt / 2.6f; _confetti.VisibleInstanceCount = _bitLife > 0 ? _bits.Length : 0; for (int i = 0; i < _bits.Length; i++) { ref var b = ref _bits[i]; b.v.Y -= 2.6f * dt; b.v *= 1 - 0.5f * dt; b.p += b.v * dt; _confetti.SetInstanceTransform(i, new Transform3D(Basis.FromEuler(b.r + new Vector3(t * 5, t * 4, i)), b.p)); var c = BitColors[i % BitColors.Length]; c.A = Math.Clamp(_bitLife * 2.5f, 0, 1); _confetti.SetInstanceColor(i, c); } }
        var fc = FaceOf[_mood]; var look = fc == "sleep" ? Vector2.Zero : new Vector2(_pointer.X * 30, _pointer.Y * 18); _eye = new(Damp(_eye.X, look.X, 8, dt), Damp(_eye.Y, look.Y, 8, dt)); if (_face.Step(fc, _eye, fc is "happy" or "joy" or "alert" or "focus" or "think" or "wink" ? bl : 0, t, dt)) _fvp.RenderTargetUpdateMode = SubViewport.UpdateMode.Once;
        for (int i = _puffs.Count - 1; i >= 0; i--) { var q = _puffs[i]; q.Life += dt; q.S.Position += q.V * dt; q.S.Modulate = new(1, 1, 1, Math.Max(0, 1 - q.Life / q.Max)); if (q.Life >= q.Max) { q.S.QueueFree(); _puffs.RemoveAt(i); } }
    }

    // ---------- the visor face ----------
    sealed partial class Face : Control
    {
public const int W = 768, H = 534; string _cur = "happy", _prev = "happy", _key = ""; float _mix = 1, _bl, _t; Vector2 _eye; static readonly Color Glow = Tokens.Hex("#1583d8"), Mid = Tokens.Hex("#22b2f4");
        public Face() { Size = new(W, H); MouseFilter = MouseFilterEnum.Ignore; }
        public bool Step(string f, Vector2 eye, float bl, float t, float dt)
        {
            if (f != _cur) { _prev = _cur; _cur = f; _mix = 0; } if (_mix < 1) _mix = Math.Min(1, _mix + dt / 0.18f); _eye = eye.Round(); _bl = bl; _t = t; int anim = _cur is "think" or "spiral" || _mix < 1 && _prev is "think" or "spiral" ? (int)(t * 20) : 0; var key = $"{_prev}|{_cur}|{_mix:0.00}|{bl:0.00}|{_eye}|{anim}"; if (key == _key) return false; _key = key; QueueRedraw(); return true;
        }
        public override void _Draw()
        {
            DrawRect(new(0, 0, W, H), Colors.Black);
            if (_mix < 1) Feat(_prev, 1 - _mix); Feat(_cur, _mix); DrawSetTransform(Vector2.Zero);
        }
        float _a;
        void Stroke(Vector2[] p, float w) { void S(float ww, Color c) { DrawPolyline(p, c, ww, true); DrawCircle(p[0], ww / 2, c, true, -1, true); DrawCircle(p[^1], ww / 2, c, true, -1, true); } if (p.Length < 2) return; for (int i = 5; i > 0; i--) DrawPolyline(p, Tokens.With(Glow, 0.055f * _a), w + i * 9, true); S(w, Tokens.With(Mid, _a)); }
        void Fill(Vector2[] p) { var loop = p.Append(p[0]).ToArray(); for (int i = 5; i > 0; i--) DrawPolyline(loop, Tokens.With(Glow, 0.055f * _a), i * 11, true); var mid = Tokens.With(Mid, _a); DrawColoredPolygon(p, mid); DrawPolyline(loop, mid, 2, true); }
        static Vector2[] Arc(float cx, float cy, float rx, float ry, float a, float b, int n = 28) => Enumerable.Range(0, n + 1).Select(i => { float q = Mathf.Lerp(a, b, i / (float)n); return new Vector2(cx + Mathf.Cos(q) * rx, cy + Mathf.Sin(q) * ry); }).ToArray();
        static Vector2[] Quad(Vector2 a, Vector2 c, Vector2 b, int n = 14) => Enumerable.Range(0, n + 1).Select(i => { float t = i / (float)n, u = 1 - t; return a * u * u + c * 2 * u * t + b * t * t; }).ToArray();
        static Vector2[] Round(float x, float y, float w, float h, float r) { r = Math.Min(r, Math.Min(w, h) / 2); const float q = Mathf.Pi / 2; return Arc(x + w - r, y + r, r, r, -q, 0, 8).Concat(Arc(x + w - r, y + h - r, r, r, 0, q, 8)).Concat(Arc(x + r, y + h - r, r, r, q, 2 * q, 8)).Concat(Arc(x + r, y + r, r, r, 2 * q, 3 * q, 8)).ToArray(); }
        static Vector2[] Uniq(IEnumerable<Vector2> p) { var l = new List<Vector2>(); foreach (var q in p) if (l.Count == 0 || l[^1].DistanceSquaredTo(q) > 0.3f) l.Add(q); if (l.Count > 1 && l[0].DistanceSquaredTo(l[^1]) < 0.3f) l.RemoveAt(l.Count - 1); return l.ToArray(); }
        void Feat(string k, float a)
        {
            if (a <= 0.01f) return; _a = a; DrawSetTransform(_eye); const float L = W * 0.255f, R = W * 0.745f, ey = H * 0.42f, my = H * 0.72f, C = W / 2f, Pi = Mathf.Pi; float open = 1 - 0.9f * _bl; Vector2 V(float x, float y) => new(x, y);
            void ArcEye(float ex, float r) { float h = r * 1.12f * open + 3; var top = Arc(ex, ey + 8, r, h, Pi, Pi * 2); Stroke(new[] { V(ex - r - 4, ey + 8 + 34 * open) }.Concat(top).Append(V(ex + r + 4, ey + 8 + 34 * open)).ToArray(), 48); }
            void Oval(float ex, float h = 180, float w = 126) { float hh = Math.Max(14, h * open); Fill(Uniq(Arc(ex, ey, w / 2, hh / 2, 0, Pi * 2, 40))); }
            void Star(float ex) { var p = new List<Vector2>(); for (int i = 0; i < 4; i++) { float t0 = -Pi / 2 + i * Pi / 2, t1 = t0 + Pi / 2; Vector2 At(float g, float r) => V(ex + Mathf.Cos(g) * r * 0.86f, ey + Mathf.Sin(g) * r); p.AddRange(Quad(At(t0, 112), At(t0 + Pi / 4, 16), At(t1, 112))); } DrawCircle(V(ex, ey), 92, Tokens.With(Glow, 0.10f * _a), true, -1, true); DrawCircle(V(ex, ey), 62, Tokens.With(Glow, 0.16f * _a), true, -1, true); var q = Uniq(p); DrawColoredPolygon(q, Tokens.With(Mid, _a)); DrawPolyline(q.Append(q[0]).ToArray(), Tokens.With(Mid, _a), 3, true); }
            void Smile(float w, float h) => Stroke(Arc(C, my - h * 0.55f, w, h, Pi * 0.14f, Pi * 0.86f), 26); void Grin(float w) => Fill(Uniq(Round(C - w, my - w * 0.48f, w * 2, w * 0.30f, w * 0.14f).Where(q => q.Y < my - w * 0.33f).OrderBy(q => q.X).Concat(Arc(C, my - w * 0.33f, w, w * 0.92f, 0, Pi, 26))));
            switch (k)
            {
                case "happy": ArcEye(L, 70); ArcEye(R, 70); Smile(66, 46); break; case "joy": ArcEye(L, 72); ArcEye(R, 72); Grin(66); break; case "alert": Oval(L); Oval(R); Grin(60); break; case "star": Star(L); Star(R); Grin(76); break;
                case "wink": Stroke(Arc(L, ey + 44, 66, 58, Pi * 1.14f, Pi * 1.86f), 30); Oval(R); Grin(62); break; case "sleep": foreach (var ex in new[] { L, R }) Stroke(Arc(ex, ey + 6, 66, 52, Pi * 0.10f, Pi * 0.90f), 28); Smile(46, 34); break;
                case "focus": foreach (var ex in new[] { L, R }) { float hh = 78 * open; Fill(Uniq(Arc(ex, ey + 24, 56, hh, -0.10f, Pi + 0.10f, 30))); float d = ex < C ? 14 : -14; Stroke(Quad(V(ex - 58, ey - 84 - d), V(ex, ey - 100), V(ex + 58, ey - 84 + d)), 18); } Stroke(Arc(C, my + 40, 44, 34, Pi * 1.18f, Pi * 1.82f), 20); break;
                case "think": for (int i = 0; i < 8; i++) { float ang = i / 8f * Pi * 2 - Pi / 2, lit = Mathf.PosMod(i - _t * 10, 8) / 8; _a = a * (0.2f + 0.8f * lit); Fill(Uniq(Arc(L + Mathf.Cos(ang) * 68, ey + Mathf.Sin(ang) * 68, 17, 17, 0, Pi * 2, 16))); } _a = a;
                    for (int yy = -3; yy <= 3; yy++) { int n = Math.Abs(yy) == 3 ? 1 : Math.Abs(yy) == 2 ? 2 : 3; float h2 = 21 * open; DrawRect(new(R - 10.5f - n * 21, ey + yy * h2 - h2 / 2, 21 + n * 42, h2 + 0.6f), Tokens.With(Mid, a)); } Stroke(Quad(V(R - 56, ey - 104), V(R, ey - 126), V(R + 56, ey - 96)), 18); Stroke(Arc(C, my + 34, 42, 32, Pi * 1.18f, Pi * 1.80f), 20); break;
                case "spiral": foreach (var ex in new[] { L, R }) Stroke(Enumerable.Range(0, 70).Select(i => { float q = i * 0.2f, rad = 3 + q * 3.6f, aa = q + _t * 7; return V(ex + Mathf.Cos(aa) * rad, ey + Mathf.Sin(aa) * rad); }).ToArray(), 12); Stroke(Quad(V(C - 50, my), V(C - 25, my - 18), V(C, my)).Concat(Quad(V(C, my), V(C + 25, my + 18), V(C + 50, my)).Skip(1)).ToArray(), 14); break;
            }
        }
    }
}
