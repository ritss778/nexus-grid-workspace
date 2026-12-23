// Ctrl K (web: components/Palette.tsx): pages, consoles, settings and actions from the person's own navigation, plus people
// from the directory search. Arrow keys move, Enter opens.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class SearchPalette : PanelContainer
{
    static Palette P => Tokens.P;
    public Action? Close; public Action<string>? Go; public static SearchPalette? I { get; private set; }
    public void Type(string q) { if (q == "") return; _q.Text = q; _q.CaretColumn = q.Length; _cur = 0; _wait = 0.05; Fill(); }
    readonly record struct Item(string Label, string Hint, string Icon, string To, string Kind);
    static readonly List<Item> Recent = new();
    Field1 _q = null!; VBoxContainer _list = null!; Scroll _scroll = null!; HBoxContainer _tabs = null!; string _tab = "Everything"; int _cur; List<Item> _shown = new(); List<Item> _people = new(); double _wait = -1;
    public SearchPalette() { AddThemeStyleboxOverride("panel", Overlay.SheetBox(12)); }
    public override void _Ready()
    {
        I = this; var v = K.V(0); AddChild(v);
        var top = K.H(10); top.AddChild(Icons.Rect("lucide:search", 18, P.Muted)); _q = new Field1("Jump to any page, setting, console, person, ticket, asset — or ask KILO…", 15).Bare(); top.AddChild(_q); top.AddChild(Sidebar.Kbd("Esc").Center());
        top.AddChild(Parts.IconBtn("lucide:x", "Close", () => Close?.Invoke(), 32)); v.AddChild(K.Pad(14, 12, 14, 12, top)); v.AddChild(Rule());
        _tabs = K.H(6); v.AddChild(K.Pad(14, 6, 14, 6, _tabs)); v.AddChild(Rule());
        _list = K.V(4); _scroll = new Scroll(K.Pad(8, 8, 8, 8, _list)); v.AddChild(_scroll);
        _q.TextChanged += _ => { _cur = 0; _wait = 0.18; Fill(); };
        _q.GuiInput += e =>
        {
            if (e is not InputEventKey { Pressed: true } k) return;
            if (k.Keycode == Key.Down) { Move(1); AcceptQ(); } else if (k.Keycode == Key.Up) { Move(-1); AcceptQ(); } else if (k.Keycode is Key.Enter or Key.KpEnter) { if (_cur < _shown.Count) Open(_shown[_cur]); AcceptQ(); }
        };
        Fill(); Callable.From(() => _q.GrabFocus()).CallDeferred();
    }
    void AcceptQ() => _q.AcceptEvent();
    static ColorRect Rule() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore };
    public override void _Process(double d) { if (_wait < 0) return; _wait -= d; if (_wait < 0) _ = People(_q.Text.Trim()); }
    async Task People(string q)
    {
        if (q.Length < 2 || !Nav.Search.Any(e => e.Txt("to").StartsWith("/people"))) { if (_people.Count > 0) { _people = new(); Fill(); } return; }
        var d = await Api.Get("/people?q=" + Uri.EscapeDataString(q)); if (!IsInstanceValid(this) || _q.Text.Trim() != q) return;
        _people = d.List("people").Take(6).Select(p => new Item(p.Txt("name"), string.Join(" · ", new[] { p.Txt("title"), p.Txt("department"), p.Txt("ou") }.Where(x => x != "").Take(2)), "user", "/people/" + p.Txt("username"), "Person")).ToList(); Fill();
    }
    void Fill()
    {
        foreach (var c in _tabs.GetChildren()) c.QueueFree();
        foreach (var t in new[] { "Everything", "Pages", "Settings", "Consoles", "Actions" })
        {
            bool on = _tab == t; var h = new Hit { Normal = K.Box(on ? P.Accent : P.CardSoft, 13, on ? P.Accent : P.Line), Hover = K.Box(on ? P.Accent : P.CardSoft.Lightened(0.04f), 13, on ? P.Accent : P.LineHi) };
            h.AddChild(K.Pad(10, 0, 10, 0, K.Text(t, 11.5f, on ? P.OnAccent : P.Text2))); h.CustomMinimumSize = new Vector2(0, 26); h.Click = () => { _tab = t; _cur = 0; Fill(); }; _tabs.AddChild(h);
        }
        var q = _q.Text.Trim().ToLowerInvariant(); var words = q.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var all = Nav.Search.Where(e => e != null).Select(e => new Item(e.Txt("label"), e.Txt("hint"), e.Txt("icon", "circle"), e.Txt("to"), e.Txt("kind", "Page"))).Concat(Pages.PcList.All.Select(x => new Item(x.label, x.hint, "lucide:" + x.icon, x.to, x.to.StartsWith("snip") ? "Action" : "Setting"))).ToList();
        bool InTab(Item i) => _tab switch { "Pages" => i.Kind == "Page", "Settings" => i.Kind.StartsWith("Setting") || i.To.StartsWith("/settings"), "Consoles" => i.Kind == "Console" || i.To.StartsWith("/consoles"), "Actions" => i.Kind is "Action" or "Create", _ => true };
        int Score(Item i) { var l = i.Label.ToLowerInvariant(); return l == q ? 0 : l.StartsWith(q) ? 1 : l.Contains(q) ? 2 : 3; }
        var hit = all.Where(i => InTab(i) && words.All(w => (i.Label + " " + i.Hint).ToLowerInvariant().Contains(w)));
        _shown = (q == "" && _tab == "Everything" ? Recent.Take(6).Concat(hit) : (_tab == "Everything" ? _people : new()).Concat(hit.OrderBy(Score))).DistinctBy(i => i.To + i.Label).Take(60).ToList();
        if (q != "") _shown.Add(new Item($"Ask KILO: “{_q.Text.Trim()}”", "Answers from the company's own assistant", "sparkles", "/kilo?q=" + Uri.EscapeDataString(_q.Text.Trim()), "KILO"));
        foreach (var c in _list.GetChildren()) { _list.RemoveChild(c); c.QueueFree(); }
        for (int n = 0; n < _shown.Count; n++) _list.AddChild(Row(_shown[n], n));
    }
    Control Row(Item i, int n)
    {
        var on = K.Box(P.Card.Lerp(P.Accent, 0.14f), 12, Tokens.With(P.Accent, 0.42f)); var h = new Hit { Normal = n == _cur ? on : K.Box(Colors.Transparent, 12), Hover = on };
        var r = K.H(12); var tile = K.Panel(K.Box(P.CardSoft, 10), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }); tile.GetChild(0).AddChild(Icons.Rect(i.Icon, 16, P.Accent)); r.AddChild(tile.Fixed(34, 34).Center());
        var t = K.V(2); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(i.Label, 13.5f, P.Text, 650).Ellipsis()); if (i.Hint != "") t.AddChild(K.Text(i.Hint, 11.5f, P.SubText).Ellipsis()); r.AddChild(t); r.AddChild(K.Text(i.Kind, 11, P.Muted));
        h.AddChild(K.Pad(12, 0, 12, 0, r)); h.CustomMinimumSize = new Vector2(0, 57); h.Click = () => Open(i); return h;
    }
    void Move(int d)
    {
        if (_shown.Count == 0) return; var old = _cur; _cur = (_cur + d + _shown.Count) % _shown.Count; var rows = _list.GetChildren().OfType<Hit>().ToList();
        rows[old].Normal = K.Box(Colors.Transparent, 12); rows[old].Restyle(); rows[_cur].Normal = K.Box(P.Card.Lerp(P.Accent, 0.14f), 12, Tokens.With(P.Accent, 0.42f)); rows[_cur].Restyle(); _scroll.EnsureControlVisible(rows[_cur]);
    }
    void Open(Item i) { if (i.Kind != "KILO") { Recent.RemoveAll(x => x.To == i.To); Recent.Insert(0, i with { }); } Close?.Invoke(); Go?.Invoke(i.To); }
}
