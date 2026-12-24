// The dock: the apps IT allows for this person (dashboard policy), then programs that are open. Icons grow under the pointer on
// critically damped springs that follow it every frame; with "light" effects they stay still. Each person chooses its side of the
// screen, size and hiding, drags icons into order and off the dock (Data/DockPrefs.cs, settings page /pc/dock). On Windows it is a small window of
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
    /// <summary>Icon size and how far it grows, the pill's thickness, its distance to the edge, room for the name beside an icon.</summary>
    public static int Base => DockPrefs.Icon; public static int Max => Mathf.RoundToInt(Base * (1 + DockPrefs.Zoom / 100f)); public static int Pill => Base + 18; public const int Below = 10, Head = 44, SideHead = 300; const float Gap = 10, Side = 12; static float Reach => Base * 2.56f;
    static string Edge => DockPrefs.Edge; static bool Upright => Edge != "bottom"; static bool Fixed => DockPrefs.Show == "always";
    /// <summary>Space at the bottom, left and right of the display that the dock keeps for itself while it is always shown.</summary>
    public static int Reserve => Fixed && !Upright ? Pill + Below + 8 : 10;
    public static int InsetLeft => Fixed && Edge == "left" ? Pill + Below + 8 : 0; public static int InsetRight => Fixed && Edge == "right" ? Pill + Below + 8 : 0;
    static Palette P => Tokens.P;
    sealed class Item { public string Key = "", Name = ""; public Control Tile = null!; public Hit Hit = null!; public Panel Dot = null!; public Spring S = new(1, 0.17f); public JsonObject? App; public List<AppWindow> Wins = new(); public bool Rule; public float X, Hop, Off; public string Exe = ""; }
    readonly List<Item> _items = new(); Frost? _glass; Panel? _edge; PanelContainer? _tip; Label? _tipText; float _pointer = float.NaN, _left, _width, _fit = 1; double _t = 1, _away; string _state = "?"; Item? _over; bool _busy;
    Item? _press, _drag; float _pressAt, _dragAt, _dragOut; bool _dragged, _out; Spring _hide = new(0, 0.24f);
    static readonly Dictionary<string, Texture2D?> Pics = new(); static readonly HashSet<string> Asked = new();
    /// <summary>Raised when the pill's outline or the hover state changes, so the dock's window can let clicks through elsewhere.</summary>
    public Action? Outline; public Rect2 PillRect => At(_left, Below - Away, _width, Pill); public bool Hovering => !float.IsNaN(_pointer);
    /// <summary>Slid off the screen: only a thin strip at the edge still answers.</summary>
    public bool Gone => _hide.Value > 0.98f && _hide.Target == 1; float Away => _hide.Value * (Pill + Below + 14);

    // The dock is laid out along its edge ("along") and inwards from it ("out"); these turn that into a place on the screen.
    float Length => Upright ? Size.Y : Size.X;
    Rect2 At(float along, float from, float len, float thick) => Edge switch { "left" => new(from, along, thick, len), "right" => new(Size.X - from - thick, along, thick, len), _ => new(along, Size.Y - from - thick, len, thick) };
    float Along(Vector2 p) => Upright ? p.Y : p.X; float Out(Vector2 p) => Edge switch { "left" => p.X, "right" => Size.X - p.X, _ => Size.Y - p.Y };

    public override void _Ready() { MouseFilter = MouseFilterEnum.Pass; Agent.Changed += Policy; if (DockPrefs.Show == "auto") _hide.Value = _hide.Target = 1; Build(); }
    public override void _ExitTree() => Agent.Changed -= Policy;
    void Policy() => Callable.From(() => { if (IsInstanceValid(this)) { _state = "?"; _t = 1; } }).CallDeferred();
    public void Restyle() { Build(); }

    /// <summary>Works out again which icons there are; keeps the springs of those that stay.</summary>
    void Build()
    {
        var old = _items.ToDictionary(i => i.Key, i => i.S); _items.Clear(); _over = _press = _drag = null; foreach (var c in GetChildren()) { RemoveChild(c); c.QueueFree(); } if (!Env.Windows) Visible = DockPrefs.Show != "off";
        _glass = new Frost(Tokens.With(P.Dark ? Tokens.Hex("#111722") : Colors.White, P.Dark ? 0.72f : 0.7f), 22); AddChild(_glass); _edge = new Panel { MouseFilter = MouseFilterEnum.Ignore }; var eb = K.Box(Colors.Transparent, 22, P.Dark ? new Color(1, 1, 1, 0.13f) : new Color(0, 0, 0, 0.09f)); eb.ShadowColor = new Color(0, 0, 0, P.Dark ? 0.32f : 0.12f); eb.ShadowSize = 10; eb.ShadowOffset = new Vector2(0, 3); eb.DrawCenter = false; _edge.AddThemeStyleboxOverride("panel", eb); AddChild(_edge);
        var menu = AppTile.Make("lucide:layout-grid", P.Accent, Max); var home = new Item { Key = "launcher", Name = "Launcher", Tile = menu }; Add(home, () => ShellView.I?.Run("launcher"), () => Setup(home));
        var wins = _wins; var apps = DockPrefs.Apps(); var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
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
        var h = new Hit { Normal = K.Empty(), Hover = K.Empty(), Down = K.Empty(), Click = () => { if (!_dragged) tap(); }, FocusMode = FocusModeEnum.None }; h.AddChild(it.Tile); it.Hit = h; it.Tile.SizeFlagsHorizontal = it.Tile.SizeFlagsVertical = SizeFlags.Fill;
        h.GuiInput += e =>
        {
            if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right }) { menu?.Invoke(); h.AcceptEvent(); }
            else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Middle }) { Open(it); h.AcceptEvent(); }
            else if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b) h.Modulate = b.Pressed ? new Color(0.8f, 0.8f, 0.8f) : Colors.White;
        };
        it.Dot = new Panel { MouseFilter = MouseFilterEnum.Ignore, Visible = it.Wins.Count > 0 }; it.Dot.AddThemeStyleboxOverride("panel", K.Box(P.AccentInk, 2)); AddChild(h); AddChild(it.Dot); _items.Add(it);
    }

    static readonly Dictionary<string, (string icon, string hue)> Known = new() { ["files"] = ("lucide:folder-open", "#0ea5e9"), ["folder"] = ("lucide:folder-open", "#0ea5e9"), ["globe"] = ("lucide:globe", "#3b82f6"), ["home"] = ("home", "#10b981"), ["sliders"] = ("lucide:settings", "#8b5cf6"), ["server"] = ("lucide:server", "#f97316"), ["mail"] = ("lucide:mail", "#3b82f6"), ["chat"] = ("lucide:message-circle", "#6366f1"), ["file"] = ("lucide:file-text", "#2563eb"), ["table"] = ("lucide:table", "#16a34a"), ["calculator"] = ("lucide:calculator", "#f59e0b") };
    /// <summary>The program's own icon on a light plate, or a tile in the dashboard's style while there is none.</summary>
    static Control Face(string exe, string icon, string id)
    {
        if (icon == "kilo-store") { var s = new MarginContainer { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(Max, Max) }; var pic = AppTile.Pic("/app/icons/brand/kilo-store.webp", 1); s.AddChild(pic); return s; }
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
        if (it.Wins.Count == 1) { Programs.Toggle(it.Wins[0]); return; } if (it.Wins.Count > 1) { Menu(it); return; } Open(it);
    }
    /// <summary>Starts it, also when it is open already (middle click, "New window").</summary>
    void Open(Item it)
    {
        if (it.App == null) return; var err = Programs.Start(it.App, p => ShellView.I?.Navigate(p)); if (err != "") Overlay.I.Toast(err, true); else if (it.App.Str("kind") is "exe" or "rdp") Bounce(it);
    }
    /// <summary>Win+1 to Win+9: the app at that place, counted from the launcher.</summary>
    public void Number(int n) { var l = _items.Where(i => !i.Rule && i.Key != "launcher").ToList(); if (n < 1 || n > l.Count) return; var it = l[n - 1]; if (it.Wins.Count > 0) Programs.Toggle(it.Wins[0]); else Open(it); }
    /// <summary>A short hop while the program starts, so a click is seen to have worked.</summary>
    void Bounce(Item it) { if (Look.Effects == "light") return; var tw = CreateTween(); tw.SetTrans(Tween.TransitionType.Quad); tw.TweenMethod(Callable.From<float>(v => { it.Hop = v; Place(true); }), 0f, 12f, 0.16).SetEase(Tween.EaseType.Out); tw.TweenMethod(Callable.From<float>(v => { it.Hop = v; Place(true); }), 12f, 0f, 0.2).SetEase(Tween.EaseType.In); }
    void Menu(Item it)
    {
        var l = new List<(string, string, Action?, bool)>(); foreach (var w in it.Wins.Take(10)) { var x = w; l.Add((w.Minimized ? "lucide:minus" : "lucide:app-window", w.Title, () => Programs.Front(x.Handle), false)); }
        if (l.Count > 0) l.Add(("", "-", null, false));
        if (it.App != null) { l.Add(("lucide:plus", it.App.Str("kind") == "exe" ? "New window" : "Open", () => Open(it), false)); l.Add(("lucide:pin-off", "Remove from the dock", () => TakeOff(it), false)); }
        else if (it.Wins.Count > 0 && DockPrefs.CanPin(it.Wins[0].Path)) { var w = it.Wins[0]; l.Add(("lucide:pin", "Keep in the dock", () => { DockPrefs.PinProgram(w.Path, w.Process); Build(); }, false)); }
        l.Add(("lucide:settings", "Dock settings", () => ShellView.I?.Navigate("/pc/dock"), false));
        if (it.Wins.Count > 0) l.Add(("lucide:x", it.Wins.Count > 1 ? "Close all windows" : "Close", () => { foreach (var w in it.Wins) Programs.Close(w); }, true)); Popup(it.X, l, it.Name);
    }
    /// <summary>The dock's own menu: right click on the launcher or between the icons.</summary>
    void Setup(Item? it) => Setup(it?.X ?? (Hovering ? _pointer : Length / 2));
    void Setup(float at)
    {
        void Do(Action a) { a(); ShellView.I?.DockChanged(); } string On(bool on, string icon) => on ? "lucide:check" : icon;
        Popup(at, new()
        {
            (On(Edge == "bottom", "lucide:panel-bottom"), "At the bottom", () => Do(() => DockPrefs.Edge = "bottom"), false), (On(Edge == "left", "lucide:panel-left"), "On the left", () => Do(() => DockPrefs.Edge = "left"), false), (On(Edge == "right", "lucide:panel-right"), "On the right", () => Do(() => DockPrefs.Edge = "right"), false), ("", "-", null, false),
            ("lucide:zoom-in", "Larger", Base >= DockPrefs.MaxIcon ? null : () => Do(() => DockPrefs.Icon = Base + 6), false), ("lucide:zoom-out", "Smaller", Base <= DockPrefs.MinIcon ? null : () => Do(() => DockPrefs.Icon = Base - 6), false),
            (On(!Fixed, "lucide:eye-off"), "Hide automatically", () => Do(() => DockPrefs.Show = Fixed ? "auto" : "always"), false), ("", "-", null, false), ("lucide:settings", "Dock settings", () => ShellView.I?.Navigate("/pc/dock"), false),
        }, "Dock");
    }
    void Popup(float along, List<(string, string, Action?, bool)> l, string title)
    {
        // the menu opens in the desktop's layer: give it the icon's place there
        var r = At(along - (Upright ? 20 : 120), Below, Upright ? 40 : 240, Pill); float h = 41 + l.Sum(x => x.Item2 == "-" ? 11 : 34); var o = Desktop(r.Position); var at = new Control { MouseFilter = MouseFilterEnum.Ignore }; Overlay.I.AddChild(at); at.GlobalPosition = o; at.Size = new Vector2(240, 4);
        Overlay.I.Menu("dock", at, l, 260, false, title, true, Upright ? new Vector2(Edge == "left" ? o.X + Pill + 10 : o.X - 270, o.Y + 20 - h / 2) : null); at.QueueFree();
    }
    void TakeOff(Item it)
    {
        if (it.App == null) return; var back = DockPrefs.Remove(it.App.Str("id")); Build(); Overlay.I.Toast(it.Name + " is off the dock", false, "Undo", () => { back(); Build(); });
    }
    /// <summary>A point of the dock in the desktop's coordinates.</summary>
    Vector2 Desktop(Vector2 p) => GlobalPosition + p + Offset; public Vector2 Offset;

    // ---- open programs ----
    List<AppWindow> _wins = new();
    async Task Watch()
    {
        if (_busy) return; _busy = true; try { var w = await Task.Run(Programs.Windows); if (Env.Preview) w = new() { new(1, "Budget 2027.xlsx - Excel", 1, "EXCEL", "", false), new(2, "Inbox - Outlook", 2, "OUTLOOK", "", false) }; if (!IsInstanceValid(this)) return; var s = string.Join("|", w.OrderBy(x => x.Handle).Select(x => x.Handle + x.Title + x.Minimized)) + Agent.Policy.Obj("dock").ToJsonString(); if (s == _state || _press != null) return; _state = s; _wins = w; Build(); } finally { _busy = false; }
    }

    // ---- pointer: magnification, moving icons, coming out of hiding ----
    public override void _Input(InputEvent e)
    {
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b)
        {
            // a quick click can arrive before the move that led to it, so the press counts where it happened and not at the last known spot
            if (b.Pressed && Hovering && Out(Local(b.Position)) <= Below + Max) _pointer = Mathf.Clamp(Along(Local(b.Position)), _left, _left + _width);
            if (b.Pressed) { _dragged = false; _press = Hovering && Out(Local(b.Position)) <= Below + Max ? _items.FirstOrDefault(i => i.App != null && Math.Abs(i.X - _pointer) < Size1(i) / 2) : null; _pressAt = _pointer; }
            else { var d = _drag; bool off = _out; _press = _drag = null; _out = false; if (d != null) Dropped(d, off); }
            return;
        }
        if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right } r && Hovering && Out(Local(r.Position)) is >= Below and <= 200 && Free(_pointer)) { Setup((Item?)null); GetViewport().SetInputAsHandled(); return; }
        if (e is not InputEventMouseMotion m) return; var p = Local(m.Position); float a = Along(p), o = Out(p); var was = Hovering;
        if (_press != null && (m.ButtonMask & MouseButtonMask.Left) == 0) { _press = _drag = null; _out = false; }        // the release was lost (the display was locked, another window took over)
        if (_press != null)
        {
            if (_drag == null && (Math.Abs(a - _pressAt) > 8 || o > Below + Max + 24)) { _drag = _press; _dragged = true; _drag.Hit.ZIndex = 2; }
            if (_drag != null) { _dragAt = a; _dragOut = o; _out = o > Below + Max + 70; _pointer = Mathf.Clamp(a, _left, _left + _width); Shift(); Place(true); return; }
        }
        float top = _hide.Target == 1 ? 3 : Hovering ? Below + Max + 16 : Below + Pill;
        bool on = DockPrefs.Show != "off" && o >= -1 && o <= top && a >= _left - 6 && a <= _left + _width + 6 && !(Overlay.I?.Any ?? false); _pointer = on ? a : float.NaN; if (was != Hovering) Outline?.Invoke();
    }
    Vector2 Local(Vector2 p) => GetGlobalTransform().AffineInverse() * p;
    /// <summary>Where an app's icon is now, in the dock's coordinates.</summary>
    public Rect2 Spot(string id) => _items.FirstOrDefault(i => i.Key == "a:" + id) is { } i ? new(i.Hit.Position, i.Hit.Size * i.Hit.Scale) : default;
    static float Size1(Item i) => Base * i.S.Value + Gap;
    bool Free(float a) => !_items.Any(i => !i.Rule && Math.Abs(i.X - a) < Size1(i) / 2 - Gap / 2);
    /// <summary>The dragged icon changes places with the one it lies over; the others glide.</summary>
    void Shift()
    {
        if (_drag == null || _out) return; var to = _items.Where(i => i.App != null).OrderBy(i => Math.Abs(i.X - _dragAt)).First(); if (to == _drag) return; int from = _items.IndexOf(_drag), at = _items.IndexOf(to);
        if (Math.Abs(_dragAt - to.X) > Base / 2f) return; var was = _items.ToDictionary(i => i, i => i.X); _items.RemoveAt(from); _items.Insert(at, _drag); Place(true); foreach (var i in _items) i.Off += was[i] - i.X;
    }
    void Dropped(Item d, bool off)
    {
        if (IsInstanceValid(d.Hit)) d.Hit.ZIndex = 0; if (off) { TakeOff(d); return; }
        DockPrefs.Order = _items.Where(i => i.App != null).Select(i => i.App!.Str("id")).ToList(); d.Off = _dragAt - d.X; Place(true); Outline?.Invoke();
    }
    public void Leave() { if (!Hovering || _drag != null) return; _pointer = float.NaN; Outline?.Invoke(); }
    public override void _Notification(int what) { if (what == NotificationWMMouseExit) Leave(); if (what == NotificationResized && _items.Count > 0) Place(true); }
    public override void _Process(double d)
    {
        _t += d; if (_t >= 1) { _t = 0; _ = Watch(); }
        bool stay = DockPrefs.Show != "auto" || Hovering || _drag != null || (Overlay.I?.IsOpen("dock") ?? false); _away = stay ? 0 : _away + d; float to = stay ? 0 : _away > 0.45 ? 1 : _hide.Target; bool slid = false;
        if (to != _hide.Target) { _hide.Target = to; Outline?.Invoke(); } if (!_hide.Done) { if (Look.Effects == "light") _hide.Value = _hide.Target; else _hide.Step(d); slid = true; }
        foreach (var i in _items) if (i.Off != 0) { i.Off = Math.Abs(i.Off) < 0.5f ? 0 : i.Off * Mathf.Exp(-(float)d * 16); slid = true; }
        Place(slid, d); if (slid && _hide.Done) Outline?.Invoke();
    }
    void Place(bool now, double d = 0)
    {
        bool still = Look.Effects == "light" || Max == Base || _drag != null; bool moving = now;
        foreach (var it in _items)
        {
            if (it.Rule) continue; float k = Hovering && !still ? Math.Max(0, 1 - Math.Abs(_pointer - it.X) / Reach) : 0; it.S.Target = 1 + ((float)Max / Base - 1) * (0.5f - 0.5f * Mathf.Cos(Mathf.Pi * k)); if (!it.S.Done) { it.S.Step(d); moving = true; }
        }
        Tip(); if (!moving) return; int max = Max;
        // more icons than the edge has room for: all of them get smaller
        float rest = _items.Sum(i => i.Rule ? 9 : (float)Base) + Gap * (_items.Count - 1) + Side * 2; float w = _items.Sum(i => i.Rule ? 9 : Base * i.S.Value) + Gap * (_items.Count - 1) + Side * 2;
        _fit = Math.Min(1, Math.Max(1, Length - 24) / Math.Max(rest, w)); w *= _fit; _width = w; _left = Mathf.Round((Length - w) / 2); float x = _left + Side * _fit, foot = Below + (Pill - Base) / 2f + 1 - Away;
        foreach (var it in _items)
        {
            if (it.Rule) { var l = At(x + 4, foot + 8, 1, Base - 16); it.Dot.Position = l.Position; it.Dot.Size = l.Size; it.X = x + 4; x += (9 + Gap) * _fit; continue; }
            float s = Base * it.S.Value * _fit; it.X = x + s / 2; bool held = it == _drag; float at = held ? _dragAt : it.X + it.Off, o = held ? Mathf.Clamp(_dragOut - s / 2, foot, _out ? 4000 : foot + 16) : foot + it.Hop;
            var r = At(at - s / 2, o, s, s); it.Hit.PivotOffset = Vector2.Zero; it.Hit.Scale = new Vector2(s / max, s / max); it.Hit.Size = new Vector2(max, max); it.Hit.Position = r.Position; if (held) it.Hit.Modulate = new Color(1, 1, 1, _out ? 0.55f : 0.9f);
            float n = it.Wins.Count > 1 ? 10 : 4; var dot = At(it.X + it.Off - n / 2, Below + 2 - Away, n, 4); it.Dot.Position = dot.Position; it.Dot.Size = dot.Size; it.Dot.Visible = it.Wins.Count > 0 && !held; x += s + Gap * _fit;
        }
        var q = PillRect; _glass!.Position = q.Position; _glass.Size = q.Size; _edge!.Position = q.Position; _edge.Size = q.Size; if (now) Outline?.Invoke();
    }
    void Tip()
    {
        if (_tip == null) return; var o = _drag != null ? null : Hovering ? _items.Where(i => !i.Rule).OrderBy(i => Math.Abs(i.X - _pointer)).FirstOrDefault(i => Math.Abs(i.X - _pointer) < Size1(i) / 2) : null; if (_out && _drag != null) o = _drag; if (o == null) { if (_tip.Visible) _tip.Visible = false; _over = null; return; }
        if (o != _over || _out) { _over = o; _tipText!.Text = _out ? "Let go to remove" : o.Name.Length > 46 ? o.Name[..44] + "…" : o.Name; _tip.Visible = true; _tip.Size = Vector2.Zero; } var s = _tip.GetCombinedMinimumSize(); float len = Upright ? s.Y : s.X, thick = Upright ? s.X : s.Y;
        _tip.Position = At(Mathf.Clamp(o.X - len / 2, 0, Math.Max(0, Length - len)), Below + 9 + Base * o.S.Value * _fit + 8, len, thick).Position;
    }
    public void SetPart(Rect2 r) => _glass?.SetPart(r);
}

/// <summary>The dock's own window on Windows: above all programs, never takes the focus, and lets clicks through beside the pill.</summary>
public partial class DockWindow : Window
{
    readonly Dock _dock; double _t; bool _up; public DockWindow(Dock d) { _dock = d; Title = "KILO-Shell dock"; Borderless = true; Unresizable = true; Transparent = true; TransparentBg = true; AlwaysOnTop = true; Unfocusable = true; Transient = false; Visible = false; }
    public override void _Ready() { _dock.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(_dock); _dock.Outline = Outline; MouseExited += _dock.Leave; Look.Changed += Part; TreeExiting += () => Look.Changed -= Part; Fit(); }
    public void Fit()
    {
        int sc = DisplayServer.GetPrimaryScreen(); var p = DisplayServer.ScreenGetPosition(sc); var z = DisplayServer.ScreenGetSize(sc); var k = GetTree().Root.ContentScaleFactor; ContentScaleFactor = k; var edge = DockPrefs.Edge; int Px(float v) => Mathf.RoundToInt(v * k);
        int h = Px(Dock.Max + Dock.Below + Dock.Head + 20), w = Px(Dock.Max + Dock.Below + Dock.SideHead); var at = edge switch { "left" => Vector2I.Zero, "right" => new Vector2I(z.X - w, 0), _ => new Vector2I(0, z.Y - h) };
        Position = p + at; Size = edge == "bottom" ? new Vector2I(z.X, h) : new Vector2I(w, z.Y); if (!Visible && !StartUp.Showing && DockPrefs.Show != "off") Show(); if (Position != p + at) Position = p + at; if (Visible) DesktopWindow.Tool(this, false); _dock.Offset = (Vector2)at / k; Part(); Outline();
        GetTree().CreateTimer(0.6).Timeout += () => { if (IsInstanceValid(this) && Visible && Position != p + at) { Position = p + at; Outline(); } };        // Windows moves a new window into the work area, below the top bar
        int top = Px(Header.Height), l = Px(Dock.InsetLeft), r = Px(Dock.InsetRight), foot = DockPrefs.Show == "always" && edge == "bottom" ? Px(Dock.Reserve) : 0; Programs.WorkArea(new Rect2I(p.X + l, p.Y + top, z.X - l - r, z.Y - top - foot));
    }
    void Part() { int sc = DisplayServer.GetPrimaryScreen(); var o = DisplayServer.ScreenGetPosition(sc); Vector2 full = DisplayServer.ScreenGetSize(sc); _dock.SetPart(new Rect2((Vector2)(Position - o) / full, (Vector2)Size / full)); }
    void Outline()
    {
        if (!IsInsideTree()) return; Part(); var k = ContentScaleFactor; var r = _dock.PillRect; if (r.Size.X <= 0) return; bool h = _dock.Hovering; Vector2 all = (Vector2)Size / k; string edge = DockPrefs.Edge; float wide = h ? 60 : 4;
        // from the edge of the display to a little past the pill; to the far side of the window while icons grow and names show
        float deep = _dock.Gone ? 3 : h ? 5000 : Dock.Below + Dock.Pill + 4; Rect2 a = edge switch { "left" => new(0, r.Position.Y - wide, deep, r.Size.Y + 2 * wide), "right" => new(all.X - deep, r.Position.Y - wide, deep, r.Size.Y + 2 * wide), _ => new(r.Position.X - wide, all.Y - deep, r.Size.X + 2 * wide, deep) }; a = a.Intersection(new Rect2(Vector2.Zero, all));
        if (a.Size.X <= 0 || a.Size.Y <= 0) return; MousePassthroughPolygon = new[] { a.Position * k, new Vector2(a.End.X, a.Position.Y) * k, a.End * k, new Vector2(a.Position.X, a.End.Y) * k };
    }
    public override void _Process(double d) { _t += d; if (_t < (_up ? 0.7 : 0.15)) return; _t = 0; if (StartUp.Showing || DockPrefs.Show == "off") { if (Visible) Visible = false; return; } _up = true; int sc = DisplayServer.GetPrimaryScreen(); bool full = Programs.FullScreen(new Rect2I(DisplayServer.ScreenGetPosition(sc), DisplayServer.ScreenGetSize(sc))); if (full == Visible) { Visible = !full; if (!full) DesktopWindow.Tool(this, false); } }
}
