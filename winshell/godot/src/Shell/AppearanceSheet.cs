// Appearance (web: components/ControlCentre.tsx): theme, accent, live wallpapers, own pictures and videos, dimming, panel
// opacity, animation level. Uploads go to the person's own wallpaper library on the dashboard, so web and PC share them.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class AppearanceSheet : PanelContainer
{
    static Palette P => Tokens.P;
    public Action? Changed;                  // colours or theme: redraw the desktop
    public Action? WallChanged, LiveChanged; // wallpaper choice; dim / brightness while dragging
    public Action? Close;
    static readonly (string id, string name, string sub)[] Walls =
    {
        ("off", "Clean Studio", "Solid architectural matte"), ("living", "Living Sky", "Adapts smoothly to time of day"),
        ("aurora", "Soft Aurora", "Subtle flowing M3 pastel mesh"), ("waves", "Material Waves", "Topographic tonal ribbons"),
        ("network", "3D Mesh", "Interactive geometric constellation"), ("stars", "Horizon Stars", "Calm evening starfield"),
    };
    VBoxContainer _body = null!, _mine = null!;
    List<JsonNode> _items = new();
    Label? _status;
    public static int ScrollAt;

    public AppearanceSheet() { AddThemeStyleboxOverride("panel", Overlay.SheetBox(12, 0)); }

    public override void _Ready()
    {
        _body = K.V(0);
        var s = new Scroll(K.Pad(14, 14, 20, 20, _body)); AddChild(s);
        Fill();
        s.GetVScrollBar().ValueChanged += v => ScrollAt = (int)v;
        Callable.From(() => { if (IsInstanceValid(s)) s.ScrollVertical = ScrollAt; }).CallDeferred();
        _ = LoadWalls();
    }

    Control H3(string t, Control? right = null)
    {
        var r = K.H(8); r.AddChild(K.Text(t, 13, Tokens.Mix(P.Accent, P.Text, 0.28f), 700).Grow()); if (right != null) r.AddChild(right);
        return K.Pad(0, 12, 0, 8, r);
    }

    void Fill()
    {
        var u = Api.User;
        var top = K.H(8);
        top.AddChild(Avatar.Make(u.Txt("name"), u.Txt("username"), u.Txt("photo") == "" ? null : u.Txt("photo"), 42, true).Center());
        var who = K.V(1); who.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        who.AddChild(K.Text(u.Txt("name"), 14, P.Text, 700).Ellipsis());
        who.AddChild(K.Text(string.Join(" · ", new[] { u.Txt("email") != "" ? u.Txt("email") : u.Txt("username"), u.Txt("role_label") }.Where(x => x != "")), 12, P.Text2).Ellipsis());
        who.AddChild(K.Text(string.Join(" · ", new[] { u.Txt("division_label"), u.Txt("department_name"), u.Txt("title") }.Where(x => x != "")), 11.5f, P.Text2).Ellipsis());
        top.AddChild(who);
        top.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => Close?.Invoke()).Fixed(34, 34).Center());
        _body.AddChild(top);

        _body.AddChild(H3("Theme"));
        var themes = K.H(7);
        themes.AddChild(ThemeCard("Light", "Bright, clean workspace", "#f4f6fb", "#ffffff", !P.Dark, false));
        themes.AddChild(ThemeCard("Dark", "Low-glare navy", "#0b1120", "#141f36", P.Dark, true));
        _body.AddChild(themes);

        _body.AddChild(H3("Accent colour"));
        if (Look.Locked) _body.AddChild(K.Pad(0, 0, 0, 6, K.Text("Your department's accent is locked by IT policy.", 12, P.Text2)));
        var sw = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore }; sw.AddThemeConstantOverride("h_separation", 8); sw.AddThemeConstantOverride("v_separation", 8);
        var dept = Api.Me?["layout"]?["theme"];
        sw.AddChild(Swatch("Theme default accent", dept.Txt("accent", "#2563eb"), dept.Txt("accent2", "#4f46e5"), !Look.HasOwnAccent, () => PickAccent(null, null)));
        foreach (var a in Tokens.Accents) { var a1 = a; sw.AddChild(Swatch(a.Name, a.A, a.B, string.Equals(Look.Accent, a.A, StringComparison.OrdinalIgnoreCase) && Look.HasOwnAccent, () => PickAccent(a1.A, a1.B))); }
        if (!Look.Locked) sw.AddChild(new DashDot { Click = OpenPicker, TooltipText = "Custom accent colour" });
        _body.AddChild(sw);

        _body.AddChild(H3("Wallpaper"));
        var g = new GridContainer { Columns = 2, MouseFilter = MouseFilterEnum.Ignore }; g.AddThemeConstantOverride("h_separation", 6); g.AddThemeConstantOverride("v_separation", 6);
        foreach (var w in Walls)
        {
            bool on = Look.Wallpaper == w.id;
            var h = new Hit { Normal = Opt(on), Hover = Opt(on, true), Tip = w.sub }; h.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var c = K.V(2); c.AddChild(K.Text(w.name, 12, P.Text, 700)); c.AddChild(K.Text(w.sub, 10.5f, P.Muted).Ellipsis());
            h.AddChild(K.Pad(10, 8, 10, 8, c)); var id = w.id; h.Click = () => PickWall(id);
            g.AddChild(h);
        }
        _body.AddChild(g);

        var up = Parts.Btn("Upload", "lucide:upload", Upload, true); up.CustomMinimumSize = new Vector2(0, 30); up.Tip = "A picture or a video from this PC (up to 200 MB)";
        var btns = K.H(6); btns.AddChild(_slideBtn = new Control { MouseFilter = MouseFilterEnum.Ignore }); btns.AddChild(up);
        _body.AddChild(H3("Your wallpapers & videos", btns));
        _status = K.Text("", 12, P.Muted); _status.Visible = false; _body.AddChild(_status);
        _mine = K.V(0); _body.AddChild(_mine);

        _body.AddChild(H3("Display"));
        var sl = K.V(8);
        sl.AddChild(SliderRow("sun", "Brightness", 35, 100, Look.Bright * 100, v => $"{Mathf.Round((v / 100 - 0.35f) / 0.65f * 100)}%", v => { Look.Bright = v / 100; LiveChanged?.Invoke(); }));
        sl.AddChild(SliderRow("moon", "Dim wallpaper", 0, 80, Look.Dim * 100, v => $"{Mathf.Round(v / 80 * 100)}%", v => { Look.Dim = v / 100; LiveChanged?.Invoke(); }));
        _body.AddChild(sl);

        _body.AddChild(H3("Animation level"));
        var lv = Parts.Seg(new List<(string, string, string?)> { ("full", "Full", null), ("balanced", "Balanced", null), ("light", "Light", null) }, Look.Effects, v => { Look.Set(("effects", v)); WallChanged?.Invoke(); Changed?.Invoke(); });
        var lr = K.H(0); lr.AddChild(lv); _body.AddChild(lr);
        _body.AddChild(K.Pad(0, 6, 0, 0, K.Text("Light keeps wallpapers still and saves power on slower PCs.", 11.5f, P.Muted)));
        var foot = K.H(8); foot.AddChild(Parts.Btn("Reset defaults", null, () => Overlay.I.Confirm("Reset appearance", "Reset the theme, accent and wallpaper to the defaults? Your uploaded wallpapers stay.", "Reset", () =>
        { Look.Bright = 1; Look.Dim = 0; Look.Save(); Look.Set(("accent", null), ("accent2", null), ("wallpaper", "off"), ("effects", "full")); WallChanged?.Invoke(); Changed?.Invoke(); })));
        _body.AddChild(K.Pad(0, 16, 0, 0, foot));
    }
    Control _slideBtn = null!;

    StyleBox Opt(bool on, bool hover = false)
    {
        if (!on) return K.Box(hover ? P.CardSoft.Lightened(0.03f) : P.CardSoft, 10, hover ? P.LineHi : P.Line);
        var b = K.Box(P.Card.Lerp(P.Accent, 0.16f), 10, P.Accent); b.ShadowColor = Tokens.With(P.Accent, 0.28f); b.ShadowSize = 2; return b;
    }

    Control ThemeCard(string name, string sub, string bg, string card, bool on, bool dark)
    {
        var sb = K.Box(P.CardSoft, 12, on ? P.Accent : P.Line); if (on) { sb.ShadowColor = Tokens.With(P.Accent, 0.25f); sb.ShadowSize = 2; }
        var h = new Hit { Normal = sb, Hover = on ? sb : K.Box(P.CardSoft, 12, P.LineHi) };
        var v = K.V(4);
        var pv = K.Panel(K.Box(Tokens.Hex(bg), 8, dark ? new Color(0.58f, 0.64f, 0.72f, 0.14f) : new Color(0.06f, 0.09f, 0.16f, 0.086f))); pv.CustomMinimumSize = new Vector2(65, 28);
        var inner = new Control { MouseFilter = MouseFilterEnum.Ignore };
        inner.AddChild(K.Panel(K.Box(Tokens.Hex(card), 4)).At(23, 6, 37, 16)); inner.AddChild(K.Panel(K.Box(P.Accent, 3)).At(4, 4, 14, 6)); pv.AddChild(inner);
        v.AddChild(pv); v.AddChild(K.Text(name, 10.5f, P.Text, 700)); var s = K.Text(sub, 9.5f, P.SubText).Ellipsis(); s.CustomMinimumSize = new Vector2(65, 0); v.AddChild(s);
        h.AddChild(K.Pad(6, 6, 6, 6, v)); h.Click = () => { if (Look.Dark == dark) return; Look.Dark = dark; Look.Save(); Changed?.Invoke(); };
        return h;
    }

    static Control Swatch(string name, string a, string b, bool on, Action act)
    {
        var c = new Control { CustomMinimumSize = new Vector2(30, 30), TooltipText = name, MouseFilter = MouseFilterEnum.Stop, MouseDefaultCursorShape = CursorShape.PointingHand };
        if (on) { var ring = new Panel { MouseFilter = MouseFilterEnum.Ignore }; ring.AddThemeStyleboxOverride("panel", K.Box(Tokens.With(Tokens.Hex(a), 0.5f), 18)); c.AddChild(ring.At(-3, -3, 36, 36)); }
        var t = new GradTile(Tokens.Hex(a), Tokens.Hex(b), 15, 135, 0, on ? Colors.White : null, on ? 2 : 0); c.AddChild(t.At(on ? 0 : 2, on ? 0 : 2, on ? 30 : 26, on ? 30 : 26));
        c.GuiInput += e => { if (!Look.Locked && e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left }) act(); };
        return c;
    }
    void PickAccent(string? a, string? b) { Look.Set(("accent", a), ("accent2", b)); Changed?.Invoke(); }

    void OpenPicker()
    {
        var pick = new ColorPicker { Color = Look.Accent is string a ? Tokens.Hex(a) : P.Accent, EditAlpha = false, PresetsVisible = false, SamplerVisible = false, ColorModesVisible = false };
        var v = K.V(10); v.AddChild(pick); Overlay.Layer? l = null;
        var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.End; r.AddChild(Parts.Btn("Cancel", null, () => l?.Close())); r.AddChild(Parts.Btn("Use this colour", null, () => { l?.Close(); var h = "#" + pick.Color.ToHtml(false); PickAccent(h, h); }, true)); v.AddChild(r);
        l = Overlay.I.Show("accent", K.Panel(Overlay.SheetBox(14, 14), v), new Rect2(Overlay.I.Size.X - 860, 120, 330, 0), GetGlobalRect().Position, false);
    }

    Control SliderRow(string icon, string label, float min, float max, float val, Func<float, string> fmt, Action<float> set)
    {
        var r = K.H(8); r.AddChild(Icons.Rect(icon, 14, P.Text)); r.AddChild(K.Text(label, 12, P.Text).Fixed(94, 0));
        var pct = K.Text(fmt(val), 11.5f, P.Muted); pct.HorizontalAlignment = HorizontalAlignment.Right; pct.CustomMinimumSize = new Vector2(38, 0);
        r.AddChild(new GSlider(min, max, val, v => { pct.Text = fmt(v); set(v); }, _ => Look.Save()).Grow().Center()); r.AddChild(pct);
        return K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 12, 7), r);
    }

    // ---------- wallpapers ----------
    void PickWall(string id) { Look.Set(("wallpaper", id)); WallChanged?.Invoke(); Refresh(); }
    void Refresh() { foreach (var c in _body.GetChildren()) { _body.RemoveChild(c); c.QueueFree(); } Fill(); ShowMine(); }

    async Task LoadWalls()
    {
        var d = await Api.Get("/app/svc/media/wall/list"); if (!IsInstanceValid(this) || d == null) return;
        _items = d.List("items").Where(x => x != null).Select(x => x!).ToList(); ShowMine();
        if (_items.Any(i => i.Txt("status") == "processing")) { await ToSignal(GetTree().CreateTimer(3), SceneTreeTimer.SignalName.Timeout); if (IsInstanceValid(this)) await LoadWalls(); }
    }
    static string FileOf(JsonNode w) => w.Txt("url").Split('/')[^1];
    void ShowMine()
    {
        foreach (var c in _mine.GetChildren()) c.QueueFree();
        foreach (var c in _slideBtn.GetChildren()) c.QueueFree();
        if (_items.Count(i => i.Txt("kind") != "video" && i.Txt("url") != "") > 1)
        {
            var s = Parts.Btn("Slideshow", null, () => PickWall("slideshow"), Look.Wallpaper == "slideshow"); s.CustomMinimumSize = new Vector2(0, 30); s.Tip = "Shows your pictures in turn, 18 seconds each"; _slideBtn.AddChild(s);
            s.Resized += () => _slideBtn.CustomMinimumSize = s.Size; _slideBtn.CustomMinimumSize = new Vector2(82, 30);
        }
        if (_items.Count == 0) { _mine.AddChild(K.Text("Upload a picture or a video. A video plays as a live wallpaper.", 12, P.Muted)); return; }
        var g = new GridContainer { Columns = 4, MouseFilter = MouseFilterEnum.Ignore }; g.AddThemeConstantOverride("h_separation", 8); g.AddThemeConstantOverride("v_separation", 8);
        foreach (var w in _items) g.AddChild(Thumb(w));
        _mine.AddChild(g);
    }
    Control Thumb(JsonNode w)
    {
        var f = FileOf(w); bool on = f != "" && Look.Wallpaper == "media:" + f; var st = w.Txt("status");
        var h = new Hit { Normal = K.Box(P.Bg2, 10, on ? P.Accent : P.Line, on ? 2 : 1), Hover = K.Box(P.Bg2, 10, P.Accent, 2), Tip = w.Txt("name") + (st == "failed" ? " (could not be read)" : "") };
        h.CustomMinimumSize = new Vector2(100, 63); h.SizeFlagsHorizontal = SizeFlags.ExpandFill; h.ClipContents = true;
        var c = new Control { MouseFilter = MouseFilterEnum.Ignore }; h.AddChild(K.Pad(2, 2, 2, 2, c));
        if (st is "processing" or "failed") { var t = K.Text(st == "failed" ? "Failed" : "Preparing…", 11, st == "failed" ? P.Crit : P.Muted, 600); t.HorizontalAlignment = HorizontalAlignment.Center; t.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); c.AddChild(t); }
        else { _ = LoadThumb(c, w); h.Click = () => PickWall("media:" + f); }
        var x = new Hit { Normal = K.Box(new Color(0, 0, 0, 0.6f), 9), Hover = K.Box(P.Crit, 9), Tip = "Remove" }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect("lucide:x", 10, Colors.White)); x.AddChild(cc);
        x.SetAnchorsPreset(LayoutPreset.TopRight); x.OffsetLeft = -19; x.OffsetTop = 1; x.OffsetRight = -1; x.OffsetBottom = 19; x.ZIndex = 1; c.AddChild(x);
        x.Click = () => Overlay.I.Confirm("Remove wallpaper", $"Remove “{w.Txt("name")}” from your wallpapers?", "Remove", () => _ = Remove(w));
        return h;
    }
    async Task LoadThumb(Control host, JsonNode w)
    {
        var url = w.Txt("poster") != "" ? w.Txt("poster") : w.Txt("url"); if (url == "") return;
        var b = await Api.Bytes("/app/svc" + url); if (b == null || !IsInstanceValid(host)) return;
        var img = new Image(); if (img.LoadJpgFromBuffer(b) != Error.Ok) return;
        if (img.GetWidth() > 320) img.Resize(320, Math.Max(1, img.GetHeight() * 320 / img.GetWidth()), Image.Interpolation.Bilinear);
        var t = new TextureRect { Texture = ImageTexture.CreateFromImage(img), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = MouseFilterEnum.Ignore, Material = Rounded.Mat(8) };
        t.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); t.Resized += () => ((ShaderMaterial)t.Material).SetShaderParameter("size", t.Size); host.AddChild(t); host.MoveChild(t, 0);
        if (w.Txt("kind") == "video") { var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); cc.AddChild(K.Panel(K.Box(new Color(0, 0, 0, 0.55f), 11, null, 0, 5, 5), Icons.Rect("lucide:play", 12, Colors.White))); host.AddChild(cc); }
    }
    async Task Remove(JsonNode w)
    {
        var r = await Api.Media("delete", new StringContent(new JsonObject { ["id"] = w.Txt("id") }.ToJsonString(), Encoding.UTF8, "application/json"));
        if (!r.IsOn("ok")) { Overlay.I.Toast("Could not remove the wallpaper", true); return; }
        if (Look.Wallpaper == "media:" + FileOf(w)) { Look.Set(("wallpaper", "off")); WallChanged?.Invoke(); }
        Overlay.I.Toast("Wallpaper removed"); if (IsInstanceValid(this)) await LoadWalls();
    }

    void Upload() => FilePicker.Open("Choose a wallpaper", new[] { "jpg", "jpeg", "png", "webp", "bmp", "avif", "heic", "tif", "tiff", "mp4", "mkv", "webm", "mov", "avi", "m4v", "wmv", "gif" }, "Pictures", f => _ = Send(f));
    /// <summary>Uploads one file and uses it as the wallpaper.</summary>
    public async Task Send(string file)
    {
        var fi = new System.IO.FileInfo(file);
        if (!fi.Exists) return;
        if (fi.Length > 200L << 20) { Overlay.I.Toast("File too large (200 MB maximum)", true); return; }
        Say($"Uploading {fi.Name}…");
        JsonNode? r;
        await using (var fs = fi.OpenRead())
        {
            var c = new StreamContent(new Counted(fs, p => Callable.From(() => Say(p >= 100 ? "Preparing the wallpaper…" : $"Uploading {fi.Name} · {p}%")).CallDeferred()), 1 << 16);
            c.Headers.ContentType = new("application/octet-stream"); c.Headers.ContentLength = fi.Length;
            r = await Api.Media("upload?name=" + Uri.EscapeDataString(fi.Name), c);
        }
        if (r.Txt("error") != "" || r.Txt("id") == "") { Say(""); Overlay.I.Toast(r.Txt("error", "Upload failed"), true); return; }
        var id = r.Txt("id");
        for (int i = 0; i < 600; i++)                                       // the server converts it; a long video takes a while
        {
            var d = await Api.Get("/app/svc/media/wall/list"); var it = d.List("items").FirstOrDefault(x => x.Txt("id") == id);
            if (it.Txt("status") == "ready")
            {
                Look.Set(("wallpaper", "media:" + FileOf(it!))); WallChanged?.Invoke(); Overlay.I.Toast("Wallpaper set");
                if (IsInstanceValid(this)) { Say(""); Refresh(); await LoadWalls(); }
                return;
            }
            if (it == null || it.Txt("status") == "failed") { Say(""); Overlay.I.Toast("That file could not be read as a picture or video", true); if (IsInstanceValid(this)) await LoadWalls(); return; }
            await Task.Delay(1500);
        }
    }
    void Say(string s) { if (!IsInstanceValid(this) || _status == null || !IsInstanceValid(_status)) return; _status.Text = s; _status.Visible = s != ""; }

    sealed class Counted : System.IO.Stream
    {
        readonly System.IO.Stream _s; readonly Action<int> _p; long _n; int _last = -1;
        public Counted(System.IO.Stream s, Action<int> p) { _s = s; _p = p; }
        int Note(int n) { _n += n; int p = (int)(_n * 100 / Math.Max(1, _s.Length)); if (p != _last) { _last = p; _p(p); } return n; }
        public override int Read(byte[] b, int o, int c) => Note(_s.Read(b, o, c));
        public override async ValueTask<int> ReadAsync(Memory<byte> b, System.Threading.CancellationToken ct = default) => Note(await _s.ReadAsync(b, ct));
        public override bool CanRead => true; public override bool CanSeek => false; public override bool CanWrite => false; public override long Length => _s.Length;
        public override long Position { get => _s.Position; set => throw new NotSupportedException(); }
        public override void Flush() { } public override long Seek(long o, System.IO.SeekOrigin r) => throw new NotSupportedException(); public override void SetLength(long v) => throw new NotSupportedException(); public override void Write(byte[] b, int o, int c) => throw new NotSupportedException();
    }
}

/// <summary>The dashed "+ custom colour" ring.</summary>
public partial class DashDot : Control
{
    public Action? Click;
    public DashDot() { CustomMinimumSize = new Vector2(28, 28); MouseFilter = MouseFilterEnum.Stop; MouseDefaultCursorShape = CursorShape.PointingHand; var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); c.AddChild(Icons.Rect("pencil", 12, Tokens.P.Text)); AddChild(c); }
    public override void _GuiInput(InputEvent e) { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left }) { Click?.Invoke(); AcceptEvent(); } }
    public override void _Draw() { for (int i = 0; i < 18; i++) DrawArc(new Vector2(14, 14), 13.5f, Mathf.Tau * i / 18, Mathf.Tau * (i + 0.55f) / 18, 4, Tokens.P.Muted, 1, true); }
}

public static class Rounded
{
    static readonly Shader S = new() { Code = @"shader_type canvas_item;
uniform vec2 size = vec2(100.0, 60.0); uniform float radius = 8.0; varying vec2 lp; void vertex() { lp = VERTEX; }
void fragment() { vec2 p = lp - size * 0.5; vec2 q = abs(p) - size * 0.5 + radius; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius; float aa = max(fwidth(d), 0.0001); COLOR.a *= 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, d); }" };
    public static ShaderMaterial Mat(float r) { var m = new ShaderMaterial { Shader = S }; m.SetShaderParameter("radius", r); return m; }
}
