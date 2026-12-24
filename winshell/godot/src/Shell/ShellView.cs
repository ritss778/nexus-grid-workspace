// The desktop: wallpaper, sidebar, top bar, page area and the layers above them (menus, sheets, dock, KILO).
// It signs in as the Windows user, loads that person's profile, menu and status from the dashboard, and routes between native
// pages. What a person may see is decided by the dashboard for every request; the shell only draws what it is given.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class ShellView : Control
{
    static Palette P => Tokens.P;
    public static ShellView? I { get; private set; }
    /// <summary>True while a program covers the whole desktop: pages stop refreshing and wallpapers stop moving.</summary>
    public static bool Covered;
    float _pulseW; WallView _wall = null!;
    ColorRect _bg = null!, _veil = null!, _pulse = null!, _bright = null!;
    Control _frame = null!;
    Overlay _over = null!;
    Sidebar _side = null!;
    Header _head = null!;
    PageHost _host = null!;
    Control? _notice;
    string _path = "/"; public string Path => _path;
    readonly List<string> _back = new(), _fwd = new();
    bool _collapsed, _peek, _wasNarrow;
    /// <summary>Portrait and old 4:3 screens, or strong scaling: pages get the whole width and the menu opens above them.</summary>
    bool Narrow => Size.X is > 0 and < 1240;
    bool SideHidden => Narrow ? !_peek : _collapsed;
    int _unread, _chat, _critical, _warnings;
    bool _statusVisible;
    JsonNode? _alerts, _notices;
    double _poll, _sys = 4;
    AppearanceSheet? _sheet;
    public Dock? Dock; DockWindow? _dockWin; KiloCorner _kilo = null!;
    /// <summary>The layer of panels is back in this window: under the brightness veil, over everything else.</summary>
    public void OverlayBack() { MoveChild(_over, _bright.GetIndex()); }

    public override void _Ready()
    {
        I = this; SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); MouseFilter = MouseFilterEnum.Pass;
        Look.Load(); Tokens.Apply(Look.Dark, null, null); _collapsed = Local.Get("side-closed") == "1";
        ColorRect Rect() { var r = new ColorRect { MouseFilter = MouseFilterEnum.Ignore }; r.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); return r; }
        _bg = Rect(); AddChild(_bg);
        _wall = new WallView(); AddChild(_wall);
        _veil = Rect(); AddChild(_veil);
        _frame = new Control { MouseFilter = MouseFilterEnum.Pass }; _frame.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); AddChild(_frame);
        _pulse = Rect(); _pulse.Material = new ShaderMaterial { Shader = PulseShader }; _pulse.SetAnchorsAndOffsetsPreset(LayoutPreset.TopWide); _pulse.OffsetBottom = 18; AddChild(_pulse);
        Dock = new Dock(); if (Env.Windows) { _dockWin = new DockWindow(Dock); Callable.From(() => { GetTree().Root.AddChild(_dockWin); }).CallDeferred(); } else { Dock.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); AddChild(Dock); }
        _kilo = new KiloCorner { Go = Navigate }; AddChild(_kilo); _over = new Overlay(); AddChild(_over);
        _bright = Rect(); _bright.ZIndex = 200; AddChild(_bright);
        Rebuild(); Native.DesktopWindow.Prepare(GetWindow());
        Native.Keys.Pressed = k => Callable.From(() => Run(k is "emergency" or "volume" or "caps" || k.StartsWith("app:") ? k : Shortcuts.Snip.GetValueOrDefault(k) ?? Shortcuts.WindowsKey.GetValueOrDefault(k, ""))).CallDeferred(); Native.Keys.Install(); TreeExiting += Native.Keys.Remove;
        Action exempt = () => Native.Keys.Locked = !Native.Agent.Exempt; Native.Agent.Changed += exempt; TreeExiting += () => Native.Agent.Changed -= exempt; Native.Sys.Changed += SysChanged; TreeExiting += () => Native.Sys.Changed -= SysChanged; _ = Native.Agent.Refresh();
        Resized += () => { Wall.Resize(PhysicalSize()); LayoutFrame(); };
        _ = Start();
    }
    Vector2 PhysicalSize() => GetViewportRect().Size * GetWindow().ContentScaleFactor;

    async Task Start()
    {
        ShowNotice("Signing in…", "Using your Windows account.", null);
        var splash = Env.Args.ContainsKey("shot") && !Env.Args.ContainsKey("splash") ? null : StartUp.Show(this); splash?.Step("Signing in…", 0.2f);
        if (!await Api.SignIn()) { splash?.Finish(); ShowNotice("Can't sign in to NEXUS-GRID", Api.Status, () => _ = Start()); return; }
        ShowNotice("", "", null); Native.Vpn.Look();
        splash?.Step("Loading your profile and menu…", 0.55f); await Task.WhenAll(LoadNav(), Music.Load());
        Rebuild(); splash?.Step("Opening Home…", 0.85f); Navigate(Env.Page); splash?.Finish();
        _wall.Set(Env.Args.GetValueOrDefault("wall", Look.Wallpaper)); Look.Notify(); _ = Places.Refresh();
        if (Env.Preview && Env.Js != "") Demo(Env.Js);
        Chat.Changed += ChatBadge; TreeExiting += () => Chat.Changed -= ChatBadge; AddChild(new NoticeLayer()); NoticeLayer.Fresh = () => { _ = LoadNav(); _ = LoadStatus(); }; AddChild(new ChatLayer()); AddChild(new PhoneLayer()); Chat.Start();
        await LoadStatus();
    }
    /// <summary>The number of unread chat messages beside Chat in the menu.</summary>
    async void ChatBadge() { if (Chat.Unread == _chat || !Api.SignedIn) return; try { _chat = Chat.Unread; await Nav.Load(_unread, _chat); if (IsInstanceValid(this) && IsInstanceValid(_side)) { _side.Build(); _side.SetPath(_path); } } catch (Exception e) { Log.W("badge: " + e.Message); } }
    void SysChanged() => Callable.From(() => { if (IsInstanceValid(_head)) { _head.RefreshTray(); _head.SetMusic(); } }).CallDeferred();
    void Demo(string what)
    {
        // preview pictures of the panels (Linux build only)
        switch (what)
        {
            case var c when c.StartsWith("call:"): { var f = c.Split(':'); GetTree().CreateTimer(3).Timeout += () => _ = Chat.StartCall(f[2], f[1]); if (f.Length > 3) GetTree().CreateTimer(8).Timeout += () => (FindChildren("*", "Control", true, false).OfType<CallView>().FirstOrDefault())?.Demo(f[3]); break; }
            case "ring" or "say": GetTree().CreateTimer(3).Timeout += () => _ = Api.Get("/im/" + (what == "ring" ? "ring" : "say?text=" + Uri.EscapeDataString("Are you free for a call? I have a question about the new form.")) ); break;
            case var ph when ph.StartsWith("phone"): GetTree().CreateTimer(3).Timeout += () => { if (ph.Contains(':')) PhoneLayer.I?.Test(ph[6..]); else PhoneLayer.I?.Open("", ph[5..].TrimStart('-')); }; break;
            case var k when k.StartsWith("kilosheet"): AddChild(new KiloSheet { What = k.Contains(':') ? k[(k.IndexOf(':') + 1)..] : "views", ZIndex = 100 }); break;
            case "music": MusicUi.Open(); break;
#if !WINDOWS
            case "docktest": GetTree().CreateTimer(3).Timeout += () => DockTest.Run(); break;
            case "kiloicon": AddChild(new KiloIcon()); break; case "kiloicon-wave": AddChild(new KiloIcon("wave", 45)); break;
            case "kilobake": AddChild(new KiloBake()); break;
            case var sn when sn.StartsWith("snip"): GetTree().CreateTimer(3).Timeout += () => { var a = sn.Split(':'); var kind = a.Length > 1 ? a[1] : ""; if (kind == "test") { SnipTest.Run(); return; } var pic = Native.Snap.Shoot(Native.Snap.All)!; if (a[0] == "snip") Snip.Do(kind == "" ? "snip" : "snip-" + kind); if (a[0] == "snipedit") { var e = new SnipEditor(pic, ""); e.Start(); e.Demo(kind); } if (a[0] == "snipcard") Snip.Done(pic); if (a[0] == "snippin") new SnipPin(pic.GetRegion(new(0, 0, 500, 300))).Start(); if (a[0] == "sniprec") SnipBar.Begin(new(200, 100, 700, 400)); }; break;
#endif
            case "kilo": Kilo(); break; case var m when m.StartsWith("mood:"): _kilo.Mood(m[5..]); break; case "look": Appearance(_head); break; case "quick": Quick(_head.TrayPill); break; case var q when q.StartsWith("quick:"): Quick(_head.TrayPill); GetTree().CreateTimer(0.6).Timeout += () => (_over.FindChildren("*", "PanelContainer", true, false).OfType<QuickSheet>().FirstOrDefault())?.Open(q[6..]); break; case var u when u.StartsWith("upload:"): Appearance(_head); _ = _sheet!.Send(u[7..]); break; case "bell": Bell(_head); break; case "apps": Apps(); break; case "create": CreateMenu(_side.CreateButton); break; case "pal": Search(); break; case "pin": Emergency.Open(); break; case "dock": GetTree().CreateTimer(1).Timeout += () => Dock!._Input(new InputEventMouseMotion { Position = DockPrefs.Edge switch { "left" => new Vector2(40, Size.Y / 2 + 20), "right" => new Vector2(Size.X - 40, Size.Y / 2 + 20), _ => new Vector2(Size.X / 2 + 20, Size.Y - 40) } }); break; case "me": MeMenu(_side.MeButton); break; case "month": GetTree().CreateTimer(3).Timeout += () => Run("calendar"); break; case "osd": GetTree().CreateTimer(4).Timeout += () => Osd.Key("volume"); break; case "picker": FilePicker.Open("Choose a wallpaper", new[] { "jpg", "png", "mp4" }, "Pictures", _ => { }); break; }
    }

    async Task LoadNav() { _notices = await Api.Get("/notices"); _unread = (int)_notices.Dbl("unread"); await Nav.Load(_unread, _chat); }
    async Task LoadStatus()
    {
        _alerts = Api.Can("feature:alerts") ? await Api.Get("/live/alerts") : null; _statusVisible = _alerts != null; _critical = _warnings = 0;
        if (_alerts?["counts"] is JsonNode c) { _critical = (int)c.Dbl("critical"); _warnings = (int)c.Dbl("warning"); }
        ApplyStatus();
    }
    void ApplyStatus()
    {
        _head.SetStatus(_critical, _warnings, _statusVisible);
        int n = _critical + _warnings + _unread; _head.SetBell(n, _critical > 0 ? P.Crit : _warnings > 0 ? P.Warn : P.Accent);
        ((ShaderMaterial)_pulse.Material).SetShaderParameter("tone", _critical > 0 ? Tokens.Hex("#ff453a") : _warnings > 0 ? Tokens.Hex("#ffb340") : Tokens.Hex("#30d158"));
    }

    void Rebuild()
    {
        Tokens.Apply(Look.Dark, Look.Accent, Look.Accent2); Icons.Clear();
        _bg.Color = P.Bg; _veil.Color = P.MainVeil; ApplyLive();
        foreach (var c in _frame.GetChildren()) { _frame.RemoveChild(c); c.QueueFree(); }
        _host = new PageHost { Go = Navigate }; _host.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _frame.AddChild(_host); _host.GetVScrollBar().VisibilityChanged += () => Callable.From(LayoutFrame).CallDeferred();
        _head = new Header(); _frame.AddChild(_head);
        _side = new Sidebar { Go = Navigate }; _frame.AddChild(_side); ToTop.Attach(_host, _frame, 22 + Dock.Reserve);
        LayoutFrame();
        _head.OpenSearch = _side.OpenSearch = Search;
        _head.OpenApps = _ => Apps(); _head.OpenNotifications = Bell; _head.OpenStatus = Bell; _head.OpenAppearance = Appearance; _head.OpenQuick = Quick;
        _head.ToggleTheme = () => { Look.Dark = !Look.Dark; Look.Save(); Redraw(); };
        _head.OpenPhone = () => PhoneLayer.I?.Open(); _head.OpenCalendar = () => MonthSheet.Open(_head.TrayPill);
        _side.ToggleCollapse = _head.ExpandSide = ToggleSide;
        _side.OpenCreate = CreateMenu; _side.OpenMe = MeMenu;
        _side.Build(); _head.Build(); _head.SetCollapsed(SideHidden); ApplyStatus(); if (Dock?.IsInsideTree() == true) Dock.Restyle();
    }
    /// <summary>After a theme or accent change: same page, same place, new colours; an open Appearance panel stays open.</summary>
    public static bool Redrawing { get; private set; }
    public void Redraw()
    {
        bool sheet = _over.IsOpen("appearance"), quick = _over.IsOpen("quick"); int at = _host.ScrollVertical;
        Rebuild(); if (Api.SignedIn) { Redrawing = true; try { Navigate(_path, false); } finally { Redrawing = false; } } _wall.Set(Look.Wallpaper, Look.Wallpaper is "living" or "aurora" or "waves" or "network" or "stars");
        Callable.From(() => _host.ScrollVertical = at).CallDeferred();
        if (sheet) { _over.CloseAll(); Appearance(_head); } else if (quick) { _over.CloseAll(); Quick(_head.TrayPill); }
    }
    public void ApplyLive() { _wall.SetDim(Look.Dim); _bright.Color = new Color(0, 0, 0, (1 - Look.Bright) * 0.72f); Look.Notify(); }
    /// <summary>The main display changed size or scale.</summary>
    public void Rescale() { Wall.Resize(PhysicalSize()); Redraw(); }
    /// <summary>The displays changed: the dock and the space kept free for it follow the main display.</summary>
    public void Refit() { if (_dockWin?.IsInsideTree() == true) _dockWin.Fit(); Night.Again(); }

    /// <summary>The dock moved, changed size or hides now: the page, the panels and maximised programs get the space that is free.</summary>
    public void DockChanged() { if (Dock == null) return; Dock.Restyle(); if (_dockWin?.IsInsideTree() == true) _dockWin.Fit(); _over.Room(); Redraw(); }
    void ToggleSide() { if (Narrow) _peek = !_peek; else { _collapsed = !_collapsed; Local.Set("side-closed", _collapsed ? "1" : ""); } LayoutFrame(); _head.SetCollapsed(SideHidden); }
    public bool SideOpen { get => !_collapsed; set { _collapsed = !value; Local.Set("side-closed", _collapsed ? "1" : ""); LayoutFrame(); _head.SetCollapsed(SideHidden); } }
    void LayoutFrame()
    {
        if (_side == null) return;
        if (Narrow != _wasNarrow) { _wasNarrow = Narrow; _peek = false; Callable.From(() => _head?.SetCollapsed(SideHidden)).CallDeferred(); }
        _frame.OffsetLeft = Dock.InsetLeft; _frame.OffsetRight = -Dock.InsetRight; _kilo.OffsetRight = -Dock.InsetRight; _veil.OffsetRight = 0;
        bool hidden = SideHidden; int side = hidden || Narrow ? 0 : Sidebar.Width; _side.Solid(Narrow); if (Narrow && _peek) _frame.MoveChild(_side, -1);
        _side.SetAnchorsAndOffsetsPreset(LayoutPreset.LeftWide); _side.OffsetLeft = hidden ? -Sidebar.Width : 0; _side.OffsetRight = _side.OffsetLeft + Sidebar.Width; _side.Visible = !hidden;
        _host.OffsetLeft = side; _head.SetAnchorsAndOffsetsPreset(LayoutPreset.TopWide); _head.OffsetLeft = side; float bar = _host.GetVScrollBar().Visible ? -10 : 0; _head.OffsetRight = _pulse.OffsetRight = bar; _head.OffsetBottom = Header.Height;
        _veil.OffsetLeft = side + Dock.InsetLeft; _veil.OffsetTop = Header.Height;
    }

    // ---------- panels ----------
    void Appearance(Control from)
    {
        if (_over.IsOpen("appearance")) { _over.CloseTop(); return; }
        var s = _sheet = new AppearanceSheet(); var w = Mathf.Min(470, Size.X * 0.95f); Overlay.Layer? l = null;
        s.Close = () => l?.Close(); s.Changed = Redraw; s.WallChanged = () => { _wall.Set(Look.Wallpaper); Look.Notify(); }; s.LiveChanged = ApplyLive;
        l = _over.Show("appearance", s, new Rect2(Size.X - w - 22 - Dock.InsetRight, 72, w, Mathf.Min(Size.Y - 72 + 8, Size.Y * 0.92f) - 8), from.GetGlobalRect().GetCenter(), true);
    }
    void Quick(Control from)
    {
        if (_over.IsOpen("quick")) { _over.CloseTop(); return; }
        Overlay.Layer? l = null; var g = from.GetGlobalRect(); var s = new QuickSheet { Close = () => l?.Close(), Go = Navigate, Appearance = () => Appearance(_head), ToggleTheme = () => { Look.Dark = !Look.Dark; Look.Save(); Redraw(); } };
        l = _over.Show("quick", s, new Rect2(Mathf.Clamp(g.End.X - QuickSheet.Wide, 8, Size.X - QuickSheet.Wide - 8), 64, QuickSheet.Wide, 0), g.GetCenter(), false);
    }
    void Bell(Control from)
    {
        if (_over.IsOpen("bell")) { _over.CloseTop(); return; }
        Overlay.Layer? l = null; var s = new NotificationsSheet(_alerts, _notices) { Close = () => l?.Close(), Go = Navigate, Read = () => _ = LoadNav().ContinueWith(_ => Callable.From(ApplyStatus).CallDeferred()) };
        l = _over.Show("bell", s, new Rect2(Size.X - 440 - 20 - Dock.InsetRight, 70, 440, Size.Y - 80), from.GetGlobalRect().GetCenter(), true);
    }
    void Apps()
    {
        if (_over.IsOpen("apps")) { _over.CloseTop(); return; }
        _over.CloseAll(); Overlay.Layer? l = null; var s = new LauncherSheet { Close = () => l?.Close(), Go = Navigate };
        l = _over.Show("apps", s, new Rect2(11 + Dock.InsetLeft, 16, Size.X - 32 - Dock.InsetLeft - Dock.InsetRight, Size.Y - 32), new Vector2(Size.X - 160, 28), true);
    }
    void Search()
    {
        if (_over.IsOpen("pal")) { _over.CloseTop(); return; }
        Overlay.Layer? l = null; var s = new SearchPalette { Close = () => l?.Close(), Go = Navigate }; var w = Mathf.Min(640, Size.X - 40); var h = Mathf.Min(608, Size.Y * 0.76f);
        l = _over.Show("pal", s, new Rect2((Size.X - 10 - w) / 2, Size.Y * 0.12f, w, h), new Vector2(Size.X / 2, Size.Y * 0.12f), true);
    }
    /// <summary>Opens the search with a text already in it (Home's search bar).</summary>
    public void Find(string q) { if (!_over.IsOpen("pal")) Search(); SearchPalette.I?.Type(q); }
    /// <summary>Opens KILO's panel, with a first question when there is one.</summary>
    public void Kilo(string q = "", string tab = "") { if (Native.Programs.Covered()) Native.Programs.MinimizeAll(); _over.CloseAll(); _kilo.Open(q, tab); }
    void CreateMenu(Control from) => _over.Menu("create", from, Nav.Create.Where(x => x != null).Select<JsonNode?, (string, string, Action?, bool)>(x => { var to = x.Txt("to"); return (x.Txt("icon", "plus"), x.Txt("label"), () => Navigate(to), false); }), 227, false, "Create");
    void MeMenu(Control from)
    {
        var items = new List<(string, string, Action?, bool)>();
        foreach (var x in Nav.Model.List("personal")) if (x != null) { var to = x.Txt("to"); items.Add((x.Txt("icon", "user"), x.Txt("label"), () => Navigate(to), false)); }
        items.Add(("", "-", null, false));
        items.Add(("sliders", "Appearance", () => Appearance(_head), false)); items.Add(("lucide:lock", "Lock", () => Native.Power.Lock(), false)); items.Add(("logout", "Sign out of Windows", () => _over.Confirm("Sign out", "Close all programs and sign out of this PC? Save your work first.", "Sign out", Native.Power.SignOut), true));
        _over.Menu("me", from, items, 240, false, "", true);
    }

    // ---------- keyboard: see App/Shortcuts.cs ----------
    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (e is not InputEventKey { Pressed: true, Echo: false } k) return;
        if (!Shortcuts.Desktop.TryGetValue(Shortcuts.Name(k), out var act)) return;
        if (Run(act)) GetViewport().SetInputAsHandled();
    }
    public bool Run(string act)
    {
        switch (act)
        {
            case "search": Search(); return true;
            case "launcher": Apps(); return true;
            case "sidebar": ToggleSide(); return true;
            case "overview" or "notifications": Bell(_head); return true;
            case "quick": Quick(_head.TrayPill); return true;
            case "appearance": Appearance(_head); return true;
            case "power": Quick(_head.TrayPill); return true;
            case "mute": Mute.Dnd = Mute.Quiet ? 0 : -1; _over.Toast(Mute.Quiet ? "Do not disturb is on" : "Do not disturb is off"); return true;
            case "files": Navigate("/explorer"); return true;
            case var a when a.StartsWith("snip"): Snip.Do(a); return true;
            case "dock": DockPrefs.Show = DockPrefs.Show == "off" ? "always" : DockPrefs.Show == "auto" ? "always" : "auto"; DockChanged(); _over.Toast(DockPrefs.Show == "auto" ? "The dock hides by itself now" : "The dock stays in view"); return true;
            case "calendar": MonthSheet.Open(_head.TrayPill); return true;
            case var n when n.StartsWith("app:"): Dock?.Number(int.Parse(n[4..])); return true;
            case "volume" or "caps": Osd.Key(act); return true;
            case "desktop": _over.CloseAll(); Native.Programs.ToggleDesktop(); return true;
            case "emergency": Emergency.Open(); return true;
            case "refresh": if (Api.SignedIn) Navigate(_path, false); return true;
            case "back": Step(_back, _fwd); return true;
            case "back-or-home": if (_back.Count > 0) Step(_back, _fwd); else Navigate("/"); return true;
            case "forward": Step(_fwd, _back); return true;
        }
        return false;
    }
    void Step(List<string> from, List<string> to) { if (from.Count == 0) return; var p = from[^1]; from.RemoveAt(from.Count - 1); to.Add(_path); Navigate(p, false); }

    // ---------- pages ----------
    public void Navigate(string path) { if (path.StartsWith("snip")) { Snip.Do(path); return; } if (path.StartsWith("/") && Native.Programs.Covered()) Native.Programs.MinimizeAll(); Navigate(path, true); }        // the page is on the desktop: programs in front step aside
    void Navigate(string path, bool history)
    {
        if (!path.StartsWith("/")) { if (path.StartsWith("https://")) Native.Launch.External(path); return; }
        if (path.Split('?')[0] is "/kilo" or "/ask") { var i = path.IndexOf("q=", StringComparison.Ordinal); Kilo(i < 0 ? "" : Uri.UnescapeDataString(path[(i + 2)..].Split('&')[0].Replace('+', ' '))); if (_host.GetChildCount(false) > 0) return; path = "/"; }
        path = Alias(path); var make = Routes.Find(path); if (make == null && !Nav.Known(path)) { path = "/"; make = Routes.Find(path); }
        if (make == null) { Page.OpenWeb(path); return; }
        if (history && path != _path) { _back.Add(_path); _fwd.Clear(); }
        _path = path; _over.CloseAll(); if (Narrow && _peek) ToggleSide();
        var (fam, cur, crumbs) = Nav.Where(path);
        _head.SetCrumb(crumbs); _side.SetPath(path);
        _kilo.Visit(path); var pg = make(); pg.Path = path; _host.Show(pg, fam, cur != "" ? cur : path);
    }

    /// <summary>Old and short addresses, as the web's router sends them on.</summary>
    static string Alias(string path)
    {
        var i = path.IndexOf('?'); var (p, q) = i < 0 ? (path, "") : (path[..i], path[i..]); p = p.Length > 1 ? p.TrimEnd('/') : p;
        if (p is "/consoles/nexusmdm" or "/consoles/android") return "/consoles/mdm" + (q == "" ? "?" : q + "&") + "os=android&src=" + (p.EndsWith("nexusmdm") ? "nexus" : "headwind"); return p switch { "/preferences" => "/settings", "/consoles/cctv" => "/cctv", "/it-assets" => "/consoles/assets", "/estate3d" => "/infra3d", "/t/control-center" => "/control", "/t/tickets" => "/tickets", "/t/remote-desktops" => "/erp", _ => p } + q;
    }

    void ShowNotice(string title, string text, Action? retry)
    {
        _notice?.QueueFree(); _notice = null; if (title == "") return;
        var v = K.V(8); v.AddChild(K.Text(title, 18, P.Text, 650));
        if (text != "") { var t = K.Text(text, 14, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; t.CustomMinimumSize = new Vector2(360, 0); v.AddChild(t); }
        if (retry != null) { var r = K.H(8); r.AddChild(Parts.Btn("Try again", "lucide:refresh-cw", retry, true)); r.AddChild(Parts.Btn("Open in browser", "globe", () => Page.OpenWeb("/"))); v.AddChild(r); }
        var card = K.Panel(Overlay.SheetBox(16, 24), v); card.SetAnchorsPreset(LayoutPreset.Center); card.GrowHorizontal = GrowDirection.Both; card.GrowVertical = GrowDirection.Both; _notice = card; AddChild(card);
    }

    public override void _Input(InputEvent e) => Native.Idle.Touched();
    public override void _Process(double delta)
    {
        Native.Idle.Tick(delta); if (_pulseW != _pulse.Size.X) ((ShaderMaterial)_pulse.Material).SetShaderParameter("width", _pulseW = _pulse.Size.X); if (_kilo.Visible == (ChatLayer.Showing || Chat.Active != null || Phone.Busy)) _kilo.Visible = !_kilo.Visible;
        _poll += delta; _sys += delta; if (_sys > 5) { _sys = 0; Watchman.Look(); Native.Vpn.Look(); Native.NexusUpdate.Look(); if (!_over.IsOpen("quick")) _ = Native.Sys.Refresh(); Night.Apply(); }
        if (_poll > 60 && Api.SignedIn) { _poll = 0; _ = LoadStatus(); _ = Native.Agent.Refresh(); }       // as often as the web refreshes them
    }

    // .ga-pulse: a 3 px line that fades in from the left, with a soft 14 px glow under it
    static readonly Shader PulseShader = new() { Code = @"shader_type canvas_item;
uniform vec4 tone = vec4(1.0, 0.7, 0.25, 1.0); uniform float width = 1270.0;
void fragment() {
  vec2 px = vec2(UV.x * width, UV.y * 18.0);
  float along = clamp(UV.x / 0.18, 0.0, 1.0);
  float line = px.y < 3.0 ? 1.0 : 0.0;
  float glow = px.y >= 3.0 ? pow(1.0 - (px.y - 3.0) / 15.0, 2.2) * 0.35 : 0.0;
  COLOR = vec4(tone.rgb, (line + glow) * along * 0.9);
}" };
}
