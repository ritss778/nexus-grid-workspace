// All apps (web: components/Launcher.tsx): every page, web app and console this person may open, by category, with search, pins,
// recently opened, live status and a choice of icon. Over the page from the Launcher button, or inside the Apps page.
using Nexus.Shell.Pages;
using Godot;

namespace Nexus.Shell.Shell;

public partial class LauncherSheet : PanelContainer, Overlay.IEsc
{
    static Palette P => Tokens.P; public bool TakesEsc => _q.Text != ""; public Action? Close; public Action<string>? Go;
    sealed record Card(string Id, string Label, string Tip, string Cat, string Icon, Color Hue, string Kind);
    static readonly string[] Order = { "Pinned", "My work", "People & HR", "Operations", "Company", "This PC", "IT", "Admin" };
    static readonly Dictionary<string, string> WCat = new() { ["Office"] = "My work", ["Monitoring"] = "IT", ["Automation"] = "IT", ["Servers & network"] = "IT", ["Devices"] = "IT" };
    static readonly Dictionary<string, string> Groups = new() { ["people"] = "Identity & access", ["devices"] = "Devices & endpoints", ["infra"] = "Servers & storage", ["network"] = "Network", ["content"] = "Office services" };
    static Dictionary<string, bool> _up = new();
    readonly List<Card> _cards = new(); readonly bool _in; readonly List<(Card c, Hit h, Control dot)> _shown = new();
    string _cat = "all"; Field1 _q = null!; VBoxContainer _rail = null!, _main = null!; Scroll _scroll = null!; HBoxContainer _edBox = null!; int _cur, _cols; bool _edit;

    /// <param name="inline">True on the Apps page: part of the page instead of a sheet over it.</param>
    public LauncherSheet(bool inline = false) { _in = inline; AddThemeStyleboxOverride("panel", inline ? K.Box(Tokens.With(P.Card, 0.92f), 28, P.Line) : Overlay.SheetBox(28)); if (inline) CustomMinimumSize = new Vector2(0, 480); ClipContents = true; }

    static string Norm(string id) => (id.StartsWith("ext:") ? id[4..] : id).TrimEnd('/');
    public override void _Ready()
    {
        string sec = "";
        foreach (var x in Nav.Model.List("launcherItems"))
        {
            if (x?["sep"] != null) { sec = x.Txt("sep"); continue; }
            var id = x.Txt("id"); if (id is "" or "/" or "/control" || id.StartsWith("cg:")) continue;
            _cards.Add(new(id, x.Txt("label"), x.Txt("tip"), sec == "" ? "More" : sec, x.Txt("icon", "grid"), Tokens.Hex(x.Txt("c", "#64d2ff,#5e5ce6").Split(',')[0]), id.StartsWith("ext:") ? "Window" : "Page"));
        }
        var have = _cards.Select(c => Norm(c.Id)).ToHashSet();
        foreach (var w in Nav.Model.List("apps")) if (!have.Contains(Norm(w.Txt("url")))) _cards.Add(new("ext:" + w.Txt("url"), w.Txt("title"), w.Txt("desc"), WCat.GetValueOrDefault(w.Txt("cat"), "Web apps · " + w.Txt("cat")), w.Txt("icon"), Tokens.Hex(w.Txt("color", "#64d2ff").Split(',')[0]), "Window"));
        foreach (var c in Nav.Model.List("consoles")) _cards.Add(new("/consoles/" + c.Txt("key"), c.Txt("title"), c.Txt("sub"), "Control centres · " + Groups.GetValueOrDefault(c.Txt("group"), "Other"), c.Txt("icon", "server"), Tokens.Hex(c?["color"]?[0]?.ToString() ?? "#64d2ff"), "Console"));

        foreach (var x in PcList.All) if (x.to is "/pc/settings" or "/pc/displays" or "snip" or "snip-record" or "/pc/printers") _cards.Add(new(x.to, x.label, x.hint, "This PC", "lucide:" + x.icon, Tokens.Hex(x.to.StartsWith("snip") ? "#ff9d5c" : "#8e9bb0"), "Page"));

        var v = K.V(0); AddChild(v); var top = K.H(16);
        var brand = K.H(10); brand.AddChild(Sidebar.Mark(34)); brand.AddChild(K.Text(_in ? "Apps" : "Launcher", 18, P.Muted, 700)); top.AddChild(brand.Center()); _edBox = K.H(0); top.AddChild(_edBox.Center()); EditButton();
        var sr = K.H(10); sr.AddChild(Icons.Rect("lucide:search", 18, P.Text)); _q = new Field1("Search every app, page and control centre…", 17).Bare(); sr.AddChild(_q); var sb = K.Panel(K.Box(P.Bg, 25, P.Line, 1, 18, 0), sr); sb.CustomMinimumSize = new Vector2(0, 50); sb.SizeFlagsHorizontal = SizeFlags.ExpandFill; top.AddChild(sb);
        var x1 = new Hit { Normal = K.Box(P.CardSoft, 22), Hover = K.Box(P.LineHi, 22), Tip = "Close", Click = () => Close?.Invoke() }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect("lucide:x", 18, P.Text)); x1.AddChild(cc); if (_in) x1.Free(); else top.AddChild(x1.Fixed(44, 44).Center());
        v.AddChild(K.Pad(22, 18, 22, 18, top)); v.AddChild(Rule(0, 1));
        var mid = K.H(0); mid.SizeFlagsVertical = SizeFlags.ExpandFill; v.AddChild(mid);
        _rail = K.V(3); mid.AddChild(new Scroll(K.Pad(12, 16, 12, 16, _rail)) { SizeFlagsHorizontal = SizeFlags.Fill, CustomMinimumSize = new Vector2(250, 0) }); mid.AddChild(Rule(1, 0));
        _main = K.V(14); _scroll = new Scroll(K.Pad(24, 18, 24, 28, _main)); mid.AddChild(_scroll);
        if (!_in) { v.AddChild(Rule(0, 1)); var f = K.H(22); f.Alignment = BoxContainer.AlignmentMode.Center; foreach (var t in new[] { "↑ ↓ ← → move", "Enter open", "Alt+P pin", "Esc close" }) f.AddChild(K.Text(t, 12, P.Muted)); v.AddChild(K.Pad(10, 9, 10, 9, f)); }
        _q.TextChanged += _ => Fill(); _q.TextSubmitted += _ => Enter(); _q.GuiInput += Keys;
        _scroll.Resized += () => { if (Cols() != _cols) Fill(); };
        if (!_in) Callable.From(() => _q.GrabFocus()).CallDeferred(); Fill(); _ = Status();
    }
    static ColorRect Rule(float w, float h) => new() { Color = P.Line, CustomMinimumSize = new Vector2(w, h), MouseFilter = MouseFilterEnum.Ignore };
    void EditButton() { foreach (var c in _edBox.GetChildren()) c.QueueFree(); _edBox.AddChild(U.Btn(_edit ? "Done" : "Edit icons", () => { _edit = !_edit; EditButton(); Fill(); }, _edit ? "lucide:check" : "lucide:pencil", _edit ? "sm primary" : "sm")); }
    async Task Status()
    {
        var d = await Api.Get("/ecosystem/overview"); if (d == null || !IsInstanceValid(this)) return;
        _up = d.Rows("apps").Where(a => a["up"] != null).GroupBy(a => Norm(a.Txt("route"))).ToDictionary(g => g.Key, g => g.First().IsOn("up")); foreach (var (c, _, dot) in _shown) Dot(c, dot);
    }
    static void Dot(Card c, Control dot) { dot.Visible = _up.TryGetValue(Norm(c.Id), out var up); if (dot.Visible && dot is PanelContainer p) { p.AddThemeStyleboxOverride("panel", K.Box(up ? P.Ok : P.Crit, 5)); p.TooltipText = up ? "Running" : "Not answering"; } }

    int Cols() => Math.Max(1, (int)((_scroll.Size.X - 48 + 12) / (270 + 12)));
    static List<string> Pins() => Api.Me?["prefs"]?["shell"].List("pins").Select(x => x?.ToString() ?? "").ToList() ?? new();
    static List<string> Recent() => Local.Get("launcher-recent").Split('\n', StringSplitOptions.RemoveEmptyEntries).ToList();
    IEnumerable<Card> Match() { var w = _q.Text.Trim().ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries); return _cards.Where(c => w.All(t => $"{c.Label} {c.Tip} {c.Cat} {c.Kind}".ToLowerInvariant().Contains(t))); }
    void Fill()
    {
        foreach (var c in _rail.GetChildren()) { _rail.RemoveChild(c); c.QueueFree(); } foreach (var c in _main.GetChildren()) { _main.RemoveChild(c); c.QueueFree(); } _shown.Clear();
        var by = _cards.GroupBy(c => c.Id).ToDictionary(g => g.Key, g => g.First()); List<Card> Pick(IEnumerable<string> ids) => ids.Where(by.ContainsKey).Select(i => by[i]).ToList();
        var cats = _cards.GroupBy(c => c.Cat).Where(g => g.Key != "Pinned").OrderBy(g => { int i = Array.IndexOf(Order, g.Key); return i < 0 ? 50 : i; }).ThenBy(g => g.Key, StringComparer.Ordinal).ToList();
        var pins = Pins(); var pinned = Pick(pins.Concat(_cards.Where(c => c.Cat == "Pinned" && !pins.Contains(c.Id)).Select(c => c.Id))); var rec = Pick(Recent()); var q = _q.Text.Trim();
        void Tab(string id, string label, int n) { bool on = _cat == id && q == ""; var h = new Hit { Normal = on ? K.Box(Tokens.With(P.Accent, 0.14f), 16) : K.Empty(), Hover = K.Box(Tokens.With(on ? P.Accent : P.Text, on ? 0.18f : 0.05f), 16) }; var r = K.H(8); r.AddChild(K.Text(label, 14, on ? P.Accent : P.Text, on ? 600 : 400).Ellipsis()); r.AddChild(K.Text(n.ToString(), 12, on ? P.Accent : P.Text, on ? 600 : 400)); h.AddChild(K.Pad(14, 0, 14, 0, r)); h.CustomMinimumSize = new Vector2(0, 40); h.Click = () => { _q.Text = ""; _cat = id; _cur = 0; Fill(); _scroll.ScrollVertical = 0; }; _rail.AddChild(h); }
        Tab("all", "Everything", _cards.Count); Tab("pins", "Pinned", pinned.Count); Tab("recent", "Recent", rec.Count); _rail.AddChild(K.Pad(12, 14, 12, 8, K.Text("CATEGORIES", 11, Tokens.With(P.Text, 0.5f), 700))); foreach (var g in cats) Tab(g.Key, g.Key.Replace("Control centres · ", ""), g.Count());
        _cols = Cols();
        void Sec(string title, List<Card> l)
        {
            if (l.Count == 0) return; var h = K.H(8); h.AddChild(K.Text(title.ToUpperInvariant(), 13, P.Muted, 700)); h.AddChild(K.Text(l.Count.ToString(), 11, P.Muted, 700).Center()); _main.AddChild(h);
            var g = new GridContainer { Columns = _cols, MouseFilter = MouseFilterEnum.Ignore }; g.AddThemeConstantOverride("h_separation", 12); g.AddThemeConstantOverride("v_separation", 12); foreach (var c in l) g.AddChild(Tile(c, pins.Contains(c.Id))); for (int i = l.Count; i < _cols; i++) g.AddChild(K.Spacer(0, 0, true)); _main.AddChild(g);
        }
        if (q != "") Sec("Results", Match().ToList()); else if (_cat == "pins") Sec("Pinned", pinned); else if (_cat == "recent") Sec("Recently opened", rec); else if (_cat != "all") Sec(_cat, _cards.Where(c => c.Cat == _cat).ToList());
        else { Sec("Pinned", pinned); Sec("Recently opened", rec.Where(c => !pinned.Contains(c)).Take(6).ToList()); foreach (var g in cats) Sec(g.Key, g.ToList()); }
        if (_shown.Count == 0) { var none = K.Text("Nothing matches. Try another word — or press Esc.", 16, P.Muted); none.HorizontalAlignment = HorizontalAlignment.Center; none.CustomMinimumSize = new Vector2(0, 140); none.VerticalAlignment = VerticalAlignment.Center; _main.AddChild(none); }
        _cur = Math.Clamp(_cur, 0, Math.Max(0, _shown.Count - 1)); Mark();
    }
    Control Tile(Card c, bool pin)
    {
        int n = _shown.Count; var h = new Hit { Normal = K.Box(P.CardSoft, 24, P.Line), Hover = Glow(c.Hue), Tip = c.Tip }; var r = K.H(14); var ic = AppTile.Make(c.Icon, c.Hue, 54, c.Id); ic.SizeFlagsVertical = SizeFlags.ShrinkBegin; r.AddChild(ic);
        var v = K.V(3); v.SizeFlagsHorizontal = SizeFlags.ExpandFill; var nm = K.H(8); var name = K.Text(c.Label, 15.5f, P.Text, 700); name.ClipText = false; nm.AddChild(name.Ellipsis()); var dot = K.Panel(K.Box(P.Ok, 5), K.Spacer(9, 9)); dot.SizeFlagsVertical = SizeFlags.ShrinkCenter; dot.MouseFilter = MouseFilterEnum.Pass; Dot(c, dot); nm.AddChild(dot); v.AddChild(nm);
        var t = K.Text(c.Tip != "" ? c.Tip : c.Cat, 12.5f, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; t.MaxLinesVisible = 2; t.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; t.CustomMinimumSize = new Vector2(120, 35); t.VerticalAlignment = VerticalAlignment.Top; v.AddChild(t);
        var m = K.H(0); m.AddChild(K.Panel(K.Box(Tokens.With(P.Text, 0.08f), 9, null, 0, 9, 2), K.Text(c.Kind.ToUpperInvariant(), 10.5f, P.Text2))); m.AddChild(K.Spacer(0, 0, true));
        var star = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.08f), 8), Tip = pin ? $"Unpin {c.Label}" : $"Pin {c.Label} to the top", Click = () => TogglePin(c.Id) }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect(pin ? "star-filled" : "lucide:star", 13, pin ? P.Warn : Tokens.With(P.Text, 0.35f))); star.AddChild(cc); m.AddChild(star.Fixed(21, 19)); v.AddChild(m);
        r.AddChild(v); h.AddChild(K.Pad(16, 15, 16, 13, r)); h.CustomMinimumSize = new Vector2(0, 116); h.SizeFlagsHorizontal = SizeFlags.ExpandFill; h.Click = () => Open(c); h.MouseEntered += () => { _cur = n; Mark(false); }; _shown.Add((c, h, dot)); return h;
    }
    static StyleBox Glow(Color c, bool ring = false) { var b = K.Box(P.CardSoft, 24, ring ? c : Tokens.Mix(P.LineHi, c, 0.5f), ring ? 2 : 1); b.ShadowColor = Tokens.With(c, 0.22f); b.ShadowSize = 18; b.ShadowOffset = new Vector2(0, 8); return b; }
    void Mark(bool show = true)
    {
        for (int i = 0; i < _shown.Count; i++) { var (c, h, _) = _shown[i]; h.Normal = i == _cur ? Glow(c.Hue, true) : K.Box(P.CardSoft, 24, P.Line); h.Restyle(); }
        if (show && _shown.Count > 0) { var c = _shown[_cur].h; Callable.From(() => { if (IsInstanceValid(c) && IsInstanceValid(_scroll) && _scroll.IsAncestorOf(c)) _scroll.EnsureControlVisible(c); }).CallDeferred(); }
    }
    void Keys(InputEvent e)
    {
        if (e is not InputEventKey { Pressed: true } k) return; bool typing = _q.Text != "";
        int d = k.Keycode switch { Key.Down => _cols, Key.Up => -_cols, Key.Right when !typing => 1, Key.Left when !typing => -1, _ => 0 };
        if (d != 0) { _cur = Math.Clamp(_cur + d, 0, Math.Max(0, _shown.Count - 1)); Mark(); _q.AcceptEvent(); }
        else if (k.Keycode == Key.P && k.AltPressed && _shown.Count > 0) { TogglePin(_shown[_cur].c.Id); _q.AcceptEvent(); }
        else if (k.Keycode == Key.Escape && typing) { _q.Text = ""; Fill(); _q.AcceptEvent(); }
    }
    void Enter() { if (_shown.Count > 0) Open(_shown[Math.Clamp(_cur, 0, _shown.Count - 1)].c); }
    void TogglePin(string id)
    {
        var pins = Pins(); if (!pins.Remove(id)) pins.Add(id);
        _ = Api.EditPrefs(prefs => { if (prefs["shell"] is not JsonObject sh) prefs["shell"] = sh = new JsonObject(); sh["pins"] = new JsonArray(pins.Select(p => (JsonNode)p).ToArray()); }); Fill();
    }
    void Open(Card c)
    {
        if (_edit) { IconPicker.Open(c.Id, c.Label, c.Icon, c.Hue, Fill); return; }
        Local.Set("launcher-recent", string.Join('\n', Recent().Where(x => x != c.Id).Prepend(c.Id).Take(12))); Close?.Invoke(); Go?.Invoke(c.Id.StartsWith("ext:") ? c.Id[4..] : c.Id);
    }
}
