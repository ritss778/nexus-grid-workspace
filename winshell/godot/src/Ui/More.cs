// More page blocks: inline fields, formatted text (Markdown and the server's HTML), pictures, QR codes, translation, boards,
// month grids, time lines, log boxes and the small celebration.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Ui;

public sealed partial class U
{
    /// <summary>Form fields on the page itself, kept in <paramref name="state"/> (a field of the page) between redraws.</summary>
    public void Fields(JsonObject state, params FormField[] f)
    {
        foreach (var x in Form.Flat(f)) if (x.Key != "" && !state.ContainsKey(x.Key)) state[x.Key] = x.Value?.DeepClone();
        var watched = Form.Flat(f).Any(x => x.If != null || x.Dyn != null); var v = K.V(12); Form.Inline = true; try { foreach (var x in f) if (x.If == null || x.If(state)) v.AddChild(Form.Make(x, state, () => { if (watched) Pg?.Redraw(); })); } finally { Form.Inline = false; } Add(v);
    }
    /// <summary>Things side by side that never wrap; a weight above 0 shares the free width.</summary>
    public static HBoxContainer Side(int gap, params (Control? c, float weight)[] cells)
    {
        var h = K.H(gap); foreach (var (c, w) in cells) { if (c == null) continue; if (w > 0) { c.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; c.SizeFlagsStretchRatio = w; } else if (c.SizeFlagsVertical == Control.SizeFlags.Fill) c.Center(); h.AddChild(c); } return h;
    }
    /// <summary>The first problem of the fields ("" = all good), for the button under <see cref="Fields"/>.</summary>
    public static string Check(JsonObject state, params FormField[] f) => Form.Check(f, state);
    public void Setting(string icon, string title, string sub, Control? right) => Add(Parts.SetRow(icon, title, sub, right));
    public static Control Switch(bool on, Action<bool> set) => new Toggle(on, set);
    /// <summary>Cards or list, remembered per page.</summary>
    public Control ViewMode(string page, string dflt = "cards") => Parts.Seg(new List<(string, string, string?)> { ("cards", "Cards", "layout-grid"), ("list", "List", "list") }, Mode(page, dflt), m => { Local.Set("view-" + page, m); Pg?.Redraw(); });
    public static string Mode(string page, string dflt = "cards") => Local.Get("view-" + page, dflt);
    public Hit Person(string name, string login) => Small(name, () => Pg?.Go?.Invoke("/people/" + Uri.EscapeDataString(login)), "lucide:user");

    // ---- formatted text ----
    /// <summary>Markdown as formatted text.</summary>
    public void Markdown(string md) => Add(Rich(MdToBb(md)));
    /// <summary>Formatted text from the server (wiki pages, guides). Only known tags are used; everything else is shown as text.</summary>
    public void Html(string html) => Add(Rich(HtmlToBb(html)));
    public Control Rich(string bb, float size = 14)
    {
        var r = new RichTextLabel { BbcodeEnabled = true, FitContent = true, ScrollActive = false, SelectionEnabled = true, AutowrapMode = TextServer.AutowrapMode.WordSmart, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill, MouseFilter = Control.MouseFilterEnum.Pass, Text = bb };
        r.AddThemeFontOverride("normal_font", Fonts.Get(400)); r.AddThemeFontOverride("bold_font", Fonts.Get(650)); r.AddThemeFontOverride("italics_font", Fonts.Get(400)); r.AddThemeFontOverride("mono_font", Fonts.MonoFont); foreach (var k in new[] { "normal", "bold", "italics", "bold_italics" }) r.AddThemeFontSizeOverride(k + "_font_size", (int)size); r.AddThemeFontSizeOverride("mono_font_size", (int)size - 1);
        r.AddThemeColorOverride("default_color", P.Text2); r.AddThemeColorOverride("selection_color", Tokens.With(P.Accent, 0.35f)); r.AddThemeConstantOverride("line_separation", 4); r.AddThemeConstantOverride("table_h_separation", 14); r.AddThemeConstantOverride("table_v_separation", 5);
        r.MetaClicked += m => { var s = m.AsString(); if (s.StartsWith('/')) Pg?.Go?.Invoke(s); else if (s.StartsWith("https://") || s.StartsWith("mailto:")) Native.Launch.External(s); }; return r;
    }
    static string Esc(string s) => s.Replace("[", "[lb]");
    static string Ink => "#" + P.Text.ToHtml(false); static string Soft => "#" + P.CardSoft.ToHtml(false);
    static string Head(int n, string t) => $"[font_size={(n switch { 1 => 22, 2 => 18, 3 => 16, _ => 14 })}][color={Ink}][b]{t}[/b][/color][/font_size]";
    static string Inline(string s)
    {
        s = Esc(s); s = Regex.Replace(s, @"`([^`]+)`", m => $"[bgcolor={Soft}][code] {m.Groups[1].Value} [/code][/bgcolor]"); s = Regex.Replace(s, @"\*\*(.+?)\*\*|__(.+?)__", m => $"[color={Ink}][b]{m.Groups[1].Value}{m.Groups[2].Value}[/b][/color]"); s = Regex.Replace(s, @"(?<![\w*])\*([^*\n]+)\*(?![\w*])", "[i]$1[/i]");
        return Regex.Replace(s, @"\[lb\]([^\]]+)\]\(([^)\s]+)\)", m => $"[url={m.Groups[2].Value}][color=#{P.Accent.ToHtml(false)}]{m.Groups[1].Value}[/color][/url]");
    }
    public static string MdToBb(string md)
    {
        var o = new StringBuilder(); bool code = false; var lines = md.Replace("\r", "").Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            var l = lines[i]; if (l.TrimStart().StartsWith("```")) { code = !code; continue; } if (code) { o.Append($"[bgcolor={Soft}][code]{Esc(l)}[/code][/bgcolor]\n"); continue; }
            var h = Regex.Match(l, @"^(#{1,6})\s+(.*)"); if (h.Success) { o.Append("\n" + Head(h.Groups[1].Length, Inline(h.Groups[2].Value)) + "\n"); continue; }
            if (l.TrimStart().StartsWith("|") && i + 1 < lines.Length && Regex.IsMatch(lines[i + 1], @"^\s*\|?[\s:|-]+\|?\s*$"))
            {
                string[] Cells(string x) => x.Trim().Trim('|').Split('|').Select(c => c.Trim()).ToArray(); var hd = Cells(l); o.Append($"[table={hd.Length}]"); foreach (var c in hd) o.Append($"[cell][color={Ink}][b]{Inline(c)}[/b][/color][/cell]"); i++; while (i + 1 < lines.Length && lines[i + 1].TrimStart().StartsWith("|")) { var cs = Cells(lines[++i]); for (int k = 0; k < hd.Length; k++) o.Append($"[cell]{(k < cs.Length ? Inline(cs[k]) : "")}[/cell]"); } o.Append("[/table]\n"); continue;
            }
            var li = Regex.Match(l, @"^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)"); if (li.Success) { var tick = li.Groups[3].Value; o.Append($"[indent]{new string(' ', li.Groups[1].Length)}{(tick != "" ? (tick.Contains('x') || tick.Contains('X') ? "☑" : "☐") : char.IsDigit(li.Groups[2].Value[0]) ? li.Groups[2].Value : "•")}  {Inline(li.Groups[4].Value)}[/indent]\n"); continue; }
            if (Regex.IsMatch(l, @"^\s*([-*_])\s*(\1\s*){2,}$")) { o.Append($"[color=#{P.Line.ToHtml(false)}]{new string('─', 40)}[/color]\n"); continue; } if (l.StartsWith("> ")) { o.Append($"[indent][i]{Inline(l[2..])}[/i][/indent]\n"); continue; } o.Append(Inline(l) + "\n");
        }
        return o.ToString().Trim('\n');
    }
    public static string HtmlToBb(string html)
    {
        html = Regex.Replace(html, @"<(script|style)[\s\S]*?</\1>", "", RegexOptions.IgnoreCase); var o = new StringBuilder(); var lists = new Stack<int>(); int cols = 0; bool pre = false;
        foreach (Match m in Regex.Matches(html, @"<(/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)|<"))
        {
            if (!m.Groups[2].Success) { var t = System.Net.WebUtility.HtmlDecode(m.Value); if (!pre) t = Regex.Replace(t, @"\s+", " "); if (t == " " && (o.Length == 0 || o[^1] == '\n')) continue; o.Append(Esc(t)); continue; }
            bool end = m.Groups[1].Value == "/"; var tag = m.Groups[2].Value.ToLowerInvariant();
            switch (tag)
            {
                case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": { int n = tag[1] - '0'; int sz = n switch { 1 => 22, 2 => 18, 3 => 16, _ => 14 }; o.Append(end ? "[/b][/color][/font_size]\n" : $"\n[font_size={sz}][color={Ink}][b]"); break; }
                case "b": case "strong": o.Append(end ? "[/b][/color]" : $"[color={Ink}][b]"); break; case "i": case "em": o.Append(end ? "[/i]" : "[i]"); break; case "u": o.Append(end ? "[/u]" : "[u]"); break; case "s": case "del": o.Append(end ? "[/s]" : "[s]"); break;
                case "code": o.Append(end ? "[/code][/bgcolor]" : $"[bgcolor={Soft}][code]"); break; case "pre": pre = !end; o.Append('\n'); break; case "br": o.Append('\n'); break; case "hr": o.Append($"\n[color=#{P.Line.ToHtml(false)}]{new string('─', 40)}[/color]\n"); break;
                case "p": case "div": case "section": case "blockquote": if (end && (o.Length < 2 || o[^1] != '\n' || tag == "p")) o.Append('\n'); break; case "ul": if (!end) lists.Push(-1); else if (lists.Count > 0) lists.Pop(); if (end && lists.Count == 0) o.Append('\n'); break; case "ol": if (!end) lists.Push(0); else if (lists.Count > 0) lists.Pop(); if (end && lists.Count == 0) o.Append('\n'); break;
                case "li": if (!end) { int k = lists.Count > 0 ? lists.Pop() : -1; if (k >= 0) k++; lists.Push(k); if (o.Length > 0 && o[^1] != '\n') o.Append('\n'); o.Append(new string(' ', Math.Max(1, lists.Count) * 4) + (k > 0 ? $"{k}." : "•") + "  "); } else if (o.Length > 0 && o[^1] != '\n') o.Append('\n'); break;
                case "a": if (end) o.Append("[/color][/url]"); else { var h = Regex.Match(m.Groups[3].Value, "href=[\"']([^\"']*)[\"']"); o.Append($"[url={Esc(System.Net.WebUtility.HtmlDecode(h.Groups[1].Value)).Replace("]", "")}][color=#{P.Accent.ToHtml(false)}]"); } break;
                case "table": if (!end) { var first = Regex.Match(html[m.Index..], @"<tr[\s\S]*?</tr>", RegexOptions.IgnoreCase); cols = Math.Max(1, Regex.Matches(first.Value, @"<t[hd]\b", RegexOptions.IgnoreCase).Count); o.Append($"\n[table={cols}]"); } else { o.Append("[/table]\n"); cols = 0; } break;
                case "td": o.Append(end ? "[/cell]" : "[cell]"); break; case "th": o.Append(end ? "[/b][/color][/cell]" : $"[cell][color={Ink}][b]"); break;
            }
        }
        return Regex.Replace(o.ToString(), @"\n{3,}", "\n\n").Trim('\n');
    }
    /// <summary>"Translate" under a text, like the web's TranslateButton: English, French, Arabic or Hindi, answer below the button.</summary>
    public void Translate(string text)
    {
        text = text.Trim(); if (text == "") return; var v = K.V(6); Add(v); (string id, string label)[] langs = { ("en", "English"), ("fr", "Français"), ("ar", "العربية"), ("hi", "हिन्दी") };
        void Start() { foreach (var c in v.GetChildren()) c.QueueFree(); var r = K.H(6); r.AddChild(Small("Translate", () => Run(Local.Get("tr-lang", "en")), "lucide:languages")); v.AddChild(r); }
        async void Run(string to)
        {
            Local.Set("tr-lang", to); foreach (var c in v.GetChildren()) c.QueueFree(); v.AddChild(M("Translating…")); var (d, err, _) = await Api.Call("POST", "/api/translate", new JsonObject { ["q"] = text.Length > 20000 ? text[..20000] : text, ["source"] = "auto", ["target"] = to }); if (!GodotObject.IsInstanceValid(v)) return; foreach (var c in v.GetChildren()) c.QueueFree();
            var h = K.H(6); h.AddChild(Select(to, langs, Run, 130)); h.AddChild(Small("Hide", Start)); if (d.Txt("detected") is { Length: > 0 } de) h.AddChild(M("from " + de)); v.AddChild(h); v.AddChild(err != "" ? Wrap(err, 13, P.Crit) : K.Panel(K.Box(Tokens.With(P.Accent, 0.06f), 10, P.Line, 1, 12, 9), Wrap(d.Txt("text"), 13.5f, P.Text)));
        }
        Start();
    }

    // ---- pictures ----
    static readonly Dictionary<string, Texture2D?> Pics = new();
    public static Texture2D? Decode(byte[]? b)
    {
        if (b == null || b.Length < 12) return null; var i = new Image(); Error e = b[0] == 0xFF ? i.LoadJpgFromBuffer(b) : b[0] == 0x89 ? i.LoadPngFromBuffer(b) : b[0] == 'R' && b[8] == 'W' ? i.LoadWebpFromBuffer(b) : b[0] == '<' ? i.LoadSvgFromBuffer(b, 2) : b[0] == 'B' ? i.LoadBmpFromBuffer(b) : Error.FileUnrecognized; if (e != Error.Ok || i.IsEmpty()) return null; i.GenerateMipmaps(); return ImageTexture.CreateFromImage(i);
    }
    /// <summary>A picture from the dashboard, loaded once and cached. A click opens it large.</summary>
    public static Control Photo(string path, float w, float h, bool cover = true, bool zoom = true)
    {
        var t = new TextureRect { ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = cover ? TextureRect.StretchModeEnum.KeepAspectCovered : TextureRect.StretchModeEnum.KeepAspectCentered, MouseFilter = Control.MouseFilterEnum.Ignore, TextureFilter = CanvasItem.TextureFilterEnum.LinearWithMipmaps };
        var p = new Hit { Normal = K.Box(P.Bg2, 8, P.Line), Click = zoom ? () => { if (t.Texture != null) Zoom(t.Texture); } : null, ClipContents = true }; p.AddChild(t); p.CustomMinimumSize = new Vector2(w, h); _ = Load(); return p;
        async Task Load() { if (!Pics.TryGetValue(path, out var x)) { x = Decode(await Api.Bytes(path)); if (Pics.Count > 300) Pics.Clear(); Pics[path] = x; } if (GodotObject.IsInstanceValid(t)) t.Texture = x; }
    }
    public static void Zoom(Texture2D t) { var o = Overlay.I; var max = o.Size - new Vector2(80, 80); var s = t.GetSize() * Math.Min(1.5f, Math.Min(max.X / t.GetWidth(), max.Y / t.GetHeight())); o.Show("zoom", K.Panel(K.Box(P.Card, 10, P.Line), new TextureRect { Texture = t, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered }), new Rect2((o.Size - s) / 2, s), o.Size / 2, true); }
    /// <summary>An SVG string (QR codes, labels) on a white tile.</summary>
    public static Control Svg(string svg, float size) { var i = new Image(); Texture2D? t = null; try { if (i.LoadSvgFromString(svg, 4) == Error.Ok) t = ImageTexture.CreateFromImage(i); } catch { } return K.Panel(K.Box(Colors.White, 10, null, 0, 10, 10), new TextureRect { Texture = t, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, CustomMinimumSize = new Vector2(size, size) }); }

    // ---- shapes of data ----
    /// <summary>Side-by-side columns that scroll sideways (boards).</summary>
    public void Board(IEnumerable<(string title, string small, Action<U> body)> cols, float width = 270)
    {
        var h = K.H(12); foreach (var (t, s, b) in cols) { var p = PanelOf(t, s, b); p.CustomMinimumSize = new Vector2(width, 0); p.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; h.AddChild(p); }
        var sc = new ScrollContainer { VerticalScrollMode = ScrollContainer.ScrollMode.Disabled, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; sc.AddThemeStyleboxOverride("panel", new StyleBoxEmpty()); Scroll.Style(sc.GetHScrollBar()); sc.AddChild(h); Add(sc);
    }
    /// <summary>A month, Monday first; <paramref name="cell"/> fills a day (null = empty), <paramref name="click"/> opens it.</summary>
    /// <summary>A rounded tile with a colour gradient and a white icon (.ql-ic, .push-art, .guide-ic).</summary>
    public static Control IconTile(string icon, Color a, Color z, int size, float radius, int px, string emoji = "")
    {
        var t = new GradTile(a, z, radius, 135) { CustomMinimumSize = new Vector2(size, size), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; var c = new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }; c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        c.AddChild(emoji != "" ? K.Text(emoji, px, Colors.White) : Icons.Rect(icon, px, Colors.White)); t.AddChild(c); return t;
    }
    /// <summary>A card that opens on click: tile, bold line, small line, chevron; the content below when it is open (.guide).</summary>
    public void Fold(Control tile, string title, string sub, string right, bool open, Action toggle, Action<U> body)
    {
        var v = K.V(0); var h = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.04f), 12), Click = toggle }; var r = K.H(14); r.AddChild(tile); var t = K.V(2); t.AddChild(K.Text(title, 15, P.Text, 700).Ellipsis()); t.AddChild(K.Text(sub, 12.5f, P.SubText).Ellipsis()); r.AddChild(t.Grow().Center());
        if (right != "") r.AddChild(Badge(right, "ok")); r.AddChild(Icons.Rect(open ? "lucide:chevron-up" : "lucide:chevron-down", 16, P.Muted)); h.AddChild(K.Pad(16, 14, 16, 14, r)); v.AddChild(h); if (open) { var b = K.V(10); body(In(b, true)); v.AddChild(K.Pad(16, 4, 16, 16, b)); } Add(K.Panel(Parts.GlassBox(12), v));
    }
    /// <summary>An icon on a soft tint of its own colour.</summary>
    public static Control SoftTile(string icon, Color c, int size, float radius, int px) { var b = K.Panel(K.Box(Tokens.With(c, 0.22f), radius), new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }); b.GetChild(0).AddChild(Icons.Rect(icon, px, c)); return b.Fixed(size, size).Center(); }
    /// <summary>.ctabs: categories with counts in one rounded bar; the chosen one in the accent colour.</summary>
    public void CTabs(string cur, Action<string> pick, IEnumerable<(string id, string label, int n)> items)
    {
        var f = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore }; f.AddThemeConstantOverride("h_separation", 8); f.AddThemeConstantOverride("v_separation", 4);
        foreach (var (id, label, n) in items)
        {
            bool on = id == cur; var fg = on ? P.OnAccent : P.Text2; var h = new Hit { Normal = on ? K.Box(P.Accent, 14) : K.Empty(), Hover = K.Box(on ? P.Accent : Tokens.With(P.Text, 0.07f), 14), Click = () => pick(id), CustomMinimumSize = new Vector2(0, 40) };
            var r = K.H(8); r.AddChild(K.Text(label, 14, fg, 650)); if (n >= 0) r.AddChild(K.Panel(K.Box(Tokens.With(fg, on ? 0.22f : 0.12f), 10, null, 0, 6, 2), K.Text($"{n}", 11, fg, 700)).Center()); h.AddChild(K.Pad(14, 0, 14, 0, r)); f.AddChild(h);
        }
        Add(K.Panel(K.Box(P.Bg2, 28, P.Line, 1, 6, 6), f));
    }
    /// <summary>The company calendar's month: a round mark for today and a dot per event (.cl-grid).</summary>
    public void MonthDots(DateTime month, Func<DateTime, IReadOnlyList<Color>> dots, Func<DateTime, bool> chosen, Action<DateTime> click)
    {
        var m = new DateTime(month.Year, month.Month, 1); var g = new GridContainer { Columns = 7, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; g.AddThemeConstantOverride("h_separation", 4); g.AddThemeConstantOverride("v_separation", 4);
        foreach (var d in new[] { "MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN" }) { var l = K.Text(d, 11, P.Muted, 700).Ellipsis(); l.HorizontalAlignment = HorizontalAlignment.Center; l.CustomMinimumSize = new Vector2(0, 23); g.AddChild(l); }
        var s = m.AddDays(-(((int)m.DayOfWeek + 6) % 7));
        for (int i = 0; i < 42; i++)
        {
            var d = s.AddDays(i); bool today = d == DateTime.Today, other = d.Month != m.Month, sel = chosen(d); var v = K.V(4); var c = new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(28, 28), SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter }; c.AddChild(K.Text(d.Day.ToString(), 13, today ? P.OnAccent : other ? P.Muted : P.Text, today ? 700 : other ? 400 : 500));
            v.AddChild(K.Panel(today ? K.Box(P.Accent, 14) : K.Empty(), c).ShrinkH()); var r = K.H(3); r.Alignment = BoxContainer.AlignmentMode.Center; r.CustomMinimumSize = new Vector2(0, 8); foreach (var k in dots(d).Take(4)) { var p = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; p.AddThemeStyleboxOverride("panel", K.Box(Tokens.With(k, other ? 0.5f : 1), 4)); r.AddChild(p); } v.AddChild(r);
            var h = new Hit { Normal = sel ? K.Box(Tokens.With(P.Accent, 0.2f), 14, P.Accent) : K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.07f), 14), Click = () => click(d), CustomMinimumSize = new Vector2(0, 58), SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; h.AddChild(K.Pad(2, 6, 2, 4, v)); g.AddChild(h);
        }
        Add(K.Panel(Parts.GlassBox(12, 10, 10), g));
    }
    public void Month(DateTime month, Action<U, DateTime> cell, Action<DateTime>? click = null, float height = 96)
    {
        var m = new DateTime(month.Year, month.Month, 1); var g = new GridContainer { Columns = 7, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; g.AddThemeConstantOverride("h_separation", 6); g.AddThemeConstantOverride("v_separation", 6);
        foreach (var d in new[] { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" }) g.AddChild(K.Text(d, 12, P.Muted, 600).Ellipsis()); var s = m.AddDays(-(((int)m.DayOfWeek + 6) % 7)); int n = (int)Math.Ceiling((m.AddMonths(1) - s).TotalDays / 7) * 7;
        for (int i = 0; i < n; i++) { var d = s.AddDays(i); bool today = d == DateTime.Today, other = d.Month != m.Month; var v = K.V(3); v.AddChild(K.Text(d.Day.ToString(), 12.5f, today ? P.Accent : other ? Tokens.With(P.Muted, 0.55f) : P.Text2, today ? 750 : 600)); cell(In(v), d); var h = new Hit { Normal = K.Box(other ? Tokens.With(P.CardSoft, 0.35f) : P.CardSoft, 8, today ? P.Accent : P.Line), Hover = click == null ? null : K.Box(P.CardSoft.Lightened(0.03f), 8, P.LineHi), Click = click == null ? null : () => click(d), ClipContents = true }; h.AddChild(K.Pad(7, 5, 7, 5, v)); h.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; h.CustomMinimumSize = new Vector2(20, height); g.AddChild(h); }
        Add(g);
    }
    /// <summary>A small coloured line of text, for days in <see cref="Month"/> and other tight places. Click optional.</summary>
    public static Hit Pill(string text, Color c, Action? click = null, string tip = "") { var h = new Hit { Normal = K.Box(Tokens.With(c, 0.18f), 5), Hover = K.Box(Tokens.With(c, 0.3f), 5), Click = click, Tip = tip }; h.AddChild(K.Pad(6, 2, 6, 2, K.Text(text, 11.5f, P.Text, 500).Ellipsis())); h.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; return h; }
    /// <summary>What happened, newest first: a dot, the text and when.</summary>
    public void Timeline(IEnumerable<(string title, string sub, string when, string tone)> rows) { var v = K.V(10); foreach (var (t, s, w, tone) in rows) { var h = K.H(12); var d = Dot(tone, 9); d.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; h.AddChild(K.Pad(2, 5, 0, 0, d)); var x = K.V(1); x.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; x.AddChild(Wrap(t, 13.5f, P.Text, 600)); if (s != "") x.AddChild(Wrap(s, 12.5f, P.Text2)); h.AddChild(x); h.AddChild(K.Text(w, 12, P.Muted)); v.AddChild(h); } Add(v); }
    /// <summary>Step 1 – 2 – 3 with the current one marked.</summary>
    public void Steps(int at, params string[] names) { var f = new HFlowContainer(); f.AddThemeConstantOverride("h_separation", 8); f.AddThemeConstantOverride("v_separation", 8); for (int i = 0; i < names.Length; i++) { bool on = i == at, done = i < at; var h = K.H(7); var n = K.Panel(K.Box(on ? P.Accent : done ? Tokens.With(P.Ok, 0.2f) : P.Bg2, 11, on ? null : P.Line), new CenterContainer()); n.CustomMinimumSize = new Vector2(22, 22); n.GetChild(0).AddChild(done ? Icons.Rect("lucide:check", 12, P.Ok) : K.Text($"{i + 1}", 11.5f, on ? P.OnAccent : P.Muted, 700)); h.AddChild(n.Center()); h.AddChild(K.Text(names[i], 13, on ? P.Text : P.Muted, on ? 650 : 500)); if (i < names.Length - 1) h.AddChild(Icons.Rect("lucide:chevron-right", 14, P.Muted)); f.AddChild(h); } Add(f); }
    /// <summary>Part of a page with its own scroll bar.</summary>
    public void Scroller(float height, Action<U> body) { var v = K.V(6); body(In(v)); Add(new Scroll(v) { CustomMinimumSize = new Vector2(0, height), SizeFlagsVertical = Control.SizeFlags.Fill }); }
    /// <summary>Console output: monospace, scrolls to the end, text can be selected.</summary>
    public void Output(string text, float height = 260) { var t = new TextEdit { Text = text, Editable = false, CustomMinimumSize = new Vector2(0, height), WrapMode = TextEdit.LineWrappingMode.Boundary }; Form.Style(t); t.AddThemeFontOverride("font", Fonts.MonoFont); t.AddThemeFontSizeOverride("font_size", 12); t.AddThemeColorOverride("font_readonly_color", P.Text2); Add(t); Callable.From(() => { if (GodotObject.IsInstanceValid(t)) t.ScrollVertical = t.GetLineCount(); }).CallDeferred(); }
    public void Line2() => Add(Line());

    /// <summary>A short burst of confetti for finished work (nothing moves with light effects).</summary>
    public static void Celebrate()
    {
        if (Look.Effects == "light") return; var c = new CpuParticles2D { Position = new Vector2(Overlay.I.Size.X / 2, Overlay.I.Size.Y * 0.35f), OneShot = true, Explosiveness = 0.95f, Amount = 90, Lifetime = 2.2, Direction = new Vector2(0, -1), Spread = 80, InitialVelocityMin = 220, InitialVelocityMax = 520, Gravity = new Vector2(0, 620), AngularVelocityMin = -360, AngularVelocityMax = 360, ScaleAmountMin = 4, ScaleAmountMax = 9, ZIndex = 80 };
        var g = new Gradient { InterpolationMode = Gradient.InterpolationModeEnum.Constant, Offsets = new[] { 0f, 0.2f, 0.4f, 0.6f, 0.8f }, Colors = new[] { P.Accent, Tokens.Hex("#ff9f0a"), Tokens.Hex("#64d2ff"), Tokens.Hex("#bf5af2"), Tokens.Hex("#ff6ad5") } }; c.ColorInitialRamp = g; Overlay.I.AddChild(c); c.Emitting = true; c.Finished += c.QueueFree;
    }
}
