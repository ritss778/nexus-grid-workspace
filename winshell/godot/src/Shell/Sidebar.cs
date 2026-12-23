// The dashboard's sidebar (NextChrome .nx-side), laid out to the pixel values measured from the web at 1280x800.
// Entries come from Data.Nav (the web's own navigation code with this person's permissions), so nothing appears here
// that the person cannot open on the web.
using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Sidebar : Control
{
    public const int Width = 252, RailWidth = 64;
    public Action<string>? Go;
    public Action? OpenSearch, ToggleCollapse;
    public Action<Control>? OpenCreate, OpenMe;
    public Control CreateButton = null!, MeButton = null!;
    string _path = "/";
    string _filter = "";
    readonly HashSet<string> _closedSections = new();
    readonly HashSet<string> _openFams = new();
    VBoxContainer? _list;
    ScrollContainer? _scroll;
    Control? _pill;
    readonly List<(Control row, string to)> _rows = new();

    static Palette P => Tokens.P;

    PanelContainer? _bg; bool _solid;
    /// <summary>Above a page (narrow screens) the menu needs a background nothing shines through.</summary>
    public void Solid(bool on)
    {
        if (_bg == null || !IsInstanceValid(_bg)) return; _solid = on; var b = K.Box(on ? Tokens.With(P.Card, 1) : P.Side);
        if (on) { b.ShadowColor = new Color(0, 0, 0, 0.35f); b.ShadowSize = 24; } _bg.AddThemeStyleboxOverride("panel", b);
    }

    public void Build()
    {
        foreach (var c in GetChildren()) c.QueueFree();
        _rows.Clear();
        MouseFilter = MouseFilterEnum.Stop;
        var bg = _bg = K.Panel(K.Box(P.Side)); bg.At(0, 0, Width - 1, 0); bg.SetAnchorsAndOffsetsPreset(LayoutPreset.LeftWide); bg.OffsetRight = Width - 1; AddChild(bg);
        var edge = new ColorRect { Color = P.Line, MouseFilter = MouseFilterEnum.Ignore }; edge.SetAnchorsAndOffsetsPreset(LayoutPreset.LeftWide); edge.OffsetLeft = Width - 1; edge.OffsetRight = Width; AddChild(edge);

        // brand: mark, "NEXUS-GRID / Workspace", collapse
        AddChild(Mark(30).At(16, 18, 30, 30));
        var t1 = K.Text("NEXUS-GRID", 14, P.Text, 650); t1.VerticalAlignment = VerticalAlignment.Top; AddChild(t1.At(56, 16, 135, 18));
        var t2 = K.Text("Workspace", 12, P.Muted, 400); t2.VerticalAlignment = VerticalAlignment.Top; AddChild(t2.At(56, 32, 135, 16));
        AddChild(IconButton("panel-left", 16, "Collapse the menu", () => ToggleCollapse?.Invoke()).At(201, 16, 34, 34));

        // search
        var search = new Hit { Normal = K.Box(P.Card, 8, P.Line), Hover = K.Box(P.Card, 8, P.LineHi), Tip = "Search pages, people and settings (Ctrl K)" };
        var sRow = K.H(8); sRow.AddChild(Icons.Rect("search", 15, P.Muted)); sRow.AddChild(K.Text("Search or jump to…", 13, P.Muted).Ellipsis());
        sRow.AddChild(Kbd("Ctrl K"));
        search.AddChild(K.Pad(10, 0, 10, 0, sRow)); search.Click = () => OpenSearch?.Invoke();
        AddChild(search.At(12, 66, 227, 36));

        // create
        var create = new Hit { Normal = K.Box(P.Accent, 8), Hover = K.Box(P.Accent.Lightened(0.06f), 8), Down = K.Box(P.Accent.Darkened(0.06f), 8) };
        var cRow = K.H(8); cRow.AddChild(Icons.Rect("lucide:plus", 15, P.OnAccent)); cRow.AddChild(K.Text("Create", 13, P.OnAccent, 600).Grow());
        cRow.AddChild(Icons.Rect("lucide:chevron-down", 13, P.OnAccent));
        create.AddChild(K.Pad(12, 0, 12, 0, cRow)); CreateButton = create; create.Click = () => OpenCreate?.Invoke(create);
        AddChild(create.At(12, 112, 227, 36));

        // the list
        _scroll = new ScrollContainer { HorizontalScrollMode = ScrollContainer.ScrollMode.Disabled, FollowFocus = false };
        _scroll.AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
        ThinBar(_scroll.GetVScrollBar());
        _scroll.SetAnchorsAndOffsetsPreset(LayoutPreset.LeftWide); _scroll.OffsetLeft = 8; _scroll.OffsetRight = 243; _scroll.OffsetTop = 158; _scroll.OffsetBottom = -73;
        AddChild(_scroll);
        var holder = new Control { CustomMinimumSize = new Vector2(235, 0), MouseFilter = MouseFilterEnum.Pass };
        _list = K.V(0);
        _list.Position = new Vector2(4, 0); _list.CustomMinimumSize = new Vector2(217, 0);
        holder.AddChild(_list);
        _list.Resized += () => holder.CustomMinimumSize = new Vector2(235, _list.Size.Y + 8);
        _scroll.AddChild(holder);
        _pill = new Panel { MouseFilter = MouseFilterEnum.Ignore, Visible = false };
        _pill.AddThemeStyleboxOverride("panel", K.Box(P.Accent, 3));
        holder.AddChild(_pill);
        Fill();

        // footer: who is signed in
        var foot = new ColorRect { Color = P.Line, MouseFilter = MouseFilterEnum.Ignore };
        foot.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomLeft); foot.OffsetLeft = 12; foot.OffsetRight = 239; foot.OffsetTop = -63; foot.OffsetBottom = -62;
        AddChild(foot);
        var u = Api.User;
        var me = new Hit { Normal = K.Box(Colors.Transparent, 8), Hover = K.Box(P.Card, 8), Tip = "Your profile, settings and sign out" };
        var mRow = K.H(10);
        var name = u.Txt("first_name"); if (name == "") name = u.Txt("name");
        mRow.AddChild(Avatar.Make(u.Txt("name", name), u.Txt("username"), null, 30, true));
        var mt = K.V(0); mt.SizeFlagsHorizontal = SizeFlags.ExpandFill; mt.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        mt.AddChild(K.Text(name, 13, P.Text, 600).Ellipsis());
        mt.AddChild(K.Text(u.Txt("role_label"), 11.5f, P.Muted).Ellipsis());
        mRow.AddChild(mt);
        mRow.AddChild(Icons.Rect("lucide:ellipsis", 15, P.Text));
        me.AddChild(K.Pad(6, 6, 6, 6, mRow)); MeButton = me; me.Click = () => OpenMe?.Invoke(me);
        me.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomLeft); me.OffsetLeft = 12; me.OffsetRight = 239; me.OffsetTop = -54; me.OffsetBottom = -12;
        AddChild(me);
        var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore };
        var ds = K.Box(Tokens.Hex("#22a06b"), 6, P.Card, 2); dot.AddThemeStyleboxOverride("panel", ds);
        dot.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomLeft); dot.OffsetLeft = 38; dot.OffsetRight = 53; dot.OffsetTop = -29; dot.OffsetBottom = -14;
        AddChild(dot);
    }

    public void SetPath(string path)
    {
        _path = path;
        foreach (var s in Nav.Sections) foreach (var it in s!.List("items"))
            if (it!["kids"] is JsonArray kids) foreach (var k in kids) if (Same(k.Txt("to"), path)) _openFams.Add(it.Txt("id"));
        Fill();
    }

    static bool Same(string to, string path) => to.Split('?')[0].TrimEnd('/') == path.Split('?')[0].TrimEnd('/') || (to == "/" && path == "/");

    void Fill()
    {
        if (_list == null) return;
        foreach (var c in _list.GetChildren()) c.QueueFree();
        _rows.Clear();
        var f = _filter.Trim().ToLowerInvariant();
        bool Match(JsonNode it) => f == "" || it.Txt("label").ToLowerInvariant().Contains(f) || (it["kids"] is JsonArray ks && ks.Any(k => k.Txt("label").ToLowerInvariant().Contains(f)));

        var pinned = K.V(1);
        foreach (var it in Nav.Pinned) if (it != null && Match(it)) pinned.AddChild(Item(it, false));
        if (pinned.GetChildCount() == 0) pinned.AddChild(Item(new JsonObject { ["to"] = "/", ["label"] = "Home", ["icon"] = "house" }, false));
        _list.AddChild(pinned);
        _list.AddChild(K.Spacer(0, 10));
        _list.AddChild(FilterBox());
        foreach (var s in Nav.Sections)
        {
            if (s == null) continue;
            var items = new List<JsonNode>(); foreach (var it in s.List("items")) if (it != null && Match(it)) items.Add(it);
            if (items.Count == 0) continue;
            _list.AddChild(K.Spacer(0, 8));
            var id = s.Txt("id");
            bool closed = _closedSections.Contains(id) && f == "";
            _list.AddChild(SectionHead(s.Txt("title"), closed, () => { if (!_closedSections.Remove(id)) _closedSections.Add(id); Fill(); }));
            if (closed) continue;
            var g = K.V(1);
            foreach (var it in items) g.AddChild(it["kids"] is JsonArray ? Family(it, f != "") : Item(it, true));
            _list.AddChild(g);
        }
        _place = 3;
    }
    int _place;
    public override void _Process(double d) { if (_place > 0 && --_place < 2) PlacePill(); }      // twice: the lists settle one frame after they are filled

    void PlacePill()
    {
        if (_pill == null || _list == null) return;
        Control? on = null;
        foreach (var (row, to) in _rows) if (Same(to, _path)) on = row;
        _pill.Visible = on != null;
        if (on == null) return;
        var y = on.GetGlobalPosition().Y - _list.GetGlobalPosition().Y;
        _pill.Position = new Vector2(2, y + (on.Size.Y - 22) / 2); _pill.Size = new Vector2(3, 22);
    }

    Control Item(JsonNode it, bool pinnable, bool kid = false)
    {
        var to = it.Txt("to");
        bool on = Same(to, _path);
        var h = new Hit
        {
            Normal = on ? K.Box(P.Card, 6, P.Line) : K.Box(Colors.Transparent, 6),
            Hover = on ? K.Box(P.Card, 6, P.Line) : K.Box(Tokens.With(P.Card, 0.7f), 6), Tip = it.Txt("tip"),
        };
        var row = K.H(kid ? 6 : 10);
        if (!kid) row.AddChild(Icons.Rect(it.Txt("icon", "circle"), 16, on ? P.Accent : P.Muted));
        row.AddChild(K.Text(it.Txt("label"), 13, on ? P.Text : kid ? P.Muted : P.Text2, on && kid ? 600 : kid ? 400 : 500).Ellipsis());
        var badge = it.Txt("badge");
        if (badge != "" && badge != "0")
        {
            var em = K.Panel(K.Box(P.Bg, 4, P.Line, 1, 6, 1), K.Text(badge, 11, P.Muted, 600));
            em.SizeFlagsVertical = SizeFlags.ShrinkCenter; row.AddChild(em);
        }
        h.AddChild(K.Pad(10, kid ? 4 : 5, 26, kid ? 4 : 5, row));
        h.CustomMinimumSize = new Vector2(0, kid ? 30 : 32);
        h.Click = () => Go?.Invoke(to);
        _rows.Add((h, to));
        if (!pinnable) return h;
        var wrap = new Control { CustomMinimumSize = h.CustomMinimumSize, MouseFilter = MouseFilterEnum.Pass };
        h.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); wrap.AddChild(h);
        var pin = Icons.Rect("lucide:pin", 12, Tokens.With(P.Muted, 0.55f));
        pin.SetAnchorsAndOffsetsPreset(LayoutPreset.CenterRight); pin.OffsetLeft = -22; pin.OffsetRight = -10; pin.OffsetTop = -6; pin.OffsetBottom = 6;
        wrap.AddChild(pin);
        return wrap;
    }

    Control Family(JsonNode it, bool forceOpen)
    {
        var id = it.Txt("id");
        var kids = it.List("kids");
        bool open = forceOpen || _openFams.Contains(id);
        bool onFam = false; foreach (var k in kids) if (Same(k.Txt("to"), _path)) onFam = true;
        var box = K.V(1);
        var h = new Hit { Normal = onFam ? K.Box(P.Card, 6, P.Line) : K.Box(Colors.Transparent, 6), Hover = onFam ? K.Box(P.Card, 6, P.Line) : K.Box(Tokens.With(P.Card, 0.7f), 6), Tip = it.Txt("tip") };
        var row = K.H(10);
        row.AddChild(Icons.Rect(it.Txt("icon", "circle"), 16, onFam ? P.Accent : P.Muted));
        row.AddChild(K.Text(it.Txt("label"), 13, onFam ? P.Text : P.Text2, 500).Ellipsis());
        row.AddChild(Icons.Rect(open ? "lucide:chevron-down" : "lucide:chevron-right", 12, P.Muted));
        h.AddChild(K.Pad(10, 5, 10, 5, row)); h.CustomMinimumSize = new Vector2(0, 32);
        h.Click = () =>
        {
            if (open) _openFams.Remove(id); else _openFams.Add(id);
            if (!open && !onFam) Go?.Invoke(it.Txt("to")); else Fill();
        };
        box.AddChild(h);
        if (open)
        {
            var kb = K.V(1);
            foreach (var k in kids) if (k != null) kb.AddChild(Item(k, true, true));
            box.AddChild(K.Pad(26, 2, 0, 6, kb));
        }
        return box;
    }

    Control SectionHead(string title, bool closed, Action toggle)
    {
        var h = new Hit { Normal = K.Box(Colors.Transparent, 6), Hover = K.Box(Colors.Transparent, 6) };
        var row = K.H(6);
        row.AddChild(K.Text(title, 12, P.Muted, 600).Grow());
        row.AddChild(Icons.Rect(closed ? "lucide:chevron-right" : "lucide:chevron-down", 12, P.Muted));
        h.AddChild(K.Pad(10, 6, 10, 4, row)); h.CustomMinimumSize = new Vector2(0, 27);
        h.Click = toggle;
        return h;
    }

    Control FilterBox()
    {
        var row = K.H(6);
        row.AddChild(Icons.Rect("lucide:filter", 13, P.Muted));
        var e = new LineEdit { PlaceholderText = "Filter menu", Text = _filter, Flat = true, CaretBlink = true, SelectAllOnFocus = false };
        e.AddThemeFontOverride("font", Fonts.Get(400)); e.AddThemeFontSizeOverride("font_size", 12);
        e.AddThemeColorOverride("font_color", P.Text); e.AddThemeColorOverride("font_placeholder_color", P.Muted);
        e.AddThemeColorOverride("caret_color", P.Text);
        foreach (var st in new[] { "normal", "focus", "read_only" }) e.AddThemeStyleboxOverride(st, K.Empty(2, 1, 2, 1));
        e.SizeFlagsHorizontal = SizeFlags.ExpandFill; e.CustomMinimumSize = new Vector2(0, 19);
        e.TextChanged += t => { _filter = t; Fill(); e.CallDeferred(Control.MethodName.GrabFocus); };
        row.AddChild(e);
        return K.Pad(12, 0, 18, 0, row.Fixed(0, 28));
    }

    public static Control Kbd(string s) =>
        K.Panel(K.Box(P.Bg2, 4, P.Line, 1, 5, 2), Mono(K.Text(s, 10.5f, P.Muted, 400))).Center();
    static Label Mono(Label l) { l.LabelSettings.Font = Fonts.MonoFont; return l; }

    public static Hit IconButton(string icon, int px, string tip, Action click, Color? color = null)
    {
        var h = new Hit { Normal = K.Box(Colors.Transparent, 8), Hover = K.Box(P.Card, 8), Down = K.Box(P.CardSoft, 8), Tip = tip };
        var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore };
        c.AddChild(Icons.Rect(icon, px, color ?? P.Muted));
        h.AddChild(c); h.Click = click;
        return h;
    }

    /// <summary>The NEXUS-GRID mark (icons/NexusMark.tsx): a G stroke and spark on a tile in the theme's accent gradient.</summary>
    public static TextureRect Mark(int px)
    {
        string a = "#" + P.ThemeAccent.ToHtml(false), b = "#" + P.ThemeAccent2.ToHtml(false);
        var ring = P.Dark ? "rgba(237,240,244,0.14)" : "rgba(15,23,42,0.14)";
        var svg = $"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\" viewBox=\"0 0 64 64\"><defs><linearGradient id=\"g\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\"><stop offset=\"0\" stop-color=\"{a}\"/><stop offset=\"1\" stop-color=\"{b}\"/></linearGradient></defs>" +
                  $"<path d=\"M32 3 57 17.5v29L32 61 7 46.5v-29Z\" fill=\"url(#g)\" stroke=\"{(P.Dark ? "#edf0f4" : "#0f172a")}\" stroke-opacity=\"0.14\" stroke-width=\"1.5\" stroke-linejoin=\"round\"/>" +
                  "<path d=\"M32 19v26M20.7 25.5l22.6 13M43.3 25.5l-22.6 13\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.8\" stroke-linecap=\"round\"/><g fill=\"#fff\"><circle cx=\"32\" cy=\"32\" r=\"5\"/><circle cx=\"32\" cy=\"17.5\" r=\"3.4\"/><circle cx=\"32\" cy=\"46.5\" r=\"3.4\"/><circle cx=\"19.4\" cy=\"24.8\" r=\"3.4\"/><circle cx=\"44.6\" cy=\"24.8\" r=\"3.4\"/><circle cx=\"19.4\" cy=\"39.2\" r=\"3.4\"/><circle cx=\"44.6\" cy=\"39.2\" r=\"3.4\"/></g></svg>";
        _ = ring;
        var img = new Image(); img.LoadSvgFromString(svg, px * Icons.Scale / 64f);
        return new TextureRect { Texture = ImageTexture.CreateFromImage(img), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.Scale, MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(px, px) };
    }

    public static void ThinBar(ScrollBar bar)
    {
        bar.AddThemeStyleboxOverride("scroll", K.Empty());
        bar.AddThemeStyleboxOverride("scroll_focus", K.Empty());
        bar.AddThemeStyleboxOverride("grabber", K.Box(Tokens.With(P.Muted, 0.35f), 3));
        bar.AddThemeStyleboxOverride("grabber_highlight", K.Box(Tokens.With(P.Muted, 0.55f), 3));
        bar.AddThemeStyleboxOverride("grabber_pressed", K.Box(Tokens.With(P.Muted, 0.7f), 3));
        bar.CustomMinimumSize = new Vector2(5, 0);
    }
}

static class JsonExt
{
    public static bool Any(this JsonArray a, Func<JsonNode, bool> f) { foreach (var x in a) if (x != null && f(x)) return true; return false; }
}
