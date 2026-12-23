// Native 3D dot-matrix globe (web: lib/globe.ts) using gl_compatibility features only.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public sealed class GlobeSite
{
    public string Key = "", Name = "", Kind = "", Status = "none";
    public double Lat, Lon;
    public bool Visible, Open;
}

public sealed class GlobeArc
{
    public string From = "", To = "";
    public int Online, Total;
}

public sealed class GlobeCluster
{
    public string Id = "";
    public Vector2 At;
    public List<GlobeSite> Sites = new();
}

public partial class GlobeView : Control
{
    const double Deg = Math.PI / 180.0;
    const float GlobeR = 1.0f;
    const double MinDist = 1.45;
    const double MaxDist = 4.6;
    const double DefaultDist = 3.5;
    const double DefaultLat = 16.0;
    const double DefaultLon = 18.0;
    const float ClusterPx = 25f;

    public Action<string>? Picked;
    public Action<List<GlobeSite>>? PickedCluster;

    SubViewportContainer _svc = null!;
    SubViewport _vp = null!;
    Camera3D _cam = null!;
    ShaderMaterial _oceanMat = null!;
    ShaderMaterial _atmoMat = null!;
    StandardMaterial3D _graticuleMat = null!;
    StandardMaterial3D _dotsMat = null!;
    StandardMaterial3D _pulseMat = null!;
    MultiMeshInstance3D _dotsInst = null!;
    Node3D _arcGroup = null!;
    MultiMeshInstance3D? _pulses;
    Overlay2D _overlay = null!;

    static Vector3[]? _cachedLand;
    static Vector3[]? _cachedLandNorm;

    readonly List<GlobeSite> _sites = new();
    readonly List<GlobeArc> _rawArcs = new();
    readonly List<ArcEntry> _arcs = new();
    readonly List<PinDraw> _pins = new();
    string? _selectedKey;

    double _lat = DefaultLat, _lon = DefaultLon, _dist = DefaultDist;
    double _targetLat = DefaultLat, _targetLon = DefaultLon, _targetDist = DefaultDist;
    double _velLat, _velLon;
    bool _idleDrift = true;
    bool _reduced;

    bool _dragging;
    Vector2 _lastDragPos, _downPos;
    double _lastDragMs;
    float _dragMoved;

    double _clock, _lastSunUpdate = -999;
    bool _dirty = true;
    Vector3 _sunDir = Vector3.Right;
    Vector2 _lastVpSize = Vector2.Zero;

    sealed class ArcEntry
    {
        public Vector3 P0, Mid, P1;
        public int Online, Total;
        public float Phase;
        public Vector3 Eval(float t)
        {
            float u = 1f - t;
            return u * u * P0 + 2f * u * t * Mid + t * t * P1;
        }
    }

    sealed class PinDraw
    {
        public string Id = "", Label = "", Tone = "none";
        public Vector2 At;
        public Rect2 Hit;
        public bool IsCluster, Selected;
        public List<GlobeSite> Sites = new();
    }

    const string OceanShader = """
        shader_type spatial;
        render_mode unshaded, cull_back;
        uniform vec3 u_day_color : source_color;
        uniform vec3 u_night_color : source_color;
        uniform vec3 u_rim_color : source_color;
        uniform vec3 u_sun_dir;
        uniform float u_rim_strength;
        varying vec3 v_normal_w;
        varying vec3 v_pos_w;
        void vertex() {
            vec4 wp = MODEL_MATRIX * vec4(VERTEX, 1.0);
            v_pos_w = wp.xyz;
            v_normal_w = normalize(mat3(MODEL_MATRIX) * NORMAL);
        }
        void fragment() {
            vec3 N = normalize(v_normal_w);
            vec3 V = normalize(CAMERA_POSITION_WORLD - v_pos_w);
            float ndl = dot(N, normalize(u_sun_dir));
            float day = smoothstep(-0.22, 0.25, ndl);
            vec3 col = mix(u_night_color, u_day_color, day);
            float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2);
            ALBEDO = mix(col, u_rim_color, rim * u_rim_strength);
        }
        """;

    const string AtmoShader = """
        shader_type spatial;
        render_mode unshaded, cull_front, blend_mix, depth_draw_never;
        uniform vec3 u_color : source_color;
        uniform float u_opacity;
        varying vec3 v_normal_w;
        varying vec3 v_pos_w;
        void vertex() {
            vec4 wp = MODEL_MATRIX * vec4(VERTEX, 1.0);
            v_pos_w = wp.xyz;
            v_normal_w = normalize(mat3(MODEL_MATRIX) * NORMAL);
        }
        void fragment() {
            vec3 N = normalize(v_normal_w);
            vec3 V = normalize(CAMERA_POSITION_WORLD - v_pos_w);
            float rim = 1.0 - max(dot(-N, V), 0.0);
            float intensity = pow(rim, 4.0);
            ALBEDO = u_color;
            ALPHA = clamp(intensity * u_opacity * 2.2, 0.0, 1.0);
        }
        """;

    public GlobeView()
    {
        ClipContents = true;
        MouseFilter = MouseFilterEnum.Pass;
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        SizeFlagsVertical = SizeFlags.ExpandFill;
        _reduced = Look.Effects == "light";
        _idleDrift = !_reduced;
        _sunDir = SunDirection(DateTime.UtcNow);
        BuildScene();
        ApplyTheme();
        UpdateCamera();
    }

    public override void _EnterTree() => Tokens.Changed += ApplyTheme;
    public override void _ExitTree() => Tokens.Changed -= ApplyTheme;

    void BuildScene()
    {
        _svc = new SubViewportContainer
        {
            Stretch = true,
            MouseFilter = MouseFilterEnum.Stop,
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            SizeFlagsVertical = SizeFlags.ExpandFill,
        };
        _svc.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _svc.GuiInput += OnGuiInput;
        AddChild(_svc);

        _vp = new SubViewport
        {
            OwnWorld3D = true,
            TransparentBg = true,
            HandleInputLocally = false,
            RenderTargetUpdateMode = SubViewport.UpdateMode.WhenVisible,
        };
        _svc.AddChild(_vp);

        var env = new Godot.Environment
        {
            BackgroundMode = Godot.Environment.BGMode.ClearColor,
            AmbientLightSource = Godot.Environment.AmbientSource.Color,
            AmbientLightColor = Colors.White,
            AmbientLightEnergy = 1.0f,
        };
        _vp.AddChild(new WorldEnvironment { Environment = env });

        _cam = new Camera3D { Fov = 36f, Near = 0.1f, Far = 20f };
        _vp.AddChild(_cam);

        // Ocean sphere
        _oceanMat = new ShaderMaterial { Shader = new Shader { Code = OceanShader } };
        _oceanMat.SetShaderParameter("u_sun_dir", _sunDir);
        var oceanMesh = new SphereMesh { Radius = GlobeR, Height = GlobeR * 2f, RadialSegments = 64, Rings = 48 };
        _vp.AddChild(new MeshInstance3D { Mesh = oceanMesh, MaterialOverride = _oceanMat });

        // Graticule lines
        _graticuleMat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
            Transparency = BaseMaterial3D.TransparencyEnum.Alpha,
            NoDepthTest = false,
        };
        _vp.AddChild(new MeshInstance3D { Mesh = BuildGraticule(), MaterialOverride = _graticuleMat });

        // Land dots via MultiMeshInstance3D (gl_compatibility safe)
        EnsureLandPoints();
        _dotsMat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
            Transparency = BaseMaterial3D.TransparencyEnum.Alpha,
            VertexColorUseAsAlbedo = true,
            CullMode = BaseMaterial3D.CullModeEnum.Back,
        };
        var dotSphere = new SphereMesh { Radius = 0.0085f, Height = 0.017f, RadialSegments = 5, Rings = 3 };
        var mm = new MultiMesh
        {
            TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
            UseColors = true,
            Mesh = dotSphere,
            InstanceCount = _cachedLand!.Length,
        };
        for (int i = 0; i < _cachedLand.Length; i++)
            mm.SetInstanceTransform(i, new Transform3D(Basis.Identity, _cachedLand[i]));
        _dotsInst = new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = _dotsMat };
        _vp.AddChild(_dotsInst);

        // Atmosphere rim
        _atmoMat = new ShaderMaterial { Shader = new Shader { Code = AtmoShader } };
        var atmoMesh = new SphereMesh { Radius = GlobeR * 1.13f, Height = GlobeR * 2.26f, RadialSegments = 48, Rings = 36 };
        _vp.AddChild(new MeshInstance3D { Mesh = atmoMesh, MaterialOverride = _atmoMat });

        // Arcs & moving light pulses
        _pulseMat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
            Transparency = BaseMaterial3D.TransparencyEnum.Alpha,
        };
        _arcGroup = new Node3D();
        _vp.AddChild(_arcGroup);

        // Crisp 2D overlay for site markers, labels and clusters
        _overlay = new Overlay2D(this)
        {
            MouseFilter = MouseFilterEnum.Ignore,
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            SizeFlagsVertical = SizeFlags.ExpandFill,
        };
        _overlay.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(_overlay);
    }

    static ArrayMesh BuildGraticule()
    {
        var pts = new List<Vector3>();
        float r = GlobeR * 1.001f;
        for (int lat = -60; lat <= 60; lat += 30)
        {
            for (int lon = -180; lon < 180; lon += 6)
            {
                pts.Add(LatLonToVec3(lat, lon, r));
                pts.Add(LatLonToVec3(lat, lon + 6, r));
            }
        }
        for (int lon = -180; lon < 180; lon += 30)
        {
            for (int lat = -84; lat < 84; lat += 6)
            {
                pts.Add(LatLonToVec3(lat, lon, r));
                pts.Add(LatLonToVec3(lat + 6, lon, r));
            }
        }
        var arr = new Godot.Collections.Array();
        arr.Resize((int)Mesh.ArrayType.Max);
        arr[(int)Mesh.ArrayType.Vertex] = pts.ToArray();
        var mesh = new ArrayMesh();
        mesh.AddSurfaceFromArrays(Mesh.PrimitiveType.Lines, arr);
        return mesh;
    }

    static void EnsureLandPoints()
    {
        if (_cachedLand != null && _cachedLandNorm != null) return;
        var rings = new List<(Vector2[] Pts, float MinLon, float MaxLon, float MinLat, float MaxLat)>();
        try
        {
            var root = JsonNode.Parse(LandJson);
            if (root?["rings"] is JsonArray arr)
            {
                foreach (var rNode in arr)
                {
                    if (rNode is not JsonArray rArr || rArr.Count < 3) continue;
                    var pts = new Vector2[rArr.Count];
                    float minLon = float.PositiveInfinity, maxLon = float.NegativeInfinity;
                    float minLat = float.PositiveInfinity, maxLat = float.NegativeInfinity;
                    int n = 0;
                    foreach (var pNode in rArr)
                    {
                        if (pNode is not JsonArray pArr || pArr.Count < 2) continue;
                        float lon = (float)(pArr[0]?.GetValue<double>() ?? 0);
                        float lat = (float)(pArr[1]?.GetValue<double>() ?? 0);
                        pts[n++] = new Vector2(lon, lat);
                        if (lon < minLon) minLon = lon;
                        if (lon > maxLon) maxLon = lon;
                        if (lat < minLat) minLat = lat;
                        if (lat > maxLat) maxLat = lat;
                    }
                    if (n >= 3)
                    {
                        if (n != pts.Length) Array.Resize(ref pts, n);
                        rings.Add((pts, minLon, maxLon, minLat, maxLat));
                    }
                }
            }
        }
        catch (Exception e) { Log.W("globe land parse: " + e.Message); }

        static bool InRing(float lon, float lat, Vector2[] ring)
        {
            bool inside = false;
            for (int i = 0, j = ring.Length - 1; i < ring.Length; j = i++)
            {
                float xi = ring[i].X, yi = ring[i].Y;
                float xj = ring[j].X, yj = ring[j].Y;
                bool intersect = (yi > lat) != (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-12f) + xi;
                if (intersect) inside = !inside;
            }
            return inside;
        }

        var positions = new List<Vector3>(4096);
        var normals = new List<Vector3>(4096);
        const float stepLat = 1.5f;
        for (float lat = -84f; lat <= 84f; lat += stepLat)
        {
            float cosLat = Math.Max(0.24f, MathF.Cos(lat * (float)Deg));
            float stepLon = stepLat / cosLat;
            for (float lon = -180f; lon < 180f; lon += stepLon)
            {
                bool hit = false;
                for (int b = 0; b < rings.Count; b++)
                {
                    var bx = rings[b];
                    if (lat < bx.MinLat || lat > bx.MaxLat || lon < bx.MinLon || lon > bx.MaxLon) continue;
                    if (InRing(lon, lat, bx.Pts)) hit = !hit;
                }
                if (hit)
                {
                    var v = LatLonToVec3(lat, lon, GlobeR * 1.003f);
                    positions.Add(v);
                    normals.Add(v.Normalized());
                }
            }
        }
        _cachedLand = positions.ToArray();
        _cachedLandNorm = normals.ToArray();
    }

    public static Vector3 LatLonToVec3(double lat, double lon, float r = GlobeR)
    {
        double phi = (90.0 - lat) * Deg;
        double theta = (lon + 180.0) * Deg;
        return new Vector3(
            (float)(-r * Math.Sin(phi) * Math.Cos(theta)),
            (float)(r * Math.Cos(phi)),
            (float)(r * Math.Sin(phi) * Math.Sin(theta)));
    }

    static Vector3 SunDirection(DateTime utcNow)
    {
        double dayOfYear = (utcNow - new DateTime(utcNow.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalDays + 1.0;
        double decl = -23.44 * Math.Cos(360.0 / 365.0 * (dayOfYear + 10.0) * Deg);
        double hours = utcNow.Hour + utcNow.Minute / 60.0 + utcNow.Second / 3600.0;
        double sunLon = (12.0 - hours) * 15.0;
        return LatLonToVec3(decl, sunLon, 1f).Normalized();
    }

    public void ApplyTheme()
    {
        if (_oceanMat == null || !IsInstanceValid(_oceanMat)) return;
        var p = Tokens.P;
        if (p.Dark)
        {
            _oceanMat.SetShaderParameter("u_day_color", Tokens.Hex("#1a2740"));
            _oceanMat.SetShaderParameter("u_night_color", Tokens.Hex("#0a1020"));
            _oceanMat.SetShaderParameter("u_rim_color", p.Accent.Lerp(Tokens.Hex("#64b5f6"), 0.4f));
            _oceanMat.SetShaderParameter("u_rim_strength", 0.42f);
            _atmoMat.SetShaderParameter("u_color", p.Accent.Lerp(Tokens.Hex("#60a5fa"), 0.35f));
            _atmoMat.SetShaderParameter("u_opacity", 0.48f);
            _graticuleMat.AlbedoColor = Tokens.With(p.Muted, 0.14f);
        }
        else
        {
            _oceanMat.SetShaderParameter("u_day_color", Tokens.Hex("#e6eef7"));
            _oceanMat.SetShaderParameter("u_night_color", Tokens.Hex("#c5d2e3"));
            _oceanMat.SetShaderParameter("u_rim_color", p.Accent.Lerp(Tokens.Hex("#93c5fd"), 0.5f));
            _oceanMat.SetShaderParameter("u_rim_strength", 0.32f);
            _atmoMat.SetShaderParameter("u_color", p.Accent.Lerp(Tokens.Hex("#60a5fa"), 0.4f));
            _atmoMat.SetShaderParameter("u_opacity", 0.32f);
            _graticuleMat.AlbedoColor = Tokens.With(p.Muted, 0.22f);
        }
        _pulseMat.AlbedoColor = Tokens.With(p.Accent.Lerp(Colors.White, 0.2f), 0.96f);
        UpdateDotColors();
        RebuildArcs();
        _dirty = true;
    }

    void UpdateDotColors()
    {
        if (_dotsInst?.Multimesh == null || _cachedLandNorm == null) return;
        var p = Tokens.P;
        var dayDot = p.Text.Lerp(p.Accent, p.Dark ? 0.25f : 0.28f);
        var nightDot = p.Dark ? new Color(p.Muted.R * 0.58f, p.Muted.G * 0.58f, p.Muted.B * 0.58f, 1f) : p.Muted.Lerp(p.Text, 0.25f);
        var mm = _dotsInst.Multimesh;
        var sun = _sunDir.Normalized();
        for (int i = 0; i < _cachedLandNorm.Length; i++)
        {
            float ndl = _cachedLandNorm[i].Dot(sun);
            float t = Mathf.Clamp((ndl + 0.25f) / 0.53f, 0f, 1f);
            float day = t * t * (3f - 2f * t);
            var col = nightDot.Lerp(dayDot, day);
            col.A = Mathf.Lerp(0.62f, 0.96f, day);
            mm.SetInstanceColor(i, col);
        }
    }

    public void SetSites(IEnumerable<GlobeSite> sites)
    {
        _sites.Clear();
        if (sites != null) _sites.AddRange(sites);
        RebuildArcs();
        _dirty = true;
    }

    public void SetArcs(IEnumerable<GlobeArc> arcs)
    {
        _rawArcs.Clear();
        if (arcs != null) _rawArcs.AddRange(arcs);
        RebuildArcs();
        _dirty = true;
    }

    public void SetData(IEnumerable<GlobeSite> sites, IEnumerable<GlobeArc> arcs)
    {
        _sites.Clear();
        if (sites != null) _sites.AddRange(sites);
        _rawArcs.Clear();
        if (arcs != null) _rawArcs.AddRange(arcs);
        RebuildArcs();
        _dirty = true;
    }

    public void SetSelected(string? key)
    {
        _selectedKey = key;
        _dirty = true;
    }

    public void FocusSite(double lat, double lon, double dist = 2.05)
    {
        _idleDrift = false;
        _velLat = 0;
        _velLon = 0;
        _targetLat = Math.Clamp(lat, -72.0, 72.0);
        _targetLon = lon;
        _targetDist = Math.Clamp(dist, MinDist, MaxDist);
        if (_reduced)
        {
            _lat = _targetLat;
            _lon = _targetLon;
            _dist = _targetDist;
            UpdateCamera();
        }
        _dirty = true;
    }

    public void ZoomBy(double factor)
    {
        _idleDrift = false;
        _targetDist = Math.Clamp(_targetDist * factor, MinDist, MaxDist);
        if (_reduced)
        {
            _dist = _targetDist;
            UpdateCamera();
        }
        _dirty = true;
    }

    public void ResetView() => FocusSite(DefaultLat, DefaultLon, DefaultDist);

    void RebuildArcs()
    {
        if (_arcGroup == null || !IsInstanceValid(_arcGroup)) return;
        foreach (var c in _arcGroup.GetChildren()) { _arcGroup.RemoveChild(c); c.QueueFree(); }
        _arcs.Clear();
        _pulses = null;

        var byKey = new Dictionary<string, GlobeSite>();
        foreach (var s in _sites) byKey[s.Key] = s;
        var p = Tokens.P;
        int onlineCount = 0;

        for (int idx = 0; idx < _rawArcs.Count; idx++)
        {
            var a = _rawArcs[idx];
            if (!byKey.TryGetValue(a.From, out var s0) || !byKey.TryGetValue(a.To, out var s1)) continue;
            if (s0.Key == s1.Key || !s0.Visible || !s1.Visible) continue;

            var p0 = LatLonToVec3(s0.Lat, s0.Lon, GlobeR * 1.005f);
            var p1 = LatLonToVec3(s1.Lat, s1.Lon, GlobeR * 1.005f);
            float d = p0.DistanceTo(p1);
            if (d < 0.01f) continue;

            var mid = ((p0 + p1) * 0.5f).Normalized() * (GlobeR * (1.03f + MathF.Min(0.42f, d * 0.24f)));
            var entry = new ArcEntry { P0 = p0, Mid = mid, P1 = p1, Online = a.Online, Total = a.Total, Phase = (idx * 0.27f) % 1f };

            const int segs = 44;
            var pts = new Vector3[segs + 1];
            for (int k = 0; k <= segs; k++) pts[k] = entry.Eval(k / (float)segs);
            var arr = new Godot.Collections.Array();
            arr.Resize((int)Mesh.ArrayType.Max);
            arr[(int)Mesh.ArrayType.Vertex] = pts;
            var mesh = new ArrayMesh();
            mesh.AddSurfaceFromArrays(Mesh.PrimitiveType.LineStrip, arr);

            bool isOnline = a.Online > 0;
            float ratio = a.Total > 0 ? MathF.Min(1f, a.Online / (float)a.Total) : 0f;
            var mat = new StandardMaterial3D
            {
                ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
                Transparency = BaseMaterial3D.TransparencyEnum.Alpha,
                AlbedoColor = isOnline ? Tokens.With(p.Accent, 0.28f + ratio * 0.56f) : Tokens.With(p.Muted, 0.16f),
                NoDepthTest = false,
            };
            _arcGroup.AddChild(new MeshInstance3D { Mesh = mesh, MaterialOverride = mat });
            _arcs.Add(entry);
            if (isOnline) onlineCount++;
        }

        if (onlineCount > 0 && !_reduced)
        {
            var mm = new MultiMesh
            {
                TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                Mesh = new SphereMesh { Radius = 0.016f, Height = 0.032f, RadialSegments = 8, Rings = 4 },
                InstanceCount = onlineCount,
            };
            _pulses = new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = _pulseMat };
            _arcGroup.AddChild(_pulses);
            UpdatePulses();
        }
    }

    void UpdatePulses()
    {
        if (_pulses?.Multimesh == null) return;
        var mm = _pulses.Multimesh;
        int idx = 0;
        foreach (var a in _arcs)
        {
            if (a.Online <= 0) continue;
            float t = (float)((_clock * 0.18 + a.Phase) % 1.0);
            mm.SetInstanceTransform(idx++, new Transform3D(Basis.Identity, a.Eval(t)));
        }
    }

    void UpdateCamera()
    {
        if (_cam == null) return;
        double phi = (90.0 - _lat) * Deg;
        double theta = (_lon + 180.0) * Deg;
        var pos = new Vector3(
            (float)(-_dist * Math.Sin(phi) * Math.Cos(theta)),
            (float)(_dist * Math.Cos(phi)),
            (float)(_dist * Math.Sin(phi) * Math.Sin(theta)));
        _cam.LookAtFromPosition(pos, Vector3.Zero, Vector3.Up);
    }

    void OnGuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton mb)
        {
            if (mb.ButtonIndex == MouseButton.Left)
            {
                if (mb.Pressed)
                {
                    _idleDrift = false;
                    _dragging = true;
                    _downPos = mb.Position;
                    _lastDragPos = mb.Position;
                    _lastDragMs = _clock * 1000.0;
                    _dragMoved = 0f;
                    _velLat = 0;
                    _velLon = 0;
                }
                else
                {
                    _dragging = false;
                    if (_dragMoved < 6f) HandleClick(mb.Position);
                }
                _svc.AcceptEvent();
            }
            else if (mb.ButtonIndex == MouseButton.WheelUp && mb.Pressed)
            {
                ZoomBy(0.88);
                _svc.AcceptEvent();
            }
            else if (mb.ButtonIndex == MouseButton.WheelDown && mb.Pressed)
            {
                ZoomBy(1.14);
                _svc.AcceptEvent();
            }
        }
        else if (e is InputEventMouseMotion mm && _dragging)
        {
            var dx = mm.Position.X - _lastDragPos.X;
            var dy = mm.Position.Y - _lastDragPos.Y;
            _dragMoved += mm.Position.DistanceTo(_lastDragPos);
            double nowMs = _clock * 1000.0;
            double dt = Math.Max(1.0, nowMs - _lastDragMs) / 16.67;
            double sens = 0.22 * (_dist / DefaultDist);
            _lon -= dx * sens;
            _lat = Math.Clamp(_lat + dy * sens, -72.0, 72.0);
            _targetLon = _lon;
            _targetLat = _lat;
            _velLon = (-dx * sens) / dt;
            _velLat = (dy * sens) / dt;
            _lastDragPos = mm.Position;
            _lastDragMs = nowMs;
            _dirty = true;
            _svc.AcceptEvent();
        }
        else if (e is InputEventMagnifyGesture mg)
        {
            if (mg.Factor > 0.01f)
            {
                ZoomBy(1.0 / Mathf.Clamp(mg.Factor, 0.5f, 2.0f));
                _svc.AcceptEvent();
            }
        }
        else if (e is InputEventPanGesture pg)
        {
            _idleDrift = false;
            double sens = 0.9 * (_dist / DefaultDist);
            _lon += pg.Delta.X * sens;
            _lat = Math.Clamp(_lat - pg.Delta.Y * sens, -72.0, 72.0);
            _targetLon = _lon;
            _targetLat = _lat;
            _dirty = true;
            _svc.AcceptEvent();
        }
    }

    void HandleClick(Vector2 pos)
    {
        for (int i = _pins.Count - 1; i >= 0; i--)
        {
            var pin = _pins[i];
            if (!pin.Hit.HasPoint(pos)) continue;
            _idleDrift = false;
            if (pin.IsCluster) PickedCluster?.Invoke(pin.Sites);
            else if (pin.Sites.Count > 0) Picked?.Invoke(pin.Sites[0].Key);
            return;
        }
    }

    public override void _Process(double delta)
    {
        if (!IsVisibleInTree() || ShellView.Covered) return;
        float dt = MathF.Min(0.05f, MathF.Max(0.001f, (float)delta));
        _clock += dt;

        var vpSize = _svc.Size;
        if (vpSize != _lastVpSize && vpSize.X > 1 && vpSize.Y > 1)
        {
            _lastVpSize = vpSize;
            _dirty = true;
        }

        if (_clock - _lastSunUpdate > 60.0)
        {
            _lastSunUpdate = _clock;
            _sunDir = SunDirection(DateTime.UtcNow);
            _oceanMat.SetShaderParameter("u_sun_dir", _sunDir);
            UpdateDotColors();
            _dirty = true;
        }

        if (_idleDrift && !_dragging)
        {
            _lon += dt * 3.2;
            _targetLon = _lon;
            _dirty = true;
        }

        if (!_dragging && (Math.Abs(_velLon) > 0.01 || Math.Abs(_velLat) > 0.01))
        {
            _lon += _velLon * dt * 60.0;
            _lat = Math.Clamp(_lat + _velLat * dt * 60.0, -72.0, 72.0);
            _targetLon = _lon;
            _targetLat = _lat;
            double damp = Math.Pow(0.92, dt * 60.0);
            _velLon *= damp;
            _velLat *= damp;
            if (Math.Abs(_velLon) < 0.01) _velLon = 0;
            if (Math.Abs(_velLat) < 0.01) _velLat = 0;
            _dirty = true;
        }

        double ease = _reduced ? 1.0 : 1.0 - Math.Pow(0.0015, dt);
        if (Math.Abs(_targetLat - _lat) > 0.02 || Math.Abs(_targetLon - _lon) > 0.02 || Math.Abs(_targetDist - _dist) > 0.002)
        {
            _lat += (_targetLat - _lat) * ease;
            double dLon = _targetLon - _lon;
            while (dLon > 180.0) dLon -= 360.0;
            while (dLon < -180.0) dLon += 360.0;
            _lon += dLon * ease;
            _dist += (_targetDist - _dist) * ease;
            _dirty = true;
        }

        if (_pulses != null && !_reduced)
        {
            UpdatePulses();
            _dirty = true;
        }

        if (!_dirty) return;
        _dirty = false;
        UpdateCamera();
        ProjectPins();
        _overlay.QueueRedraw();
    }

    void ProjectPins()
    {
        _pins.Clear();
        if (_cam == null || _svc.Size.X < 2 || _svc.Size.Y < 2) return;
        float w = _svc.Size.X, h = _svc.Size.Y;
        var camDir = _cam.GlobalPosition.Normalized();

        var projected = new List<(GlobeSite Site, Vector2 At)>();
        foreach (var s in _sites)
        {
            var world = LatLonToVec3(s.Lat, s.Lon, GlobeR * 1.008f);
            if (world.Normalized().Dot(camDir) < 0.06f) continue;
            if (_cam.IsPositionBehind(world)) continue;
            var at = _cam.UnprojectPosition(world);
            if (at.X < -30 || at.X > w + 30 || at.Y < -30 || at.Y > h + 30) continue;
            projected.Add((s, at));
        }

        var used = new bool[projected.Count];
        var font = Fonts.Get(600);
        for (int i = 0; i < projected.Count; i++)
        {
            if (used[i]) continue;
            used[i] = true;
            var group = new List<(GlobeSite Site, Vector2 At)> { projected[i] };
            for (int j = i + 1; j < projected.Count; j++)
            {
                if (used[j]) continue;
                if (projected[i].At.DistanceTo(projected[j].At) < ClusterPx)
                {
                    used[j] = true;
                    group.Add(projected[j]);
                }
            }
            var cx = group.Average(g => g.At.X);
            var cy = group.Average(g => g.At.Y);
            var list = group.Select(g => g.Site).ToList();
            bool isCluster = list.Count > 1;
            bool selected = list.Any(s => s.Key == _selectedKey);
            bool anyVisible = list.Any(s => s.Visible);
            string tone = isCluster
                ? list.Any(s => s.Status == "crit") ? "crit"
                    : list.Any(s => s.Status == "warn") ? "warn"
                        : anyVisible ? "ok" : "dim"
                : list[0].Status;
            string label = isCluster ? list.Count.ToString() : list[0].Name;
            Rect2 hit;
            if (isCluster)
            {
                hit = new Rect2(cx - 13, cy - 13, 26, 26);
            }
            else
            {
                var sz = font.GetStringSize(label, HorizontalAlignment.Left, -1, 11);
                hit = new Rect2(cx - 7, cy - 10, 16 + sz.X + 12, 20);
            }
            _pins.Add(new PinDraw
            {
                Id = isCluster ? "c:" + string.Join(",", list.Select(x => x.Key).OrderBy(x => x)) : "s:" + list[0].Key,
                Label = label,
                Tone = tone,
                At = new Vector2(cx, cy),
                Hit = hit,
                IsCluster = isCluster,
                Selected = selected,
                Sites = list,
            });
        }
    }

    static Color ToneColor(string tone) => tone switch
    {
        "ok" => Tokens.P.Ok,
        "warn" => Tokens.P.Warn,
        "crit" => Tokens.P.Crit,
        "dim" => Tokens.With(Tokens.P.Muted, 0.7f),
        _ => Tokens.P.Muted,
    };

    partial class Overlay2D : Control
    {
        readonly GlobeView _g;
        public Overlay2D(GlobeView g) { _g = g; }

        public override void _Draw()
        {
            var p = Tokens.P;
            var font = Fonts.Get(600);
            var bold = Fonts.Get(700);
            foreach (var pin in _g._pins)
            {
                var col = ToneColor(pin.Tone);
                if (pin.IsCluster)
                {
                    if (pin.Selected) DrawCircle(pin.At, 15, Tokens.With(p.Accent, 0.35f));
                    DrawCircle(pin.At, 12, p.Card);
                    DrawArc(pin.At, 12, 0, Mathf.Tau, 24, col, 2f, true);
                    var ts = bold.GetStringSize(pin.Label, HorizontalAlignment.Left, -1, 11);
                    DrawString(bold, new Vector2(pin.At.X - ts.X / 2f, pin.At.Y + ts.Y / 2f - 2f), pin.Label, HorizontalAlignment.Left, -1, 11, p.Text);
                }
                else
                {
                    var ts = font.GetStringSize(pin.Label, HorizontalAlignment.Left, -1, 11);
                    var pill = new Rect2(pin.At.X + 8, pin.At.Y - 9, ts.X + 10, 18);
                    DrawStyleBox(K.Box(Tokens.With(p.Card, p.Dark ? 0.86f : 0.92f), 5, pin.Selected ? p.Accent : p.Line, 1), pill);
                    DrawString(font, new Vector2(pill.Position.X + 5, pill.Position.Y + 13), pin.Label, HorizontalAlignment.Left, -1, 11, p.Text);
                    if (pin.Selected) DrawCircle(pin.At, 9, Tokens.With(p.Accent, 0.32f));
                    DrawCircle(pin.At, 5.5f, col);
                    DrawArc(pin.At, 5.5f, 0, Mathf.Tau, 16, p.Card, 1.5f, true);
                }
            }
        }
    }
}
