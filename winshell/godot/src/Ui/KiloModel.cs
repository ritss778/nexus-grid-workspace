// KILO's body, built here from the owner's reference sheets (docs/kilo-reference): brushed steel shell with panel seams, gold ear
// rings, badge and rivets, hydro-blue visor, jointed arms with hands, back grille and thruster. Lengths were measured in the front,
// side and rear views; 190 picture points are one unit. Seams are drawn by the shaders, so they stay sharp at every size.
using System;
using System.Collections.Generic;
using System.Linq;
using Godot;

namespace Nexus.Shell.Ui;

public sealed class KiloModel
{
    public sealed class Arm { public int Side; public Node3D Sh = null!, Up = null!, El = null!, Fo = null!, Wr = null!, Thumb = null!, ThumbB = null!, Grip = null!; public (Node3D a, Node3D b)[] Fingers = null!; }
    public readonly Node3D Root = new() { Name = "root" }, Body = new() { Name = "body" }, Head = new() { Name = "head" }, Antenna = new() { Name = "antenna" }, Hat = new() { Name = "hat" }, Glasses = new() { Name = "glasses" }, Clipboard = new() { Name = "clipboard" }, Tablet = new() { Name = "tablet" }, Bag = new() { Name = "bag" }, Bubble = new() { Name = "bubble" };
    public readonly Arm[] Arms = new Arm[2]; public readonly ShaderMaterial Led, Thruster; public ShaderMaterial TabletMat = null!; public Node3D AntennaTip = null!;

    const float U = 190f; public const float NeckY = 0.60f, HeadY = 0.76f;                       // the head turns at the neck; its middle lies HeadY above it
    // the helmet: a rounded box with its own half lengths up, down, front and back
    const float Ha = 0.874f, Up = 0.86f, Dn = 0.735f, Fr = 0.93f, Bk = 0.79f, Pw = 2.38f; public const float Vw = 0.700f, Vh = 0.482f, Vy = -0.045f; const float Vp = 2.75f;
    static float Len(Vector3 d) { float s = Mathf.Pow(Math.Abs(d.X) / Ha, Pw) + Mathf.Pow(Math.Abs(d.Y) / (d.Y > 0 ? Up : Dn), Pw) + Mathf.Pow(Math.Abs(d.Z) / (d.Z > 0 ? Fr : Bk), Pw); return Mathf.Pow(s, -1 / Pw); }
    static float FrontZ(float x, float y) { float s = 1 - Mathf.Pow(Math.Abs(x) / Ha, Pw) - Mathf.Pow(Math.Abs(y) / (y > 0 ? Up : Dn), Pw); return Fr * Mathf.Pow(Math.Max(0, s), 1 / Pw); }
    static Vector2 Rim(float a, float s) { float c = Mathf.Cos(a), n = Mathf.Sin(a); return new Vector2(Math.Sign(c) * Mathf.Pow(Math.Abs(c), 2 / Vp) * Vw * s, Vy + Math.Sign(n) * Mathf.Pow(Math.Abs(n), 2 / Vp) * Vh * s); }

    // ---------- meshes ----------
    /// <summary>A smooth surface from a function; faces are turned away from <paramref name="mid"/>.</summary>
    static ArrayMesh Grid(int nu, int nv, Func<float, float, Vector3> f, Func<float, float, Vector2>? uv = null, Vector3 mid = default, bool closed = true)
    {
        var p = new Vector3[(nu + 1) * (nv + 1)]; var n = new Vector3[p.Length]; var t = new Vector2[p.Length]; const float e = 0.0015f;
        for (int j = 0; j <= nv; j++) for (int i = 0; i <= nu; i++)
        {
            float u = i / (float)nu, v = j / (float)nv; int k = j * (nu + 1) + i; p[k] = f(u, v); t[k] = uv?.Invoke(u, v) ?? new(u, v); float v0 = Math.Clamp(v, 0.004f, 0.996f); float ua = closed ? u - e : Math.Max(0, u - e), ub = closed ? u + e : Math.Min(1, u + e);
            var du = f(ub, v0) - f(ua, v0); var dv = f(u, Math.Min(1, v0 + e)) - f(u, Math.Max(0, v0 - e)); var c = du.Cross(dv); n[k] = c.LengthSquared() < 1e-16f ? (p[k] - mid).Normalized() : c.Normalized(); if (n[k].Dot(p[k] - mid) < 0) n[k] = -n[k];
        }
        return Build(p, n, t, nu, nv);
    }
    static ArrayMesh Build(Vector3[] p, Vector3[] n, Vector2[] t, int nu, int nv)
    {
        var x = new List<int>(nu * nv * 6); for (int j = 0; j < nv; j++) for (int i = 0; i < nu; i++) { int a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; Tri(a, b, c); Tri(b, d, c); }
        void Tri(int a, int b, int c) { var g = (p[b] - p[a]).Cross(p[c] - p[a]); if (g.LengthSquared() < 1e-18f) return; if (g.Dot(n[a] + n[b] + n[c]) > 0) { x.Add(a); x.Add(c); x.Add(b); } else { x.Add(a); x.Add(b); x.Add(c); } }
        var ar = new Godot.Collections.Array(); ar.Resize((int)Mesh.ArrayType.Max); ar[(int)Mesh.ArrayType.Vertex] = p; ar[(int)Mesh.ArrayType.Normal] = n; ar[(int)Mesh.ArrayType.TexUV] = t; ar[(int)Mesh.ArrayType.Index] = x.ToArray(); var m = new ArrayMesh(); m.AddSurfaceFromArrays(Mesh.PrimitiveType.Triangles, ar); return m;
    }
    /// <summary>A turned part: (radius, height) points; corners sharper than about 40 degrees stay sharp.</summary>
    static ArrayMesh Lathe(int seg, params (float r, float y)[] q)
    {
        var rows = new List<(float r, float y, Vector2 n)>(); int m = q.Length; Vector2 Nor(int i) { var d = new Vector2(q[i + 1].r - q[i].r, q[i + 1].y - q[i].y).Normalized(); return new(d.Y, -d.X); }
        for (int i = 0; i < m; i++) { Vector2? a = i > 0 ? Nor(i - 1) : null, b = i < m - 1 ? Nor(i) : null; if (a is { } x && b is { } y) { if (x.Dot(y) > 0.76f) rows.Add((q[i].r, q[i].y, (x + y).Normalized())); else { rows.Add((q[i].r, q[i].y, x)); rows.Add((q[i].r, q[i].y, y)); } } else rows.Add((q[i].r, q[i].y, (a ?? b)!.Value)); }
        // the profile may run up or down: the outside is where most of it points away from the axis
        float outw = 0; for (int i = 0; i < m - 1; i++) outw += Nor(i).X * new Vector2(q[i + 1].r - q[i].r, q[i + 1].y - q[i].y).Length(); float sg = outw < 0 ? -1 : 1; int nv = rows.Count - 1; var p = new Vector3[(seg + 1) * rows.Count]; var n = new Vector3[p.Length]; var t = new Vector2[p.Length];
        for (int j = 0; j <= nv; j++) for (int i = 0; i <= seg; i++) { float a = Mathf.Tau * i / seg, c = Mathf.Cos(a), s = Mathf.Sin(a); int k = j * (seg + 1) + i; p[k] = new(c * rows[j].r, rows[j].y, s * rows[j].r); n[k] = new Vector3(c * rows[j].n.X, rows[j].n.Y, s * rows[j].n.X) * sg; t[k] = new(i / (float)seg, j / (float)nv); }
        return Build(p, n, t, seg, nv);
    }
    static (float, float)[] Curve(int n, params (float r, float y)[] k)
    {
        var o = new List<(float, float)>(); for (int i = 0; i < k.Length - 1; i++) { var a = k[Math.Max(0, i - 1)]; var b = k[i]; var c = k[i + 1]; var d = k[Math.Min(k.Length - 1, i + 2)]; for (int j = 0; j < n; j++) { float t = j / (float)n, t2 = t * t, t3 = t2 * t; float C(float p0, float p1, float p2, float p3) => 0.5f * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3); o.Add((C(a.r, b.r, c.r, d.r), C(a.y, b.y, c.y, d.y))); } } o.Add(k[^1]); return o.ToArray();
    }
    static ArrayMesh Box(float x, float y, float z, float pw, int n = 20) => Grid(n * 2, n, (u, v) => { float a = u * Mathf.Tau, b = v * Mathf.Pi; var d = new Vector3(Mathf.Sin(b) * Mathf.Cos(a), Mathf.Cos(b), Mathf.Sin(b) * Mathf.Sin(a)); float s = Mathf.Pow(Mathf.Pow(Math.Abs(d.X) / x, pw) + Mathf.Pow(Math.Abs(d.Y) / y, pw) + Mathf.Pow(Math.Abs(d.Z) / z, pw), -1 / pw); return d * s; });
    static ArrayMesh Rod(float r0, float r1, float len, int seg = 20) => Lathe(seg, Curve(4, (0.001f, 0), (r0 * 0.7f, -r0 * 0.12f), (r0, -r0 * 0.6f), (r0, -len * 0.4f), (r1, -len + r1), (r1 * 0.72f, -len + r1 * 0.28f), (0.001f, -len)));
    static MeshInstance3D Put(Node3D to, Mesh m, Material mat, Vector3 at = default, Vector3 rot = default) { var i = new MeshInstance3D { Mesh = m, MaterialOverride = mat, Position = at, Rotation = rot, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off }; to.AddChild(i); return i; }
    static Node3D Sub(Node3D to, float x, float y, float z) { var n = new Node3D { Position = new(x, y, z) }; to.AddChild(n); return n; }

    // body outline: height (picture points) and half width
    static readonly (float r, float y)[] Outline = Curve(8, (64, 733), (84, 734.5f), (98, 738.5f), (109, 748), (120, 768), (128, 800), (133, 835), (134.5f, 868), (133, 903), (128.5f, 935), (120, 965), (112, 988)).Select(q => (q.Item1 / U, (847 - q.Item2) / U)).ToArray();
    static float BodyR(float y) { for (int i = 1; i < Outline.Length; i++) if (Outline[i].y <= y) { var a = Outline[i - 1]; var b = Outline[i]; return Mathf.Lerp(a.r, b.r, (a.y - y) / Math.Max(1e-5f, a.y - b.y)); } return Outline[^1].r; }
    static Vector3 OnBody(float px, float py, float lift = 0) { float x = px / U, y = (847 - py) / U, r = BodyR(y) + lift; return new(x, y, Mathf.Sqrt(Math.Max(0, r * r - x * x))); }

    // ---------- the robot ----------
    public KiloModel(Texture2D face)
    {
        var steel = Mat(Steel, ("part", 0)); var dark = Mat(Steel, ("part", 3), ("base", new Color(0.255f, 0.27f, 0.30f)), ("rough", 0.42f), ("metal", 0.75f)); var gold = Mat(Steel, ("part", 3), ("base", new Color(0.79f, 0.60f, 0.34f)), ("rough", 0.36f), ("metal", 0.70f)); Led = Mat(Glow, ("power", 1.0f)); Thruster = Mat(Glow, ("power", 1.0f), ("dome", 1f));
        Root.AddChild(Body); var sphere = new SphereMesh { Radius = 1, Height = 2, RadialSegments = 32, Rings = 16 }; void Ball(Node3D to, float r, Material m, Vector3 at, Vector3? squash = null) => Put(to, sphere, m, at).Scale = (squash ?? Vector3.One) * r;

        // torso: shell, collar, dark bowl with the repulsor, badge, rivets
        Put(Body, Lathe(96, Outline), Mat(Steel, ("part", 2))); Put(Body, Lathe(72, (57 / U, 0.50f), (62 / U, 0.51f), (64 / U, 0.60f)), dark);
        Put(Body, Lathe(64, Curve(5, (112 / U, -0.742f), (108 / U, -0.752f), (101 / U, -0.757f))), steel); Put(Body, Lathe(72, Curve(7, (100 / U, -0.745f), (101 / U, -0.78f), (94 / U, -0.862f), (78 / U, -0.935f), (56 / U, -0.982f), (46 / U, -0.995f))), Mat(Steel, ("part", 4), ("base", new Color(0.32f, 0.34f, 0.375f)), ("rough", 0.36f), ("metal", 0.8f)));
        Put(Body, Lathe(48, Curve(5, (47 / U, -0.992f), (40 / U, -1.002f), (24 / U, -1.008f), (0.001f, -1.01f))), Thruster); Put(Body, Lathe(48, (56 / U, 0.62f), (62 / U, 0.60f), (62 / U, 0.575f), (55 / U, 0.565f), (55 / U, 0.545f), (62 / U, 0.535f)), dark);
        Put(Body, Grid(28, 10, (u, v) => OnBody(-64 + 128 * u, 788 + 54 * v, 0.018f), null, new(0, 0.1f, 0), false), Mat(Badge));
        var rivet = Lathe(16, Curve(4, (0.0245f, 0), (0.023f, 0.009f), (0.014f, 0.0165f), (0.001f, 0.019f))); void Rivet(Node3D to, Vector3 at, Vector3 n) { var i = Put(to, rivet, gold, at); i.Basis = new Basis(new Quaternion(Vector3.Up, n.Normalized())); }
        foreach (int s in new[] { -1, 1 }) foreach (var (x, y, back) in new[] { (47f, 876f, false), (87f, 899f, false), (87f, 931f, false), (87f, 899f, true) }) { var a = OnBody(x * s, y); if (back) a.Z = -a.Z; Rivet(Body, a, new(a.X, 0.02f, a.Z)); }

        // helmet
        Head.Position = new(0, NeckY, 0); Body.AddChild(Head); var c = Sub(Head, 0, HeadY, 0); var shell = Mat(Steel, ("part", 1));
        Vector3 Skin(Vector2 q, float lift) { var v = new Vector3(q.X, q.Y, FrontZ(q.X, q.Y)); return v + v.Normalized() * lift; }
        Put(c, Grid(120, 40, (u, v) => { var q = Rim(u * Mathf.Tau, 1.085f); var d = new Vector3(q.X, q.Y, FrontZ(q.X, q.Y)); float t0 = Mathf.Acos(d.Z / d.Length()), az = Mathf.Atan2(d.Y, d.X), th = Mathf.Lerp(t0, Mathf.Pi, v); var w = new Vector3(Mathf.Sin(th) * Mathf.Cos(az), Mathf.Sin(th) * Mathf.Sin(az), Mathf.Cos(th)); return w * Len(w); }), shell);
        var lip = new[] { (1.085f, 0f), (1.07f, 0.004f), (1.045f, 0.0085f), (1.028f, 0.0075f), (1.014f, 0.000f), (1.008f, -0.016f), (1.0f, -0.042f) }; Put(c, Grid(120, 24, (u, v) => { float k = v * (lip.Length - 1); int i = Math.Min(lip.Length - 2, (int)k); k -= i; return Skin(Rim(u * Mathf.Tau, Mathf.Lerp(lip[i].Item1, lip[i + 1].Item1, k)), Mathf.Lerp(lip[i].Item2, lip[i + 1].Item2, k)); }, null, new(0, Vy, -0.6f)), Mat(Steel, ("part", 5), ("rough", 0.36f), ("base", new Color(0.56f, 0.575f, 0.60f))));
        Put(c, Grid(96, 26, (u, v) => { var q = Rim(u * Mathf.Tau, 1.012f); q = new(q.X * v, Vy + (q.Y - Vy) * v); return Skin(q, -0.03f); }, (u, v) => { var q = Rim(u * Mathf.Tau, 1.012f); return new(0.5f + q.X * v / Vw / 2, 0.5f - (q.Y - Vy) * v / Vh / 2); }), Mat(Visor, ("face", face)));
        foreach (int s in new[] { -1, 1 }) foreach (var (x, y) in new[] { (60f, 483f), (88f, 490f) }) { var a = new Vector3(x * s / U, (589 - y) / U, 0); a.Z = FrontZ(a.X, a.Y); Rivet(c, a, a); }
        Ball(c, 1, dark, new(0, -0.70f, 0), new(0.30f, 0.07f, 0.30f));

        // ears: gold ring, blue light ring, steel cap; the antenna stands on the robot's right ear
        foreach (int s in new[] { -1, 1 })
        {
            var e = Sub(c, s * 0.835f, -0.045f, 0); e.Basis = Basis.FromEuler(new(0, 0, -s * Mathf.Pi / 2)); Put(e, Lathe(56, Curve(4, (0.30f, -0.03f), (0.338f, 0.0f), (0.345f, 0.035f), (0.332f, 0.075f), (0.292f, 0.125f), (0.262f, 0.138f), (0.247f, 0.13f), (0.243f, 0.10f))), gold);
            Put(e, Lathe(56, Curve(4, (0.245f, 0.10f), (0.243f, 0.145f), (0.225f, 0.172f), (0.205f, 0.176f), (0.192f, 0.168f))), Led); Put(e, Lathe(48, Curve(4, (0.196f, 0.16f), (0.185f, 0.176f), (0.13f, 0.193f), (0.06f, 0.200f), (0.001f, 0.202f))), steel);
        }
        Antenna.Position = new(-0.905f, 0.25f, -0.03f); c.AddChild(Antenna); Put(Antenna, Lathe(20, (0.034f, -0.03f), (0.036f, 0.03f), (0.030f, 0.05f), (0.027f, 0.06f), (0.0155f, 0.60f)), steel); AntennaTip = Sub(Antenna, 0, 0.655f, 0); Ball(AntennaTip, 0.076f, Mat(Glow, ("power", 1.0f), ("dome", 0.7f)), default);

        for (int i = 0; i < 2; i++) Arms[i] = BuildArm(i == 0 ? -1 : 1, steel, dark, gold, Ball); Props(steel, dark, gold);
    }

    Arm BuildArm(int s, Material steel, Material dark, Material gold, Action<Node3D, float, Material, Vector3, Vector3?> ball)
    {
        var a = new Arm { Side = s }; ball(Body, 0.225f, dark, new(s * 0.60f, 0.285f, 0), new(0.55f, 1, 1)); a.Sh = Sub(Body, s * 0.755f, 0.30f, 0); ball(a.Sh, 0.18f, dark, default, null); a.Up = Sub(a.Sh, 0, 0, 0);
        Put(a.Up, Lathe(32, Curve(3, (0.10f, -0.09f), (0.128f, -0.098f), (0.140f, -0.12f), (0.140f, -0.21f), (0.136f, -0.295f), (0.125f, -0.312f), (0.09f, -0.318f))), steel); Put(a.Up, Lathe(20, (0.085f, -0.29f), (0.085f, -0.37f)), dark);
        a.El = Sub(a.Up, 0, -0.385f, 0); Put(a.El, Lathe(28, (0.001f, -0.112f), (0.085f, -0.112f), (0.102f, -0.098f), (0.102f, 0.098f), (0.085f, 0.112f), (0.001f, 0.112f)), dark, default, new(0, 0, Mathf.Pi / 2)); foreach (int k in new[] { -1, 1 }) { Put(a.El, Lathe(28, Curve(3, (0.052f, 0), (0.076f, 0.004f), (0.078f, 0.020f), (0.064f, 0.028f), (0.054f, 0.018f))), k == s ? gold : steel, new(k * 0.108f, 0, 0), new(0, 0, -k * Mathf.Pi / 2)); Put(a.El, Lathe(20, (0.056f, 0.012f), (0.03f, 0.018f), (0.001f, 0.019f)), steel, new(k * 0.108f, 0, 0), new(0, 0, -k * Mathf.Pi / 2)); }
        a.Fo = Sub(a.El, 0, 0, 0); Put(a.Fo, Lathe(40, Curve(5, (0.08f, -0.035f), (0.130f, -0.048f), (0.154f, -0.085f), (0.178f, -0.17f), (0.200f, -0.28f), (0.212f, -0.365f), (0.213f, -0.395f))), steel); Put(a.Fo, Lathe(40, (0.203f, -0.394f), (0.203f, -0.408f)), dark); Put(a.Fo, Lathe(40, Curve(4, (0.206f, -0.407f), (0.215f, -0.412f), (0.213f, -0.445f), (0.198f, -0.470f), (0.170f, -0.476f), (0.13f, -0.462f))), steel);
        a.Wr = Sub(a.Fo, 0, -0.455f, 0); ball(a.Wr, 0.125f, dark, new(0, -0.01f, 0), null); var pal = Sub(a.Wr, 0, -0.125f, 0); Put(pal, Box(0.105f, 0.135f, 0.178f, 2.7f), steel); Put(pal, Box(0.075f, 0.085f, 0.085f, 2.4f, 14), steel, new(-s * 0.04f, 0.02f, 0.10f)); a.Grip = Sub(pal, -s * 0.14f, -0.03f, 0);
        a.Fingers = Enumerable.Range(0, 3).Select(i => { float z = (1 - i) * 0.116f, l = i == 1 ? 1.08f : 1; var f = Sub(pal, 0, -0.112f, z); f.Rotation = new(-(1 - i) * 0.13f, 0, 0); var g = Sub(f, 0, 0, 0); var h = Finger(g, l, steel, dark, ball); return (g, h); }).ToArray();
        var tb = Sub(pal, -s * 0.04f, 0.0f, 0.165f); a.Thumb = Sub(tb, 0, 0, 0); a.ThumbB = Finger(a.Thumb, 0.94f, steel, dark, ball); return a;
    }
    static Node3D Finger(Node3D g, float l, Material steel, Material dark, Action<Node3D, float, Material, Vector3, Vector3?> ball)
    {
        ball(g, 0.050f, dark, default, null); Put(g, Lathe(20, Curve(3, (0.036f, -0.028f * l), (0.054f, -0.034f * l), (0.057f, -0.05f * l), (0.056f, -0.092f * l), (0.047f, -0.102f * l), (0.02f, -0.104f * l))), steel); var h = Sub(g, 0, -0.114f * l, 0); ball(h, 0.045f, dark, default, null); var t = Sub(h, 0, -0.018f * l, 0); Put(t, Rod(0.054f, 0.053f, 0.142f * l), steel); return h;
    }

    void Props(Material steel, Material dark, Material gold)
    {
        // hard hat with the G of NEXUS-GRID
        var y = Mat(Steel, ("part", 3), ("base", new Color(0.96f, 0.62f, 0.055f)), ("rough", 0.34f), ("metal", 0.12f)); Hat.Position = new(0, NeckY + HeadY + 0.72f, 0.02f); Head.AddChild(Hat); Hat.Position = new(0, HeadY + 0.735f, 0.02f); Hat.Rotation = new(-0.03f, 0, 0);
        Put(Hat, Grid(48, 18, (u, v) => { float a = u * Mathf.Tau, b = v * Mathf.Pi / 2; return new(Mathf.Cos(a) * Mathf.Cos(b) * 0.37f, 0.03f + Mathf.Sin(b) * 0.385f, Mathf.Sin(a) * Mathf.Cos(b) * 0.42f); }, null, new(0, -0.1f, 0)), Mat(HatShell));
        Put(Hat, Lathe(48, Curve(4, (0.33f, 0.05f), (0.40f, 0.035f), (0.46f, 0.0f), (0.468f, -0.022f), (0.45f, -0.03f), (0.36f, -0.005f))), y).Scale = new(1, 1, 1.1f); foreach (var x in new[] { 0f, -0.19f, 0.19f }) Put(Hat, Grid(24, 8, (u, v) => { float b = Mathf.Lerp(0.05f, Mathf.Pi - 0.35f, u), w = (x == 0 ? 0.085f : 0.028f), k = (v - 0.5f) * 2, r = Mathf.Sqrt(Math.Max(0, 1 - x * x / 0.137f)); return new(x + k * w, 0.03f + Mathf.Sin(b) * (0.385f * r + 0.028f * (1 - Mathf.Pow(Math.Abs(k), 4))), Mathf.Cos(b) * (0.42f * r + 0.028f * (1 - Mathf.Pow(Math.Abs(k), 4)))); }, null, default, false), x == 0 ? Mat(HatShell) : y);
        Hat.Visible = false;
        // reading glasses in front of the visor
        var gl = Mat(Steel, ("part", 3), ("base", new Color(0.36f, 0.66f, 0.80f)), ("rough", 0.3f), ("metal", 0.1f), ("rim", 0.5f)); Glasses.Position = new(0, HeadY + Vy + 0.055f, 0); Head.AddChild(Glasses); float Gz(float x) => FrontZ(x, Vy + 0.05f) + 0.075f;
        foreach (int s in new[] { -1, 1 })
        {
            Put(Glasses, Grid(64, 10, (u, v) => { float a = u * Mathf.Tau, b = v * Mathf.Tau, c = Mathf.Cos(a), n = Mathf.Sin(a); float rx = 0.265f + 0.028f * Mathf.Cos(b), ry = 0.165f + 0.028f * Mathf.Cos(b); float x = s * 0.36f + Math.Sign(c) * Mathf.Pow(Math.Abs(c), 0.62f) * rx; return new(x, Math.Sign(n) * Mathf.Pow(Math.Abs(n), 0.62f) * ry, Gz(x) + 0.024f * Mathf.Sin(b)); }, null, new(s * 0.36f, 0, 0.5f)), gl);
            Put(Glasses, Grid(20, 10, (u, v) => { float x = s * 0.36f + (u - 0.5f) * 0.50f; return new(x, (v - 0.5f) * 0.28f, Gz(x)); }, null, default, false), Mat(Lens)); var from = new Vector3(s * 0.625f, 0.07f, Gz(0.625f)); var to = new Vector3(s * 0.90f, 0.06f, 0.10f); var arm = Put(Glasses, Lathe(12, (0.022f, 0), (0.022f, from.DistanceTo(to))), gl, from); arm.Basis = new Basis(new Quaternion(Vector3.Up, (to - from).Normalized()));
        }
        Put(Glasses, Grid(14, 10, (u, v) => { float x = (u - 0.5f) * 0.22f, b = v * Mathf.Tau; return new(x, 0.06f + 0.035f * Mathf.Cos(x * 14) + 0.02f * Mathf.Cos(b), Gz(x) + 0.02f * Mathf.Sin(b)); }, null, new(0, 0.07f, 0.9f), false), gl); Glasses.Visible = false;
        // clipboard
        Put(Clipboard, Box(0.30f, 0.38f, 0.02f, 9, 18), dark); Put(Clipboard, new QuadMesh { Size = new(0.52f, 0.64f) }, Mat(Sheet), new(0, -0.025f, 0.0225f)); Put(Clipboard, Box(0.11f, 0.045f, 0.03f, 5, 12), steel, new(0, 0.365f, 0.015f)); Put(Clipboard, new TorusMesh { InnerRadius = 0.026f, OuterRadius = 0.044f }, steel, new(0, 0.43f, 0.01f), new(Mathf.Pi / 2, 0, 0)); Body.AddChild(Clipboard); Clipboard.Visible = false;
        // shopping bags for KILO Store: a green one with a smile in front, a gold one behind; the origin is where the hand holds the cords
        Material Paper(string c) => new StandardMaterial3D { AlbedoColor = Tokens.Hex(c), Roughness = 0.42f, Metallic = 0.05f, ClearcoatEnabled = true, Clearcoat = 0.35f, CullMode = BaseMaterial3D.CullModeEnum.Disabled };
        void OneBag(Vector3 at, float turn, float k, string paper, string fold, string cord, bool smile)
        {
            var b = Sub(Bag, at.X, at.Y, at.Z); b.Rotation = new(0, turn, 0); b.Scale = Vector3.One * k; Put(b, new BoxMesh { Size = new(0.86f, 0.90f, 0.36f) }, Paper(paper), new(0, -0.80f, 0)); Put(b, new BoxMesh { Size = new(0.875f, 0.10f, 0.375f) }, Paper(fold), new(0, -0.40f, 0));
            foreach (float z in new[] { -0.13f, 0.13f }) Put(b, Grid(40, 10, (u, v) => { float a = u * Mathf.Pi, t = v * Mathf.Tau, rr = 1 + 0.12f * Mathf.Cos(t); return new(Mathf.Cos(a) * 0.20f * rr, -0.40f + Mathf.Sin(a) * 0.40f * rr, z * (1 - 0.75f * Mathf.Sin(a)) + 0.024f * Mathf.Sin(t)); }, null, new(0, -0.3f, z), false), Paper(cord));
            if (smile) Put(b, new QuadMesh { Size = new(0.62f, 0.62f) }, Mat(Smile), new(0, -0.84f, 0.1835f));
        }
        OneBag(new(0.30f, 0.04f, -0.22f), -0.22f, 0.96f, "#e08a12", "#b96a06", "#fff4dc", false); OneBag(new(-0.02f, 0, 0.10f), 0.14f, 1.0f, "#047a52", "#035c3d", "#ffffff", true); Body.AddChild(Bag); Bag.Visible = false;
        // hologram tablet and speech bubble
        TabletMat = Mat(Holo, ("list", 0f)); Put(Tablet, new QuadMesh { Size = new(0.86f, 0.74f) }, TabletMat); Body.AddChild(Tablet); Tablet.Visible = false; Put(Bubble, new QuadMesh { Size = new(0.62f, 0.56f) }, Mat(Speech)); Root.AddChild(Bubble); Bubble.Visible = false;
    }

    // ---------- looks ----------
    public static ShaderMaterial Mat(Shader s, params (string, Variant)[] p) { var m = new ShaderMaterial { Shader = s }; foreach (var (k, v) in p) m.SetShaderParameter(k, v); return m; }
    const string Lib = @"
float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
";
    static readonly Shader Smile = new() { Code = "shader_type spatial;\nrender_mode blend_mix;\n" + Lib + @"
void fragment() { vec2 p = (UV - 0.5) * 2.0; float e = min(rbox(p - vec2(-0.40, -0.26), vec2(0.115, 0.17), 0.11), rbox(p - vec2(0.40, -0.26), vec2(0.115, 0.17), 0.11)); vec2 q = p - vec2(0.0, 0.02); float a = clamp(atan(q.y, q.x), 0.42, 2.72); float m = length(q - vec2(cos(a), sin(a)) * 0.50) - 0.085; float d = min(e, m); ALBEDO = vec3(1.0); ALPHA = 1.0 - smoothstep(-0.012, 0.012, d); ROUGHNESS = 0.5; }" };
    /// <summary>Brushed steel with drawn seams. part: 0 plain, 1 helmet, 2 torso, 3 smooth metal, 4 lower bowl, 5 visor frame. Seam positions are the picture points of the reference sheet.</summary>
    static readonly Shader Steel = new() { Code = "shader_type spatial;\nuniform int part = 0; uniform vec4 base : source_color = vec4(0.655, 0.67, 0.695, 1.0); uniform float rough = 0.34; uniform float metal = 0.86; uniform float rim = 1.0;\nvarying vec3 op;\n" + Lib + @"
void vertex() { op = VERTEX; }
float seams(out float fill, out float lamp) {
  float d = 99.0; fill = 99.0; lamp = 99.0; float ax = abs(op.x) * 190.0;
  if (part == 1) { float y = 589.0 - op.y * 190.0; vec2 q = vec2(ax, y); float z = op.z * 190.0;
    float top = z > 0.0 ? abs(ax - 76.0 - max(0.0, 497.0 - y) * -0.10 - 0.0) : abs(rbox(vec2(ax, y - 300.0), vec2(76.0, 223.0), 14.0)); if (y < 560.0) d = min(d, top);
    if (ax > 74.0 && y < 540.0) d = min(d, abs(z + 2.0)); if (z > 0.0 && ax > 60.0) d = min(d, abs(y - 602.0));
    if (z < 0.0) { float w = 66.0 + (y - 650.0) * 0.26; float low = max(ax - w, 650.0 - y); if (y > 636.0) d = min(d, abs(low)); for (int i = 0; i < 3; i++) fill = min(fill, rbox(vec2(op.x * 190.0, y - 676.0 - float(i) * 11.5), vec2(26.0, 2.6), 2.4)); } }
  if (part == 2) { float y = 847.0 - op.y * 190.0; vec2 q = vec2(ax, y); d = min(d, abs(y - 967.0)); bool f = op.z > 0.0;
    if (ax > 100.0 || !f && ax > 98.0) d = min(d, abs(y - 911.0));
    if (f) { d = min(d, min(min(seg(q, vec2(0.0, 857.0), vec2(57.0, 857.0)), seg(q, vec2(57.0, 857.0), vec2(71.0, 865.0))), seg(q, vec2(71.0, 865.0), vec2(92.0, 903.0)))); d = min(d, seg(q, vec2(92.0, 903.0), vec2(101.0, 911.0))); d = min(d, seg(q, vec2(98.0, 912.0), vec2(87.0, 966.0))); }
    else { d = min(d, min(min(seg(q, vec2(0.0, 871.0), vec2(56.0, 871.0)), seg(q, vec2(56.0, 871.0), vec2(68.0, 879.0))), seg(q, vec2(68.0, 879.0), vec2(80.0, 902.0)))); d = min(d, seg(q, vec2(80.0, 902.0), vec2(98.0, 911.0))); d = min(d, seg(q, vec2(0.0, 846.0), vec2(0.0, 871.0)));
      d = min(d, min(min(seg(q, vec2(0.0, 846.0), vec2(48.0, 846.0)), seg(q, vec2(48.0, 846.0), vec2(60.0, 836.0))), seg(q, vec2(60.0, 836.0), vec2(74.0, 742.0)))); d = min(d, abs(rbox(vec2(ax, y - 808.0), vec2(49.0, 22.0), 8.0))); lamp = rbox(vec2(ax, y - 808.0), vec2(31.0, 14.5), 6.0); fill = min(fill, length(q - vec2(40.0, 800.0)) - 2.6); fill = min(fill, length(q - vec2(40.0, 816.0)) - 2.6);
      if (ax < 42.0) fill = min(fill, rbox(vec2(mod(op.x * 190.0 + 4.0, 8.0) - 4.0, y - 760.0), vec2(2.3, 8.5), 2.0)); for (int i = 0; i < 4; i++) fill = min(fill, rbox(vec2(op.x * 190.0, y - 887.0 - float(i) * 12.0), vec2(26.0, 2.8), 2.6)); }
    if (y > 911.0 && ax > 90.0) d = min(d, abs(op.z * 190.0)); }
  if (part == 4) { float y = 847.0 - op.y * 190.0; d = min(d, abs(y - 1004.0)); }
  return d; }
void fragment() {
  float fill, lamp; float d = seams(fill, lamp); float px = length(fwidth(op)) * 190.0; float w = 0.62, soft = max(0.9, px * 0.8);
  float line = (1.0 - smoothstep(w, w + soft, d)) * clamp(1.9 / max(px, 1.9), 0.0, 1.0); float hole = 1.0 - smoothstep(-soft, soft, fill); float edge = (1.0 - smoothstep(w + 0.8, w + 3.4 + soft, d)) * (1.0 - line);
  vec2 g = part == 1 ? vec2(atan(op.x, op.z) * 3.0, op.y * 190.0) : vec2(op.y * 9.0, atan(op.x, op.z) * 150.0); float streak = part == 3 ? 0.5 : mix(noise(g * vec2(1.0, 1.3)), noise(g * vec2(2.3, 0.35)), 0.5); streak = mix(streak, 0.5, clamp(px * 0.45 - 0.25, 0.0, 1.0)) - 0.5;
  vec3 n = normalize(NORMAL); float h = -(line * 1.6 + hole * 2.2) / 190.0 + streak * 0.0011;
  vec3 sx = dFdx(VERTEX), sy = dFdy(VERTEX); vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1); vec3 gr = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); if (abs(det) > 1e-12) n = normalize(abs(det) * n - gr * 0.32);
  NORMAL = n; float nv = clamp(dot(normalize(NORMAL), VIEW), 0.0, 1.0); vec3 c = base.rgb * (1.0 + streak * 0.20); c = mix(c, c * 1.18, edge * 0.6); c = mix(c, vec3(0.045, 0.055, 0.075), max(line * 0.80, hole * 0.94)); float f = pow(1.0 - nv, 2.4); c *= 1.0 - 0.42 * f;
  float low = part == 2 || part == 4 ? smoothstep(-0.35, -1.0, op.y) : 0.0; ALBEDO = c; METALLIC = metal * (1.0 - hole * 0.8); ROUGHNESS = clamp(rough + streak * 0.16 + line * 0.3, 0.05, 1.0); SPECULAR = 0.55;
  vec3 blue = vec3(0.12, 0.56, 0.92); EMISSION = blue * (pow(1.0 - nv, 4.0) * 0.30 * rim + low * low * (0.25 + 0.75 * f) * 0.42); float lit = 1.0 - smoothstep(-soft, soft, lamp); if (lit > 0.0) { ALBEDO = mix(ALBEDO, vec3(0.05, 0.3, 0.45), lit); METALLIC *= 1.0 - lit; EMISSION += lit * mix(vec3(0.16, 0.74, 1.0), vec3(0.62, 0.95, 1.0), smoothstep(0.0, -14.0, lamp)) * 1.05; } }" };
    static readonly Shader Glow = new() { Code = @"shader_type spatial;
uniform float power = 1.0; uniform float dome = 0.0;
void fragment() { float nv = clamp(dot(normalize(NORMAL), VIEW), 0.0, 1.0); vec3 a = mix(vec3(0.03, 0.42, 0.86), vec3(0.20, 0.78, 1.0), smoothstep(0.0, 0.55, nv)); a = mix(a, vec3(0.66, 0.96, 1.0), pow(nv, 5.0) * (0.35 + 0.5 * dome)); ALBEDO = vec3(0.02, 0.10, 0.16); ROUGHNESS = 0.18; METALLIC = 0.0; SPECULAR = 0.5; EMISSION = a * power; }" };
    /// <summary>The visor: dark blue glass with a soft lamp reflection, blue light at its lower edge, and the face behind it.</summary>
    static readonly Shader Visor = new() { Code = "shader_type spatial;\nuniform sampler2D face : source_color, filter_linear_mipmap;\n" + Lib + @"
void fragment() { vec2 p = (UV - 0.5) * 2.0; float r = pow(pow(abs(p.x), 2.75) + pow(abs(p.y), 2.75), 1.0 / 2.75); vec3 bg = mix(vec3(0.030, 0.165, 0.250), vec3(0.012, 0.070, 0.118), smoothstep(0.25, 1.0, r)); bg += vec3(0.0, 0.05, 0.11) * smoothstep(0.75, 1.0, p.y) * 0.4;
  float px = fwidth(UV.y) * 76.0; float scan = mix(0.5 + 0.5 * sin(UV.y * 76.0 * 6.28318), 0.5, clamp(px * 2.0 - 0.4, 0.0, 1.0)); bg *= 0.82 + 0.36 * scan; vec4 f = texture(face, UV); float on = max(f.b, f.r); bg *= 1.0 - 0.9 * on; vec3 led = f.rgb * (0.80 + 0.34 * scan);
  vec2 g = (p - vec2(-0.55, -0.70)) / vec2(0.42, 0.24); float glare = exp(-dot(g, g) * 1.5) * 0.50; vec2 g2 = (p - vec2(0.66, -0.66)) / vec2(0.18, 0.12); glare += exp(-dot(g2, g2) * 1.6) * 0.07; vec3 low = vec3(0.10, 0.52, 0.86) * (exp(-dot((p - vec2(0.62, 0.80)) / vec2(0.24, 0.12), (p - vec2(0.62, 0.80)) / vec2(0.24, 0.12))) * 0.30 + exp(-dot((p - vec2(-0.7, 0.72)) / vec2(0.2, 0.14), (p - vec2(-0.7, 0.72)) / vec2(0.2, 0.14))) * 0.16);
  float dark = smoothstep(1.0, 0.93, r); ALBEDO = vec3(0.004, 0.012, 0.022); ROUGHNESS = 0.16; METALLIC = 0.0; SPECULAR = 0.32; EMISSION = (bg + led + low + vec3(0.72, 0.82, 0.92) * glare) * (0.35 + 0.65 * dark); }" };
    /// <summary>The gold name plate; the letters are drawn as strokes, so no font is needed.</summary>
    static readonly Shader Badge = new() { Code = "shader_type spatial;\nrender_mode depth_draw_opaque;\n" + Lib + @"
void fragment() { vec2 q = (UV - 0.5) * vec2(128.0, 54.0); float px = max(0.6, length(fwidth(q)) * 0.6); float box = rbox(q, vec2(62.5, 25.5), 7.0); ALPHA = 1.0 - smoothstep(-px, px, box); float fr = smoothstep(-px, px, box + 2.4); float ln = 1.0 - smoothstep(0.35, 0.35 + px, abs(box + 7.0) - 0.45);
  vec2 k = q; float s = 1e3; float a = 13.0; s = min(s, seg(k, vec2(-41.0, -a), vec2(-41.0, a))); s = min(s, seg(k, vec2(-40.0, 2.0), vec2(-25.5, -a))); s = min(s, seg(k, vec2(-34.5, -2.5), vec2(-24.5, a))); s = min(s, seg(k, vec2(-13.5, -a), vec2(-13.5, a))); s = min(s, seg(k, vec2(-1.0, -a), vec2(-1.0, a))); s = min(s, seg(k, vec2(-1.0, a), vec2(12.0, a))); s = min(s, abs(rbox(k - vec2(32.5, 0.0), vec2(12.6, 13.0), 12.0))); float t = 1.0 - smoothstep(2.75, 2.75 + px, s);
  float br = noise(vec2(q.x * 0.10, q.y * 3.0)) - 0.5; vec3 gold = vec3(0.86, 0.67, 0.38) * (1.0 + br * 0.16); vec3 ink = vec3(0.022, 0.038, 0.072); ALBEDO = mix(mix(mix(gold, gold * 0.72, ln), ink, t), vec3(0.028, 0.050, 0.085), fr); METALLIC = mix(0.45, 0.2, max(t, fr)); ROUGHNESS = 0.36; SPECULAR = 0.5; }" };
    static readonly Shader HatShell = new() { Code = "shader_type spatial;\nvarying vec3 op;\n" + Lib + @"
void vertex() { op = VERTEX; }
void fragment() { vec3 c = vec3(0.96, 0.60, 0.05); vec2 q = (op.xy - vec2(0.0, 0.215)) * vec2(1.0, 1.15) * 190.0; if (op.z > 0.0) { float a = atan(q.y, q.x); float g = abs(length(q) - 10.0) - 2.1; if (a > -0.05 && a < 0.75) g = max(g, 1.0); g = min(g, rbox(q - vec2(6.2, -1.2), vec2(6.0, 2.1), 0.5)); float px = max(0.6, fwidth(q.x)); c = mix(c, vec3(0.62, 0.34, 0.02), 1.0 - smoothstep(0.0, px, g)); } ALBEDO = c; ROUGHNESS = 0.33; METALLIC = 0.1; SPECULAR = 0.55; float nv = clamp(dot(normalize(NORMAL), VIEW), 0.0, 1.0); ALBEDO *= 1.0 - 0.35 * pow(1.0 - nv, 2.0); }" };
    static readonly Shader Lens = new() { Code = @"shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled;
void fragment() { vec2 p = UV; float s = smoothstep(0.02, 0.0, abs(p.x + p.y * 0.5 - 0.42) - 0.06) + smoothstep(0.02, 0.0, abs(p.x + p.y * 0.5 - 0.62) - 0.02); ALBEDO = vec3(0.45, 0.82, 0.95); ALPHA = 0.10 + s * 0.13; }" };
    static readonly Shader Sheet = new() { Code = "shader_type spatial;\n" + Lib + @"
void fragment() { vec2 q = UV * vec2(100.0, 124.0); vec3 c = vec3(0.86, 0.89, 0.92); vec3 cols[3] = vec3[](vec3(0.10, 0.62, 0.58), vec3(0.20, 0.50, 0.80), vec3(0.22, 0.32, 0.72)); for (int i = 0; i < 3; i++) { float y = 34.0 + float(i) * 32.0; float b = rbox(q - vec2(22.0, y), vec2(8.5), 2.0); c = mix(c, cols[i], 1.0 - smoothstep(-0.6, 0.6, b)); for (int j = 0; j < 3; j++) { float l = rbox(q - vec2(62.0 - float(j) * 3.0, y - 7.0 + float(j) * 7.0), vec2(24.0 - float(j) * 3.0, 1.3), 1.2); c = mix(c, vec3(0.42, 0.52, 0.63), 1.0 - smoothstep(-0.6, 0.6, l)); } } ALBEDO = c * 0.85; ROUGHNESS = 0.8; EMISSION = c * 0.10; }" };
    /// <summary>Glass tablet: a chart, or a list with ticks and a ticket.</summary>
    static readonly Shader Holo = new() { Code = "shader_type spatial;\nrender_mode unshaded, blend_mix, cull_disabled, depth_draw_never;\nuniform float list = 0.0; uniform float t = 0.0;\n" + Lib + @"
float on(float d, float px) { return 1.0 - smoothstep(-px, px, d); }
void fragment() { vec2 q = (UV - 0.5) * vec2(172.0, 148.0); float px = max(0.5, fwidth(q.x) * 0.8); float b = rbox(q, vec2(82.0, 70.0), 9.0); float inside = on(b, px); float e = exp(-max(0.0, abs(b)) * 0.55); float a = inside * (0.40 + 0.12 * (UV.x - UV.y)) + e * 0.7; float m = 0.0;
  if (list < 0.5) { for (int i = 0; i < 5; i++) { float h = 10.0 + float(i) * 8.0 + (i == 1 ? 6.0 : 0.0); m = max(m, on(rbox(q - vec2(-50.0 + float(i) * 24.0, 48.0 - h), vec2(7.5, h), 1.5), px) * 0.8); } vec2 v[5] = vec2[](vec2(-62.0, 18.0), vec2(-34.0, -8.0), vec2(-12.0, 6.0), vec2(18.0, -22.0), vec2(54.0, -46.0)); for (int i = 0; i < 4; i++) m = max(m, on(seg(q, v[i], v[i + 1]) - 1.8, px)); m = max(m, on(min(seg(q, vec2(54.0, -46.0), vec2(41.0, -45.0)), seg(q, vec2(54.0, -46.0), vec2(50.0, -33.0))) - 1.8, px)); m = max(m, on(min(rbox(q - vec2(-50.0, -52.0), vec2(16.0, 1.6), 1.5), rbox(q - vec2(-53.0, -43.0), vec2(13.0, 1.6), 1.5)), px)); }
  else { for (int i = 0; i < 2; i++) { vec2 o = vec2(-46.0, -30.0 + float(i) * 34.0); m = max(m, on(abs(rbox(q - o, vec2(12.0), 3.0)) - 1.4, px)); m = max(m, on(min(seg(q, o + vec2(-6.0, 0.0), o + vec2(-1.0, 6.0)), seg(q, o + vec2(-1.0, 6.0), o + vec2(9.0, -8.0))) - 1.9, px)); m = max(m, on(min(rbox(q - o - vec2(56.0, -5.0), vec2(30.0, 1.7), 1.6), rbox(q - o - vec2(48.0, 6.0), vec2(22.0, 1.7), 1.6)), px)); }
    m = max(m, on(abs(rbox(q - vec2(-42.0, 43.0), vec2(14.0, 13.0), 2.0)) - 1.5, px)); m = max(m, on(max(abs(rbox(q - vec2(18.0, 43.0), vec2(34.0, 13.0), 3.0)) - 1.5, -min(length(q - vec2(-2.0, 30.0)), length(q - vec2(-2.0, 56.0))) + 5.0), px)); for (int i = 0; i < 3; i++) m = max(m, on(length(q - vec2(52.0 + float(i) * 8.0, -58.0)) - 2.0, px)); }
  ALBEDO = mix(vec3(0.20, 0.70, 0.86), vec3(0.05, 0.40, 0.58), clamp(m, 0.0, 1.0)); ALBEDO = mix(ALBEDO, vec3(0.60, 0.95, 1.0), e * 0.6 * (1.0 - m)); ALPHA = clamp(max(a, m * 0.95 * inside), 0.0, 1.0) * COLOR.a; }" };
    static readonly Shader Speech = new() { Code = "shader_type spatial;\nrender_mode unshaded, blend_mix, cull_disabled, depth_draw_never;\n" + Lib + @"
void fragment() { vec2 q = (UV - 0.5) * vec2(124.0, 112.0); float px = max(0.5, fwidth(q.x) * 0.8); float b = rbox(q - vec2(0.0, -8.0), vec2(52.0, 40.0), 11.0); vec2 w = q - vec2(-26.0, 30.0); float tail = max(max(-w.x, w.y - 18.0), w.x * 0.8 + w.y - 18.0); b = min(b, max(tail, -w.y - 2.0)); float in1 = 1.0 - smoothstep(-px, px, b); float ln = 1.0 - smoothstep(1.4, 1.4 + px, abs(b + 1.4)); float ex = min(seg(q, vec2(0.0, -30.0), vec2(0.0, -6.0)) - 4.2, length(q - vec2(0.0, 9.0)) - 5.0); float m = 1.0 - smoothstep(-px, px, ex);
  ALBEDO = mix(mix(vec3(0.72, 0.86, 0.96), vec3(0.34, 0.55, 0.78), ln), vec3(0.10, 0.24, 0.42), m); ALPHA = in1 * mix(0.72, 1.0, max(ln, m)); }" };
}
