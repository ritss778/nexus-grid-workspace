// Dialog forms: fields described in one line each, checked before sending, errors shown inside the dialog.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Ui;

public sealed class FormField
{
    public string Key = "", Label = "", Hint = "", Kind = "text", Help = ""; public bool Required; public JsonNode? Value; public List<(string id, string label)> Options = new(); public Func<JsonObject, bool>? If; public FormField[]? Row; public double Min = double.NaN, Max = double.NaN; public string[] Ext = Array.Empty<string>(); public Func<JsonObject, List<(string id, string label)>>? Dyn;
    public FormField Req() { Required = true; return this; }
    public FormField When(Func<JsonObject, bool> f) { If = f; return this; }
    public FormField Note(string h) { Help = h; return this; }
    public FormField Limits(double min, double max = double.NaN) { Min = min; Max = max; return this; }
}
/// <summary>Short names for the kinds of field.</summary>
public static class F
{
    static FormField N(string kind, string key, string label, JsonNode? v, string hint) => new() { Kind = kind, Key = key, Label = label, Value = v?.DeepClone(), Hint = hint };
    public static FormField Text(string key, string label, string? v = "", string hint = "") => N("text", key, label, v ?? "", hint);
    public static FormField Area(string key, string label, string? v = "", string hint = "") => N("area", key, label, v ?? "", hint);
    public static FormField Secret(string key, string label, string hint = "") => N("secret", key, label, "", hint);
    public static FormField Num(string key, string label, double v = 0, string hint = "") => N("num", key, label, v, hint);
    public static FormField Date(string key, string label, string? v = "") => N("date", key, label, v ?? "", "Choose a day");
    public static FormField Time(string key, string label, string? v = "") => N("time", key, label, v ?? "", "HH:MM");
    public static FormField Check(string key, string label, bool v = false) => N("check", key, label, v, "");
    public static FormField Person(string key, string label, string? v = "", string hint = "Type a name…") => N("person", key, label, v ?? "", hint);
    public static FormField People(string key, string label, string hint = "Add people…") => N("people", key, label, new JsonArray(), hint);
    public static FormField Colour(string key, string label, string v = "#0a84ff") => N("colour", key, label, v, "");
    public static FormField File(string key, string label, params string[] ext) { var f = N("file", key, label, "", "Choose a file"); f.Ext = ext; return f; }
    public static FormField Select(string key, string label, IEnumerable<(string id, string label)> o, string? v = null) { var f = N("select", key, label, null, ""); f.Options = o.ToList(); f.Value = v ?? f.Options.FirstOrDefault().id ?? ""; return f; }
    /// <summary>A choice whose options depend on the other fields.</summary>
    public static FormField Depends(string key, string label, Func<JsonObject, List<(string id, string label)>> o, string? v = null) { var f = N("select", key, label, v ?? "", ""); f.Dyn = o; return f; }
    /// <summary>Free text with suggestions (the web's datalist).</summary>
    public static FormField Suggest(string key, string label, IEnumerable<string> known, string? v = "", string hint = "") { var f = N("suggest", key, label, v ?? "", hint); f.Options = known.Where(x => x != "").Distinct().Select(x => (x, x)).ToList(); return f; }
    /// <summary>Several choices as chips; the value is an array of ids.</summary>
    public static FormField Many(string key, string label, IEnumerable<(string id, string label)> o, IEnumerable<string>? on = null) { var f = N("many", key, label, new JsonArray((on ?? Array.Empty<string>()).Select(x => (JsonNode)x).ToArray()), ""); f.Options = o.ToList(); return f; }
    public static FormField Info(string text) => new() { Kind = "info", Label = text };
    public static FormField Row(params FormField[] f) => new() { Kind = "row", Row = f };
    public static IEnumerable<(string, string)> Opts(params string[] s) => s.Select(x => (x, x == "" ? "—" : Parts.Cap(x)));
}

public static class Form
{
    static Palette P => Tokens.P;
    /// <summary>Opens a dialog. <paramref name="send"/> gets the values and returns "" when saved, or the message to show.</summary>
    public static void Open(string title, FormField[] fields, string yes, Func<JsonObject, Task<string>> send, float width = 500, string icon = "", bool danger = false)
    {
        var v = new JsonObject();
        foreach (var f in Flat(fields)) if (f.Key != "") v[f.Key] = f.Value?.DeepClone();
        var o = Overlay.I; Overlay.Layer? layer = null; var err = U.Wrap("", 13, P.Crit, 500); err.Visible = false; bool busy = false; Action refresh = () => { };
        var body = K.V(12); var watched = Flat(fields).Any(f => f.If != null || f.Dyn != null);
        void Fill()
        {
            if (!GodotObject.IsInstanceValid(body)) return;
            foreach (var c in body.GetChildren()) { body.RemoveChild(c); c.QueueFree(); }
            foreach (var f in fields) if (f.If == null || f.If(v)) body.AddChild(Make(f, v, () => { if (watched) Callable.From(refresh).CallDeferred(); }));
        }
        refresh = Fill; Fill();
        async Task Go()
        {
            if (busy) return; var e = Check(fields, v); if (e == "") { busy = true; err.Visible = false; try { e = await send(v); } catch (Exception x) { Log.W("form: " + x.Message); e = "That could not be saved."; } busy = false; }
            if (e == "") layer?.Close(); else if (GodotObject.IsInstanceValid(err)) { err.Text = e; err.Visible = true; }
        }
        var w = K.V(0); var h = K.H(10); if (icon != "") h.AddChild(Icons.Rect(icon, 18, P.Text)); h.AddChild(K.Text(title, 17, P.Text, 700).Ellipsis()); h.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => layer?.Close()).Fixed(34, 34).Center()); w.AddChild(K.Pad(22, 12, 14, 10, h)); w.AddChild(L());
        var sc = new Scroll(K.Pad(22, 14, 18, 20, body)); w.AddChild(sc); w.AddChild(K.Pad(22, 0, 22, 0, err)); w.AddChild(L());
        var ft = K.H(8); ft.Alignment = BoxContainer.AlignmentMode.End; ft.AddChild(U.Btn("Cancel", () => layer?.Close())); ft.AddChild(danger ? U.Btn(yes, () => _ = Go(), "", "danger") : U.Primary(yes, () => _ = Go(), "lucide:check")); w.AddChild(K.Pad(16, 12, 16, 12, ft));
        var pn = K.Panel(Overlay.SheetBox(12), w); width = Math.Min(width, o.Size.X - 32); float hgt = 0; layer = o.Show("form", pn, new Rect2((o.Size.X - width) / 2, 60, width, 300), o.Size / 2, true);
        void Size() { if (!GodotObject.IsInstanceValid(pn)) return; float want = Math.Min(body.GetCombinedMinimumSize().Y + 34 + 118 + (err.Visible ? err.GetCombinedMinimumSize().Y + 8 : 0), o.Size.Y - 48); if (Math.Abs(want - hgt) < 1) return; hgt = want; pn.CustomMinimumSize = new Vector2(width, want); pn.Size = new Vector2(width, want); pn.Position = new Vector2((o.Size.X - width) / 2, Math.Max(24, (o.Size.Y - want) * 0.42f)); }
        var tick = new Godot.Timer { WaitTime = 0.03, Autostart = true }; tick.Timeout += Size; w.AddChild(tick); Callable.From(Size).CallDeferred();
        Callable.From(() => { if (GodotObject.IsInstanceValid(body)) First(body)?.GrabFocus(); }).CallDeferred();
    }
    static LineEdit? First(Node n) { foreach (var c in n.GetChildren()) { if (c is LineEdit l) return l; var x = First(c); if (x != null) return x; } return null; }
    static ColorRect L() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore };

    public static string Check(IEnumerable<FormField> fields, JsonObject v)
    {
        foreach (var f in Flat(fields))
        {
            if (f.Key == "" || f.If != null && !f.If(v)) continue; var s = v[f.Key] is JsonArray a ? (a.Count > 0 ? "x" : "") : v.Txt(f.Key).Trim();
            if (f.Required && (s == "" || f.Kind == "check" && !v.IsOn(f.Key))) return $"{f.Label}: please fill this in."; if (f.Kind == "num" && (!double.IsNaN(f.Min) && v.Dbl(f.Key) < f.Min || !double.IsNaN(f.Max) && v.Dbl(f.Key) > f.Max)) return $"{f.Label} must be {(double.IsNaN(f.Max) ? $"{f.Min} or more" : $"between {f.Min} and {f.Max}")}.";
        }
        return "";
    }
    public static IEnumerable<FormField> Flat(IEnumerable<FormField> f) => f.SelectMany(x => x.Row != null ? Flat(x.Row) : new[] { x });

    public static Control Make(FormField f, JsonObject v, Action changed)
    {
        if (f.Kind == "row") { var g = new Columns2(f.Row!.Select(_ => 1f).ToArray(), 10, 300); foreach (var x in f.Row!) if (x.If == null || x.If(v)) g.AddChild(Make(x, v, changed)); return g; }
        if (f.Kind == "info") return U.Wrap(f.Label, 12.5f, P.Muted);
        void Set(JsonNode? x) { v[f.Key] = x; changed(); }
        if (f.Kind == "check") { var r = K.H(10); r.AddChild(new Toggle(v.IsOn(f.Key), b => Set(b))); r.AddChild(U.Wrap(f.Label, 13.5f, P.Text)); var cv = K.V(4); cv.AddChild(r); if (f.Help != "") cv.AddChild(U.Wrap(f.Help, 12, P.Muted)); return cv; }
        var b = K.V(6); b.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; if (f.Label != "") { var h = K.H(4); h.AddChild(K.Text(f.Label, 12.5f, P.Text2, 600)); if (f.Required) h.AddChild(K.Text("*", 12.5f, P.Crit, 600)); b.AddChild(h); }
        switch (f.Kind)
        {
            case "area": { var t = new TextEdit { Text = v.Txt(f.Key), PlaceholderText = f.Hint, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 96), ScrollFitContentHeight = false }; Style(t); t.TextChanged += () => Set(t.Text); b.AddChild(t); break; }
            case "num": { var e = Box(new Field1(f.Hint, 14, v.Dbl(f.Key) == 0 && f.Hint != "" ? "" : v.Dbl(f.Key).ToString(CultureInfo.InvariantCulture))); e.TextChanged += s => { if (double.TryParse(s.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) Set(d); else if (s == "") Set(0); }; b.AddChild(e); break; }
            case "select": { var o = f.Dyn != null ? f.Dyn(v) : f.Options; if (o.Count > 0 && !o.Any(x => x.id == v.Txt(f.Key))) v[f.Key] = o[0].id; var s = Parts.Select(o, v.Txt(f.Key), x => Set(x), 60); s.CustomMinimumSize = new Vector2(60, Inline ? 36 : 40); s.Normal = Inline ? K.Box(P.Card, 8, P.LineHi) : K.Box(P.CardSoft, 10, P.Line); s.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; b.AddChild(s); break; }
            case "date": b.AddChild(DateBox(v.Txt(f.Key), x => Set(x))); break;
            case "time": { var e = Box(new Field1(f.Hint, 14, v.Txt(f.Key))); e.MaxLength = 5; e.TextChanged += s => { var m = System.Text.RegularExpressions.Regex.Match(s, "^([01]?\\d|2[0-3])[:.]?([0-5]\\d)$"); if (m.Success) Set($"{int.Parse(m.Groups[1].Value):00}:{m.Groups[2].Value}"); else if (s == "") Set(""); }; b.AddChild(e); break; }
            case "suggest": { var e = Box(new Field1(f.Hint, 14, v.Txt(f.Key))); e.TextChanged += s => { v[f.Key] = s; }; e.FocusExited += changed; Known.Attach(e, f.Options.Select(x => x.id).ToList(), x => v[f.Key] = x); b.AddChild(e); break; }
            case "many": { var host = K.V(0); void Chips() { foreach (var c in host.GetChildren()) c.QueueFree(); var fl = new HFlowContainer(); fl.AddThemeConstantOverride("h_separation", 6); fl.AddThemeConstantOverride("v_separation", 6); var now = v.List(f.Key).Select(x => x?.ToString() ?? "").ToList(); foreach (var (id, label) in f.Options) { var i = id; bool on = now.Contains(id); var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.14f) : P.Bg2, 6, on ? Tokens.With(P.Accent, 0.5f) : P.Line), Hover = K.Box(P.CardSoft, 6, P.LineHi) }; var r = K.H(5); if (on) r.AddChild(Icons.Rect("lucide:check", 12, P.Accent)); r.AddChild(K.Text(label, 12.5f, on ? P.Text : P.Text2, 600)); h.AddChild(K.Pad(10, 5, 10, 5, r)); h.Click = () => { if (!now.Remove(i)) now.Add(i); Set(new JsonArray(now.Select(x => (JsonNode)x).ToArray())); Callable.From(() => { if (GodotObject.IsInstanceValid(host)) Chips(); }).CallDeferred(); }; fl.AddChild(h); } host.AddChild(fl); } Chips(); b.AddChild(host); break; }
            case "person": case "people": b.AddChild(new PeopleBox(f, v, Set)); break;
            case "colour": { var pb = new ColorPickerButton { Color = Tokens.Hex(v.Txt(f.Key, "#0a84ff")), EditAlpha = false, CustomMinimumSize = new Vector2(0, 40) }; pb.ColorChanged += c => Set("#" + c.ToHtml(false)); b.AddChild(pb); break; }
            case "file": { Hit h = null!; h = U.Btn(v.Txt(f.Key) == "" ? f.Hint : System.IO.Path.GetFileName(v.Txt(f.Key)), () => FilePicker.Open(f.Label, f.Ext, "Documents", x => Set(x)), "lucide:paperclip"); h.CustomMinimumSize = new Vector2(0, 40); b.AddChild(h); if (true) { var t = K.Text(v.Txt(f.Key) == "" ? "" : System.IO.Path.GetFileName(v.Txt(f.Key)), 12, P.Muted); b.AddChild(t); var tm = new Godot.Timer { WaitTime = 0.3, Autostart = true }; tm.Timeout += () => t.Text = System.IO.Path.GetFileName(v.Txt(f.Key)); b.AddChild(tm); } break; }
            default: { var e = Box(new Field1(f.Hint, 14, v.Txt(f.Key), f.Kind == "secret")); e.TextChanged += s => { v[f.Key] = s; }; e.FocusExited += changed; b.AddChild(e); break; }
        }
        if (f.Help != "") b.AddChild(U.Wrap(f.Help, 12, P.Muted)); return b;
    }
    public static Field1 Box(Field1 e) { e.Boxed(); var bg = Inline ? P.Bg : P.CardSoft; float r = Inline ? 8 : 10; var n = K.Box(bg, r, P.Line, 1, Inline ? 12 : 10, 7); var fo = K.Box(bg, r, P.Accent, 1, Inline ? 12 : 10, 7); fo.ShadowColor = Tokens.With(P.Accent, 0.22f); fo.ShadowSize = 3; e.AddThemeStyleboxOverride("normal", n); e.AddThemeStyleboxOverride("focus", fo); e.CustomMinimumSize = new Vector2(0, Inline ? 36 : 40); return e; }
    /// <summary>True while fields are made for the page itself: lower and darker than in a dialog, as on the web.</summary>
    internal static bool Inline;
    public static void Style(TextEdit t)
    {
        t.AddThemeFontOverride("font", Fonts.Get(400)); t.AddThemeFontSizeOverride("font_size", 14); t.AddThemeColorOverride("font_color", P.Text); t.AddThemeColorOverride("font_placeholder_color", P.Muted); t.AddThemeColorOverride("caret_color", P.Text); t.AddThemeColorOverride("selection_color", Tokens.With(P.Accent, 0.35f)); t.AddThemeColorOverride("background_color", Colors.Transparent);
        var fo = K.Box(P.CardSoft, 10, P.Accent, 1, 10, 9); fo.ShadowColor = Tokens.With(P.Accent, 0.22f); fo.ShadowSize = 3; t.AddThemeStyleboxOverride("normal", K.Box(P.CardSoft, 10, P.Line, 1, 10, 9)); t.AddThemeStyleboxOverride("focus", fo); t.AddThemeStyleboxOverride("read_only", K.Box(P.Bg2, 10, P.Line, 1, 10, 9)); Scroll.Style(t.GetVScrollBar());
    }

    /// <summary>A day field with a month calendar (Monday first).</summary>
    public static Hit DateBox(string value, Action<string> set, float width = 60, bool clear = true)
    {
        Hit h = null!; var t = K.Text(value == "" ? "Choose a day" : Fmt.Full(value), 14, value == "" ? P.Muted : P.Text).Ellipsis(); var r = K.H(8); r.AddChild(Icons.Rect("lucide:calendar", 15, P.Muted)); r.AddChild(t);
        h = new Hit { Normal = K.Box(P.CardSoft, 10, P.Line), Hover = K.Box(P.CardSoft, 10, P.LineHi) }; h.AddChild(K.Pad(10, 0, 10, 0, r)); h.CustomMinimumSize = new Vector2(width, 40); h.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        h.Click = () => Calendar(h, value, x => { value = x; t.Text = x == "" ? "Choose a day" : Fmt.Full(x); t.LabelSettings.FontColor = x == "" ? P.Muted : P.Text; set(x); }, clear); return h;
    }
    public static void Calendar(Control anchor, string value, Action<string> set, bool clear)
    {
        var m = Fmt.D(value) ?? DateTime.Today; m = new DateTime(m.Year, m.Month, 1); var v = K.V(6); Overlay.Layer? l = null;
        void Fill()
        {
            foreach (var c in v.GetChildren()) { v.RemoveChild(c); c.QueueFree(); }
            var top = K.H(4); var tt = K.Text(m.ToString("MMMM yyyy", CultureInfo.InvariantCulture), 14, P.Text, 650).Grow(); top.AddChild(K.Pad(6, 0, 0, 0, tt).Grow()); top.AddChild(Sidebar.IconButton("lucide:chevron-left", 15, "Earlier", () => { m = m.AddMonths(-1); Callable.From(Fill).CallDeferred(); }).Fixed(30, 30)); top.AddChild(Sidebar.IconButton("lucide:chevron-right", 15, "Later", () => { m = m.AddMonths(1); Callable.From(Fill).CallDeferred(); }).Fixed(30, 30)); v.AddChild(top);
            var g = new GridContainer { Columns = 7 }; g.AddThemeConstantOverride("h_separation", 2); g.AddThemeConstantOverride("v_separation", 2); foreach (var d in "MTWTFSS") { var x = K.Text(d.ToString(), 11, P.Muted, 600); x.HorizontalAlignment = HorizontalAlignment.Center; x.CustomMinimumSize = new Vector2(34, 22); g.AddChild(x); }
            var s = m.AddDays(-(((int)m.DayOfWeek + 6) % 7)); for (int i = 0; i < 42; i++) { var d = s.AddDays(i); bool on = Fmt.Iso(d) == value, today = d == DateTime.Today, other = d.Month != m.Month; var h = new Hit { Normal = K.Box(on ? P.Accent : Colors.Transparent, 8, today && !on ? P.Accent : null), Hover = K.Box(on ? P.Accent : P.CardSoft, 8) }; var x = K.Text(d.Day.ToString(), 13, on ? P.OnAccent : other ? Tokens.With(P.Muted, 0.5f) : P.Text, on || today ? 650 : 400); x.HorizontalAlignment = HorizontalAlignment.Center; h.AddChild(x); h.CustomMinimumSize = new Vector2(34, 32); h.Click = () => { l?.Close(); set(Fmt.Iso(d)); }; g.AddChild(h); } v.AddChild(g);
            var f = K.H(6); f.AddChild(U.Small("Today", () => { l?.Close(); set(Fmt.Iso(DateTime.Today)); })); if (clear) f.AddChild(U.Small("Clear", () => { l?.Close(); set(""); })); v.AddChild(f);
        }
        Fill(); var a = anchor.GetGlobalRect(); var o = Overlay.I; float y = a.End.Y + 4; if (y + 320 > o.Size.Y) y = Math.Max(8, a.Position.Y - 324); l = o.Show("calendar", K.Panel(Overlay.SheetBox(12, 10), v), new Rect2(Mathf.Clamp(a.Position.X, 8, o.Size.X - 280), y, 0, 0), a.GetCenter(), false);
    }
}

/// <summary>One or several people, found while typing (the same search as the web's pickers, so only people this person may see).</summary>
public partial class PeopleBox : VBoxContainer
{
    readonly FormField _f; readonly JsonObject _v; readonly Action<JsonNode?> _set; double _wait = -1; Field1 _q = null!; VBoxContainer _hits = null!; HFlowContainer _chips = null!; readonly Dictionary<string, string> _names = new(); static Palette P => Tokens.P; bool Many => _f.Kind == "people";
    public PeopleBox(FormField f, JsonObject v, Action<JsonNode?> set) { _f = f; _v = v; _set = set; AddThemeConstantOverride("separation", 6); }
    public override void _Ready() { _chips = new HFlowContainer(); _chips.AddThemeConstantOverride("h_separation", 6); _chips.AddThemeConstantOverride("v_separation", 6); AddChild(_chips); _q = Form.Box(new Field1(_f.Hint)); AddChild(_q); _hits = K.V(2); AddChild(_hits); _q.TextChanged += _ => _wait = 0.16; Fill(); }
    List<string> Now() => Many ? _v.List(_f.Key).Select(x => x is JsonObject o ? o.Txt("key") : x?.ToString() ?? "").ToList() : _v.Txt(_f.Key) is { Length: > 0 } s ? new() { s } : new();
    void Put(List<string> l) { if (Many) _set(new JsonArray(l.Select(x => (JsonNode)x).ToArray())); else _set(l.LastOrDefault() ?? ""); if (IsInsideTree()) Fill(); }
    void Fill()
    {
        foreach (var c in _chips.GetChildren()) c.QueueFree(); var now = Now(); _chips.Visible = now.Count > 0; _q.Visible = Many || now.Count == 0;
        foreach (var k in now) { var h = new Hit { Normal = K.Box(P.Bg2, 8, P.Line), Hover = K.Box(P.CardSoft, 8, P.LineHi), Tip = "Remove", Click = () => Put(Now().Where(x => x != k).ToList()) }; var r = K.H(6); r.AddChild(Avatar.Make(_names.GetValueOrDefault(k, k), k, null, 20, true)); r.AddChild(K.Text(_names.GetValueOrDefault(k, k), 13, P.Text, 500)); r.AddChild(Icons.Rect("lucide:x", 12, P.Muted)); h.AddChild(K.Pad(6, 4, 8, 4, r)); _chips.AddChild(h); }
    }
    public override void _Process(double d) { if (_wait < 0) return; _wait -= d; if (_wait < 0) _ = Find(_q.Text.Trim()); }
    async Task Find(string q)
    {
        foreach (var c in _hits.GetChildren()) c.QueueFree(); if (q.Length < 2) return; var r = await Api.Get("/directory/search?kind=user&limit=10&q=" + Uri.EscapeDataString(q)); if (!IsInstanceValid(this) || _q.Text.Trim() != q) return; foreach (var c in _hits.GetChildren()) c.QueueFree(); var now = Now();
        foreach (var x in (r as JsonArray ?? r.List("items")).Where(x => x.Txt("kind", "user") == "user" && !now.Contains(x.Txt("key"))).Take(6)) { var key = x.Txt("key"); var name = x.Txt("label"); var h = new Hit { Normal = K.Box(P.CardSoft, 8, P.Line), Hover = K.Box(P.CardSoft.Lightened(0.04f), 8, P.Accent), Click = () => { _names[key] = name; _q.Text = ""; foreach (var c in _hits.GetChildren()) c.QueueFree(); Put(Now().Append(key).ToList()); } }; var rw = K.H(8); rw.AddChild(Avatar.Make(name, key, null, 24, true)); rw.AddChild(K.Text(name, 13, P.Text, 600)); rw.AddChild(K.Text(Fmt.Join(key, x.Txt("sub")), 12, P.Muted).Ellipsis()); h.AddChild(K.Pad(8, 5, 8, 5, rw)); _hits.AddChild(h); }
    }
}
