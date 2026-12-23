// Files: the file manager of the NEXUS Shell (web: Explorer.tsx). Tabs, two panes, archives that open like folders, a preview, a shelf,
// colour tags, undo and quick look. It shows only this person's folders and data drives (Data/Places.cs); the Windows drive never appears.
// Layout and many features follow rustyfiles (MIT, © 2026 Özer Güzel); the engine under it is a fork of rustyfiles' own crates.
using System.IO;
using System.Text.Json.Nodes;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Godot;
using Environment = System.Environment;

namespace Nexus.Shell.Pages;

/// <summary>A button that also takes a right click, a middle click and dropped files.</summary>
public partial class DropHit : Hit
{
    public Action<Vector2>? Right; public Action? Middle; public Action<List<string>, bool>? Drop; bool _over;
    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right } r && Right != null) { AcceptEvent(); Right(GetGlobalRect().Position + r.Position); return; }
        if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Middle } && Middle != null) { AcceptEvent(); Middle(); return; }
        base._GuiInput(e);
    }
    public override bool _CanDropData(Vector2 at, Variant d) { bool ok = Drop != null && FileView.Files(d).Count > 0; if (ok != _over) { _over = ok; QueueRedraw(); } return ok; }
    public override void _DropData(Vector2 at, Variant d) { _over = false; QueueRedraw(); Drop?.Invoke(FileView.Files(d), Input.IsKeyPressed(Key.Ctrl)); }
    public override void _Notification(int what) { if (_over && (what == NotificationDragEnd || what == NotificationMouseExit)) { _over = false; QueueRedraw(); } }
    public override void _Draw() { base._Draw(); if (_over) DrawStyleBox(K.Box(Tokens.With(Tokens.P.Accent, 0.22f), 6, Tokens.P.Accent), new Rect2(Vector2.Zero, Size)); }
}

[Route("/explorer")]
public partial class ExplorerPage : Page
{
    public override bool Fills => true;

    // Where a pane is: a folder path, or home | bin | recent | tag:<colour> | arc:<archive>|<folder inside>
    sealed class Pane
    {
        public string Loc = "home", Mode = "details", Group = "none", Sort = "name", Query = "", Pick = ""; public bool Desc; public List<string> Back = new(), Fwd = new();
        public FileView? V; public Control? Home; public VBoxContainer? Box; public HBoxContainer? Crumbs; public FileSystemWatcher? Watch; public int Turn; public System.Threading.CancellationTokenSource? Find; public bool Locked;
    }
    sealed class Tab { public List<Pane> P = new() { new() }; public int At; public bool Pinned; public string Name = ""; public Pane Cur => P[Math.Min(At, P.Count - 1)]; }

    // the tabs stay open while other pages are shown, and come back at the next sign-in
    static List<Tab> Tabs = new(); static int _at; static readonly List<string> Closed = new(); static readonly List<string> Shelf = new(); static bool _preview, _shelf, _hidden; static bool _read;
    static readonly Dictionary<string, string> Keys_ = new(StringComparer.OrdinalIgnoreCase);         // archive passwords typed in this session, never written down
    Tab T => Tabs[_at]; Pane Cur => T.Cur;
    HBoxContainer _tabs = null!, _bar = null!, _status = null!, _body = null!, _panes = null!; Control _side = null!; PanelContainer? _right; double _wait = -1, _again = -1, _tick; Pane? _stale; int _jobs; string _rightFor = "";

    static JsonNode? Read(string key) { try { return JsonNode.Parse(Local.Get(key, "null")); } catch { return null; } }
    static List<string> ListOf(string key) => (Read(key) as JsonArray)?.Select(x => x?.ToString() ?? "").Where(x => x != "").ToList() ?? new();
    static void SaveList(string key, IEnumerable<string> l) => Local.Set(key, new JsonArray(l.Select(x => (JsonNode)x!).ToArray()).ToJsonString());
    static void Restore()
    {
        if (_read) return; _read = true; var s = Read("files.session"); _preview = s.IsOn("preview"); _hidden = s.IsOn("hidden");
        foreach (var t in s.Rows("tabs")) { var tab = new Tab { P = t.Rows("panes").Take(2).Select(p => new Pane { Loc = p.Txt("loc", "home"), Mode = p.Txt("mode", "details"), Group = p.Txt("group", "none"), Sort = p.Txt("sort", "name"), Desc = p.IsOn("desc") }).ToList(), Pinned = t.IsOn("pinned"), Name = t.Txt("name") }; if (tab.P.Count > 0) Tabs.Add(tab); }
        if (Tabs.Count == 0) Tabs.Add(new Tab()); _at = Math.Clamp(s.Num("at"), 0, Tabs.Count - 1); Shelf.AddRange(ListOf("files.shelf"));
    }
    static void Save() => Local.Set("files.session", new JsonObject { ["at"] = _at, ["preview"] = _preview, ["hidden"] = _hidden, ["tabs"] = new JsonArray(Tabs.Select(t => (JsonNode)new JsonObject { ["name"] = t.Name, ["pinned"] = t.Pinned, ["panes"] = new JsonArray(t.P.Select(p => (JsonNode)new JsonObject { ["loc"] = p.Loc, ["mode"] = p.Mode, ["group"] = p.Group, ["sort"] = p.Sort, ["desc"] = p.Desc }).ToArray()) }).ToArray()) }.ToJsonString());

    public override void Build()
    {
        Restore(); var v = K.V(0); v.SizeFlagsVertical = SizeFlags.ExpandFill; _tabs = K.H(3); _bar = K.H(4); _status = K.H(12); _body = K.H(0); _body.SizeFlagsVertical = SizeFlags.ExpandFill;
        Control Strip(Control c, float h, Color bg, bool under) { var b = new StyleBoxFlat { BgColor = bg, BorderColor = P.Line }; if (under) b.BorderWidthBottom = 1; else b.BorderWidthTop = 1; b.ContentMarginLeft = b.ContentMarginRight = 8; if (h == 38 && c == _tabs) { b.CornerRadiusTopLeft = b.CornerRadiusTopRight = 11; b.ContentMarginTop = 7; } var p = K.Panel(b, c); p.CustomMinimumSize = new(0, h); p.ClipContents = true; return p; }
        v.AddChild(Strip(_tabs, 38, Tokens.With(P.Text, 0.04f), true)); v.AddChild(Strip(_bar, 38, Colors.Transparent, true));
        var sideBox = new StyleBoxFlat { BgColor = Tokens.With(P.Text, 0.02f), BorderColor = P.Line, BorderWidthRight = 1 }; var sc = K.V(1); _side = sc; var sideP = K.Panel(sideBox, new Scroll(K.Pad(8, 8, 8, 12, sc))); sideP.CustomMinimumSize = new(210, 0); _body.AddChild(sideP);
        _panes = K.H(0); _panes.SizeFlagsHorizontal = _panes.SizeFlagsVertical = SizeFlags.ExpandFill; _body.AddChild(_panes); v.AddChild(_body); v.AddChild(Strip(_status, 28, Tokens.With(P.Text, 0.03f), false));
        var root = K.Panel(Parts.GlassBox(12), v); root.SizeFlagsHorizontal = root.SizeFlagsVertical = SizeFlags.ExpandFill; AddChild(root);
        Places.Changed += Relist; SpaceKnown += Spaced; GetWindow().FilesDropped += FromOutside; var q = Path.Contains('?') ? Path[(Path.IndexOf('?') + 1)..] : "";
        foreach (var kv in q.Split('&')) if (kv.StartsWith("path=")) { var to = Uri.UnescapeDataString(kv[5..]); if (Places.Allowed(to)) Cur.Loc = to; }
#if WINDOWS
        All();
#else
        if (Env.Preview && Env.Args.TryGetValue("at", out var at)) { if (at == "test") { All(); _ = SelfTest(); } else Preview(at); } else All();
#endif
        _ = Places.Refresh();
    }
    public override void _ExitTree() { Places.Changed -= Relist; SpaceKnown -= Spaced; GetWindow().FilesDropped -= FromOutside; foreach (var t in Tabs) foreach (var p in t.P) { p.Find?.Cancel(); p.Watch?.Dispose(); p.Watch = null; p.V = null; p.Home = p.Box = null; p.Crumbs = null; } Save(); FileCore.ClearPeeks(); }
    void Spaced() { if (!IsInsideTree()) return; Side(); Status(); foreach (var p in T.P) if (p.Loc == "home" && p.Query == "") _ = Load(p); }
    void Relist() { if (!IsInsideTree()) return; Side(); foreach (var p in T.P) if (p.Loc == "home") _ = Load(p); else if (p.V?.NoteBad == true) _ = Load(p); }
    static void Clear(Node n) { foreach (var c in n.GetChildren()) { n.RemoveChild(c); c.QueueFree(); } }
    void All() { TabsBar(); Bar(); Side(); PanesUp(); RightUp(true); Status(); Save(); }

    // ── places ──
    static bool IsDir(string loc) => loc != "" && loc is not ("home" or "bin" or "recent") && !loc.StartsWith("tag:") && !loc.StartsWith("arc:");
    static (string arc, string inner) Arc(string loc) { var s = loc[4..]; int i = s.LastIndexOf('|'); return (s[..i], s[(i + 1)..]); }
    static string ArcLoc(string arc, string inner = "") => $"arc:{arc}|{inner.Trim('/')}";
    static bool CanWrite(string loc) => IsDir(loc) ? Places.Of(loc) is { ReadOnly: false } : loc.StartsWith("arc:") && Editable(Arc(loc).arc);
    static bool Editable(string arc) => FileCore.Ready && Places.Of(arc) is { ReadOnly: false } && new[] { ".zip", ".7z", ".tar" }.Any(e => arc.EndsWith(e, StringComparison.OrdinalIgnoreCase));
    static readonly (string id, string label, string hex)[] TagColours = { ("red", "Red", "#ff5c5c"), ("orange", "Orange", "#ff9f43"), ("yellow", "Yellow", "#feca57"), ("green", "Green", "#3dd68c"), ("blue", "Blue", "#54a0ff"), ("purple", "Purple", "#a27bff"), ("grey", "Grey", "#8e96a4") };
    static string NameOf(string loc)
    {
        if (loc == "home") return "Home"; if (loc == "bin") return "Recycle bin"; if (loc == "recent") return "Recent"; if (loc.StartsWith("tag:")) return TagColours.FirstOrDefault(t => t.id == loc[4..]).label is { Length: > 0 } l ? l + " tag" : "Tags";
        if (loc.StartsWith("arc:")) { var (a, i) = Arc(loc); return i == "" ? System.IO.Path.GetFileName(a) : i.Split('/')[^1]; }
        var pl = Places.Of(loc); return pl != null && Same(pl.Path, loc) ? pl.Name : System.IO.Path.GetFileName(loc.TrimEnd('\\', '/')) is { Length: > 0 } n ? n : loc;
    }
    static string When(DateTime t) => t.Date == DateTime.Today ? $"Today {t:HH:mm}" : t.Date == DateTime.Today.AddDays(-1) ? $"Yesterday {t:HH:mm}" : t.Year == DateTime.Today.Year ? $"{t:d MMM, HH:mm}" : $"{t:d MMM yyyy}";
    static bool Same(string a, string b) => string.Equals(a.TrimEnd('\\', '/'), b.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);
    static string IconOf(string loc) => loc switch { "home" => "lucide:house", "bin" => "lucide:trash", "recent" => "lucide:history", _ when loc.StartsWith("tag:") => "lucide:tag", _ when loc.StartsWith("arc:") => "lucide:archive", _ => Places.Of(loc) is { } p && Same(p.Path, loc) ? p.Icon : "lucide:folder" };
    static string? Up(string loc)
    {
        if (loc.StartsWith("arc:")) { var (a, i) = Arc(loc); return i == "" ? System.IO.Path.GetDirectoryName(a) : ArcLoc(a, i.Contains('/') ? i[..i.LastIndexOf('/')] : ""); }
        if (!IsDir(loc)) return loc == "home" ? null : "home"; return Places.IsRoot(loc) ? "home" : System.IO.Path.GetDirectoryName(loc.TrimEnd('\\', '/'));
    }

    void To(Pane p, string loc, string pick = "", bool history = true)
    {
        if (IsDir(loc) && !Places.Allowed(loc)) { Overlay.I.Toast("This folder is not one of your places.", true); return; }
        p.Find?.Cancel(); p.Query = ""; if (history && p.Loc != loc) { p.Back.Add(p.Loc); if (p.Back.Count > 60) p.Back.RemoveAt(0); p.Fwd.Clear(); } p.Loc = loc; p.Pick = pick; if (IsDir(loc)) Recent(loc);
        PaneUp(p); TabsBar(); Bar(); Side(); Status(); Save();
    }
    void Step(Pane p, bool back) { var (a, b) = back ? (p.Back, p.Fwd) : (p.Fwd, p.Back); if (a.Count == 0) return; var l = a[^1]; a.RemoveAt(a.Count - 1); b.Add(p.Loc); var from = p.Loc; To(p, l, back ? from : "", false); }
    void GoUp(Pane p) { var u = Up(p.Loc); if (u != null) To(p, u, p.Loc.StartsWith("arc:") && Arc(p.Loc).inner == "" ? Arc(p.Loc).arc : p.Loc); }
    static void Recent(string path) { var l = ListOf("files.recent"); l.RemoveAll(x => Same(x, path)); l.Insert(0, path); SaveList("files.recent", l.Take(24)); }
    void Open(Pane p, FItem f)
    {
        if (p.Loc == "bin") { Props(f); return; } if (f.Path.StartsWith("arc:")) { var (a, i) = Arc(f.Path); if (f.Dir) To(p, f.Path); else _ = OpenInside(a, i); return; }
        if (f.Dir) { To(p, f.Path); return; } if (FileCore.Ready && FileCore.IsArchive(f.Name)) { To(p, ArcLoc(f.Path)); return; }
        Recent(f.Path); var e = Programs.OpenFile(f.Path); if (e != "") Overlay.I.Toast(e, true); else if (Env.Preview && !Env.Windows) Look();
    }

    // ── loading ──
    static readonly Dictionary<string, (DateTime at, JsonNode d)> ArcCache = new();
    async Task<List<FItem>> InArchive(string arc, string inner)
    {
        var at = File.GetLastWriteTimeUtc(arc); if (!ArcCache.TryGetValue(arc, out var c) || c.at != at) { var d = await Unlocked(arc, pw => FileCore.ArcList(arc, pw)); if (ArcCache.Count > 8) ArcCache.Clear(); ArcCache[arc] = c = (at, d); }
        var pre = inner == "" ? "" : inner + "/"; var l = new Dictionary<string, FItem>();
        foreach (var e in c.d.Rows("entries"))
        {
            var p = e.Txt("path").Replace('\\', '/').Trim('/'); if (!p.StartsWith(pre) || p.Length == pre.Length) continue; var rest = p[pre.Length..]; int s = rest.IndexOf('/'); var name = s < 0 ? rest : rest[..s]; bool dir = s >= 0 || e.IsOn("dir");
            if (l.TryGetValue(name, out var had) && (had.Size >= 0 || s >= 0)) continue; var mod = e.Dbl("modified") > 0 ? DateTimeOffset.FromUnixTimeMilliseconds((long)e.Dbl("modified")).LocalDateTime : at.ToLocalTime(); l[name] = new(ArcLoc(arc, pre + name), name, dir, dir ? -1 : (long)e.Dbl("size"), mod, false);
        }
        return l.Values.ToList();
    }
    static FItem? ItemAt(string p) { try { if (Directory.Exists(p)) return new(p, System.IO.Path.GetFileName(p.TrimEnd('\\', '/')) is { Length: > 0 } n ? n : p, true, -1, Directory.GetLastWriteTime(p), false, System.IO.Path.GetDirectoryName(p) ?? ""); var i = new FileInfo(p); return i.Exists ? new(p, i.Name, false, i.Length, i.LastWriteTime, false, i.DirectoryName ?? "") : null; } catch { return null; } }
    async Task Load(Pane p, bool top = true)
    {
        if (p.V == null) return; int n = ++p.Turn; var v = p.V; p.Locked = false; if (p.Loc == "home") { Home(p); return; } v.NoteBad = false; v.Bin = p.Loc == "bin"; if (top) { v.Items.Clear(); v.Note = "Opening…"; v.NoteIcon = "lucide:folder-open"; v.Lay(); v.QueueRedraw(); }
        List<FItem> l; try
        {
            l = p.Loc switch
            {
                "bin" => await FileOps.Bin(), "recent" => await Task.Run(() => ListOf("files.recent").Where(Places.Allowed).Select(ItemAt).OfType<FItem>().ToList()),
                _ when p.Loc.StartsWith("tag:") => await Task.Run(() => TagsNow().Where(t => p.Loc == "tag:" || t.Value == p.Loc[4..]).Select(t => t.Key).Where(Places.Allowed).Select(ItemAt).OfType<FItem>().ToList()),
                _ when p.Loc.StartsWith("arc:") => await InArchive(Arc(p.Loc).arc, Arc(p.Loc).inner), _ => await FileOps.List(p.Loc, _hidden),
            };
            v.Note = p.Loc switch { "bin" => "The recycle bin is empty", "recent" => "Files you open show up here", _ when p.Loc.StartsWith("tag:") => "Nothing has this tag", _ => "This folder is empty" }; v.NoteIcon = p.Loc == "bin" ? "lucide:trash" : "lucide:folder-open";
        }
        catch (OperationCanceledException) { l = new(); v.Note = "This archive needs its password"; v.NoteIcon = "lucide:lock"; p.Locked = true; }
        catch (Exception e) { l = new(); v.NoteBad = true; v.NoteIcon = "lucide:circle-alert"; v.Note = e is UnauthorizedAccessException ? "You don't have access to this folder." : e is DirectoryNotFoundException ? "This folder is not there any more, or the network is away." : e.Message; }
        if (n != p.Turn || !IsInstanceValid(v)) return; v.Show(l, top); if (p.Pick != "") { v.Pick(p.Pick); p.Pick = ""; } if (p == Cur) { Status(); RightUp(); } Watch(p);
    }
    void Watch(Pane p)
    {
        p.Watch?.Dispose(); p.Watch = null; if (!IsDir(p.Loc)) return;
        try { var w = new FileSystemWatcher(p.Loc) { NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.Size | NotifyFilters.LastWrite }; void Hit() => Callable.From(() => { if (IsInstanceValid(this)) { _stale = _stale == null || _stale == p ? p : null; _again = 0.35; } }).CallDeferred(); w.Changed += (_, _) => Hit(); w.Created += (_, _) => Hit(); w.Deleted += (_, _) => Hit(); w.Renamed += (_, _) => Hit(); w.EnableRaisingEvents = true; p.Watch = w; } catch { }
    }
    void Refresh() { foreach (var p in T.P) _ = Load(p, false); }
    async Task Find(Pane p, string q)
    {
        p.Find?.Cancel(); p.Query = q.Trim(); if (p.V == null) return; if (p.Query == "") { await Load(p); return; } var cts = p.Find = new(); int n = ++p.Turn; var v = p.V; var found = new System.Collections.Concurrent.ConcurrentQueue<FItem>(); v.Note = "Searching…"; v.NoteBad = false; v.NoteIcon = "lucide:search"; v.Show(new(), true);
        if (!IsDir(p.Loc)) { var here = p.Loc == "home" ? new List<FItem>() : p.Loc.StartsWith("arc:") ? await InArchive(Arc(p.Loc).arc, Arc(p.Loc).inner) : v.Items; if (p.Loc != "home") { var w = p.Query.Split(' '); v.Note = "Nothing found"; v.Show(here.Where(f => w.All(x => f.Name.Contains(x, StringComparison.OrdinalIgnoreCase))).ToList(), true); Status(); return; } }
        var roots = IsDir(p.Loc) ? new List<string> { p.Loc } : Places.All().Select(x => x.Path).ToList(); var run = Task.WhenAll(roots.Select(r => FileOps.Search(r, p.Query, found.Enqueue, cts.Token))); var l = new List<FItem>();
        while (true) { bool end = run.IsCompleted; bool got = false; while (found.TryDequeue(out var f)) { if (!l.Any(x => x.Path == f.Path)) l.Add(f); got = true; } if (n != p.Turn || !IsInstanceValid(v)) return; if (end) v.Note = "Nothing found"; if (got || end) { v.Show(l.ToList(), false); Status(); } if (end) break; await ToSignal(GetTree().CreateTimer(0.15), "timeout"); }
    }

    public override void _Process(double d)
    {
        if (_wait >= 0 && (_wait -= d) < 0) { _wait = -1; RightUp(); }
        if (_again >= 0 && (_again -= d) < 0) { _again = -1; var p = _stale; _stale = null; if (p == null) Refresh(); else if (T.P.Contains(p) && p.Query == "") _ = Load(p, false); }
        if ((_tick += d) > 0.2) { _tick = 0; int n = FileOps.Jobs.Count(j => !j.Finished); if (n > 0 || _jobs > 0) { _jobs = n; Status(); } }
    }
    public override void _UnhandledKeyInput(InputEvent e) { if (e is InputEventKey { Pressed: true } k && !Overlay.I.Any && Press(Cur, k)) GetViewport().SetInputAsHandled(); }
    void FromOutside(string[] files) { if (CanWrite(Cur.Loc)) _ = Put(Cur, files.ToList(), Cur.Loc, true); }

    // ── the frame: tabs, bar, panes ──
    Hit Ib(string icon, string tip, Action act, bool on = false, bool enabled = true, int size = 26)
    {
        var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, P.Dark ? 0.2f : 0.14f) : Colors.Transparent, 6), Hover = K.Box(Tokens.With(P.Text, enabled ? 0.08f : 0), 6), Tip = tip, CustomMinimumSize = new(size, size), SizeFlagsVertical = SizeFlags.ShrinkCenter };
        var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(Icons.Rect(icon, size > 22 ? 15 : 12, on ? P.AccentInk : enabled ? P.Text2 : Tokens.With(P.Muted, 0.45f))); h.AddChild(c); if (enabled) h.Click = act; else h.MouseDefaultCursorShape = CursorShape.Arrow; return h;
    }
    static Control Bar1() => new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 18), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore };

    void TabsBar()
    {
        Clear(_tabs); float room = Math.Max(400, Size.X > 0 ? Size.X : 960) - 60, w = Math.Clamp(room / Math.Max(1, Tabs.Count) - 3, 60, 190);
        for (int i = 0; i < Tabs.Count; i++)
        {
            int n = i; var t = Tabs[i]; bool on = i == _at; var b = K.Box(on ? P.Card : Colors.Transparent, 0); b.CornerRadiusTopLeft = b.CornerRadiusTopRight = 8; if (on) { b.BorderColor = P.Accent; b.BorderWidthTop = 2; } var hb = K.Box(on ? P.Card : Tokens.With(P.Text, 0.05f), 0); hb.CornerRadiusTopLeft = hb.CornerRadiusTopRight = 8; if (on) { hb.BorderColor = P.Accent; hb.BorderWidthTop = 2; }
            var h = new DropHit { Normal = b, Hover = hb, Click = () => { _at = n; All(); }, Middle = () => CloseTab(n), Right = p => TabMenu(n, p), Drop = (f, c) => { if (CanWrite(Tabs[n].Cur.Loc)) _ = Put(Tabs[n].Cur, f, Tabs[n].Cur.Loc, c); }, CustomMinimumSize = new(t.Pinned && t.Name == "" ? 40 : w, 31), FocusMode = FocusModeEnum.None };
            var r = K.H(7); r.AddChild(Icons.Rect(t.Pinned ? "lucide:pin" : IconOf(t.Cur.Loc), 13, on ? P.AccentInk : P.Muted)); if (!t.Pinned || t.Name != "") { r.AddChild(K.Text(t.Name != "" ? t.Name : NameOf(t.Cur.Loc), 12.5f, on ? P.Text : P.Muted, on ? 600 : 500).Ellipsis()); if (Tabs.Count > 1 && !t.Pinned) r.AddChild(Ib("lucide:x", "Close tab (Ctrl+W)", () => CloseTab(n), size: 18)); }
            h.AddChild(K.Pad(10, 0, 6, 0, r)); _tabs.AddChild(h);
        }
        _tabs.AddChild(Ib("lucide:plus", "New tab (Ctrl+T)", () => NewTab("home")));
    }
    void NewTab(string loc) { var m = Cur.Mode; _at = Math.Min(_at + 1, Tabs.Count); Tabs.Insert(_at, new Tab { P = new() { new Pane { Loc = loc, Mode = m } } }); All(); }
    void CloseTab(int i) { if (Tabs[i].Pinned) return; Closed.Add(Tabs[i].Cur.Loc); foreach (var p in Tabs[i].P) { p.Watch?.Dispose(); p.Find?.Cancel(); } Tabs.RemoveAt(i); if (Tabs.Count == 0) Tabs.Add(new Tab()); if (_at >= i && _at > 0) _at--; _at = Math.Clamp(_at, 0, Tabs.Count - 1); All(); }
    void Reopen() { if (Closed.Count == 0) return; var l = Closed[^1]; Closed.RemoveAt(Closed.Count - 1); NewTab(l); }
    void TabMenu(int i, Vector2 at)
    {
        var t = Tabs[i]; Overlay.I.Menu("tab", _tabs, new (string, string, Action?, bool)[] { ("lucide:copy", "Duplicate", () => { _at = i; NewTab(t.Cur.Loc); }, false), ("lucide:pin", t.Pinned ? "Unpin" : "Pin", () => { t.Pinned = !t.Pinned; TabsBar(); Save(); }, false),
            ("lucide:pencil", "Name this tab…", () => Form.Open("Name this tab", new[] { F.Text("n", "Name", t.Name, NameOf(t.Cur.Loc)) }, "Save", v => { t.Name = v.Txt("n").Trim(); TabsBar(); Save(); return Task.FromResult(""); }, 380), false), ("lucide:arrow-left", "Move left", i > 0 ? () => { (Tabs[i - 1], Tabs[i]) = (Tabs[i], Tabs[i - 1]); if (_at == i) _at--; else if (_at == i - 1) _at++; TabsBar(); Save(); } : null, false),
            ("lucide:arrow-right", "Move right", i < Tabs.Count - 1 ? () => { (Tabs[i + 1], Tabs[i]) = (Tabs[i], Tabs[i + 1]); if (_at == i) _at++; else if (_at == i + 1) _at--; TabsBar(); Save(); } : null, false), ("", "-", null, false), ("lucide:history", "Reopen closed tab", Closed.Count > 0 ? Reopen : null, false),
            ("lucide:x", "Close other tabs", Tabs.Count > 1 ? () => { Tabs.RemoveAll(x => x != t && !x.Pinned); _at = Tabs.IndexOf(t); All(); } : null, false), ("lucide:x", "Close", t.Pinned ? null : () => CloseTab(i), false) }, 210, at: at);
    }

    static readonly (string id, string label, string icon)[] Modes = { ("details", "Details", "lucide:list"), ("grid", "Grid", "lucide:layout-grid"), ("list", "List", "lucide:columns3"), ("photos", "Photos", "lucide:image") };
    void Bar()
    {
        Clear(_bar); var p = Cur; bool w = CanWrite(p.Loc), arc = p.Loc.StartsWith("arc:"); var clip = FileOps.GetClip().files.Count;
        _bar.AddChild(Ib("lucide:folder-plus", "New folder (Ctrl+Shift+N)", () => NewFolder(Cur), enabled: w)); _bar.AddChild(Ib("lucide:file-plus", "New file", () => NewFile(Cur), enabled: w && !arc)); _bar.AddChild(Bar1());
        _bar.AddChild(Ib("lucide:undo2", Undone.Count > 0 ? "Undo: " + Undone[^1].Label + " (Ctrl+Z)" : "Undo (Ctrl+Z)", () => _ = Undo(true), enabled: Undone.Count > 0)); _bar.AddChild(Ib("lucide:redo2", "Redo (Ctrl+Y)", () => _ = Undo(false), enabled: Redone.Count > 0)); _bar.AddChild(Bar1());
        foreach (var (id, label, icon) in Modes) { var m = id; _bar.AddChild(Ib(icon, label, () => Mode(m), p.Mode == id)); } _bar.AddChild(Bar1());
        Hit gb = null!; gb = Ib("lucide:rows3", "Group by", () => Overlay.I.Menu("group", gb, new[] { ("none", "No groups"), ("type", "Type"), ("date", "Date"), ("month", "Month"), ("size", "Size") }.Select(g => (p.Group == g.Item1 ? "lucide:check" : "lucide:rows3", g.Item2, (Action?)(() => { p.Group = g.Item1; if (p.V != null) { p.V.Group = p.Group; p.V.Resort(); } Bar(); Save(); }), false)), 170), p.Group != "none"); _bar.AddChild(gb);
        _bar.AddChild(Ib(_hidden ? "lucide:eye" : "lucide:eye-off", _hidden ? "Hide hidden files (Ctrl+H)" : "Show hidden files (Ctrl+H)", Hidden, _hidden));
        if (clip > 0) { var c = new Hit { Normal = K.Box(Tokens.With(P.Accent, 0.16f), 13), Hover = K.Box(Tokens.With(P.Accent, 0.26f), 13), Tip = "Paste here (Ctrl+V)", Click = () => Paste(Cur), CustomMinimumSize = new(0, 24), SizeFlagsVertical = SizeFlags.ShrinkCenter }; var r = K.H(6); r.AddChild(Icons.Rect("lucide:clipboard", 12, P.AccentInk)); r.AddChild(K.Text(Fmt.S(clip, "file"), 11.5f, P.AccentInk, 600)); c.AddChild(K.Pad(9, 0, 10, 0, r)); _bar.AddChild(Bar1()); _bar.AddChild(c); }
        _bar.AddChild(K.Spacer(0, 0, true));
        if (p.Loc == "bin") { _bar.AddChild(U.Small("Empty recycle bin", EmptyBin, "lucide:trash", "danger")); _bar.AddChild(Bar1()); } else if (arc) { _bar.AddChild(U.Small("Extract all", () => _ = ExtractAll(Arc(p.Loc).arc), "lucide:archive-restore", "primary")); _bar.AddChild(Bar1()); }
        _bar.AddChild(Ib("lucide:command", "All commands (Ctrl+Shift+P)", Commands)); _bar.AddChild(Ib("lucide:columns2", "Two panes (F6 switches)", Split, T.P.Count > 1)); _bar.AddChild(Ib("lucide:inbox", "Shelf", () => { _shelf = !_shelf; Bar(); RightUp(true); }, _shelf)); _bar.AddChild(Ib("lucide:panel-right", "Preview (Alt+P)", TogglePreview, _preview)); _bar.AddChild(Ib("lucide:refresh-cw", "Refresh (F5)", Refresh));
    }
    void Mode(string m) { Cur.Mode = m; if (Cur.V != null) { Cur.V.Mode = m; Cur.V.Lay(); Cur.V.QueueRedraw(); } Bar(); Save(); }
    void Hidden() { _hidden = !_hidden; Bar(); Refresh(); Save(); }
    void TogglePreview() { _preview = !_preview; Bar(); RightUp(true); Save(); }
    void Split() { if (T.P.Count > 1) { var o = T.P[1 - T.At]; o.Watch?.Dispose(); o.V = null; T.P = new() { T.Cur }; T.At = 0; } else { T.P.Add(new Pane { Loc = Cur.Loc, Mode = Cur.Mode, Sort = Cur.Sort, Desc = Cur.Desc }); T.At = 1; } All(); }

    void PanesUp()
    {
        foreach (var t in Tabs) foreach (var p in t.P) { p.V = null; p.Home = p.Box = null; p.Crumbs = null; if (t != T) { p.Watch?.Dispose(); p.Watch = null; } } Clear(_panes);
        for (int i = 0; i < T.P.Count; i++) { if (i > 0) _panes.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 0), MouseFilter = MouseFilterEnum.Ignore }); var box = K.V(0); box.SizeFlagsHorizontal = box.SizeFlagsVertical = SizeFlags.ExpandFill; box.ClipContents = true; _panes.AddChild(box); T.P[i].Box = box; PaneUp(T.P[i]); }
    }
    void PaneUp(Pane p)
    {
        if (p.Box == null) return; Clear(p.Box); int me = T.P.IndexOf(p); bool two = T.P.Count > 1; var line = new StyleBoxFlat { BgColor = two && me == T.At ? Tokens.With(P.Accent, 0.07f) : Colors.Transparent, BorderColor = P.Line, BorderWidthBottom = 1, ContentMarginLeft = 6, ContentMarginRight = 8 };
        var row = K.H(2); row.AddChild(Ib("lucide:arrow-left", "Back (Alt+Left)", () => Step(p, true), enabled: p.Back.Count > 0)); row.AddChild(Ib("lucide:arrow-right", "Forward (Alt+Right)", () => Step(p, false), enabled: p.Fwd.Count > 0)); row.AddChild(Ib("lucide:arrow-up", "Up (Alt+Up)", () => GoUp(p), enabled: Up(p.Loc) != null));
        p.Crumbs = K.H(0); var hold = new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, ClipContents = true, CustomMinimumSize = new(40, 26), SizeFlagsVertical = SizeFlags.ShrinkCenter }; hold.AddChild(p.Crumbs); p.Crumbs.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); row.AddChild(hold); CrumbsUp(p);
        var q = new Field1(two ? "Search" : p.Loc == "home" ? "Search all my folders" : "Search here", 12, p.Query).Bare(); double turn = 0; q.TextChanged += t => { double mine = ++turn; GetTree().CreateTimer(0.3).Connect("timeout", Callable.From(() => { if (mine == turn && IsInstanceValid(q)) { if (p.Loc == "home" && p.V == null) return; _ = p.Loc == "home" ? FindHome(p, t) : Find(p, t); } })); };
        q.GuiInput += e => { if (e is InputEventKey { Pressed: true, Keycode: Key.Escape or Key.Down } k) { q.AcceptEvent(); if (k.Keycode == Key.Escape && q.Text != "") { q.Text = ""; _ = Load(p); } p.V?.GrabFocus(); } }; q.Name = "q";
        var qr = K.H(6); qr.AddChild(Icons.Rect("lucide:search", 12, P.Muted)); qr.AddChild(q); var qb = K.Panel(K.Box(Tokens.With(P.Text, 0.05f), 6, null, 0, 8, 0), qr); qb.CustomMinimumSize = new(two && (_preview || _shelf) ? 62 : two ? 96 : 165, 26); qb.SizeFlagsVertical = SizeFlags.ShrinkCenter; row.AddChild(qb);
        var bar = K.Panel(line, row); bar.CustomMinimumSize = new(0, 36); p.Box.AddChild(bar);
        var v = p.V = new FileView { Mode = p.Mode, Group = p.Group, Sort = p.Sort, Desc = p.Desc, Dot = f => TagsNow().TryGetValue(f.Path, out var c) ? Tokens.Hex(TagColours.First(t => t.id == c).hex) : null, Visible = p.Loc != "home" }; var clip = FileOps.GetClip(); if (clip.cut) v.Cut = new(clip.files, StringComparer.OrdinalIgnoreCase);
        v.Open = f => Open(p, f); v.Focused = () => Focus(p); v.SelChanged = () => { if (p == Cur) { Status(); _wait = 0.09; } }; v.Menu = (at, f) => { Focus(p); FileMenu(p, f, v.GetGlobalRect().Position + at); }; v.Keys = k => Press(p, k);
        v.SortBy = id => { if (p.Sort == id) p.Desc = !p.Desc; else { p.Sort = id; p.Desc = id is "size" or "date"; } v.Sort = p.Sort; v.Desc = p.Desc; v.Resort(); Save(); }; v.Dropped = (l, t, copy) => _ = Put(p, l, t ?? p.Loc, copy); p.Box.AddChild(v);
        if (p == Cur) Callable.From(() => { if (IsInstanceValid(v) && v.IsInsideTree() && v.Visible && !Overlay.I.Any && GetViewport().GuiGetFocusOwner() is not LineEdit) v.GrabFocus(); }).CallDeferred(); _ = Load(p);
    }
    async Task FindHome(Pane p, string q) { if (p.V == null) return; if (q.Trim() == "") { await Load(p); return; } p.V.Visible = true; if (p.Home != null) p.Home.Visible = false; await Find(p, q); }
    void Focus(Pane p) { int i = T.P.IndexOf(p); if (i < 0 || i == T.At) return; T.At = i; foreach (var x in T.P) if (x.Box?.GetChild(0) is PanelContainer b && b.GetThemeStylebox("panel") is StyleBoxFlat s) s.BgColor = x == p ? Tokens.With(P.Accent, 0.07f) : Colors.Transparent; TabsBar(); Bar(); Side(); Status(); _wait = 0.05; }
    void CrumbsUp(Pane p)
    {
        Clear(p.Crumbs!); var parts = new List<(string name, string loc)>();
        if (IsDir(p.Loc) || p.Loc.StartsWith("arc:"))
        {
            var dir = p.Loc; var inside = new List<(string, string)>(); if (!IsDir(dir)) { var (a, i) = Arc(dir); inside.Add((System.IO.Path.GetFileName(a), ArcLoc(a))); var acc = ""; foreach (var s in i.Split('/', StringSplitOptions.RemoveEmptyEntries)) { acc += (acc == "" ? "" : "/") + s; inside.Add((s, ArcLoc(a, acc))); } dir = System.IO.Path.GetDirectoryName(a)!; }
            var pl = Places.Of(dir); var chain = new List<(string, string)>(); for (var d = dir; d != null; d = System.IO.Path.GetDirectoryName(d)) { if (pl != null && Same(d, pl.Path)) { chain.Add((pl.Name, pl.Path)); break; } chain.Add((System.IO.Path.GetFileName(d), d)); } chain.Reverse(); parts.AddRange(chain); parts.AddRange(inside);
        }
        else parts.Add((NameOf(p.Loc), p.Loc)); if (parts.Count > 4) { var cut = parts.GetRange(1, parts.Count - 4); parts.RemoveRange(1, parts.Count - 4); parts.Insert(1, ("…", "…")); _cut = cut; }
        for (int i = 0; i < parts.Count; i++)
        {
            var (name, loc) = parts[i]; bool last = i == parts.Count - 1; if (i > 0) p.Crumbs!.AddChild(Icons.Rect("lucide:chevron-right", 11, P.Muted)); var h = new DropHit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.07f), 6), CustomMinimumSize = new(0, 26), SizeFlagsVertical = SizeFlags.ShrinkCenter, FocusMode = FocusModeEnum.None };
            var t = K.Text(name.Length > 26 ? name[..24] + "…" : name, 12.5f, last ? P.Text : P.Muted, last ? 600 : 500); var r = K.H(6); if (i == 0) r.AddChild(Icons.Rect(IconOf(loc), 13, P.Muted)); r.AddChild(t); h.AddChild(K.Pad(7, 0, 7, 0, r)); var cut = _cut;
            if (loc == "…") h.Click = () => Overlay.I.Menu("cut", h, cut.Select(c => ("lucide:folder", c.name, (Action?)(() => To(p, c.loc)), false)), 240); else { h.Click = () => { if (last) EditPath(p); else To(p, loc); }; if (CanWrite(loc)) h.Drop = (f, c) => _ = Put(p, f, loc, c); } p.Crumbs!.AddChild(h);
        }
        var rest = new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, MouseFilter = MouseFilterEnum.Stop, MouseDefaultCursorShape = CursorShape.Ibeam, TooltipText = "Type a folder (Ctrl+L)" }; rest.GuiInput += e => { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left }) EditPath(p); }; p.Crumbs!.AddChild(rest);
    }
    List<(string name, string loc)> _cut = new();
    void EditPath(Pane p)
    {
        if (p.Crumbs == null) return; Clear(p.Crumbs); var e = new Field1("Type a folder", 12.5f, IsDir(p.Loc) ? p.Loc : p.Loc.StartsWith("arc:") ? Arc(p.Loc).arc : "").Bare(); p.Crumbs.AddChild(K.Pad(8, 0, 4, 0, e)); ((Control)p.Crumbs.GetChild(0)).SizeFlagsHorizontal = SizeFlags.ExpandFill; bool done = false;
        var known = Places.All().Select(x => x.Path).Concat(ListOf("files.recent")).ToList(); try { if (IsDir(p.Loc)) known.AddRange(Directory.EnumerateDirectories(p.Loc).Take(200)); } catch { } Known.Attach(e, known, _ => { }); void End() { if (done) return; done = true; Callable.From(() => { if (IsInstanceValid(this) && p.Crumbs != null) CrumbsUp(p); }).CallDeferred(); }
        e.TextSubmitted += t => { t = Environment.ExpandEnvironmentVariables(t.Trim().Trim('"')); done = true; var pl = Places.All().FirstOrDefault(x => x.Name.Equals(t, StringComparison.OrdinalIgnoreCase)); if (pl != null) t = pl.Path; if (File.Exists(t) && Places.Allowed(t)) To(p, FileCore.IsArchive(t) ? ArcLoc(t) : System.IO.Path.GetDirectoryName(t)!, t); else if (Directory.Exists(t) && Places.Allowed(t)) To(p, System.IO.Path.GetFullPath(t)); else { Overlay.I.Toast("There is no folder like that in your places.", true); CrumbsUp(p); } };
        e.FocusExited += End; e.GuiInput += k => { if (k is InputEventKey { Pressed: true, Keycode: Key.Escape }) { e.AcceptEvent(); p.V?.GrabFocus(); End(); } }; e.GrabFocus(); e.SelectAll();
    }

    void Status()
    {
        if (!IsInstanceValid(_status)) return; Clear(_status); var p = Cur; var v = p.V; Label L(string s, Color? c = null, int w = 500) { var l = K.Text(s, 11.5f, c ?? P.Muted, w); l.SizeFlagsVertical = SizeFlags.ShrinkCenter; return l; }
        if (v != null && p.Loc != "home" || p.Query != "") { _status.AddChild(L(Fmt.S(v!.Items.Count, "item"))); if (v.Sel.Count > 0) { var c = v.Chosen.ToList(); long b = c.Where(f => !f.Dir).Sum(f => f.Size) + c.Where(f => f.Dir).Sum(f => v.Sizes.GetValueOrDefault(f.Path)); _status.AddChild(L($"{c.Count} selected" + (b > 0 ? " · " + FileOps.Size(b) : ""), P.Text2, 600)); } } else _status.AddChild(L(Fmt.S(Places.All().Count, "place")));
        if (IsDir(p.Loc) && Free(p.Loc) is { } f && f.total > 0) _status.AddChild(L($"{FileOps.Size(f.free)} free"));          // on the left: KILO stands at the right
        if (IsDir(p.Loc) && Places.Of(p.Loc) is { ReadOnly: true }) { _status.AddChild(Icons.Rect("lucide:lock", 11, P.Muted)); _status.AddChild(L("Read only")); } _status.AddChild(K.Spacer(0, 0, true)); FileOps.Jobs.RemoveAll(j => j.Finished);
        foreach (var j in FileOps.Jobs.Take(2)) { _status.AddChild(L(Fmt.Join(j.Title, j.File.Length > 34 ? j.File[..32] + "…" : j.File), P.Text2)); var bar = new ProgressBar { ShowPercentage = false, MaxValue = 1, Value = j.Part, CustomMinimumSize = new(110, 6), SizeFlagsVertical = SizeFlags.ShrinkCenter }; bar.AddThemeStyleboxOverride("background", K.Box(Tokens.With(P.Text, 0.1f), 3)); bar.AddThemeStyleboxOverride("fill", K.Box(P.Accent, 3)); _status.AddChild(bar); _status.AddChild(L(j.Total > 0 ? $"{j.Part * 100:0}%" : FileOps.Size(j.Done))); _status.AddChild(Ib("lucide:x", "Stop", () => j.Stop.Cancel(), size: 20)); }
    }
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern bool GetDiskFreeSpaceEx(string dir, out ulong mine, out ulong total, out ulong free);
    static readonly Dictionary<string, (DateTime at, long free, long total)> Space = new(); static event Action? SpaceKnown;
    /// <summary>Free and total space behind a folder; quotas count. Asked in the background, because a sleeping NAS can take seconds.</summary>
    static (long free, long total)? Free(string dir)
    {
        var k = Places.Of(dir)?.Path ?? dir; if (Space.TryGetValue(k, out var s) && DateTime.UtcNow - s.at < TimeSpan.FromSeconds(20)) return (s.free, s.total); Space[k] = (DateTime.UtcNow, s.free, s.total);
        _ = Task.Run(() => { try { long f, t; if (Env.Windows) { if (!GetDiskFreeSpaceEx(k.TrimEnd('\\') + "\\", out var a, out var b, out _)) return; f = (long)a; t = (long)b; } else { var d = new DriveInfo(k); f = d.AvailableFreeSpace; t = d.TotalSize; } Callable.From(() => { bool news = s.total == 0; Space[k] = (DateTime.UtcNow, f, t); if (news) SpaceKnown?.Invoke(); }).CallDeferred(); } catch { } }); return s.total > 0 ? (s.free, s.total) : null;
    }
}
