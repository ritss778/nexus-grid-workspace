// Native 3D exploded-stack infrastructure map (web: lib/stack3d.ts).
// Uses Godot gl_compatibility features only: SubViewport, Orthogonal Camera3D, simple StandardMaterial3D,
// MultiMeshInstance3D batching per tier, and lightweight 2D overlay for labels/leaders.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class EstateMap : Control
{
    public static readonly (string Key, string Name, string Sub)[] Tiers =
    {
        ("net", "Internet & Cloudflare", "ISP, public checks, Cloudflare edge, tunnel, Zero Trust, public sites"),
        ("lan", "Firewall & LAN", "OPNsense, switching, access points, office devices"),
        ("host", "Host & storage", "Proxmox host, storage pools, NAS"),
        ("work", "Workloads", "Every VM and container, grouped by purpose"),
    };

    const float SlabT = 3f, Pad = 12f;

    public Action<string>? Picked;
    public Action<string?>? Hovered;

    readonly bool _mini;
    SubViewportContainer _svc = null!;
    SubViewport _vp = null!;
    WorldEnvironment _wenv = null!;
    Godot.Environment _env = null!;
    DirectionalLight3D _dirLight = null!;
    Camera3D _cam = null!;
    Node3D _root = null!;
    Node3D _linksRoot = null!;
    Node3D _ringsRoot = null!;
    Overlay2D _overlay = null!;
    Control _hoverCard = null!;
    VBoxContainer _hoverBody = null!;

    JsonNode? _data;
    readonly Dictionary<string, JsonNode> _nodesById = new();
    readonly Dictionary<string, List<JsonNode>> _svcOf = new();
    readonly Dictionary<string, string> _hostOf = new();
    readonly Dictionary<string, Placed> _byId = new();
    readonly List<TierBuilt> _tiers = new();
    readonly List<LedBatch> _leds = new();
    readonly List<List<Vector3>> _trafficPaths = new();
    MultiMeshInstance3D? _pulses;

    readonly HashSet<string> _modes = new() { "traffic" };
    string _sig = "";
    string? _sel, _hov;
    float _spread = 0.45f;
    float _yaw = 0.72f, _pitch = 0.56f, _zoom = 1f;
    float _baseOrthoSize = 200f;
    Vector3 _target = Vector3.Zero;
    Vector3 _boundsCenter = Vector3.Zero;
    Vector2 _lastVpSize = Vector2.Zero;
    bool _dirty = true;
    bool _dragging, _panning;
    Vector2 _downPos, _lastPos;
    double _clock;
    float _animFrom, _animTo, _animT = -1f, _animDur = 1.1f;

    Pal _pal = null!;
    bool _dark;
    float _nowSec => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    sealed class Pal
    {
        public Color Slab, Zone, Body, Detail, AccentTint, Ink, Muted, Accent, Ok, Warn, Crit, Unknown;
        public readonly Dictionary<string, Color> Group = new();
    }

    struct BoxPart { public Vector3 Pos, Size; public Color Col; public bool Edge; }
    struct CylPart { public Vector3 Pos; public float Radius, Height; public Vector3 Rot; public Color Col; public bool Edge; public bool LowSeg; }
    struct SphPart { public Vector3 Pos, Scale; public Color Col; public bool LowSeg; }
    struct TorusArchPart { public Vector3 Pos; public float Major, Minor; public Color Col; }

    sealed class ModelDef
    {
        public readonly List<BoxPart> Boxes = new();
        public readonly List<CylPart> Cyls = new();
        public readonly List<SphPart> Sphs = new();
        public readonly List<TorusArchPart> Arches = new();
        public float W, D, H;
        public Vector3 Led;
        public readonly List<Vector3> SvcLeds = new();
    }

    sealed class Placed
    {
        public JsonNode Node = null!;
        public string Id = "", Label = "", Kind = "", Group = "", Tier = "";
        public ModelDef Model = null!;
        public float X, Z;
        public Aabb LocalBox;
    }

    sealed class ZoneDef
    {
        public string Key = "", Label = "";
        public float X, Z, W, D;
        public Color Col;
        public int Count;
    }

    sealed class TierBuilt
    {
        public string Key = "", Name = "";
        public int Index;
        public Node3D Group = null!;
        public float W, D;
        public readonly List<Placed> Placed = new();
        public readonly List<ZoneDef> Zones = new();
    }

    sealed class LedBatch
    {
        public MultiMesh Mesh = null!;
        public readonly List<string?> Ids = new();
        public readonly List<string?> Svcs = new();
    }

    public sealed class CamSnapshot
    {
        public float Yaw, Pitch, Zoom, Spread;
        public Vector3 Target;
    }

    public CamSnapshot SaveCamera() => new() { Yaw = _yaw, Pitch = _pitch, Zoom = _zoom, Spread = _spread, Target = _target };
    public void RestoreCamera(CamSnapshot s)
    {
        _yaw = s.Yaw; _pitch = s.Pitch; _zoom = s.Zoom; _spread = Mathf.Clamp(s.Spread, 0f, 1f); _target = s.Target;
        LayoutY(); UpdateCamera(); MarkDirty();
    }

    public EstateMap(bool mini)
    {
        _mini = mini;
        ClipContents = true;
        MouseFilter = MouseFilterEnum.Pass;
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        SizeFlagsVertical = SizeFlags.ExpandFill;
        BuildPalette();
        BuildScene();
    }

    public override void _EnterTree()
    {
        Tokens.Changed += OnThemeChanged;
    }

    public override void _ExitTree()
    {
        Tokens.Changed -= OnThemeChanged;
    }

    public override void _Notification(int what)
    {
        if (what == NotificationVisibilityChanged && _vp != null)
            SyncViewportUpdateMode();
    }

    void OnThemeChanged()
    {
        BuildPalette();
        if (_data != null)
        {
            Rebuild();
            MarkDirty();
        }
    }

    void BuildPalette()
    {
        var p = Tokens.P;
        _dark = p.Dark;
        Color paper = p.Card, ink = p.Text, accent = p.Accent;
        _pal = new Pal
        {
            Slab = Mix(paper, ink, p.Dark ? 0.07f : 0.025f),
            Zone = Mix(paper, ink, p.Dark ? 0.12f : 0.06f),
            Body = Mix(paper, ink, p.Dark ? 0.16f : 0.035f),
            Detail = Mix(paper, ink, p.Dark ? 0.50f : 0.62f),
            AccentTint = Mix(Mix(paper, ink, p.Dark ? 0.16f : 0.03f), accent, p.Dark ? 0.22f : 0.12f),
            Ink = ink,
            Muted = p.Muted,
            Accent = accent,
            Ok = p.Ok,
            Warn = p.Warn,
            Crit = p.Crit,
            Unknown = Mix(p.Muted, paper, 0.20f),
        };
        if (_data != null)
            foreach (var g in _data.Rows("groups"))
            {
                var k = g.Txt("key");
                var cs = g.Txt("color");
                if (k != "" && cs != "")
                {
                    try { _pal.Group[k] = Tokens.Hex(cs); } catch { _pal.Group[k] = _pal.Muted; }
                }
            }
        if (_env != null)
        {
            _env.AmbientLightColor = p.Dark ? new Color(0.86f, 0.90f, 0.96f) : Colors.White;
            _env.AmbientLightEnergy = p.Dark ? 1.0f : 1.15f;
        }
        if (_dirLight != null)
            _dirLight.LightEnergy = p.Dark ? 1.05f : 0.95f;
    }

    void BuildScene()
    {
        _svc = new SubViewportContainer
        {
            Stretch = true,
            MouseFilter = _mini ? MouseFilterEnum.Pass : MouseFilterEnum.Stop,
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            SizeFlagsVertical = SizeFlags.ExpandFill,
        };
        _svc.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _svc.GuiInput += OnGuiInput;
        _svc.MouseExited += OnMouseLeave;
        AddChild(_svc);

        _vp = new SubViewport
        {
            OwnWorld3D = true,
            TransparentBg = _mini || true,
            HandleInputLocally = false,
            RenderTargetUpdateMode = SubViewport.UpdateMode.WhenVisible,
        };
        _svc.AddChild(_vp);

        _env = new Godot.Environment
        {
            BackgroundMode = Godot.Environment.BGMode.ClearColor,
            AmbientLightSource = Godot.Environment.AmbientSource.Color,
            AmbientLightColor = _dark ? new Color(0.86f, 0.90f, 0.96f) : Colors.White,
            AmbientLightEnergy = _dark ? 1.0f : 1.15f,
        };
        _wenv = new WorldEnvironment { Environment = _env };
        _vp.AddChild(_wenv);

        _dirLight = new DirectionalLight3D
        {
            LightColor = Colors.White,
            LightEnergy = _dark ? 1.05f : 0.95f,
            ShadowEnabled = false,
        };
        _dirLight.RotationDegrees = new Vector3(-52f, -35f, 0f);
        _vp.AddChild(_dirLight);

        _cam = new Camera3D
        {
            Projection = Camera3D.ProjectionType.Orthogonal,
            Near = -2000f,
            Far = 4000f,
            Size = _baseOrthoSize,
        };
        _vp.AddChild(_cam);

        _root = new Node3D { Name = "EstateRoot" };
        _vp.AddChild(_root);
        _linksRoot = new Node3D { Name = "LinksRoot" };
        _vp.AddChild(_linksRoot);
        _ringsRoot = new Node3D { Name = "RingsRoot" };
        _vp.AddChild(_ringsRoot);

        _overlay = new Overlay2D(this) { MouseFilter = MouseFilterEnum.Ignore };
        _overlay.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _overlay.Visible = !_mini;
        AddChild(_overlay);

        _hoverBody = K.V(2);
        var hoverPanel = K.Panel(Overlay.SheetBox(10, 10), _hoverBody);
        hoverPanel.MouseFilter = MouseFilterEnum.Ignore;
        _hoverCard = hoverPanel;
        _hoverCard.Visible = false;
        _hoverCard.MouseFilter = MouseFilterEnum.Ignore;
        if (!_mini) AddChild(_hoverCard);

        Resized += () => { FitCamera(); MarkDirty(); _overlay.QueueRedraw(); };
    }

    public static string? TierOf(JsonNode n)
    {
        var kind = n.Txt("kind");
        if (kind == "svc") return null;
        if (n.Txt("group") == "cloudflare" || kind == "internet") return "net";
        if (kind is "host" or "pool" or "storage") return "host";
        if (kind is "ct" or "vm") return "work";
        return "lan";
    }

    public void SetData(JsonNode infra)
    {
        _data = infra;
        _nodesById.Clear();
        _svcOf.Clear();
        _hostOf.Clear();

        foreach (var g in infra.Rows("groups"))
        {
            var k = g.Txt("key");
            var cs = g.Txt("color");
            if (k != "" && cs != "")
            {
                try { _pal.Group[k] = Tokens.Hex(cs); } catch { _pal.Group[k] = _pal.Muted; }
            }
        }

        foreach (var n in infra.Rows("nodes"))
        {
            var id = n.Txt("id");
            if (id != "") _nodesById[id] = n;
        }

        foreach (var e in infra.Rows("edges"))
        {
            if (e.Txt("kind") != "serves") continue;
            var a = e.Txt("a");
            var b = e.Txt("b");
            if (!_nodesById.TryGetValue(b, out var svc)) continue;
            if (!_svcOf.TryGetValue(a, out var list)) { list = new List<JsonNode>(); _svcOf[a] = list; }
            list.Add(svc);
            _hostOf[b] = a;
        }

        var sigParts = new List<string>();
        foreach (var n in infra.Rows("nodes"))
        {
            if (TierOf(n) == null) continue;
            var disk = n.Txt("kind") == "pool" ? Math.Round((n["metrics"]?.Dbl("disk") ?? 0) * 5).ToString() : "";
            sigParts.Add($"{n.Txt("id")}:{n.Txt("kind")}:{disk}");
        }
        var svcSig = string.Join(",", _svcOf.Select(kv => kv.Key + kv.Value.Count));
        var sig = string.Join("|", sigParts) + "#" + svcSig;

        if (sig != _sig)
        {
            _sig = sig;
            Rebuild();
        }
        else
        {
            PaintStatus();
            DrawLinks();
        }
        MarkDirty();
    }

    public void Select(string? id)
    {
        _sel = string.IsNullOrEmpty(id) ? null : id;
        DrawRings();
        DrawLinks();
        MarkDirty();
        _overlay.QueueRedraw();
    }

    public void SetView(string view)
    {
        switch (view)
        {
            case "top": _yaw = 0f; _pitch = 1.48f; break;
            case "front": _yaw = 0f; _pitch = 0.14f; break;
            default: _yaw = 0.72f; _pitch = 0.56f; break;
        }
        _target = _boundsCenter;
        _zoom = 1f;
        FitCamera();
        MarkDirty();
    }

    public void SetModes(IEnumerable<string> modes)
    {
        _modes.Clear();
        foreach (var m in modes) if (!string.IsNullOrWhiteSpace(m)) _modes.Add(m);
        DrawLinks();
        MarkDirty();
    }

    public void SetSpread(float v)
    {
        _animT = -1f;
        _spread = Mathf.Clamp(v, 0f, 1f);
        LayoutY();
        MarkDirty();
    }

    public void ZoomBy(float factor)
    {
        if (_mini) return;
        _zoom = Mathf.Clamp(_zoom * factor, 0.5f, 8f);
        UpdateCamera();
        MarkDirty();
    }

    public void FocusNode(string id)
    {
        var targetId = _hostOf.TryGetValue(id, out var h) ? h : id;
        if (!_byId.TryGetValue(targetId, out var p)) return;
        var t = _tiers.FirstOrDefault(x => x.Key == p.Tier);
        if (t == null) return;
        _target = new Vector3(p.X, t.Group.Position.Y + p.Model.H * 0.5f, p.Z);
        _zoom = Math.Max(_zoom, 2.1f);
        UpdateCamera();
        MarkDirty();
    }

    public void FocusTier(string tierKey)
    {
        var t = _tiers.FirstOrDefault(x => x.Key == tierKey);
        if (t == null) return;
        _target = new Vector3(0f, t.Group.Position.Y, 0f);
        _zoom = 1.55f;
        UpdateCamera();
        MarkDirty();
    }

    public void Reveal()
    {
        if (Look.Effects == "light") return;
        _animFrom = 0f;
        _animTo = _spread;
        _animT = 0f;
        _spread = 0f;
        LayoutY();
        MarkDirty();
    }

    void MarkDirty()
    {
        _dirty = true;
        SyncViewportUpdateMode();
    }

    void SyncViewportUpdateMode()
    {
        if (_vp == null) return;
        if (!IsVisibleInTree())
        {
            _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Disabled;
            return;
        }
        if (_dirty) _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Once;       // one picture per change; it moves on the shared beat (Native/Idle.cs)
    }

    public override void _Process(double delta)
    {
        if (!IsVisibleInTree())
        {
            if (_vp.RenderTargetUpdateMode != SubViewport.UpdateMode.Disabled)
                _vp.RenderTargetUpdateMode = SubViewport.UpdateMode.Disabled;
            return;
        }

        bool moves = Native.Idle.Beat && !Native.Idle.Soft && Native.Idle.Level < 3 && Look.Effects != "light"; if (moves) _clock += Native.Idle.Step;

        if (_mini && !_dragging && moves)
        {
            _yaw += (float)Native.Idle.Step * 0.14f;
            UpdateCamera();
            _dirty = true;
        }

        if (_animT >= 0f)
        {
            _animT += (float)delta;
            float k = Mathf.Clamp(_animT / _animDur, 0f, 1f);
            float e = 1f - Mathf.Pow(1f - k, 3f);
            _spread = _animFrom + (_animTo - _animFrom) * e;
            if (k >= 1f) _animT = -1f;
            LayoutY();
            _dirty = true;
        }

        if (_pulses != null && _trafficPaths.Count > 0 && moves)
        {
            UpdatePulses();
            _dirty = true;
        }

        if (_vp.Size.X != (int)Size.X || _vp.Size.Y != (int)Size.Y)
        {
            var cur = new Vector2(Size.X, Size.Y);
            if (cur != _lastVpSize && cur.X > 10 && cur.Y > 10)
            {
                _lastVpSize = cur;
                FitCamera();
                _dirty = true;
            }
        }

        if (_dirty)
        {
            _dirty = false;
            SyncViewportUpdateMode();
            if (!_mini) _overlay.QueueRedraw();
        }
    }

    void ClearChildren(Node n)
    {
        foreach (var c in n.GetChildren())
        {
            n.RemoveChild(c);
            c.QueueFree();
        }
    }

    void Rebuild()
    {
        ClearChildren(_root);
        ClearChildren(_linksRoot);
        ClearChildren(_ringsRoot);
        _tiers.Clear();
        _byId.Clear();
        _leds.Clear();
        _trafficPaths.Clear();
        _pulses = null;

        if (_data == null) return;

        var byTier = Tiers.ToDictionary(t => t.Key, _ => new List<JsonNode>());
        foreach (var n in _data.Rows("nodes"))
        {
            var t = TierOf(n);
            if (t != null && byTier.TryGetValue(t, out var list)) list.Add(n);
        }

        int SvcCount(string id) => _svcOf.TryGetValue(id, out var l) ? l.Count : 0;
        ModelDef Make(JsonNode n) => BuildModel(n, SvcCount(n.Txt("id")));
        (JsonNode n, ModelDef m) Wrap(JsonNode n) => (n, Make(n));
        Block One(JsonNode n) { var it = Wrap(n); return new Block { W = it.m.W, D = it.m.D, Items = { new BlockItem { N = it.n, M = it.m, X = 0, Z = 0 } } }; }
        int NaturalCmp(JsonNode a, JsonNode b) => NaturalCompare(a.Txt("label"), b.Txt("label"));

        var layouts = new Dictionary<string, List<List<Block>>>();

        // net tier
        {
            var list = byTier["net"];
            var isp = list.Where(n => IsMatch(n.Txt("label"), "ISP", "PPPoE")).ToList();
            var checks = list.Where(n => n.Txt("kind") == "internet" && !isp.Contains(n)).ToList();
            var cf = new[] { "cloud", "tunnel", "access" }.Select(k => list.FirstOrDefault(n => n.Txt("kind") == k)).Where(x => x != null).Select(x => x!).ToList();
            var sites = list.Where(n => n.Txt("kind") == "site").OrderBy(n => n.Txt("label"), Comparer<string>.Create(NaturalCompare)).ToList();
            var row = new List<Block>();
            row.AddRange(isp.Select(One));
            row.AddRange(checks.Select(One));
            row.AddRange(cf.Select(One));
            if (sites.Count > 0) row.Add(Grid(sites.Select(Wrap).ToList(), 8, 8f, 8f, 0f));
            layouts["net"] = new List<List<Block>> { row };
        }

        // lan tier
        {
            var list = byTier["lan"];
            var fw = list.Where(n => IsMatch(n.Txt("label"), "OPNsense", "firewall")).ToList();
            var core = list.Where(n => IsMatch(n.Txt("label"), "Core") && !fw.Contains(n)).ToList();
            var net = list.Where(n => n.Txt("kind") == "net" && !fw.Contains(n) && !core.Contains(n)).ToList();
            net.Sort(NaturalCmp);
            var dev = list.Where(n => n.Txt("kind") != "net").OrderBy(n => n.Txt("kind"), StringComparer.OrdinalIgnoreCase).ThenBy(n => n.Txt("label"), Comparer<string>.Create(NaturalCompare)).ToList();
            var row = new List<Block>();
            row.AddRange(fw.Select(One));
            row.AddRange(core.Select(One));
            if (net.Count > 0) row.Add(Grid(net.Select(Wrap).ToList(), 3));
            if (dev.Count > 0) row.Add(Grid(dev.Select(Wrap).ToList(), 5));
            layouts["lan"] = new List<List<Block>> { row };
        }

        // host tier
        {
            var list = byTier["host"];
            var hostN = list.Where(n => n.Txt("kind") == "host").ToList();
            var pools = list.Where(n => n.Txt("kind") == "pool").ToList();
            pools.Sort(NaturalCmp);
            var nas = list.Where(n => n.Txt("kind") == "storage").ToList();
            var row = new List<Block>();
            if (pools.Count > 0) row.Add(Grid(pools.Select(Wrap).ToList(), 5, 14f, 14f, 0f));
            row.AddRange(hostN.Select(One));
            row.AddRange(nas.Select(One));
            layouts["host"] = new List<List<Block>> { row };
        }

        // work tier (zoned by group)
        {
            var list = byTier["work"];
            var zones = new List<Block>();
            foreach (var g in _data.Rows("groups"))
            {
                var gk = g.Txt("key");
                var gn = g.Txt("name");
                var gList = list.Where(n => n.Txt("group") == gk).OrderBy(n => n.Num("vmid")).ToList();
                if (gList.Count == 0) continue;
                int cols = Math.Max(1, (int)Math.Ceiling(Math.Sqrt(gList.Count * 1.6)));
                var b = Grid(gList.Select(Wrap).ToList(), cols, 13f, 13f, 5f);
                b.D += 6f;
                foreach (var it in b.Items) it.Z += 3f;
                b.ZoneKey = gk;
                b.ZoneLabel = gn;
                zones.Add(b);
            }
            zones = zones.OrderByDescending(b => b.Items.Count).ToList();
            layouts["work"] = Shelves(zones, 190f, 8f);
        }

        var solidMat = new StandardMaterial3D
        {
            VertexColorUseAsAlbedo = true,
            Roughness = 0.72f,
            Metallic = 0.08f,
        };
        var edgeMat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
            AlbedoColor = Tokens.With(_pal.Ink, _dark ? 0.30f : 0.34f),
            Transparency = BaseMaterial3D.TransparencyEnum.Alpha,
        };
        var ledMat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
            VertexColorUseAsAlbedo = true,
        };

        for (int ti = 0; ti < Tiers.Length; ti++)
        {
            var (tKey, tName, _) = Tiers[ti];
            var (placedBlocks, lW, lD) = PackRows(layouts[tKey], 8f, 10f);
            float W = Math.Max(lW + Pad * 2f, 96f);
            float D = Math.Max(lD + Pad * 2f, 56f);

            var g = new Node3D { Name = tKey };
            _root.AddChild(g);

            var tb = new TierBuilt { Key = tKey, Name = tName, Index = ti, Group = g, W = W, D = D };

            var boxes = new List<BoxPart>();
            var cyls = new List<CylPart>();
            var sphs = new List<SphPart>();
            var arches = new List<TorusArchPart>();
            var ledPos = new List<Vector3>();
            var ledIds = new List<string?>();
            var ledSvcs = new List<string?>();

            // slab
            boxes.Add(new BoxPart { Pos = new Vector3(0f, -SlabT * 0.5f, 0f), Size = new Vector3(W, SlabT, D), Col = _pal.Slab, Edge = true });

            foreach (var (b, bx, bz) in placedBlocks)
            {
                if (b.ZoneKey != "")
                {
                    var gc = _pal.Group.GetValueOrDefault(b.ZoneKey, _pal.Muted);
                    var zc = Mix(_pal.Zone, gc, _dark ? 0.10f : 0.07f);
                    boxes.Add(new BoxPart { Pos = new Vector3(bx, 0.06f, bz), Size = new Vector3(b.W, 0.12f, b.D), Col = zc, Edge = true });
                    tb.Zones.Add(new ZoneDef { Key = b.ZoneKey, Label = b.ZoneLabel, X = bx, Z = bz, W = b.W, D = b.D, Col = gc, Count = b.Items.Count });
                }

                foreach (var it in b.Items)
                {
                    float px = bx + it.X, pz = bz + it.Z;
                    var pl = new Placed
                    {
                        Node = it.N,
                        Id = it.N.Txt("id"),
                        Label = it.N.Txt("label"),
                        Kind = it.N.Txt("kind"),
                        Group = it.N.Txt("group"),
                        Tier = tKey,
                        Model = it.M,
                        X = px,
                        Z = pz,
                        LocalBox = new Aabb(new Vector3(px - it.M.W * 0.5f - 0.5f, 0f, pz - it.M.D * 0.5f - 0.5f), new Vector3(it.M.W + 1f, it.M.H + 1f, it.M.D + 1f)),
                    };
                    tb.Placed.Add(pl);
                    _byId[pl.Id] = pl;

                    foreach (var bp in it.M.Boxes)
                        boxes.Add(new BoxPart { Pos = bp.Pos + new Vector3(px, 0f, pz), Size = bp.Size, Col = bp.Col, Edge = bp.Edge });
                    foreach (var cp in it.M.Cyls)
                        cyls.Add(new CylPart { Pos = cp.Pos + new Vector3(px, 0f, pz), Radius = cp.Radius, Height = cp.Height, Rot = cp.Rot, Col = cp.Col, Edge = cp.Edge, LowSeg = cp.LowSeg });
                    foreach (var sp in it.M.Sphs)
                        sphs.Add(new SphPart { Pos = sp.Pos + new Vector3(px, 0f, pz), Scale = sp.Scale, Col = sp.Col, LowSeg = sp.LowSeg });
                    foreach (var ap in it.M.Arches)
                        arches.Add(new TorusArchPart { Pos = ap.Pos + new Vector3(px, 0f, pz), Major = ap.Major, Minor = ap.Minor, Col = ap.Col });

                    ledPos.Add(it.M.Led + new Vector3(px, 0.3f, pz));
                    ledIds.Add(pl.Id);
                    ledSvcs.Add(null);

                    if (_svcOf.TryGetValue(pl.Id, out var svcs))
                    {
                        for (int si = 0; si < Math.Min(svcs.Count, it.M.SvcLeds.Count); si++)
                        {
                            ledPos.Add(it.M.SvcLeds[si] + new Vector3(px, 0.3f, pz));
                            ledIds.Add(null);
                            ledSvcs.Add(svcs[si].Txt("id"));
                        }
                        foreach (var s in svcs) _byId[s.Txt("id")] = pl;
                    }
                }
            }

            // Batch equal box parts with MultiMeshInstance3D
            if (boxes.Count > 0)
            {
                var mm = new MultiMesh
                {
                    TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                    UseColors = true,
                    Mesh = new BoxMesh { Size = Vector3.One },
                    InstanceCount = boxes.Count,
                };
                for (int i = 0; i < boxes.Count; i++)
                {
                    var bp = boxes[i];
                    var xf = new Transform3D(Basis.FromScale(bp.Size), bp.Pos);
                    mm.SetInstanceTransform(i, xf);
                    mm.SetInstanceColor(i, bp.Col);
                }
                g.AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = solidMat });

                // Wireframe outlines for marked boxes
                var edgeBoxes = boxes.Where(x => x.Edge).ToList();
                if (edgeBoxes.Count > 0)
                {
                    var im = new ImmediateMesh();
                    im.SurfaceBegin(Mesh.PrimitiveType.Lines);
                    foreach (var bp in edgeBoxes) AddBoxEdges(im, bp.Pos, bp.Size);
                    im.SurfaceEnd();
                    g.AddChild(new MeshInstance3D { Mesh = im, MaterialOverride = edgeMat });
                }
            }

            // Batch cylinders with MultiMeshInstance3D
            if (cyls.Count > 0)
            {
                var mm = new MultiMesh
                {
                    TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                    UseColors = true,
                    Mesh = new CylinderMesh { TopRadius = 1f, BottomRadius = 1f, Height = 1f, RadialSegments = 16, Rings = 1 },
                    InstanceCount = cyls.Count,
                };
                for (int i = 0; i < cyls.Count; i++)
                {
                    var cp = cyls[i];
                    var basis = Basis.FromEuler(cp.Rot) * Basis.FromScale(new Vector3(cp.Radius, cp.Height, cp.Radius));
                    mm.SetInstanceTransform(i, new Transform3D(basis, cp.Pos));
                    mm.SetInstanceColor(i, cp.Col);
                }
                g.AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = solidMat });
            }

            // Batch spheres with MultiMeshInstance3D
            if (sphs.Count > 0)
            {
                var mm = new MultiMesh
                {
                    TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                    UseColors = true,
                    Mesh = new SphereMesh { Radius = 1f, Height = 2f, RadialSegments = 12, Rings = 6 },
                    InstanceCount = sphs.Count,
                };
                for (int i = 0; i < sphs.Count; i++)
                {
                    var sp = sphs[i];
                    mm.SetInstanceTransform(i, new Transform3D(Basis.FromScale(sp.Scale), sp.Pos));
                    mm.SetInstanceColor(i, sp.Col);
                }
                g.AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = solidMat });
            }

            // Tunnel arches via SurfaceTool
            foreach (var ap in arches)
            {
                var archMesh = BuildHalfTorus(ap.Major, ap.Minor, 18, 8, ap.Col);
                g.AddChild(new MeshInstance3D { Mesh = archMesh, Position = ap.Pos, MaterialOverride = solidMat });
            }

            // Status LEDs batched with MultiMeshInstance3D
            if (ledPos.Count > 0)
            {
                var lmm = new MultiMesh
                {
                    TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                    UseColors = true,
                    Mesh = new BoxMesh { Size = new Vector3(1f, 0.6f, 1f) },
                    InstanceCount = ledPos.Count,
                };
                var batch = new LedBatch { Mesh = lmm };
                for (int i = 0; i < ledPos.Count; i++)
                {
                    bool isSvc = ledSvcs[i] != null;
                    var sc = isSvc ? new Vector3(0.7f, 1f, 0.7f) : Vector3.One;
                    lmm.SetInstanceTransform(i, new Transform3D(Basis.FromScale(sc), ledPos[i]));
                    lmm.SetInstanceColor(i, _pal.Unknown);
                    batch.Ids.Add(ledIds[i]);
                    batch.Svcs.Add(ledSvcs[i]);
                }
                g.AddChild(new MultiMeshInstance3D { Multimesh = lmm, MaterialOverride = ledMat });
                _leds.Add(batch);
            }

            _tiers.Add(tb);
        }

        LayoutY();
        PaintStatus();
        DrawRings();
        FitCamera();
    }

    float GapNow() => 22f + _spread * 54f;

    void LayoutY()
    {
        float gap = GapNow();
        Vector3 minB = new(float.MaxValue, float.MaxValue, float.MaxValue);
        Vector3 maxB = new(float.MinValue, float.MinValue, float.MinValue);
        foreach (var t in _tiers)
        {
            float y = (Tiers.Length - 1 - t.Index) * gap;
            t.Group.Position = new Vector3(0f, y, 0f);
            minB = new Vector3(Math.Min(minB.X, -t.W * 0.5f), Math.Min(minB.Y, y - SlabT), Math.Min(minB.Z, -t.D * 0.5f));
            maxB = new Vector3(Math.Max(maxB.X, t.W * 0.5f), Math.Max(maxB.Y, y + 15f), Math.Max(maxB.Z, t.D * 0.5f));
        }
        if (_tiers.Count > 0) _boundsCenter = (minB + maxB) * 0.5f;
        DrawLinks();
        DrawRings();
        if (!_mini) _overlay.QueueRedraw();
    }

    void PaintStatus()
    {
        Color ColOf(JsonNode? n)
        {
            if (n == null) return _pal.Unknown;
            return n.Txt("status") switch
            {
                "down" => _pal.Crit,
                "off" => _pal.Unknown,
                "up" => n.Txt("kind") == "site" && n.Txt("desc").StartsWith("NOT behind Access", StringComparison.Ordinal) ? _pal.Warn : _pal.Ok,
                _ => _pal.Unknown,
            };
        }

        foreach (var b in _leds)
        {
            for (int i = 0; i < b.Ids.Count; i++)
            {
                var key = b.Ids[i] ?? b.Svcs[i] ?? "";
                _nodesById.TryGetValue(key, out var node);
                b.Mesh.SetInstanceColor(i, ColOf(node));
            }
        }
    }

    void DrawRings()
    {
        ClearChildren(_ringsRoot);
        if (_sel != null && _byId.TryGetValue(_sel, out var sp))
            AddRing(sp, 1.6f, _pal.Accent);
        if (_hov != null && _hov != _sel && _byId.TryGetValue(_hov, out var hp))
            AddRing(hp, 1.0f, Tokens.With(_pal.Ink, 0.55f));
    }

    void AddRing(Placed p, float pad, Color col)
    {
        var t = _tiers.FirstOrDefault(x => x.Key == p.Tier);
        if (t == null) return;
        float y = t.Group.Position.Y + 0.35f;
        float w = p.Model.W * 0.5f + pad, d = p.Model.D * 0.5f + pad;
        var im = new ImmediateMesh();
        im.SurfaceBegin(Mesh.PrimitiveType.Lines);
        var a = new Vector3(p.X - w, y, p.Z - d);
        var b = new Vector3(p.X + w, y, p.Z - d);
        var c = new Vector3(p.X + w, y, p.Z + d);
        var e = new Vector3(p.X - w, y, p.Z + d);
        im.SurfaceAddVertex(a); im.SurfaceAddVertex(b);
        im.SurfaceAddVertex(b); im.SurfaceAddVertex(c);
        im.SurfaceAddVertex(c); im.SurfaceAddVertex(e);
        im.SurfaceAddVertex(e); im.SurfaceAddVertex(a);
        im.SurfaceEnd();
        _ringsRoot.AddChild(new MeshInstance3D
        {
            Mesh = im,
            MaterialOverride = new StandardMaterial3D
            {
                ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
                AlbedoColor = col,
                NoDepthTest = true,
                Transparency = col.A < 0.99f ? BaseMaterial3D.TransparencyEnum.Alpha : BaseMaterial3D.TransparencyEnum.Disabled,
            },
        });
    }

    (Placed p, TierBuilt t, Vector3 v)? Anchor(string id, bool top)
    {
        if (!_byId.TryGetValue(id, out var p)) return null;
        var t = _tiers.FirstOrDefault(x => x.Key == p.Tier);
        if (t == null) return null;
        return (p, t, new Vector3(p.X, t.Group.Position.Y + (top ? p.Model.H : 0f), p.Z));
    }

    List<Vector3>? Route(string a, string b, int lane)
    {
        var A = Anchor(a, true);
        var B = Anchor(b, false);
        if (A == null || B == null || A.Value.p == B.Value.p) return null;

        int ia = A.Value.t.Index, ib = B.Value.t.Index;
        float gap = GapNow();
        var pts = new List<Vector3>();
        if (ia == ib)
        {
            float y = A.Value.t.Group.Position.Y + Math.Max(A.Value.p.Model.H, B.Value.p.Model.H) + 3f + lane * 0.8f;
            var s = new Vector3(A.Value.v.X, A.Value.t.Group.Position.Y + A.Value.p.Model.H, A.Value.v.Z);
            var e = new Vector3(B.Value.v.X, B.Value.t.Group.Position.Y + B.Value.p.Model.H, B.Value.v.Z);
            pts.Add(s); pts.Add(new Vector3(s.X, y, s.Z)); pts.Add(new Vector3(e.X, y, s.Z)); pts.Add(new Vector3(e.X, y, e.Z)); pts.Add(e);
            return pts;
        }
        bool down = ia < ib;
        float lowerTop = down ? B.Value.t.Group.Position.Y : A.Value.t.Group.Position.Y;
        float busY = lowerTop + Math.Min(gap - SlabT - 4f, 14f + lane * 1.1f);
        var st = new Vector3(A.Value.v.X, down ? A.Value.t.Group.Position.Y : A.Value.v.Y, A.Value.v.Z);
        var en = new Vector3(B.Value.v.X, down ? B.Value.t.Group.Position.Y + B.Value.p.Model.H : B.Value.t.Group.Position.Y - SlabT, B.Value.v.Z);
        pts.Add(st); pts.Add(new Vector3(st.X, busY, st.Z)); pts.Add(new Vector3(en.X, busY, st.Z)); pts.Add(new Vector3(en.X, busY, en.Z)); pts.Add(en);
        return pts;
    }

    void DrawLinks()
    {
        ClearChildren(_linksRoot);
        _trafficPaths.Clear();
        _pulses = null;
        if (_data == null || _tiers.Count == 0) return;

        var nodes = _data.Rows("nodes");
        var byLab = new Dictionary<string, string>();
        foreach (var n in nodes) { var lb = n.Txt("label"); if (lb != "") byLab[lb] = n.Txt("id"); }
        byLab.TryGetValue("OPNsense firewall", out var fw);
        byLab.TryGetValue("Core web switch", out var core);
        var isp = nodes.FirstOrDefault(n => n.Txt("label").Contains("ISP next hop", StringComparison.OrdinalIgnoreCase))?.Txt("id");

        var traffic = new List<(string a, string b)>();
        if (!string.IsNullOrEmpty(isp) && !string.IsNullOrEmpty(fw)) traffic.Add((isp, fw));
        if (nodes.Any(n => n.Txt("id") == "cf:tunnel") && !string.IsNullOrEmpty(fw))
        {
            traffic.Add(("cf:edge", "cf:tunnel"));
            traffic.Add(("cf:tunnel", fw));
        }
        if (!string.IsNullOrEmpty(fw) && !string.IsNullOrEmpty(core)) traffic.Add((fw, core));
        var hostSrc = !string.IsNullOrEmpty(core) ? core : fw;
        if (!string.IsNullOrEmpty(hostSrc)) traffic.Add((hostSrc, "host"));

        var sets = new List<(List<(string a, string b)> pairs, Color col, float alpha, bool isTraffic, float thick)>();
        bool Want(string k) => (k == "lan" && _modes.Contains("lan")) || ((k == "auth" || k == "auth-pending") && _modes.Contains("auth")) || (k == "cf-site" && _modes.Contains("sites"));
        var other = _data.Rows("edges").Where(e => Want(e.Txt("kind")) && !(e.Txt("kind") == "cf-site" && e.Txt("a") == "cf:tunnel")).Select(e => (e.Txt("a"), e.Txt("b"))).ToList();
        if (other.Count > 0) sets.Add((other, _pal.Muted, _dark ? 0.72f : 0.65f, false, 0.25f));

        if (_sel != null && _byId.TryGetValue(_sel, out var svcHost))
        {
            var ids = new HashSet<string> { _sel };
            foreach (var kv in _byId) if (kv.Value == svcHost) ids.Add(kv.Key);
            var mine = _data.Rows("edges").Where(e => (ids.Contains(e.Txt("a")) || ids.Contains(e.Txt("b"))) && e.Txt("kind") is not ("serves" or "runs" or "storage")).Select(e => (e.Txt("a"), e.Txt("b"))).ToList();
            if (mine.Count > 0) sets.Add((mine, _pal.Ink, _dark ? 0.62f : 0.52f, false, 0.30f));
        }

        if (_modes.Contains("traffic") && traffic.Count > 0)
            sets.Add((traffic, _pal.Accent, 1f, true, 0.55f));

        var lanes = new Dictionary<string, int>();
        foreach (var (pairs, col, alpha, isTraffic, thick) in sets)
        {
            var segs = new List<(Vector3 a, Vector3 b)>();
            foreach (var (a, b) in pairs)
            {
                var lk = a + ">" + (_byId.TryGetValue(b, out var bp) ? bp.Tier : "");
                if (!lanes.TryGetValue(lk, out int lane)) { lane = lanes.Count % 6; lanes[lk] = lane; }
                var pts = Route(a, b, lane);
                if (pts == null) continue;
                for (int i = 0; i < pts.Count - 1; i++)
                {
                    if (pts[i].DistanceSquaredTo(pts[i + 1]) < 1e-4f) continue;
                    segs.Add((pts[i], pts[i + 1]));
                }
                // small square "via" where a riser passes through a slab
                for (int i = 0; i < pts.Count - 1; i++)
                {
                    var p0 = pts[i]; var p1 = pts[i + 1];
                    if (Math.Abs(p0.X - p1.X) > 1e-3f || Math.Abs(p0.Z - p1.Z) > 1e-3f) continue;
                    foreach (var t in _tiers)
                    {
                        float y = t.Group.Position.Y, lo = Math.Min(p0.Y, p1.Y), hi = Math.Max(p0.Y, p1.Y);
                        if ((y > lo + 0.5f && y < hi - 0.5f) || (y - SlabT > lo + 0.5f && y - SlabT < hi - 0.5f))
                        {
                            float v = 1.3f, yy = y + 0.2f;
                            var c0 = new Vector3(p0.X - v, yy, p0.Z - v);
                            var c1 = new Vector3(p0.X + v, yy, p0.Z - v);
                            var c2 = new Vector3(p0.X + v, yy, p0.Z + v);
                            var c3 = new Vector3(p0.X - v, yy, p0.Z + v);
                            segs.Add((c0, c1)); segs.Add((c1, c2)); segs.Add((c2, c3)); segs.Add((c3, c0));
                        }
                    }
                }
                if (isTraffic) _trafficPaths.Add(pts);
            }
            if (segs.Count == 0) continue;

            // Render traffic path as thin unshaded boxes (reliable width in gl_compatibility); other links as lines
            var mat = new StandardMaterial3D
            {
                ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
                AlbedoColor = Tokens.With(col, alpha),
                Transparency = alpha < 0.99f ? BaseMaterial3D.TransparencyEnum.Alpha : BaseMaterial3D.TransparencyEnum.Disabled,
            };
            if (isTraffic)
            {
                var mm = new MultiMesh
                {
                    TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                    Mesh = new BoxMesh { Size = Vector3.One },
                    InstanceCount = segs.Count,
                };
                for (int i = 0; i < segs.Count; i++)
                {
                    var (s0, s1) = segs[i];
                    var mid = (s0 + s1) * 0.5f;
                    var delta = (s1 - s0).Abs();
                    var sz = new Vector3(Math.Max(delta.X, thick), Math.Max(delta.Y, thick), Math.Max(delta.Z, thick));
                    mm.SetInstanceTransform(i, new Transform3D(Basis.FromScale(sz), mid));
                }
                _linksRoot.AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = mat });
            }
            else
            {
                var im = new ImmediateMesh();
                im.SurfaceBegin(Mesh.PrimitiveType.Lines);
                foreach (var (s0, s1) in segs) { im.SurfaceAddVertex(s0); im.SurfaceAddVertex(s1); }
                im.SurfaceEnd();
                _linksRoot.AddChild(new MeshInstance3D { Mesh = im, MaterialOverride = mat });
            }
        }

        if (_trafficPaths.Count > 0 && Look.Effects != "light")
        {
            var pmm = new MultiMesh
            {
                TransformFormat = MultiMesh.TransformFormatEnum.Transform3D,
                Mesh = new SphereMesh { Radius = 1.05f, Height = 2.1f, RadialSegments = 10, Rings = 6 },
                InstanceCount = _trafficPaths.Count * 3,
            };
            _pulses = new MultiMeshInstance3D
            {
                Multimesh = pmm,
                MaterialOverride = new StandardMaterial3D
                {
                    ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded,
                    AlbedoColor = _pal.Accent,
                },
            };
            _linksRoot.AddChild(_pulses);
            UpdatePulses();
        }
    }

    void UpdatePulses()
    {
        if (_pulses == null) return;
        const int per = 3;
        var mm = _pulses.Multimesh;
        for (int pi = 0; pi < _trafficPaths.Count; pi++)
        {
            var pts = _trafficPaths[pi];
            float total = 0f;
            var lens = new float[pts.Count - 1];
            for (int i = 0; i < lens.Length; i++) { lens[i] = pts[i].DistanceTo(pts[i + 1]); total += lens[i]; }
            if (total < 1e-4f) total = 1f;
            for (int j = 0; j < per; j++)
            {
                float t = (float)((_clock / 2.6 + (double)j / per + pi * 0.17) % 1.0) * total;
                int seg = 0;
                while (seg < lens.Length - 1 && t > lens[seg]) { t -= lens[seg]; seg++; }
                float f = lens[seg] > 1e-4f ? t / lens[seg] : 0f;
                var p = pts[seg].Lerp(pts[seg + 1], f);
                mm.SetInstanceTransform(pi * per + j, new Transform3D(Basis.Identity, p));
            }
        }
    }

    // ---- camera ----
    float ColW() => _mini ? 0f : (Size.X < 640 ? 112f : 172f);

    void FitCamera()
    {
        if (_tiers.Count == 0) return;
        float sp = _animT >= 0f ? _animTo : _spread;
        float gap = 22f + sp * 54f;
        float maxW = _tiers.Max(t => t.W);
        float maxD = _tiers.Max(t => t.D);
        float totalH = (Tiers.Length - 1) * gap + 18f;
        _boundsCenter = new Vector3(0f, ((Tiers.Length - 1) * gap) * 0.5f, 0f);
        _target = _boundsCenter;

        float aspect = Size.Y > 10 ? Size.X / Size.Y : 1.5f;
        float diag = Math.Max(maxW, maxD) * 0.85f + totalH * 0.55f;
        float wAvail = Math.Max(120f, Size.X - ColW() - 32f);
        float frac = Size.X > 10 ? Math.Max(0.45f, wAvail / Size.X) : 1f;
        _baseOrthoSize = Math.Max(totalH * 1.18f, (diag / Math.Max(0.6f, aspect)) * 1.05f / frac) * (_mini ? 1.22f : 1f);
        UpdateCamera();
    }

    void UpdateCamera()
    {
        float dist = 900f;
        float cp = Mathf.Cos(_pitch), sp = Mathf.Sin(_pitch);
        var dir = new Vector3(Mathf.Sin(_yaw) * cp, sp, Mathf.Cos(_yaw) * cp).Normalized();
        _cam.LookAtFromPosition(_target + dir * dist, _target, Vector3.Up);
        _cam.Size = Math.Max(20f, _baseOrthoSize / Math.Max(0.5f, _zoom));
    }

    // ---- input & picking ----
    void OnGuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton mb)
        {
            if (mb.ButtonIndex == MouseButton.WheelUp && mb.Pressed && !_mini)
            {
                ZoomBy(1.14f);
                AcceptEvent();
            }
            else if (mb.ButtonIndex == MouseButton.WheelDown && mb.Pressed && !_mini)
            {
                ZoomBy(0.88f);
                AcceptEvent();
            }
            else if (mb.ButtonIndex == MouseButton.Left)
            {
                if (mb.Pressed)
                {
                    _dragging = true;
                    _downPos = _lastPos = mb.Position;
                }
                else
                {
                    bool wasClick = _dragging && mb.Position.DistanceTo(_downPos) < 6f;
                    _dragging = false;
                    if (wasClick)
                    {
                        var hit = PickAt(mb.Position);
                        if (hit != null) Picked?.Invoke(hit);
                    }
                }
            }
            else if (mb.ButtonIndex is MouseButton.Right or MouseButton.Middle && !_mini)
            {
                _panning = mb.Pressed;
                _lastPos = mb.Position;
            }
        }
        else if (e is InputEventMouseMotion mm)
        {
            var delta = mm.Position - _lastPos;
            _lastPos = mm.Position;
            if (_dragging)
            {
                _yaw -= delta.X * 0.0065f;
                float minP = _mini ? 0.36f : 0.08f;
                float maxP = _mini ? 1.05f : 1.50f;
                _pitch = Mathf.Clamp(_pitch + delta.Y * 0.0065f, minP, maxP);
                UpdateCamera();
                MarkDirty();
            }
            else if (_panning && !_mini)
            {
                float worldPerPx = _cam.Size / Math.Max(1f, Size.Y);
                var right = _cam.GlobalBasis.X;
                var up = _cam.GlobalBasis.Y;
                _target += (-right * delta.X + up * delta.Y) * worldPerPx;
                UpdateCamera();
                MarkDirty();
            }
            else if (!_mini)
            {
                var hit = PickAt(mm.Position);
                if (hit != _hov)
                {
                    _hov = hit;
                    _svc.MouseDefaultCursorShape = hit != null ? CursorShape.PointingHand : CursorShape.Arrow;
                    DrawRings();
                    UpdateHoverCard(hit, mm.Position);
                    MarkDirty();
                    Hovered?.Invoke(hit);
                }
                else if (hit != null && _hoverCard.Visible)
                {
                    PlaceHoverCard(mm.Position);
                }
            }
        }
    }

    void OnMouseLeave()
    {
        _dragging = false;
        _panning = false;
        if (_hov != null)
        {
            _hov = null;
            _hoverCard.Visible = false;
            DrawRings();
            MarkDirty();
            Hovered?.Invoke(null);
        }
    }

    string? PickAt(Vector2 screenPos)
    {
        var orig = _cam.ProjectRayOrigin(screenPos);
        var dir = _cam.ProjectRayNormal(screenPos);
        string? best = null;
        float bestT = float.MaxValue;
        foreach (var t in _tiers)
        {
            float ty = t.Group.Position.Y;
            foreach (var p in t.Placed)
            {
                var box = new Aabb(p.LocalBox.Position + new Vector3(0f, ty, 0f), p.LocalBox.Size);
                if (RayAabb(orig, dir, box, out float hitT) && hitT < bestT)
                {
                    bestT = hitT;
                    best = p.Id;
                }
            }
        }
        return best;
    }

    static bool RayAabb(Vector3 ro, Vector3 rd, Aabb box, out float tMin)
    {
        tMin = 0f;
        float tMax = float.MaxValue;
        Vector3 bmin = box.Position, bmax = box.End;
        for (int i = 0; i < 3; i++)
        {
            float o = i == 0 ? ro.X : i == 1 ? ro.Y : ro.Z;
            float d = i == 0 ? rd.X : i == 1 ? rd.Y : rd.Z;
            float mn = i == 0 ? bmin.X : i == 1 ? bmin.Y : bmin.Z;
            float mx = i == 0 ? bmax.X : i == 1 ? bmax.Y : bmax.Z;
            if (Math.Abs(d) < 1e-6f)
            {
                if (o < mn || o > mx) return false;
            }
            else
            {
                float inv = 1f / d;
                float t1 = (mn - o) * inv, t2 = (mx - o) * inv;
                if (t1 > t2) (t1, t2) = (t2, t1);
                tMin = Math.Max(tMin, t1);
                tMax = Math.Min(tMax, t2);
                if (tMin > tMax) return false;
            }
        }
        return true;
    }

    void UpdateHoverCard(string? id, Vector2 pos)
    {
        foreach (var c in _hoverBody.GetChildren()) c.QueueFree();
        if (id == null || !_nodesById.TryGetValue(id, out var n))
        {
            _hoverCard.Visible = false;
            return;
        }
        var st = n.Txt("status") switch { "up" => "Working", "down" => "Not responding", "off" => "Switched off", _ => "No data" };
        var stCol = n.Txt("status") switch { "up" => _pal.Ok, "down" => _pal.Crit, _ => _pal.Muted };
        var grp = _data?.Rows("groups").FirstOrDefault(g => g.Txt("key") == n.Txt("group"))?.Txt("name") ?? "";
        _hoverBody.AddChild(K.Text(n.Txt("label"), 13, Tokens.P.Text, 650));
        _hoverBody.AddChild(K.Text(Fmt.Join(KindName(n.Txt("kind")), grp, n.Txt("ip")), 11.5f, Tokens.P.Muted));
        _hoverBody.AddChild(K.Text(st, 11.5f, stCol, 600));
        _hoverCard.Visible = true;
        Callable.From(() => PlaceHoverCard(pos)).CallDeferred();
    }

    void PlaceHoverCard(Vector2 pos)
    {
        if (!IsInstanceValid(_hoverCard)) return;
        var sz = _hoverCard.GetCombinedMinimumSize();
        float x = Mathf.Clamp(pos.X + 14f, 8f, Math.Max(8f, Size.X - sz.X - 8f));
        float y = Mathf.Clamp(pos.Y + 14f, 8f, Math.Max(8f, Size.Y - sz.Y - 8f));
        _hoverCard.Position = new Vector2(x, y);
        _hoverCard.Size = sz;
    }

    static string KindName(string k) => k switch
    {
        "host" => "Proxmox host", "vm" => "Virtual machine", "ct" => "Container", "pool" => "Storage pool",
        "storage" => "Storage", "net" => "Network device", "ap" => "Wi-Fi access point", "printer" => "Printer",
        "phone" => "Phone system", "cctv" => "CCTV recorder", "internet" => "Internet check", "cloud" => "Cloudflare edge",
        "tunnel" => "Cloudflare tunnel", "access" => "Zero Trust Access", "site" => "Public site", "svc" => "Service",
        _ => k == "" ? "Device" : k,
    };

    // ---- procedural models (matching stack3d.ts) ----
    ModelDef BuildModel(JsonNode n, int svcCount)
    {
        var B = _pal.Body;
        var D = _pal.Detail;
        var gc = _pal.Group.GetValueOrDefault(n.Txt("group"), _pal.Muted);
        var m = new ModelDef();
        void AddBox(float w, float h, float d, float x, float y, float z, Color c, bool edge = false)
            => m.Boxes.Add(new BoxPart { Pos = new Vector3(x, y + h * 0.5f, z), Size = new Vector3(w, h, d), Col = c, Edge = edge });
        void AddCyl(float r, float h, float x, float y, float z, Color c, bool edge = false, Vector3? rot = null)
            => m.Cyls.Add(new CylPart { Pos = new Vector3(x, y + h * 0.5f, z), Radius = r, Height = h, Rot = rot ?? Vector3.Zero, Col = c, Edge = edge });
        void AddStrip(float w, float d, float h)
            => AddBox(w - 1.2f, 0.25f, 1.1f, 0f, h, -d * 0.5f + 1.1f, gc);
        void AddSvcLeds(float w, float d, float h, int max = 8)
        {
            for (int i = 0; i < Math.Min(svcCount, max); i++)
                m.SvcLeds.Add(new Vector3(-w * 0.5f + 1.6f + i * 1.5f, h + 0.3f, d * 0.5f - 1.2f));
        }

        var kind = n.Txt("kind");
        var label = n.Txt("label");
        switch (kind)
        {
            case "host":
                m.W = 56; m.D = 28; m.H = 12;
                AddBox(m.W, m.H, m.D, 0, 0, 0, _pal.AccentTint, true);
                for (int r = 0; r < 3; r++)
                    for (int c = 0; c < 10; c++)
                        AddBox(4.2f, 2f, 0.5f, -m.W * 0.5f + 4.6f + c * 5.2f, 1.6f + r * 3.1f, m.D * 0.5f + 0.2f, D);
                AddBox(m.W - 6, 0.3f, m.D - 8, 0, m.H, 1, Mix(_pal.AccentTint, _pal.Accent, 0.18f));
                m.Led = new Vector3(m.W * 0.5f - 3f, m.H + 0.3f, m.D * 0.5f - 2.5f);
                for (int i = 0; i < Math.Min(svcCount, 12); i++)
                    m.SvcLeds.Add(new Vector3(-m.W * 0.5f + 4f + i * 2.2f, m.H + 0.3f, -m.D * 0.5f + 2.4f));
                return m;
            case "vm":
                m.W = 9; m.D = 8; m.H = 6;
                AddBox(m.W, m.H, m.D, 0, 0, 0, B, true);
                AddBox(m.W - 2.4f, 0.3f, m.D - 3.4f, 0, m.H, 0.4f, D);
                AddStrip(m.W, m.D, m.H);
                m.Led = new Vector3(m.W * 0.5f - 1.2f, m.H + 0.3f, m.D * 0.5f - 1.2f);
                AddSvcLeds(m.W, m.D, m.H);
                return m;
            case "ct":
                m.W = 8; m.D = 8; m.H = 5;
                AddBox(m.W, m.H, m.D, 0, 0, 0, B, true);
                for (int i = 0; i < 3; i++)
                    AddBox(m.W - 2, 0.5f, 0.55f, 0, m.H, -0.6f + i * 1.5f, D);
                AddStrip(m.W, m.D, m.H);
                m.Led = new Vector3(m.W * 0.5f - 1.2f, m.H + 0.3f, m.D * 0.5f - 1.2f);
                AddSvcLeds(m.W, m.D, m.H);
                return m;
            case "pool":
                double used = Math.Clamp(n["metrics"]?.Dbl("disk") ?? 0, 0, 1);
                int filled = (int)Math.Round(used * 5);
                var hot = used > 0.9 ? _pal.Crit : used > 0.75 ? _pal.Warn : D;
                for (int i = 0; i < 5; i++)
                    AddCyl(4f, 1.4f, 0, i * 2f, 0, i < filled ? (i == filled - 1 ? hot : D) : B, true);
                AddCyl(0.7f, 10f, 0, 0, 0, _pal.Muted);
                m.W = 9; m.D = 9; m.H = 10; m.Led = new Vector3(3.4f, 10.2f, 3.4f);
                return m;
            case "storage":
                m.W = 16; m.D = 12; m.H = 10;
                AddBox(m.W, m.H, m.D, 0, 0, 0, B, true);
                for (int i = 0; i < 4; i++)
                    AddBox(2.6f, m.H - 3, 0.5f, -m.W * 0.5f + 2.6f + i * 3.6f, 1.5f, m.D * 0.5f + 0.2f, D);
                m.Led = new Vector3(m.W * 0.5f - 1.5f, m.H + 0.3f, m.D * 0.5f - 1.5f);
                return m;
            case "net":
                bool fw = IsMatch(label, "OPNsense", "firewall");
                bool core = IsMatch(label, "OPNsense", "firewall", "Core");
                m.W = fw ? 28 : core ? 24 : 16;
                m.D = fw ? 14 : core ? 10 : 8;
                m.H = fw ? 6 : 3.2f;
                AddBox(m.W, m.H, m.D, 0, 0, 0, B, true);
                if (fw)
                    for (int r = 0; r < 2; r++)
                        for (int c = 0; c < 5 - r; c++)
                            AddBox(4.2f, 0.35f, 2.2f, -10.4f + (r > 0 ? 2.6f : 0f) + c * 5.2f, m.H, -2f + r * 3.4f, D);
                int ports = fw ? 6 : core ? 12 : 6;
                for (int i = 0; i < ports; i++)
                    AddBox(1.2f, 1f, 0.5f, -m.W * 0.5f + 2f + i * ((m.W - 4f) / ports), 0.9f, m.D * 0.5f + 0.2f, D);
                m.Led = new Vector3(m.W * 0.5f - 1.4f, m.H + 0.3f, m.D * 0.5f - 1.4f);
                return m;
            case "ap":
                AddCyl(4.2f, 1.3f, 0, 0, 0, B, true);
                AddCyl(2.4f, 0.25f, 0, 1.3f, 0, Mix(B, gc, 0.28f));
                AddCyl(0.6f, 0.35f, 0, 1.45f, 0, D);
                m.W = 9; m.D = 9; m.H = 1.8f; m.Led = new Vector3(2.8f, 1.4f, 2.8f);
                return m;
            case "printer":
                m.W = 10; m.D = 12; m.H = 6;
                AddBox(10, 6, 9, 0, 0, 0, B, true);
                AddBox(7, 0.3f, 3, 0, 6, -1.8f, D);
                AddBox(8, 0.6f, 3, 0, 2, 6, B, true);
                m.Led = new Vector3(3.8f, 6.3f, 3.3f);
                return m;
            case "phone":
                AddBox(7, 1.6f, 8, 0, 0, 0, B, true);
                AddBox(6.4f, 1.4f, 2.2f, 0, 1.6f, -2.4f, D, true);
                AddBox(4, 0.2f, 3, 0.6f, 1.6f, 1.6f, D);
                m.W = 7; m.D = 8; m.H = 3; m.Led = new Vector3(2.6f, 1.9f, 3f);
                return m;
            case "cctv":
                AddBox(4, 1, 4, 0, 0, 0, B, true);
                AddCyl(0.6f, 4, 0, 1, 0, D);
                AddCyl(1.7f, 6, 0, 3f, 1.4f, B, true, new Vector3(Mathf.Pi * 0.5f, 0f, 0f));
                AddCyl(1.1f, 0.3f, 0, 5.5f, 4.5f, D, false, new Vector3(Mathf.Pi * 0.5f, 0f, 0f));
                m.W = 4; m.D = 8; m.H = 8; m.Led = new Vector3(1.4f, 1.3f, 1.4f);
                return m;
            case "internet":
                if (IsMatch(label, "ISP", "PPPoE"))
                {
                    AddBox(6, 1, 6, 0, 0, 0, B, true);
                    AddCyl(0.6f, 13, 0, 1, 0, D);
                    AddBox(6, 0.5f, 0.5f, 0, 11, 0, D);
                    AddBox(4, 0.5f, 0.5f, 0, 8.5f, 0, D);
                    m.W = 6; m.D = 6; m.H = 14; m.Led = new Vector3(0, 14.4f, 0);
                    return m;
                }
                m.Sphs.Add(new SphPart { Pos = new Vector3(0, 4.4f, 0), Scale = new Vector3(4, 4, 4), Col = B, LowSeg = true });
                AddCyl(2.2f, 0.6f, 0, 0, 0, D);
                m.W = 8; m.D = 8; m.H = 9; m.Led = new Vector3(2.6f, 8.4f, 2.6f);
                return m;
            case "cloud":
                AddBox(26, 1.4f, 14, 2.4f, 0, 0, B, true);
                var cc = Mix(B, gc, 0.22f);
                m.Sphs.Add(new SphPart { Pos = new Vector3(-3f, 4.4f, 0f), Scale = new Vector3(5f, 3.1f, 5f), Col = cc });
                m.Sphs.Add(new SphPart { Pos = new Vector3(3.4f, 5f, -0.6f), Scale = new Vector3(6.2f, 4.34f, 6.2f), Col = cc });
                m.Sphs.Add(new SphPart { Pos = new Vector3(8.6f, 3.8f, 0.6f), Scale = new Vector3(4.2f, 2.52f, 4.2f), Col = cc });
                m.W = 26; m.D = 14; m.H = 10; m.Led = new Vector3(14f, 1.7f, 5.6f);
                return m;
            case "access":
                m.W = 12; m.D = 10; m.H = 7;
                AddBox(m.W, m.H, m.D, 0, 0, 0, B, true);
                AddCyl(1.1f, 0.5f, 0, 4.15f, m.D * 0.5f + 0.2f, D, false, new Vector3(Mathf.Pi * 0.5f, 0f, 0f));
                AddBox(0.9f, 2.2f, 0.5f, 0, 2.2f, m.D * 0.5f + 0.2f, D);
                m.Led = new Vector3(m.W * 0.5f - 1.3f, m.H + 0.3f, m.D * 0.5f - 1.3f);
                return m;
            case "tunnel":
                AddBox(16, 1, 8, 0, 0, 0, B, true);
                m.Arches.Add(new TorusArchPart { Pos = new Vector3(0, 1, 0), Major = 5.4f, Minor = 1.4f, Col = Mix(B, gc, 0.25f) });
                m.W = 16; m.D = 8; m.H = 8; m.Led = new Vector3(6.6f, 1.3f, 2.6f);
                return m;
            case "site":
                AddBox(6, 1.2f, 6, 0, 0, 0, B, true);
                m.W = 6; m.D = 6; m.H = 1.2f; m.Led = new Vector3(1.6f, 1.5f, 1.6f);
                return m;
            default:
                AddBox(7, 5, 7, 0, 0, 0, B, true);
                m.W = 7; m.D = 7; m.H = 5; m.Led = new Vector3(2.4f, 5.3f, 2.4f);
                return m;
        }
    }

    // ---- layout helpers ----
    sealed class BlockItem { public JsonNode N = null!; public ModelDef M = null!; public float X, Z; }
    sealed class Block { public float W, D; public readonly List<BlockItem> Items = new(); public string ZoneKey = "", ZoneLabel = ""; }

    static Block Grid(List<(JsonNode n, ModelDef m)> list, int cols, float? pitchX = null, float? pitchZ = null, float pad = 0f)
    {
        float cw = pitchX ?? list.Max(i => i.m.W) + 4f;
        float cd = pitchZ ?? list.Max(i => i.m.D) + 4f;
        int c = Math.Max(1, Math.Min(cols, list.Count));
        int r = (int)Math.Ceiling((double)list.Count / c);
        float w = c * cw - 4f + pad * 2f;
        float d = r * cd - 4f + pad * 2f;
        var b = new Block { W = w, D = d };
        for (int i = 0; i < list.Count; i++)
        {
            var it = list[i];
            b.Items.Add(new BlockItem
            {
                N = it.n, M = it.m,
                X = -w * 0.5f + pad + (i % c) * cw + (cw - 4f) * 0.5f,
                Z = -d * 0.5f + pad + (i / c) * cd + (cd - 4f) * 0.5f,
            });
        }
        return b;
    }

    static List<List<Block>> Shelves(List<Block> bs, float maxW, float gap = 8f)
    {
        var rows = new List<List<Block>> { new() };
        float w = 0f;
        foreach (var b in bs)
        {
            if (w > 0f && w + gap + b.W > maxW) { rows.Add(new List<Block>()); w = 0f; }
            rows[^1].Add(b);
            w += (w > 0f ? gap : 0f) + b.W;
        }
        return rows;
    }

    static (List<(Block b, float x, float z)> outBlocks, float W, float D) PackRows(List<List<Block>> blocks, float gapX, float gapZ)
    {
        var outList = new List<(Block, float, float)>();
        var H = blocks.Select(r => r.Count == 0 ? 0f : r.Max(b => b.D)).ToArray();
        float totalD = H.Sum() + gapZ * Math.Max(0, H.Length - 1);
        float z = -totalD * 0.5f;
        float maxW = 0f;
        for (int i = 0; i < blocks.Count; i++)
        {
            var r = blocks[i];
            float rw = r.Sum(b => b.W) + gapX * Math.Max(0, r.Count - 1);
            if (rw > maxW) maxW = rw;
            float x = -rw * 0.5f;
            foreach (var b in r)
            {
                outList.Add((b, x + b.W * 0.5f, z + H[i] * 0.5f));
                x += b.W + gapX;
            }
            z += H[i] + gapZ;
        }
        return (outList, maxW, totalD);
    }

    static Color Mix(Color a, Color b, float t) => a.Lerp(b, t);
    static bool IsMatch(string s, params string[] terms) => terms.Any(t => s.Contains(t, StringComparison.OrdinalIgnoreCase));

    static int NaturalCompare(string a, string b)
    {
        int i = 0, j = 0;
        while (i < a.Length && j < b.Length)
        {
            if (char.IsDigit(a[i]) && char.IsDigit(b[j]))
            {
                int i0 = i, j0 = j;
                while (i < a.Length && char.IsDigit(a[i])) i++;
                while (j < b.Length && char.IsDigit(b[j])) j++;
                if (long.TryParse(a[i0..i], out var na) && long.TryParse(b[j0..j], out var nb) && na != nb)
                    return na.CompareTo(nb);
            }
            else
            {
                int c = char.ToLowerInvariant(a[i]).CompareTo(char.ToLowerInvariant(b[j]));
                if (c != 0) return c;
                i++; j++;
            }
        }
        return a.Length.CompareTo(b.Length);
    }

    static void AddBoxEdges(ImmediateMesh im, Vector3 pos, Vector3 size)
    {
        Vector3 h = size * 0.5f;
        var v000 = pos + new Vector3(-h.X, -h.Y, -h.Z);
        var v100 = pos + new Vector3(h.X, -h.Y, -h.Z);
        var v101 = pos + new Vector3(h.X, -h.Y, h.Z);
        var v001 = pos + new Vector3(-h.X, -h.Y, h.Z);
        var v010 = pos + new Vector3(-h.X, h.Y, -h.Z);
        var v110 = pos + new Vector3(h.X, h.Y, -h.Z);
        var v111 = pos + new Vector3(h.X, h.Y, h.Z);
        var v011 = pos + new Vector3(-h.X, h.Y, h.Z);
        void E(Vector3 a, Vector3 b) { im.SurfaceAddVertex(a); im.SurfaceAddVertex(b); }
        E(v000, v100); E(v100, v101); E(v101, v001); E(v001, v000);
        E(v010, v110); E(v110, v111); E(v111, v011); E(v011, v010);
        E(v000, v010); E(v100, v110); E(v101, v111); E(v001, v011);
    }

    static ArrayMesh BuildHalfTorus(float major, float minor, int segs, int sides, Color col)
    {
        var st = new SurfaceTool();
        st.Begin(Mesh.PrimitiveType.Triangles);
        st.SetColor(col);
        Vector3 Pt(float u, float v)
        {
            float cu = Mathf.Cos(u), su = Mathf.Sin(u);
            float cv = Mathf.Cos(v), sv = Mathf.Sin(v);
            float r = major + minor * cv;
            return new Vector3(r * cu, r * su, minor * sv);
        }
        Vector3 Nm(float u, float v)
        {
            float cu = Mathf.Cos(u), su = Mathf.Sin(u);
            float cv = Mathf.Cos(v), sv = Mathf.Sin(v);
            return new Vector3(cv * cu, cv * su, sv).Normalized();
        }
        for (int i = 0; i < segs; i++)
        {
            float u0 = Mathf.Pi * i / segs, u1 = Mathf.Pi * (i + 1) / segs;
            for (int j = 0; j < sides; j++)
            {
                float v0 = Mathf.Tau * j / sides, v1 = Mathf.Tau * (j + 1) / sides;
                var p00 = Pt(u0, v0); var p10 = Pt(u1, v0); var p11 = Pt(u1, v1); var p01 = Pt(u0, v1);
                var n00 = Nm(u0, v0); var n10 = Nm(u1, v0); var n11 = Nm(u1, v1); var n01 = Nm(u0, v1);
                st.SetNormal(n00); st.AddVertex(p00);
                st.SetNormal(n10); st.AddVertex(p10);
                st.SetNormal(n11); st.AddVertex(p11);
                st.SetNormal(n00); st.AddVertex(p00);
                st.SetNormal(n11); st.AddVertex(p11);
                st.SetNormal(n01); st.AddVertex(p01);
            }
        }
        return st.Commit();
    }

    // ---- 2D overlay: right-hand tier column with leaders, plus non-overlapping key/down/selected node & zone labels ----
    partial class Overlay2D : Control
    {
        readonly EstateMap _m;
        static readonly string[] KeyPrefixes = { "Cloudflare", "Zero Trust Access", "Tunnel", "ISP next hop", "OPNsense firewall", "Core web switch", "NAS" };

        public Overlay2D(EstateMap m) { _m = m; }

        public override void _Draw()
        {
            if (_m._tiers.Count == 0 || _m._vp == null || Size.X < 60 || Size.Y < 60) return;
            var p = Tokens.P;
            var fBold = Fonts.Get(650);
            var fReg = Fonts.Get(400);
            float colW = _m.ColW();
            float colX = Size.X - colW + 6f;
            float minGap = Size.X < 640 ? 34f : 46f;

            // Right-hand tier labels + orthogonal leader lines
            var rows = new List<(TierBuilt t, float ax, float ay, float y)>();
            foreach (var t in _m._tiers)
            {
                float y = t.Group.Position.Y - SlabT * 0.5f;
                float ax = float.MinValue, ay = 0f;
                foreach (var X in new[] { -t.W * 0.5f, t.W * 0.5f })
                    foreach (var Z in new[] { -t.D * 0.5f, t.D * 0.5f })
                    {
                        var sp = _m._cam.UnprojectPosition(new Vector3(X, y, Z));
                        if (sp.X > ax) { ax = sp.X; ay = sp.Y; }
                    }
                rows.Add((t, ax, ay, ay));
            }
            rows = rows.OrderBy(r => r.ay).ToList();
            for (int i = 1; i < rows.Count; i++)
                if (rows[i].y < rows[i - 1].y + minGap) rows[i] = (rows[i].t, rows[i].ax, rows[i].ay, rows[i - 1].y + minGap);
            float over = rows.Count > 0 ? rows[^1].y + 22f - (Size.Y - 12f) : 0f;
            if (over > 0f)
                for (int i = 0; i < rows.Count; i++) rows[i] = (rows[i].t, rows[i].ax, rows[i].ay, rows[i].y - over);
            for (int i = rows.Count - 2; i >= 0; i--)
                if (rows[i].y > rows[i + 1].y - minGap) rows[i] = (rows[i].t, rows[i].ax, rows[i].ay, rows[i + 1].y - minGap);

            var lineCol = Tokens.With(p.LineHi, 0.9f);
            foreach (var r in rows)
            {
                if (r.ax < colX - 14f)
                {
                    if (Math.Abs(r.y - r.ay) < 1f)
                        DrawLine(new Vector2(r.ax + 4f, r.ay), new Vector2(colX - 4f, r.ay), lineCol, 1f);
                    else
                    {
                        float mid = colX - 14f;
                        DrawLine(new Vector2(r.ax + 4f, r.ay), new Vector2(mid, r.ay), lineCol, 1f);
                        DrawLine(new Vector2(mid, r.ay), new Vector2(mid, r.y), lineCol, 1f);
                        DrawLine(new Vector2(mid, r.y), new Vector2(colX - 4f, r.y), lineCol, 1f);
                    }
                    DrawCircle(new Vector2(r.ax + 2f, r.ay), 2f, p.Muted);
                }

                int down = r.t.Placed.Count(x => x.Node.Txt("status") == "down");
                int off = r.t.Placed.Count(x => x.Node.Txt("status") == "off");
                int cnt = r.t.Placed.Count;
                string meta = $"{cnt} system{(cnt == 1 ? "" : "s")}{(down > 0 ? $" · {down} down" : "")}{(off > 0 ? $" · {off} off" : "")}";

                DrawString(fBold, new Vector2(colX, r.y - 8f), $"L{r.t.Index + 1}", HorizontalAlignment.Left, colW - 10f, 10, down > 0 ? p.Crit : p.Accent);
                DrawString(fBold, new Vector2(colX + 20f, r.y - 7f), r.t.Name, HorizontalAlignment.Left, colW - 28f, 11, p.Text);
                DrawString(fReg, new Vector2(colX, r.y + 8f), meta, HorizontalAlignment.Left, colW - 10f, 10, down > 0 ? p.Crit : p.Muted);
            }

            // Priority node & zone labels with overlap suppression
            var candidates = new List<(int prio, Vector2 pos, string text, Color fg, Color bg, Color border)>();
            foreach (var t in _m._tiers)
            {
                float ty = t.Group.Position.Y;
                foreach (var z in t.Zones)
                {
                    var zp = _m._cam.UnprojectPosition(new Vector3(z.X - z.W * 0.5f + 2f, ty + 0.5f, z.Z - z.D * 0.5f + 2.6f));
                    candidates.Add((5, zp, $"{z.Label} · {z.Count}", Tokens.Mix(z.Col, p.Text, 0.35f), Tokens.With(p.Card, 0.78f), Tokens.With(z.Col, 0.45f)));
                }
                foreach (var pl in t.Placed)
                {
                    bool down = pl.Node.Txt("status") == "down";
                    bool isSel = pl.Id == _m._sel;
                    bool isHov = pl.Id == _m._hov;
                    bool isKey = pl.Kind == "host" || KeyPrefixes.Any(k => pl.Label.StartsWith(k, StringComparison.OrdinalIgnoreCase));
                    if (!down && !isSel && !isHov && !isKey) continue;
                    int pr = down ? 0 : isSel ? 1 : isHov ? 2 : pl.Kind == "host" ? 3 : 4;
                    var sp = _m._cam.UnprojectPosition(new Vector3(pl.X, ty + pl.Model.H + 2.2f, pl.Z));
                    var fg = down ? p.Crit : isSel ? p.Accent : p.Text;
                    var bd = down ? Tokens.With(p.Crit, 0.6f) : isSel ? p.Accent : p.LineHi;
                    candidates.Add((pr, sp, pl.Label, fg, Tokens.With(p.Card, 0.88f), bd));
                }
            }

            var placedRects = new List<Rect2>();
            foreach (var c in candidates.OrderBy(x => x.prio))
            {
                var sz = fBold.GetStringSize(c.text, HorizontalAlignment.Left, -1, 10) + new Vector2(10f, 4f);
                var r = new Rect2(c.pos.X - sz.X * 0.5f, c.pos.Y - sz.Y, sz.X, sz.Y);
                if (r.Position.X < 4f || r.End.X > colX - 6f || r.Position.Y < 4f || r.End.Y > Size.Y - 40f) continue;
                if (placedRects.Any(o => o.Intersects(r))) continue;
                placedRects.Add(r);
                DrawStyleBox(K.Box(c.bg, 4f, c.border, 1), r);
                DrawString(fBold, new Vector2(r.Position.X + 5f, r.End.Y - 4f), c.text, HorizontalAlignment.Left, -1, 10, c.fg);
            }
        }
    }
}
