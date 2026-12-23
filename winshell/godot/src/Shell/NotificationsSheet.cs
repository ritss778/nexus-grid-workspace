// Notifications (web: components/Notifications.tsx): the person's own notices and, for those allowed to see them, estate alerts.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class NotificationsSheet : PanelContainer
{
    static Palette P => Tokens.P;
    public Action? Close, Read; public Action<string>? Go;
    JsonNode? _alerts, _mine; string _cat = "all"; readonly HashSet<string> _sev = new() { "critical", "warning", "info" };
    VBoxContainer _root = null!;
    public NotificationsSheet(JsonNode? alerts, JsonNode? notices) { _alerts = alerts; _mine = notices; AddThemeStyleboxOverride("panel", Overlay.SheetBox(12)); }
    public override void _Ready() { _root = K.V(0); AddChild(_root); Fill(); _ = Refresh(); }
    async Task Refresh()
    {
        var a = Api.Can("feature:alerts") ? Api.Get("/live/alerts") : Task.FromResult<JsonNode?>(null); var n = Api.Get("/notices"); await Task.WhenAll(a, n);
        if (!IsInstanceValid(this)) return; _alerts = a.Result ?? _alerts; _mine = n.Result ?? _mine; Fill();
    }
    static Color Tone(string s) => s == "critical" ? Tokens.Hex("#ff453a") : s == "warning" ? Tokens.Hex("#ff9f0a") : Tokens.Hex("#64d2ff");
    static ColorRect Line() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore };

    void Fill()
    {
        foreach (var c in _root.GetChildren()) { _root.RemoveChild(c); c.QueueFree(); }
        var all = _alerts.List("items").Where(x => x != null).Select(x => x!).ToList();
        int N(string s) => all.Count(a => a.Txt("sev") == s);
        var head = K.H(10); var ic = K.Panel(K.Box(P.Bg2, 10, P.Line), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }); ic.GetChild(0).AddChild(Icons.Rect("bell", 19, P.Text)); head.AddChild(ic.Fixed(40, 40).Center());
        var t = K.V(2); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.AddChild(K.Text("Notifications", 17, P.Text, 700)); t.AddChild(K.Text(_alerts != null ? $"{N("critical")} critical · {N("warning")} warn · {Ago(_alerts.Dbl("generated"))}" : "Your notices", 12, P.SubText)); head.AddChild(t);
        Control mute = null!; mute = Sidebar.IconButton(Data.Mute.Quiet ? "lucide:bell-off" : "lucide:bell-ring", 15, "Mute, snooze or do not disturb", () => QuietSheet.Open(mute, _alerts?["cats"], Go)).Fixed(34, 34).Center(); head.AddChild(mute);
        head.AddChild(Sidebar.IconButton("lucide:maximize2", 15, "Open the full list", () => { Close?.Invoke(); Go?.Invoke("/inbox"); }).Fixed(34, 34).Center());
        head.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => Close?.Invoke()).Fixed(34, 34).Center());
        _root.AddChild(K.Pad(14, 14, 14, 10, head)); _root.AddChild(Line());
        if (_alerts != null)
        {
            var sum = K.H(6);
            foreach (var (s, l) in new[] { ("critical", "Critical"), ("warning", "Warning"), ("info", "Info") })
            {
                bool on = _sev.Contains(s); var tone = Tone(s); var h = new Hit { Normal = K.Box(P.CardSoft, 11, on ? tone : P.Line), Hover = K.Box(P.CardSoft.Lightened(0.03f), 11, tone) };
                var r = K.H(6); r.Alignment = BoxContainer.AlignmentMode.Center; r.AddChild(K.Text(N(s).ToString(), 14, tone, 900)); r.AddChild(K.Text(l, 12, P.Text, 600)); h.AddChild(r); h.CustomMinimumSize = new Vector2(0, 34); h.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                h.Click = () => { if (!_sev.Remove(s)) _sev.Add(s); Fill(); }; sum.AddChild(h);
            }
            _root.AddChild(K.Pad(14, 10, 14, 4, sum));
            var cats = K.H(6); void Chip(string id, string l, int n) { bool on = _cat == id; var h = new Hit { Normal = K.Box(on ? P.Accent : P.Card, 13, on ? P.Accent : P.Line), Hover = K.Box(on ? P.Accent : P.CardSoft, 13, on ? P.Accent : P.LineHi) }; h.AddChild(K.Pad(10, 0, 10, 0, K.Text($"{l} {n}", 11.5f, on ? P.OnAccent : P.Text2))); h.CustomMinimumSize = new Vector2(0, 26); h.Click = () => { _cat = id; Fill(); }; cats.AddChild(h); }
            Chip("all", "All", all.Count); foreach (var g in all.GroupBy(a => a.Txt("cat"))) Chip(g.Key, CatName(g.Key), g.Count());
            var cs = new ScrollContainer { VerticalScrollMode = ScrollContainer.ScrollMode.Disabled, HorizontalScrollMode = ScrollContainer.ScrollMode.ShowNever, CustomMinimumSize = new Vector2(0, 26) }; cs.AddThemeStyleboxOverride("panel", new StyleBoxEmpty()); cs.AddChild(cats);
            _root.AddChild(K.Pad(14, 6, 14, 10, cs)); _root.AddChild(Line());
        }
        var body = K.V(14); var mine = _mine.List("items").Where(x => x != null && !x.IsOn("read")).Select(x => x!).ToList();
        if (mine.Count > 0)
        {
            var s = K.V(6); var r = K.H(8); r.AddChild(K.Pad(8, 0, 0, 0, K.Text($"For you · {mine.Count}", 13, Tokens.Mix(P.Accent, P.Text, 0.28f), 700)).Grow());
            var mark = Parts.Btn("Mark all read", null, () => _ = Mark(null)); mark.CustomMinimumSize = new Vector2(0, 30); r.AddChild(mark); s.AddChild(r);
            foreach (var n in mine) { var n1 = n; s.AddChild(Row(n.Txt("title"), When(n.Txt("at")), "", null, () => { _ = Mark(n1.Dbl("id")); Close?.Invoke(); Go?.Invoke(n1.Txt("link", "/inbox")); })); }
            body.AddChild(s);
        }
        var shown = all.Where(a => _sev.Contains(a.Txt("sev")) && (_cat == "all" || a.Txt("cat") == _cat)).ToList();
        foreach (var g in shown.GroupBy(a => a.Txt("cat")))
        {
            var s = K.V(6); s.AddChild(K.Pad(8, 0, 0, 0, K.Text($"{CatName(g.Key)} · {g.Count()}", 13, Tokens.Mix(P.Accent, P.Text, 0.28f), 700)));
            foreach (var a in g) s.AddChild(Row(a.Txt("title", a.Txt("name")), string.Join(" · ", new[] { a.Txt("value"), a.Txt("source"), Ago(a.Dbl("since")) }.Where(x => x != "")), a.Txt("sev") == "critical" ? "CRIT" : a.Txt("sev") == "warning" ? "WARN" : "INFO", Tone(a.Txt("sev")), a.Txt("link") != "" ? () => { Close?.Invoke(); Go?.Invoke(a.Txt("link")); } : null));
            body.AddChild(s);
        }
        if (body.GetChildCount() == 0) { var e = K.V(6); e.AddChild(K.Text("You're all caught up", 15, P.Text, 650)); e.AddChild(K.Text("New notices and alerts appear here.", 13, P.Muted)); body.AddChild(K.Pad(8, 24, 8, 0, e)); }
        _root.AddChild(new Scroll(K.Pad(16, 12, 14, 16, body)));
    }
    string CatName(string c) => _alerts?["cats"]?[c] is JsonValue v ? v.ToString() : _alerts?["cats"]?[c].Txt("label", Parts.Cap(c)) ?? Parts.Cap(c);
    async Task Mark(double? id)
    {
        await Api.Post("/notices/read", id == null ? new JsonObject() : new JsonObject { ["ids"] = new JsonArray((JsonNode)(long)id.Value) }); Read?.Invoke(); if (IsInstanceValid(this)) await Refresh();
    }
    Control Row(string title, string sub, string sev, Color? tone, Action? act)
    {
        var h = new Hit { Normal = K.Box(P.CardSoft, 10, P.Line), Hover = K.Box(P.CardSoft.Lightened(0.03f), 10, P.LineHi), Tip = title }; if (act == null) h.MouseDefaultCursorShape = CursorShape.Arrow;
        var v = K.V(3); var r = K.H(8); r.AddChild(K.Text(title, 12.5f, P.Text, 600).Ellipsis()); if (sev != "") r.AddChild(K.Text(sev, 10, tone ?? P.Muted, 800)); v.AddChild(r); v.AddChild(K.Text(sub, 11.5f, P.SubText).Ellipsis());
        h.AddChild(K.Pad(10, 8, 10, 8, v)); h.Click = act; return h;
    }
    public static string Ago(double t)
    {
        if (t <= 0) return ""; var s = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - t;
        return s < 60 ? "just now" : s < 3600 ? $"{(int)(s / 60)} min ago" : s < 86400 ? $"{(int)(s / 3600)} h ago" : $"{(int)(s / 86400)} d ago";
    }
    public static string When(string iso) => DateTimeOffset.TryParse(iso, out var d) ? Ago(d.ToUnixTimeSeconds()) : iso;
}
