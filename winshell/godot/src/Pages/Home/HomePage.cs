// Home (web: next/HomeNext.tsx + HomeArrange.tsx): greeting with the live status story, the search bar, quick actions, the key
// numbers, then the person's cards in two columns. Cards can be moved, widened, made compact or hidden; the order is saved in the
// person's profile and shared with the web. The cards themselves are in HomeCards.cs.
using Godot;

namespace Nexus.Shell.Pages;

[Route("/")]
public partial class HomePage : Live
{
    sealed record Slot(string Id, string Label, string Col, bool Show, Func<Control?> Make);
    string _view = "all", _q = ""; bool _edit, _hiddenOpen, _counted; HomeLayout? _draft; Control? _map; Label? _hovered;
    static JsonObject User => Api.User; static bool Super => User.IsOn("superadmin");
    /// <summary>The web's `staff` flag: people whose Home shows the live estate.</summary>
    static bool Staff => !Env.AsEmployee && (Api.Can("feature:estate") || Api.Can("feature:alerts") || Super);
    static bool Alerts => Staff && Api.Can("feature:alerts");
    protected override double Every => _edit ? 0 : 60;

    protected override Task Load()
    {
        var all = new List<(string, string)> { ("today", "/api/today"), ("bday", "/api/birthdays"), ("cards", "/api/me/cards"), ("wf", "/api/wf/counts"), ("hr", "/api/hr/me"), ("att", "/api/att/me"), ("fleet", "/api/fleet/overview"), ("stock", "/api/stock/meta"), ("expiry", "/api/expiry/items?scope=mine&within=60"), ("notes", "/api/notes"), ("links", "/api/compat/prefs") };
        if (Alerts) all.Add(("alerts", "/api/live/alerts")); if (Staff) all.Add(("estate", "/api/live/estate")); if (Staff && Api.Can("feature:estate")) all.Add(("infra", "/api/infra"));
        if (Api.Can("tab:tickets")) all.Add(("tasks", "/svc/tickets/api/tasks"));
        if (Super) { all.Add(("switches", "/api/switches")); all.Add(("desk", "/api/automations/desk")); all.Add(("night", "/api/automations/overnight?hours=16")); }
        if (User.IsOn("hr") || Api.Me?["consoles"] is JsonObject { Count: > 0 }) all.Add(("joiners", "/portal/onboard/api/list")); if (User.IsOn("hr") || Api.Can("feature:offboard")) all.Add(("leavers", "/api/offboarding/requests"));
        return Rest(all);
    }
    async Task Rest(List<(string, string)> all)
    {
        await Get(all.ToArray()); var more = new List<(string, string)>();
        if (D.GetValueOrDefault("stock").IsOn("keeper") || D.GetValueOrDefault("stock").IsOn("admin")) more.Add(("stockov", "/api/stock/overview"));
        if (D.GetValueOrDefault("expiry").IsOn("manager")) more.Add(("expiryall", "/api/expiry/items?scope=all&within=30"));
        foreach (var c in D.GetValueOrDefault("cards").Rows("items")) more.Add(("priv:" + c.Txt("id"), c.Txt("poll")));
        var keys = NumberKeys(); if (!Staff && keys.Count > 0) more.Add(("live", "/api/live/cards?keys=" + Uri.EscapeDataString(string.Join(",", keys.Where(k => Api.Me?["cards"]?[k].IsOn("live") == true)))));
        if (more.Count > 0) await Get(more.ToArray());
    }
    JsonNode? Data(string k) => D.GetValueOrDefault(k);

    // ---------- the page ----------
    protected override void View(U u)
    {
        u.Box.AddThemeConstantOverride("separation", 20);
        var vis = Mute.Visible(Data("alerts")); int c = vis.Count(a => a.Txt("sev") == "critical"), w = vis.Count(a => a.Txt("sev") == "warning");
        u.Add(Hero(vis, c, w)); u.Add(Command()); u.Add(Actions()); if (Staff && _view is "all" or "ops") { var k = Numbers(c, w); if (k != null) u.Add(k); }
        _counted = true; u.Add(Views());
        if (_view == "estate") { u.Add(EstateView()); return; }
        var slots = Slots(); var ids = slots.Select(s => (s.Id, s.Col)).ToList(); var saved = Saved(ids); var lay = _edit && _draft != null ? HomeLayout.From(_draft.Json(), ids) : saved;
        if (_edit) u.Add(Toolbar(slots, lay, saved)); u.Add(Grid(slots, lay));
    }
    static HomeLayout Saved(List<(string, string)> ids) => HomeLayout.From(Api.Me?["prefs"]?["home_layout"] as JsonObject ?? Api.Me?["home_layout_default"], ids);

    static string Greeting() { int h = DateTime.Now.Hour; return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
    Control Hero(List<JsonNode> vis, int c, int w)
    {
        var today = Data("today"); var est = Data("estate"); var first = User.Txt("first_name", User.Txt("name")); bool bday = false; var b = Data("bday");
        if (b?["me"] is JsonObject bm && bm.Dbl("month") > 0 && b.Txt("today").Length >= 10) bday = b.Txt("today")[5..10] == $"{bm.Num("month"):00}-{bm.Num("day"):00}";
        var v = K.V(8); v.Alignment = BoxContainer.AlignmentMode.End;
        var me = K.H(14); var pic = Avatar.Make(User.Txt("name"), User.Txt("username"), User.Txt("photo"), 72, true); if (bday) { var cake = K.Panel(K.Box(P.Accent, 14), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }); cake.GetChild(0).AddChild(Icons.Rect("cake", 16, P.OnAccent)); cake.At(48, 48, 28, 28); pic.AddChild(cake); }
        me.AddChild(pic); var who = K.V(2); who.SizeFlagsVertical = SizeFlags.ShrinkCenter; who.SizeFlagsHorizontal = SizeFlags.ExpandFill; who.AddChild(K.Text(User.Txt("title", User.Txt("role_label")), 16.5f, P.Text, 650).Ellipsis()); if (User.Txt("department_name") != "") who.AddChild(K.Text(User.Txt("department_name"), 13, P.Muted).Ellipsis()); me.AddChild(who); v.AddChild(me);
        var h1 = U.Wrap($"{Greeting()}, {first}", 37, P.Text, 650); h1.LabelSettings.LineSpacing = -6; h1.LabelSettings.Font = Fonts.Tight(650); v.AddChild(h1);
        if (bday) { var r = K.H(8); r.AddChild(Icons.Rect("cake", 18, P.Accent)); r.AddChild(K.Text($"Happy birthday, {first}! Have a wonderful day.", 15, P.Text, 600)); v.AddChild(r); }
        var (line, tone) = StatusLine(est, today); if (line != "") { var r = K.H(9); var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(8, 8), SizeFlagsVertical = SizeFlags.ShrinkCenter }; d.AddThemeStyleboxOverride("panel", K.Box(U.Tone(tone) ?? P.Accent, 2)); r.AddChild(d); r.AddChild(U.Wrap(line, 15, P.Text2)); v.AddChild(r); }
        var greet = Api.Me?["layout"].Txt("greeting") ?? ""; v.AddChild(U.Wrap(Fmt.Join(DateTime.Now.ToString("dddd, MMMM d", Fmt.C), greet), 13, P.Muted));
        bool hasMap = Staff && Api.Can("feature:estate");
        var cols = new Columns2(new[] { 478f, 460f }, 24, 760);
        var left = K.Pad(0, 0, 0, 4, v);
        left.SizeFlagsVertical = SizeFlags.Fill;
        if (hasMap) left.CustomMinimumSize = new Vector2(0, 236);
        v.SizeFlagsVertical = SizeFlags.ExpandFill;
        cols.AddChild(left);
        cols.AddChild(Story(vis, c, w, est, today));
        return K.Pad(0, 12, 0, 4, cols);
    }
    static (string, string) StatusLine(JsonNode? est, JsonNode? today)
    {
        if (Staff)
        {
            if (est == null) return ("Checking live infrastructure…", "ok"); bool has = est["services_total"] != null, bak = est["backup_age_h"] != null; double age = est.Dbl("backup_age_h"); int down = has ? est.Num("services_total") - est.Num("services_up") : 0;
            var s = Fmt.Join(has ? $"{est.Num("services_up")} of {est.Num("services_total")} services online" : "", bak ? $"newest SQL backup {(age < 1 ? "under an hour" : $"{Math.Round(age)} h")} ago" : ""); return (s == "" ? "Live numbers for the whole estate" : s, down > 0 || age > 3 ? "warn" : "ok");
        }
        if (today == null) return ("", ""); int m = today.List("bookings").Count, n = today.Num("announcements_unread"), i = today.Num("notices");
        var t = Fmt.Join(m > 0 ? $"{Fmt.S(m, "meeting")} today" : "", n > 0 ? Fmt.S(n, "unread announcement") : "", i > 0 ? Fmt.S(i, "inbox item") : ""); return (t == "" ? "Nothing urgent today" : t, "accent");
    }
    /// <summary>The status story beside the greeting; for IT it stands in front of the turning 3D estate.</summary>
    Control Story(List<JsonNode> vis, int c, int w, JsonNode? est, JsonNode? today)
    {
        var tone = !Staff ? P.Accent : c > 0 ? P.Crit : w > 0 ? P.Warn : P.Ok; var v = K.V(0); int muted = Math.Max(0, Data("alerts").Rows("items").Count(a => a.Txt("sev") is "critical" or "warning") - c - w);
        var h = K.H(8); h.AddChild(K.Text(Staff ? "Estate" : "Today", 13, P.Muted, 600).Grow()); if (Staff && est != null) h.AddChild(K.Text($"Health {est.Num("score")}/100", 12, P.Muted, 600)); else if (!Staff) h.AddChild(K.Text(DateTime.Now.ToString("dddd", Fmt.C), 12, P.Muted, 600)); v.AddChild(h); v.AddChild(K.Spacer(0, 4));
        var bookings = today.Rows("bookings"); var state = Staff ? est == null && Data("alerts") == null ? "Checking…" : c > 0 ? Fmt.S(c, "critical alert") : w > 0 ? Fmt.S(w, "warning") + " to review" : muted > 0 ? $"Nothing new · {muted} muted" : "All systems working" : bookings.Count > 0 ? Fmt.S(bookings.Count, "meeting") : "No meetings";
        v.AddChild(K.Text(state, 20, Staff ? tone : P.Text, 650).Ellipsis()); v.AddChild(K.Spacer(0, 6));
        void Line(string text, Color dot, string to) { var hit = new Hit { Click = () => Go?.Invoke(to), CustomMinimumSize = new Vector2(0, 26) }; var r = K.H(8); r.AddChild(Square(dot)); var l = K.Text(text, 13, P.Text).Ellipsis(); r.AddChild(l); hit.AddChild(r); v.AddChild(hit); v.AddChild(K.Spacer(0, 2)); }
        if (Staff) foreach (var a in vis.Where(a => a.Txt("sev") is "critical" or "warning").OrderBy(a => a.Txt("sev") == "critical" ? 0 : 1).Take(2)) Line(a.Txt("title"), a.Txt("sev") == "critical" ? P.Crit : P.Warn, a.Txt("link", "/alerts").StartsWith("/") ? a.Txt("link", "/alerts") : "/alerts"); else foreach (var b in bookings.Take(2)) Line($"{Fmt.Time(b.Txt("start"))} · {b.Txt("title")}", P.Info, "/bookings");
        v.AddChild(K.Spacer(0, 6)); var go = new Hit { Normal = K.Box(P.Bg2, 6, P.Line), Hover = K.Box(P.CardSoft, 6, P.LineHi), Click = () => Go?.Invoke(Staff ? "/alerts" : "/today"), CustomMinimumSize = new Vector2(0, 28), SizeFlagsHorizontal = SizeFlags.ShrinkBegin }; var gr = K.H(6); gr.AddChild(K.Text(Staff ? "Open alerts" : "Open Today", 12.5f, P.Text, 600)); gr.AddChild(Icons.Rect("arrow-right", 13, P.Text)); go.AddChild(K.Pad(9, 0, 9, 0, gr)); v.AddChild(go);
        bool hasMap = Staff && Api.Can("feature:estate");
        if (!hasMap)
        {
            var tile = K.Panel(K.Box(Tokens.Mix(P.Glass, tone, P.Dark ? 0.12f : 0.08f), 12, Tokens.Mix(P.Line, tone, 0.4f), 1, 18, 16), v);
            tile.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            tile.SizeFlagsVertical = SizeFlags.ShrinkEnd;
            return tile;
        }
        var fg = K.Panel(K.Box(Tokens.With(P.Card, 0.9f), 10, P.Line, 1, 12, 10), v); fg.MouseFilter = MouseFilterEnum.Pass;
        var box = new Control { CustomMinimumSize = new Vector2(0, 236), ClipContents = true, SizeFlagsVertical = SizeFlags.Fill, MouseFilter = MouseFilterEnum.Pass };
        var c0 = Tokens.Mix(P.Card, tone, P.Dark ? 0.16f : 0.12f); var bg = new GradTile(c0, Tokens.Mix(P.Card, tone, 0.03f), 12, 200, 0, Tokens.Mix(P.Line, tone, 0.45f), 1); bg.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); box.AddChild(bg);
        _map ??= Estate3D(); if (_map != null) { FeedMap(); _map.GetParent()?.RemoveChild(_map); _map.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); box.AddChild(_map); _hovered = K.Text("", 12, P.Text, 600); _hovered.SetAnchorsPreset(LayoutPreset.TopRight); _hovered.GrowHorizontal = GrowDirection.Begin; _hovered.OffsetRight = -14; _hovered.OffsetTop = 12; box.AddChild(_hovered); }
        fg.SetAnchorsPreset(LayoutPreset.BottomLeft); fg.GrowVertical = GrowDirection.Begin; fg.OffsetLeft = 11; fg.OffsetBottom = -11; fg.OffsetTop = -11; fg.OffsetRight = 311; box.AddChild(fg); return box;
    }
    /// <summary>The Estate tab: the live numbers of the whole infrastructure, kept while the tab is open.</summary>
    Control EstateView() { var e = new EstatePanelView { Go = Go, SizeFlagsHorizontal = SizeFlags.ExpandFill }; e.Build(); return e; }
    static Control Square(Color c) { var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = SizeFlags.ShrinkCenter }; d.AddThemeStyleboxOverride("panel", K.Box(c, 2)); return d; }
    /// <summary>The small live model of the infrastructure; it is made once and kept while cards refresh.</summary>
    Control? Estate3D()
    {
        if (Data("infra") == null) return null; var m = new EstateMap(true) { Picked = _ => Go?.Invoke("/infra3d") }; m.Hovered = id => { if (_hovered != null && IsInstanceValid(_hovered)) _hovered.Text = id == null ? "" : Data("infra").Rows("nodes").FirstOrDefault(n => n.Txt("id") == id).Txt("label"); }; return m;
    }
    JsonNode? _drawn;
    void FeedMap() { if (_map is EstateMap m && Data("infra") is { } d && !ReferenceEquals(d, _drawn)) { _drawn = d; m.SetData(d); m.SetModes(new[] { "traffic" }); } }

    Control Command()
    {
        var idle = K.Box(Tokens.With(P.Card, 0.92f), 12, P.LineHi); idle.ContentMarginLeft = 14; idle.ContentMarginRight = idle.ContentMarginTop = idle.ContentMarginBottom = 7; var foc = (StyleBoxFlat)idle.Duplicate(); foc.BorderColor = P.Accent; foc.ShadowColor = Tokens.With(P.Accent, 0.22f); foc.ShadowSize = 3;
        var r = K.H(6); r.AddChild(Icons.Rect("search", 17, P.Muted)); r.AddChild(K.Spacer(1)); var e = new Field1("Search pages, people and tickets — start with ? to ask KILO", 15, _q).Bare(); e.CustomMinimumSize = new Vector2(80, 36); e.SizeFlagsHorizontal = SizeFlags.ExpandFill; r.AddChild(e);
        void Ask() => ShellView.I?.Kilo(_q.Trim().TrimStart('?').Trim()); void Find() { if (_q.Trim().StartsWith("?")) Ask(); else ShellView.I?.Find(_q.Trim()); }
        Hit Ghost(string t, string ic, Action act) { var h = new Hit { Hover = K.Box(P.CardSoft, 8), Click = act, CustomMinimumSize = new Vector2(0, 34) }; var b = K.H(7); if (ic != "") b.AddChild(Icons.Rect(ic, 14, P.Text2)); b.AddChild(K.Text(t, 13, P.Text2, 600)); h.AddChild(K.Pad(14, 0, 14, 0, b)); return h.Center(); }
        r.AddChild(Ghost("Ask KILO", "sparkles", Ask)); r.AddChild(Ghost("Web", "", () => Go?.Invoke("https://www.google.com/search?q=" + Uri.EscapeDataString(_q.Trim()))));
        var f = new Hit { Normal = K.Box(P.Accent, 8), Hover = K.Box(P.Accent.Lightened(0.06f), 8), Down = K.Box(P.Accent.Darkened(0.06f), 8), Click = Find, CustomMinimumSize = new Vector2(0, 34) }; var fr = K.H(7); fr.AddChild(K.Text("Find", 13, P.OnAccent, 600)); fr.AddChild(K.Panel(K.Box(Colors.Transparent, 4, P.OnAccent, 1, 5, 0), K.Text("Ctrl K", 10.5f, P.OnAccent)).Center()); f.AddChild(K.Pad(14, 0, 14, 0, fr)); r.AddChild(f.Center());
        var box = K.Panel(idle, r); box.CustomMinimumSize = new Vector2(0, 50); e.TextChanged += t => _q = t; e.TextSubmitted += _ => Find(); e.FocusEntered += () => box.AddThemeStyleboxOverride("panel", foc); e.FocusExited += () => box.AddThemeStyleboxOverride("panel", idle); return box;
    }

    /// <summary>A glass bar of equal cells with hairlines between them; it wraps when the window is narrow.</summary>
    static Control Strip(IReadOnlyList<(Control body, Action act)> cells, float min, float pad, float height)
    {
        var g = new AutoGrid(min, 0, 99, true); int n = 0; foreach (var (body, act) in cells)
        {
            bool first = n == 0, last = ++n == cells.Count; StyleBoxFlat S(Color c) { var s = K.Box(c); s.BorderColor = P.Line; if (!last) s.BorderWidthRight = 1; s.CornerRadiusTopLeft = s.CornerRadiusBottomLeft = first ? 11 : 0; s.CornerRadiusTopRight = s.CornerRadiusBottomRight = last ? 11 : 0; return s; }
            var h = new Hit { Normal = S(Colors.Transparent), Hover = S(Tokens.With(P.CardSoft, 0.9f)), Down = S(P.Bg2), Click = act, CustomMinimumSize = new Vector2(0, height) }; h.AddChild(K.Pad(pad, 0, pad, 0, body)); g.AddChild(h);
        }
        return K.Panel(K.Box(Tokens.With(P.Card, 0.92f), 12, P.Line), g);
    }
    Control Actions()
    {
        var l = new List<(string ic, string t, string to)>(); if (Api.Can("tab:tickets")) l.Add(("ticket", "Raise a ticket", "/tickets?new=ticket")); l.AddRange(new[] { ("calendar", "Book a room", "/bookings"), ("clock", "Request leave", "/leave"), ("pencil", "Write a note", "/notes"), ("file-text", "Start a document", "/documents") });
        return Strip(l.Select(x => { var r = K.H(8); r.AddChild(Icons.Rect(x.ic, 16, P.Text)); r.AddChild(K.Text(x.t, 13.5f, P.Text, 600).Ellipsis()); r.AddChild(Icons.Rect("arrow-right", 14, P.Muted)); return ((Control)r, (Action)(() => Go?.Invoke(x.to))); }).ToList(), 170, 14, 52);
    }
    Control? Numbers(int c, int w)
    {
        var l = new List<(Control, Action)>(); var e = Data("estate");
        void Cell(string label, string big, string unit, string sub, string tone, string to, double count = double.NaN)
        {
            var tc = U.Tone(tone);
            var lbl = K.Text(label, 12, P.Muted, 600);
            var v = K.V(3); v.SizeFlagsVertical = SizeFlags.ShrinkCenter; v.AddChild(lbl); var r = K.H(1); var b = double.IsNaN(count) || _counted ? K.Text(big, 29, tc ?? P.Text, 650) : new CountUp(count, 29, tc ?? P.Text); r.AddChild(b); if (unit != "") { var un = K.Text(unit, 15, P.Muted, 600); un.VerticalAlignment = VerticalAlignment.Bottom; un.SizeFlagsVertical = SizeFlags.ShrinkEnd; r.AddChild(K.Pad(0, 0, 0, 4, un)); un.GetParent<Control>().SizeFlagsVertical = SizeFlags.ShrinkEnd; } v.AddChild(r); v.AddChild(K.Text(sub, 12.5f, P.Muted).Ellipsis());
            l.Add((v, () => Go?.Invoke(to)));
        }
        if (e != null) { var parts = string.Join(" · ", e.Rows("parts").Take(2).Select(p => $"{p.Txt("label")} {p.Num("pct")}%")); Cell("Estate SLA", $"{e.Num("score")}", "%", parts == "" ? "Composite score" : parts, "", "/reliability", e.Dbl("score")); }
        if (Alerts) Cell("Active alerts", $"{c + w}", "", c > 0 ? $"{c} critical · {Fmt.S(w, "warning")}" : w > 0 ? Fmt.S(w, "warning") : "All clear", c > 0 ? "crit" : w > 0 ? "warn" : "", "/alerts", c + w);
        if (e?["services_total"] != null) Cell("Services online", $"{e.Num("services_up")}", "/" + e.Num("services_total"), e.Num("targets_down") > 0 ? Fmt.S(e.Num("targets_down"), "target") + " down" : "All targets reachable", e.Num("services_up") == e.Num("services_total") ? "" : "warn", "/infrastructure", e.Dbl("services_up"));
        if (e?["backup_age_h"] != null) { double a = e.Dbl("backup_age_h"); Cell("Newest SQL backup", a < 1 ? "<1" : $"{Math.Round(a)}", " h ago", a <= 3 ? "On schedule" : "Check the backup job", a <= 3 ? "" : "warn", "/reliability"); }
        return l.Count == 0 ? null : Strip(l, 190, 18, 107);
    }
    Control Views()
    {
        var row = K.H(12); var wrap = new Control { CustomMinimumSize = new Vector2(0, 45), SizeFlagsHorizontal = SizeFlags.ExpandFill, MouseFilter = MouseFilterEnum.Pass }; var line = new ColorRect { Color = P.Line, MouseFilter = MouseFilterEnum.Ignore }; line.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomWide); line.OffsetTop = -1; wrap.AddChild(line);
        var tabs = K.H(0); tabs.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); var all = new List<(string id, string t)> { ("all", "Overview"), ("focus", "My day") }; if (Staff) { all.Add(("ops", "Live operations")); all.Add(("estate", "Estate")); }
        foreach (var (id, t) in all)
        {
            bool on = _view == id; float l = id == "all" ? 0 : 11; var h = new Hit { Click = () => { if (_edit) Stop(); _view = id; Redraw(); }, CustomMinimumSize = new Vector2(0, 45) }; var v = K.V(0); var lab = K.Text(t, 14, on ? P.Text : P.Muted, 600); lab.SizeFlagsVertical = SizeFlags.ExpandFill; v.AddChild(lab); var bar = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(0, 2) }; bar.AddThemeStyleboxOverride("panel", K.Box(on ? P.Text : Colors.Transparent, 2)); v.AddChild(bar); h.AddChild(K.Pad(l, 0, 11, 0, v)); tabs.AddChild(h);
        }
        wrap.AddChild(tabs); row.AddChild(wrap);
        if (_view != "estate") { var pen = new Hit { Normal = K.Box(_edit ? P.Accent : P.Card, 12, _edit ? P.Accent : P.Line), Hover = K.Box(_edit ? P.Accent : P.CardSoft, 12, P.LineHi), Tip = _edit ? "Stop arranging (changes are not saved)" : "Move cards", Click = () => { if (_edit) Stop(); else Start(); } }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect("pencil", 16, _edit ? P.OnAccent : P.Muted)); pen.AddChild(cc); row.AddChild(pen.Fixed(38, 38).Center()); }
        return row;
    }

    // ---------- arranging ----------
    void Start() { _draft = Saved(Slots().Select(s => (s.Id, s.Col)).ToList()); _hiddenOpen = false; _edit = true; Redraw(); }
    void Stop() { _draft = null; _hiddenOpen = false; _edit = false; Redraw(); }
    void Change(HomeLayout l) { _draft = l; Redraw(); }
    async Task SaveMine(JsonNode? layout, string said) { await Api.EditPrefs(p => { if (layout == null) p["home_layout"] = null; else p["home_layout"] = layout; }); Stop(); Overlay.I.Toast(said); }
    Control Toolbar(List<Slot> slots, HomeLayout lay, HomeLayout saved)
    {
        var ids = slots.Select(s => (s.Id, s.Col)).ToList(); var hid = lay.Hidden.Select(id => slots.Find(s => s.Id == id)).Where(s => s is { Show: true }).Select(s => s!).ToList(); var v = K.V(10);
        var hint = K.H(8); hint.AddChild(Icons.Rect("grip", 14, P.Muted)); hint.AddChild(K.Text("Drag a card by its bar, or use the arrows", 13, P.Muted)); var company = HomeLayout.From(Api.Me?["home_layout_default"], ids);
        v.AddChild(U.RowOf(hint.Center(), K.Spacer(24), U.Btn($"Hidden cards ({hid.Count})", () => { _hiddenOpen = !_hiddenOpen; Redraw(); }, "eye", _hiddenOpen ? "primary" : ""), U.Btn("Cancel", Stop), U.Btn("Reset", () => _ = SaveMine(null, Api.Me?["home_layout_default"] is JsonObject ? "Back to the company layout" : "Back to the standard layout")),
            User.IsOn("manager") ? U.Btn("Save for everyone", () => Ask("Save Home layout for everyone?", "People who arranged their own Home keep theirs until they press Reset.", "Save for everyone", async () => { if (await Do("/api/admin/home-layout-default", lay.Json(), "", "PUT", false)) { await SaveMine(null, "Saved as everyone's Home layout"); await Api.LoadMe(); } }, false)) : null,
            U.Primary("Done", () => _ = SaveMine(lay.Same(company) ? null : lay.Json(), "Home layout saved"), "check")));
        v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore });
        v.AddChild(U.RowOf(new Control?[] { K.Text("Start from:", 12.5f, P.Muted, 600).Center() }.Concat(HomeLayout.Presets.Where(p => !p.staff || Staff).Select(p => (Control?)U.Small(p.label, () => { _hiddenOpen = false; Change(HomeLayout.Preset(p.key, ids)); }))).ToArray()));
        if (_hiddenOpen) { if (hid.Count == 0) v.AddChild(K.Text("No hidden cards.", 13, P.Muted)); else { var g = new AutoGrid(210, 6); foreach (var s in hid) { var r = K.H(8); r.AddChild(K.Text(s.Label, 13, P.Text).Ellipsis()); r.AddChild(U.Small("Show", () => Change(lay.Show(s.Id, s.Col)))); g.AddChild(K.Panel(K.Box(P.Card, 8, P.Line, 1, 10, 6), r)); } v.AddChild(g); } }
        var box = K.Box(P.Card, 12, P.Accent, 1, 12, 10); box.ShadowColor = new Color(0, 0, 0, 0.18f); box.ShadowSize = 14; box.ShadowOffset = new Vector2(0, 6); return K.Panel(box, v);
    }
    Control Grid(List<Slot> slots, HomeLayout lay)
    {
        var by = slots.ToDictionary(s => s.Id); VBoxContainer Fill(string reg)
        {
            var v = K.V(20); v.SizeFlagsHorizontal = SizeFlags.ExpandFill; v.SizeFlagsVertical = SizeFlags.ShrinkBegin; v.SetMeta("col", reg); int n = 0;
            foreach (var id in lay.Region(reg)) if (by.TryGetValue(id, out var s) && s.Show) { var card = s.Make(); if (card == null && !_edit) continue; card ??= Card(s.Label, "layers", "", "", b => b.Faint("Nothing to show here right now.")); if (lay.Compact.Contains(id)) card = new Scroll(card) { CustomMinimumSize = new Vector2(0, 240), SizeFlagsVertical = SizeFlags.Fill }; v.AddChild(_edit ? Frame(s, reg, card, lay, by) : card); n++; }
            if (n == 0 && _edit) { var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(K.Text("Drop a card here", 13, P.Muted)); v.AddChild(K.Panel(K.Box(Colors.Transparent, 12, P.LineHi, 1, 12, 34), c)); } return v;
        }
        var all = K.V(20); var top = Fill("top"); if (top.GetChildCount() > 0) all.AddChild(top); var cols = new Columns2(new[] { 2f, 1f }, 20, 700); cols.AddChild(Fill("left")); cols.AddChild(Fill("right")); all.AddChild(cols); return all;
    }
    Control Frame(Slot s, string reg, Control card, HomeLayout lay, Dictionary<string, Slot> by)
    {
        var bar = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore }; bar.AddThemeConstantOverride("h_separation", 4); bar.AddThemeConstantOverride("v_separation", 4); var vis = lay.Region(reg).Where(i => by.TryGetValue(i, out var x) && x.Show).ToList(); int at = vis.IndexOf(s.Id);
        var grip = new Grip(this, s.Id, s.Label) { SizeFlagsHorizontal = SizeFlags.ExpandFill }; grip.Drop = (to, before) => Change(lay.Move(s.Id, to, before)); bar.AddChild(grip);
        void B(string icon, string tip, Action act, bool on = false) { var h = new Hit { Normal = K.Box(on ? P.Accent : P.Card, 10, on ? P.Accent : P.Line), Hover = K.Box(on ? P.Accent : P.CardSoft, 10, P.LineHi), Tip = tip, Click = act }; var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(Icons.Rect(icon, 14, on ? P.OnAccent : P.Muted)); h.AddChild(c); bar.AddChild(h.Fixed(34, 34)); }
        B("arrow-up", "Move up", () => { if (at > 0) Change(lay.Move(s.Id, reg, vis[at - 1])); else if (reg != "top") Change(lay.Move(s.Id, "top", null)); }); B("arrow-down", "Move down", () => { if (at < vis.Count - 1) Change(lay.Move(s.Id, reg, at + 2 < vis.Count ? vis[at + 2] : null)); else if (reg == "top") Change(lay.Move(s.Id, "left", lay.Left.FirstOrDefault())); });
        var side = reg == "left" ? "right" : "left"; B("swap", $"Move to {side} column", () => Change(lay.Move(s.Id, side, lay.Region(side).FirstOrDefault()))); B("maximize", "Full width", () => Change(lay.Wide(s.Id, s.Col)), reg == "top"); B("lucide:minimize2", "Compact", () => Change(lay.Small(s.Id)), lay.Compact.Contains(s.Id)); B("lucide:eye-off", "Hide", () => Change(lay.Hide(s.Id)));
        var cover = new MarginContainer { MouseFilter = MouseFilterEnum.Ignore }; card.Modulate = new Color(1, 1, 1, 0.92f); cover.AddChild(card); cover.AddChild(new Control { MouseFilter = MouseFilterEnum.Stop }); var v = K.V(6); v.AddChild(bar); v.AddChild(cover); var box = K.Panel(K.Box(Tokens.With(P.Bg, 0.35f), 12, P.LineHi, 1, 6, 6), v); box.SetMeta("slot", s.Id); return box;
    }
    /// <summary>The bar of a card while arranging: drag it, a line shows where the card will land.</summary>
    sealed partial class Grip : PanelContainer
    {
        public Action<string, string?>? Drop; readonly HomePage _pg; readonly string _id, _label; bool _on; Control? _ghost; ColorRect? _bar; (string col, string? before)? _to;
        public Grip(HomePage pg, string id, string label) { _pg = pg; _id = id; _label = label; MouseDefaultCursorShape = CursorShape.Drag; CustomMinimumSize = new Vector2(140, 40); var b = K.Box(P.Bg2, 10); b.ContentMarginLeft = b.ContentMarginRight = 10; AddThemeStyleboxOverride("panel", b); var r = K.H(8); r.AddChild(Icons.Rect("grip", 16, P.Text)); r.AddChild(K.Text(label, 13, P.Text, 600).Ellipsis()); AddChild(r); }
        public override void _GuiInput(InputEvent e)
        {
            if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } mb) { if (mb.Pressed) _on = true; else { _on = false; _ghost?.QueueFree(); _bar?.QueueFree(); _ghost = null; _bar = null; if (_to is var (c, b)) { _to = null; Drop?.Invoke(c, b); } } AcceptEvent(); }
            else if (e is InputEventMouseMotion && _on) { Track(GetGlobalMousePosition()); AcceptEvent(); }
        }
        public override void _Process(double d)
        {
            if (!_on || _ghost == null) return; Node? n = _pg; while (n != null && n is not PageHost) n = n.GetParent(); if (n is not PageHost h) return; float y = GetGlobalMousePosition().Y, b = GetViewportRect().Size.Y; if (y < 146) h.ScrollVertical -= (int)((146 - y) / 5) + 1; else if (y > b - 90) h.ScrollVertical += (int)((y - b + 90) / 5) + 1;
        }
        void Track(Vector2 at)
        {
            if (_ghost == null) { var r = K.H(8); r.AddChild(Icons.Rect("grip", 14, P.OnAccent)); r.AddChild(K.Text(_label, 13, P.OnAccent, 600)); _ghost = K.Panel(K.Box(P.Accent, 12, null, 0, 14, 9), r); _ghost.TopLevel = true; _ghost.ZIndex = 50; AddChild(_ghost); _bar = new ColorRect { Color = P.Accent, TopLevel = true, ZIndex = 49, MouseFilter = MouseFilterEnum.Ignore }; AddChild(_bar); }
            _ghost.GlobalPosition = at - new Vector2(_ghost.Size.X / 2, _ghost.Size.Y + 18); Control? best = null; float bd = float.MaxValue;
            foreach (var c in Cols(_pg)) { var q = c.GetGlobalRect(); float dx = Math.Max(0, Math.Max(q.Position.X - at.X, at.X - q.End.X)), dy = Math.Max(0, Math.Max(q.Position.Y - at.Y, at.Y - q.End.Y)), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = c; } }
            if (best == null) return; string? before = null; float yy = best.GetGlobalRect().Position.Y; foreach (var k in best.GetChildren().OfType<Control>().Where(k => k.HasMeta("slot") && k.GetMeta("slot").AsString() != _id)) { var q = k.GetGlobalRect(); if (at.Y < q.GetCenter().Y) { before = k.GetMeta("slot").AsString(); yy = q.Position.Y - 13; break; } yy = q.End.Y + 7; }
            _to = (best.GetMeta("col").AsString(), before); var br = best.GetGlobalRect(); _bar!.GlobalPosition = new Vector2(br.Position.X, yy); _bar.Size = new Vector2(br.Size.X, 6);
        }
        static IEnumerable<Control> Cols(Node n) { foreach (var c in n.GetChildren()) { if (c is Control k && k.HasMeta("col")) yield return k; else foreach (var x in Cols(c)) yield return x; } }
    }
}

/// <summary>A number that runs up to its value the first time it is seen.</summary>
public partial class CountUp : Label
{
    readonly double _to; double _t;
    public CountUp(double to, float size, Color c) { _to = to; Text = "0"; MouseFilter = MouseFilterEnum.Ignore; LabelSettings = new LabelSettings { Font = Fonts.Get(650), FontSize = (int)size, FontColor = c }; if (Look.Effects == "light") _t = 1; }
    public override void _Process(double d) { _t = Math.Min(1, _t + d / 0.7); Text = Math.Round(_to * (1 - Math.Pow(1 - _t, 3))).ToString("0"); if (_t >= 1) SetProcess(false); }
}
