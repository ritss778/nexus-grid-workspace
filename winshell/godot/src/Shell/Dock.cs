// The dock: the apps IT allows for this person (dashboard policy), then programs that are open. Icons grow under the pointer on
// critically damped springs that follow it every frame; with "light" effects they stay still. On Windows it is a small window of
// its own above all programs, and maximised programs keep clear of it; it steps aside for full-screen programs.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Dock : Control
{
    public const int Base = 50, Max = 78, Pill = 68, Below = 10, Head = 44; const float Reach = 128, Gap = 10, Side = 12;
    /// <summary>Height at the bottom of the display that maximised programs leave free.</summary>
    public const int Reserve = Pill + Below + 8;
    static Palette P => Tokens.P;
    sealed class Item { public string Key = "", Name = ""; public Control Tile = null!; public Hit Hit = null!; public Panel Dot = null!; public Spring S = new(1, 0.17f); public JsonObject? App; public List<AppWindow> Wins = new(); public bool Rule; public float X; public string Exe = ""; }
    readonly List<Item> _items = new(); Frost? _glass; Panel? _edge; PanelContainer? _tip; Label? _tipText; float _pointer = float.NaN, _left, _width; double _t = 1; string _state = "?"; Item? _over; bool _busy;
    static readonly Dictionary<string, Texture2D?> Pics = new(); static readonly HashSet<string> Asked = new();
    /// <summary>Raised when the pill's outline or the hover state changes, so the dock's window can let clicks through elsewhere.</summary>
    public Action? Outline; public Rect2 PillRect => new(_left, Size.Y - Below - Pill, _width, Pill); public bool Hovering => !float.IsNaN(_pointer);

    public override void _Ready() { MouseFilter = MouseFilterEnum.Pass; Agent.Changed += Policy; Build(); }
    public override void _ExitTree() => Agent.Changed -= Policy;
    void Policy() => Callable.From(() => { if (IsInstanceValid(this)) { _state = "?"; _t = 1; } }).CallDeferred();
    public void Restyle() { Build(); }

    /// <summary>Works out again which icons there are; keeps the springs of those that stay.</summary>
    void Build()
    {
        var old = _items.ToDictionary(i => i.Key, i => i.S); _items.Clear(); _over = null; foreach (var c in GetChildren()) { RemoveChild(c); c.QueueFree(); }
        _glass = new Frost(Tokens.With(P.Dark ? Tokens.Hex("#111722") : Colors.White, P.Dark ? 0.72f : 0.7f), 22); AddChild(_glass); _edge = new Panel { MouseFilter = MouseFilterEnum.Ignore }; var eb = K.Box(Colors.Transparent, 22, P.Dark ? new Color(1, 1, 1, 0.13f) : new Color(0, 0, 0, 0.09f)); eb.ShadowColor = new Color(0, 0, 0, P.Dark ? 0.32f : 0.12f); eb.ShadowSize = 10; eb.ShadowOffset = new Vector2(0, 3); eb.DrawCenter = false; _edge.AddThemeStyleboxOverride("panel", eb); AddChild(_edge);
        var menu = AppTile.Make("lucide:layout-grid", P.Accent, Max); Add(new Item { Key = "launcher", Name = "Launcher", Tile = menu }, () => ShellView.I?.Run("launcher"), null);
        var wins = _wins; var apps = Agent.DockApps; var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var a in apps)
        {
            var exe = Path.GetFileNameWithoutExtension(Programs.ExePath(a).Replace('\\', '/')); if (exe != "") taken.Add(exe); if (a.Str("kind") == "rdp") taken.Add("mstsc"); var it = new Item { Key = "a:" + a.Str("id"), Name = a.Str("name"), App = a, Exe = exe };
            it.Wins = a.Str("kind") == "rdp" ? wins.Where(w => w.Process.Equals("mstsc", StringComparison.OrdinalIgnoreCase) && w.Title.Contains(a.Str("target").Split(':')[0], StringComparison.OrdinalIgnoreCase)).ToList() : exe == "" ? new() : wins.Where(w => w.Process.Equals(exe, StringComparison.OrdinalIgnoreCase)).ToList();
            it.Tile = Face(a.Str("kind") == "exe" ? Programs.ExePath(a) : "", a.Str("icon"), a.Str("id")); Add(it, () => Tap(it), () => Menu(it));
        }
        var rest = wins.Where(w => !taken.Contains(w.Process)).GroupBy(w => w.Process, StringComparer.OrdinalIgnoreCase).Take(8).ToList(); if (rest.Count > 0) _items.Add(new Item { Key = "|", Rule = true });
        foreach (var g in rest) { var it = new Item { Key = "w:" + g.Key, Name = g.Count() > 1 ? g.Key : g.First().Title, Wins = g.ToList(), Exe = g.Key }; it.Tile = Face(g.First().Path, "lucide:app-window", ""); Add(it, () => Tap(it), () => Menu(it)); }
        foreach (var i in _items) if (old.TryGetValue(i.Key, out var s)) i.S = s;
        foreach (var i in _items.Where(i => i.Rule)) { i.Dot = new Panel { MouseFilter = MouseFilterEnum.Ignore }; i.Dot.AddThemeStyleboxOverride("panel", K.Box(P.LineHi, 1)); AddChild(i.Dot); }
        _tipText = K.Text("", 12.5f, P.Text, 600); _tip = K.Panel(K.Box(P.Card, 8, P.Line, 1, 10, 5), _tipText); _tip.Visible = false; _tip.MouseFilter = MouseFilterEnum.Ignore; AddChild(_tip); Place(true); Outline?.Invoke();
    }
    void Add(Item it, Action tap, Action? menu)
    {
        var h = new Hit { Normal = K.Empty(), Hover = K.Empty(), Down = K.Empty(), Click = tap, FocusMode = FocusModeEnum.None }; h.AddChild(it.Tile); it.Hit = h; it.Tile.SizeFlagsHorizontal = it.Tile.SizeFlagsVertical = SizeFlags.Fill;
        h.GuiInput += e => { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right }) { menu?.Invoke(); h.AcceptEvent(); } else if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b) h.Modulate = b.Pressed ? new Color(0.8f, 0.8f, 0.8f) : Colors.White; };
        it.Dot = new Panel { MouseFilter = MouseFilterEnum.Ignore, Visible = it.Wins.Count > 0 }; it.Dot.AddThemeStyleboxOverride("panel", K.Box(P.AccentInk, 2)); AddChild(h); AddChild(it.Dot); _items.Add(it);
    }

    static readonly Dictionary<string, (string icon, string hue)> Known = new() { ["files"] = ("lucide:folder-open", "#0ea5e9"), ["folder"] = ("lucide:folder-open", "#0ea5e9"), ["globe"] = ("lucide:globe", "#3b82f6"), ["home"] = ("home", "#10b981"), ["sliders"] = ("lucide:settings", "#8b5cf6"), ["server"] = ("lucide:server", "#f97316"), ["mail"] = ("lucide:mail", "#3b82f6"), ["chat"] = ("lucide:message-circle", "#6366f1"), ["file"] = ("lucide:file-text", "#2563eb"), ["table"] = ("lucide:table", "#16a34a"), ["calculator"] = ("lucide:calculator", "#f59e0b") };
    /// <summary>The program's own icon on a light plate, or a tile in the dashboard's style while there is none.</summary>
    static Control Face(string exe, string icon, string id)
    {
        if (exe != "" && Pics.TryGetValue(exe, out var t) && t != null) { var m = new MarginContainer { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(Max, Max) }; m.AddChild(new TextureRect { Texture = t, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, MouseFilter = MouseFilterEnum.Ignore, TextureFilter = TextureFilterEnum.LinearWithMipmaps }); return m; }
        if (exe != "" && Asked.Add(exe)) _ = Fetch(exe); var (ic, hue) = Known.GetValueOrDefault(icon, (icon == "" ? "lucide:app-window" : icon, "")); return AppTile.Make(ic, hue == "" ? Tokens.Hsl(Tokens.Hue(id == "" ? icon : id), 0.6, 0.5) : Tokens.Hex(hue), Max);
    }
    static async Task Fetch(string exe)
    {
        var img = await Programs.Picture(exe, 256, false); if (img == null) { Pics[exe] = null; return; }
        Callable.From(() => { img.GenerateMipmaps(); Pics[exe] = ImageTexture.CreateFromImage(img); ShellView.I?.Dock?.Policy(); }).CallDeferred();
    }

    void Tap(Item it)
    {
        if (it.Wins.Count == 1) { Programs.Toggle(it.Wins[0]); return; } if (it.Wins.Count > 1) { Menu(it); return; } if (it.App == null) return;
        var err = Programs.Start(it.App, p => ShellView.I?.Navigate(p)); if (err != "") Overlay.I.Toast(err, true); else if (it.App.Str("kind") is "exe" or "rdp") Bounce(it);
    }
    /// <summary>A short hop while the program starts, so a click is seen to have worked.</summary>
    void Bounce(Item it) { if (Look.Effects == "light") return; var tw = CreateTween(); tw.SetTrans(Tween.TransitionType.Quad); tw.TweenMethod(Callable.From<float>(v => { if (IsInstanceValid(it.Hit)) it.Hit.PivotOffset = new Vector2(Max / 2f, Max + v); }), 0f, 26f, 0.16).SetEase(Tween.EaseType.Out); tw.TweenMethod(Callable.From<float>(v => { if (IsInstanceValid(it.Hit)) it.Hit.PivotOffset = new Vector2(Max / 2f, Max + v); }), 26f, 0f, 0.2).SetEase(Tween.EaseType.In); }
    void Menu(Item it)
    {
        var l = new List<(string, string, Action?, bool)>(); foreach (var w in it.Wins.Take(10)) { var x = w; l.Add((w.Minimized ? "lucide:minus" : "lucide:app-window", w.Title, () => Programs.Front(x.Handle), false)); }
        if (it.App != null) { if (l.Count > 0) l.Add(("", "-", null, false)); l.Add(("lucide:plus", it.App.Str("kind") == "exe" ? "New window" : "Open", () => { var e = Programs.Start(it.App, p => ShellView.I?.Navigate(p)); if (e != "") Overlay.I.Toast(e, true); }, false)); }
        if (it.Wins.Count > 0) l.Add(("lucide:x", it.Wins.Count > 1 ? "Close all windows" : "Close", () => { foreach (var w in it.Wins) Programs.Close(w); }, true)); if (l.Count == 0) return;
        // the menu opens in the desktop's layer: give it the icon's place there
        var at = new Control { MouseFilter = MouseFilterEnum.Ignore }; Overlay.I.AddChild(at); at.GlobalPosition = Desktop(new Vector2(it.X - 120, Size.Y - Below - Pill)); at.Size = new Vector2(240, 4); Overlay.I.Menu("dock", at, l, 260, false, it.Name, true); at.QueueFree();
    }
    /// <summary>A point of the dock in the desktop's coordinates.</summary>
    Vector2 Desktop(Vector2 p) => GlobalPosition + p + Offset; public Vector2 Offset;

    // ---- open programs ----
    List<AppWindow> _wins = new();
    async Task Watch()
    {
        if (_busy) return; _busy = true; try { var w = await Task.Run(Programs.Windows); if (Env.Preview) w = new() { new(1, "Budget 2027.xlsx - Excel", 1, "EXCEL", "", false), new(2, "Inbox - Outlook", 2, "OUTLOOK", "", false) }; if (!IsInstanceValid(this)) return; var s = string.Join("|", w.OrderBy(x => x.Handle).Select(x => x.Handle + x.Title + x.Minimized)) + Agent.Policy.Obj("dock").ToJsonString(); if (s == _state) return; _state = s; _wins = w; Build(); } finally { _busy = false; }
    }

    // ---- magnification ----
    public override void _Input(InputEvent e)
    {
        if (e is not InputEventMouseMotion m || Look.Effects == "light" && false) return; var p = GetGlobalTransform().AffineInverse() * m.Position; var was = Hovering; float top = Hovering ? Size.Y - Below - Max - 16 : Size.Y - Below - Pill;
        bool on = p.Y >= top && p.Y <= Size.Y && p.X >= _left - 6 && p.X <= _left + _width + 6 && !(Overlay.I?.Any ?? false); _pointer = on ? p.X : float.NaN; if (was != Hovering) Outline?.Invoke();
    }
    public void Leave() { if (!Hovering) return; _pointer = float.NaN; Outline?.Invoke(); }
    public override void _Notification(int what) { if (what == NotificationWMMouseExit) Leave(); if (what == NotificationResized && _items.Count > 0) Place(true); }
    public override void _Process(double d) { _t += d; if (_t >= 1) { _t = 0; _ = Watch(); } Place(false, d); }
    void Place(bool now, double d = 0)
    {
        bool still = Look.Effects == "light"; bool moving = now;
        for (int i = 0; i < _items.Count; i++)
        {
            var it = _items[i]; if (it.Rule) continue; float k = Hovering && !still ? Math.Max(0, 1 - Math.Abs(_pointer - it.X) / Reach) : 0; it.S.Target = 1 + ((float)Max / Base - 1) * (0.5f - 0.5f * Mathf.Cos(Mathf.Pi * k)); if (!it.S.Done) { it.S.Step(d); moving = true; }
        }
        Tip(); if (!moving) return;
        float w = _items.Sum(i => i.Rule ? 9 : Base * i.S.Value) + Gap * (_items.Count - 1) + Side * 2; _width = w; _left = Mathf.Round((Size.X - w) / 2); float x = _left + Side, bottom = Size.Y - Below - (Pill - Base) / 2f - 1;
        foreach (var it in _items)
        {
            if (it.Rule) { it.Dot.Position = new Vector2(x + 4, bottom - Base + 8); it.Dot.Size = new Vector2(1, Base - 16); it.X = x + 4; x += 9 + Gap; continue; }
            float s = Base * it.S.Value; it.X = x + s / 2; it.Hit.PivotOffset = new Vector2(Max / 2f, it.Hit.PivotOffset.Y == 0 ? Max : it.Hit.PivotOffset.Y); it.Hit.Scale = new Vector2(s / Max, s / Max); it.Hit.Size = new Vector2(Max, Max); it.Hit.Position = new Vector2(it.X - Max / 2f, bottom - Max); it.Dot.Position = new Vector2(it.X - (it.Wins.Count > 1 ? 5 : 2), Size.Y - Below - 6); it.Dot.Size = new Vector2(it.Wins.Count > 1 ? 10 : 4, 4); x += s + Gap;
        }
        var r = PillRect; _glass!.Position = r.Position; _glass.Size = r.Size; _edge!.Position = r.Position; _edge.Size = r.Size; if (now) Outline?.Invoke();
    }
    void Tip()
    {
        var o = Hovering ? _items.Where(i => !i.Rule).OrderBy(i => Math.Abs(i.X - _pointer)).FirstOrDefault(i => Math.Abs(i.X - _pointer) < Base * i.S.Value / 2 + Gap / 2) : null; if (_tip == null) return; if (o == null) { if (_tip.Visible) _tip.Visible = false; _over = null; return; }
        if (o != _over) { _over = o; _tipText!.Text = o.Name.Length > 46 ? o.Name[..44] + "…" : o.Name; _tip.Visible = true; _tip.Size = Vector2.Zero; } var s = _tip.GetCombinedMinimumSize(); _tip.Position = new Vector2(Mathf.Clamp(o.X - s.X / 2, 0, Math.Max(0, Size.X - s.X)), Size.Y - Below - 9 - Base * o.S.Value - s.Y - 8);
    }
    public void SetPart(Rect2 r) => _glass?.SetPart(r);
}

/// <summary>The dock's own window on Windows: above all programs, never takes the focus, and lets clicks through beside the pill.</summary>
public partial class DockWindow : Window
{
    readonly Dock _dock; double _t; bool _up; public DockWindow(Dock d) { _dock = d; Title = "NEXUS-GRID dock"; Borderless = true; Unresizable = true; Transparent = true; TransparentBg = true; AlwaysOnTop = true; Unfocusable = true; Transient = false; Visible = false; }
    public override void _Ready() { _dock.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(_dock); _dock.Outline = Outline; MouseExited += _dock.Leave; Look.Changed += Part; TreeExiting += () => Look.Changed -= Part; Fit(); }
    public void Fit()
    {
        int sc = DisplayServer.GetPrimaryScreen(); var p = DisplayServer.ScreenGetPosition(sc); var z = DisplayServer.ScreenGetSize(sc); var k = GetTree().Root.ContentScaleFactor; ContentScaleFactor = k; int h = Mathf.RoundToInt((Dock.Max + Dock.Below + Dock.Head + 20) * k);
        Position = new Vector2I(p.X, p.Y + z.Y - h); Size = new Vector2I(z.X, h); if (!Visible && !StartUp.Showing) Show(); if (Visible) DesktopWindow.Tool(this, false); _dock.Offset = new Vector2(0, (z.Y - h) / k); Part(); Outline();
        Programs.WorkArea(new Rect2I(p.X, p.Y + Mathf.RoundToInt(Header.Height * k), z.X, z.Y - Mathf.RoundToInt((Header.Height + Dock.Reserve) * k)));
    }
    void Part() { int sc = DisplayServer.GetPrimaryScreen(); float full = DisplayServer.ScreenGetSize(sc).Y; _dock.SetPart(new Rect2(0, 1 - Size.Y / full, 1, Size.Y / full)); }
    void Outline()
    {
        if (!IsInsideTree()) return; Part(); var k = ContentScaleFactor; var r = _dock.PillRect; if (r.Size.X <= 0) return; float top = _dock.Hovering ? 0 : r.Position.Y - 4, x0 = r.Position.X - (_dock.Hovering ? 60 : 4), x1 = r.End.X + (_dock.Hovering ? 60 : 4), y1 = r.End.Y + Dock.Below;
        MousePassthroughPolygon = new[] { new Vector2(x0, top) * k, new Vector2(x1, top) * k, new Vector2(x1, y1) * k, new Vector2(x0, y1) * k };
    }
    public override void _Process(double d) { _t += d; if (_t < (_up ? 0.7 : 0.15)) return; _t = 0; if (StartUp.Showing) { if (Visible) Visible = false; return; } _up = true; int sc = DisplayServer.GetPrimaryScreen(); bool full = Programs.FullScreen(new Rect2I(DisplayServer.ScreenGetPosition(sc), DisplayServer.ScreenGetSize(sc))); if (full == Visible) { Visible = !full; if (!full) DesktopWindow.Tool(this, false); } }
}
