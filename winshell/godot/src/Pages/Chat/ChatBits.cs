// Small parts of NEXUS-GRID Chat: faces with a status dot, message text with its formatting, the emoji grid and the status menu
// (web: chat/Status.tsx, chat/Markdown.tsx and the helpers in pages/Chat.tsx).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public static class ChatBits
{
    static Palette P => Tokens.P;
    public static readonly string[] Quick = { "👍", "❤️", "😂", "😮", "😢", "🙏" };
    static readonly string[] Emoji = "😀 😁 😂 🤣 😊 😍 😘 😎 🤔 😅 😉 🙂 🙃 😇 🥳 😴 😢 😭 😡 😱 🤯 🥺 😬 🤝 👍 👎 👏 🙌 🙏 💪 👌 ✌️ 🤞 👋 👀 🔥 ✨ 🎉 🎂 💯 ✅ ❌ ⚠️ ❗ ❓ 💡 📌 📎 📞 📹 💻 🖨️ 📧 📅 ⏰ 🚚 🏭 💊 🧾 💰 ☕ 🍽️ 🌍 ❤️ 💙 💚 🧡 💜".Split(' ');
    public static Dictionary<string, string> Div { get { var d = new Dictionary<string, string>(Site.Names) { ["all"] = "IT, management & common" }; return d; } }
    public static Color HoverC => P.Card.Lerp(P.Text, P.Dark ? 0.07f : 0.05f);
    public static Color SelC => P.Card.Lerp(P.Accent, P.Dark ? 0.2f : 0.12f);

    /// <summary>A flat icon button (.ib): 34 px, muted, a soft tile under the pointer.</summary>
    public static Hit Ib(string icon, string tip, Action act, int px = 17, int size = 34, bool on = false, Color? c = null, bool enabled = true)
    {
        var h = new Hit { Normal = K.Box(on ? SelC : Colors.Transparent, 8), Hover = K.Box(enabled ? HoverC : Colors.Transparent, 8), Tip = tip, Click = enabled ? act : null }; var m = new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        m.AddChild(Icons.Rect("lucide:" + icon, px, c ?? (on ? P.Accent : P.Text2))); h.AddChild(m); h.Modulate = new Color(1, 1, 1, enabled ? 1 : 0.45f); return h.Fixed(size, size).Center();
    }
    public static Hit Link(string text, Action act, string icon = "", float size = 13)
    {
        var r = K.H(5); if (icon != "") r.AddChild(Icons.Rect("lucide:" + icon, 13, P.Accent)); r.AddChild(K.Text(text, size, P.Accent, 500)); var h = new Hit { Normal = K.Empty(4, 2, 4, 2), Hover = K.Box(HoverC, 6, null, 0, 4, 2), Click = act }; h.AddChild(r); h.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin; return h;
    }
    /// <summary>A round chip button (.im-filters button).</summary>
    public static Hit Chip(string text, bool on, Action act, string icon = "")
    {
        var fg = on ? P.OnAccent : P.Text2; var r = K.H(4); if (icon != "") r.AddChild(Icons.Rect("lucide:" + icon, 12, fg)); r.AddChild(K.Text(text, 12, fg)); var b = K.Box(on ? P.Accent : Colors.Transparent, 13, on ? P.Accent : P.Line, 1, 11, 3);
        var h = new Hit { Normal = b, Hover = on ? b : K.Box(HoverC, 13, P.Line, 1, 11, 3), Click = act }; h.AddChild(r); return h.Center();
    }

    public static Control Dot(string login, int size)
    {
        var c = Chat.Dot(Chat.Of(login)); var d = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new(size, size), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter, Visible = c != "" };
        if (c != "") d.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(c), size / 2f)); return d;
    }
    /// <summary>Somebody's picture with their status in the corner.</summary>
    public static Control Face(string name, string login, int size)
    {
        var w = new Control { MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }.Fixed(size, size); var a = Avatar.Make(name, login, "c", size, true); a.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); w.AddChild(a);
        var c = Chat.Dot(Chat.Of(login)); if (c == "") return w; int s = Math.Max(9, size / 4); var d = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore }; d.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(c), s / 2f + 2, P.Card, 2)); w.AddChild(d.At(size - s - 1, size - s - 1, s + 4, s + 4)); return w;
    }
    public static Control RoomFace(ChatRoom r, int size)
    {
        if (r.Dm != "") return Face(r.Name, r.Dm, size); var w = new Control { MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }.Fixed(size, size);
        var g = new GradTile(P.Accent, P.Accent.Lerp(Colors.Black, 0.45f), 12, 135); g.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); w.AddChild(g); var first = r.Name.FirstOrDefault(char.IsLetterOrDigit);
        var l = K.Text(first == default ? "#" : char.ToUpperInvariant(first).ToString(), size * 0.4f, Colors.White, 700); l.HorizontalAlignment = HorizontalAlignment.Center; l.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); w.AddChild(l); return w;
    }

    // ---------- words of a message ----------
    static readonly Regex Marks = new(@"(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|(?<![A-Za-z0-9])_[^_\n]+_(?![A-Za-z0-9])|(?<![*A-Za-z0-9])\*[^*\n]+\*(?![*A-Za-z0-9])|https?://[^\s<]+|@[A-Za-zÀ-ÿ]+(?: [A-Z][A-Za-zÀ-ÿ]+)?)", RegexOptions.Compiled);
    static string Esc(string s) => s.Replace("[", "[lb]");
    static string Hex(Color c) => "#" + c.ToHtml(c.A < 0.999f);
    static string Inline(string s, string me, bool mine)
    {
        var o = new StringBuilder(); int last = 0;
        foreach (Match m in Marks.Matches(s))
        {
            var t = m.Value; o.Append(Esc(s[last..m.Index])); last = m.Index + t.Length;
            if (t.StartsWith("**")) o.Append("[b]" + Inline(t[2..^2], me, mine) + "[/b]"); else if (t.StartsWith("~~")) o.Append("[s]" + Inline(t[2..^2], me, mine) + "[/s]");
            else if (t[0] == '`') o.Append($"[bgcolor={Hex(mine ? new Color(1, 1, 1, 0.2f) : Tokens.With(P.Text, 0.09f))}][code]{Esc(t[1..^1])}[/code][/bgcolor]"); else if (t[0] is '_' or '*') o.Append("[i]" + Inline(t[1..^1], me, mine) + "[/i]");
            else if (t.StartsWith("http")) { var c = Regex.Replace(t, @"[.,;:!?)]+$", ""); o.Append($"[url={c.Replace("[", "%5B").Replace("]", "%5D")}][color={Hex(mine ? P.OnAccent : P.Accent)}]{Esc(c)}[/color][/url]{Esc(t[c.Length..])}"); }
            else { bool you = me != "" && t.Contains(me.Split(' ')[0], StringComparison.OrdinalIgnoreCase); o.Append($"[bgcolor={Hex(mine ? new Color(1, 1, 1, 0.22f) : Tokens.With(you ? P.Warn : P.Accent, you ? 0.35f : 0.18f))}][b]{Esc(t)}[/b][/bgcolor]"); }
        }
        return o.Append(Esc(s[last..])).ToString();
    }
    static RichTextLabel Label(string bb, float size, Color c, float width)
    {
        var r = new RichTextLabel { BbcodeEnabled = true, FitContent = true, ScrollActive = false, SelectionEnabled = true, ContextMenuEnabled = false, AutowrapMode = TextServer.AutowrapMode.WordSmart, MouseFilter = Control.MouseFilterEnum.Pass, Text = bb, CustomMinimumSize = new(width, 0) };
        r.AddThemeFontOverride("normal_font", Fonts.Get(400)); r.AddThemeFontOverride("bold_font", Fonts.Get(650)); r.AddThemeFontOverride("italics_font", Italic); r.AddThemeFontOverride("mono_font", Fonts.MonoFont); foreach (var k in new[] { "normal", "bold", "italics", "bold_italics" }) r.AddThemeFontSizeOverride(k + "_font_size", (int)size); r.AddThemeFontSizeOverride("mono_font_size", (int)size - 1);
        r.AddThemeColorOverride("default_color", c); r.AddThemeColorOverride("selection_color", Tokens.With(P.Info, 0.4f)); r.AddThemeConstantOverride("line_separation", 3); r.AddThemeStyleboxOverride("normal", K.Empty()); r.MetaClicked += m => { var u = m.AsString(); if (u.StartsWith("http")) Native.Launch.External(u); }; return r;
    }
    static Font? _it; static Font Italic => _it ??= new FontVariation { BaseFont = Fonts.Get(400), VariationTransform = new Transform2D(1, 0.2f, 0, 1, 0, 0) };

    /// <summary>The text of a message, no wider than <paramref name="max"/>. <paramref name="width"/> is what it needs and <paramref name="tail"/> how far its last line runs (0 = the time cannot sit beside it).</summary>
    public static Control Text(string s, string me, bool mine, float max, out float width, out float tail, float size = 14)
    {
        var fg = mine ? P.OnAccent : P.Text; var v = K.V(5); float need = 0, end = 0; var parts = s.Split("```");
        void Para(List<string> lines, string kind)
        {
            if (lines.Count == 0) return; float room = max - (kind == "quote" ? 14 : 0); var show = kind switch { "ul" => lines.Select(l => "•  " + l), "ol" => lines.Select((l, i) => $"{i + 1}.  {l}"), _ => lines }; var raw = string.Join("\n", show); var plain = Regex.Replace(raw, @"\*\*|~~|`", "");
            var tp = new TextParagraph { Width = room, BreakFlags = TextServer.LineBreakFlag.Mandatory | TextServer.LineBreakFlag.WordBound | TextServer.LineBreakFlag.Adaptive }; tp.AddString(plain, Fonts.Get(raw.Contains("**") || raw.Contains('@') ? 650 : 400), (int)size); float w = 0; int n = tp.GetLineCount(); for (int i = 0; i < n; i++) w = Math.Max(w, tp.GetLineSize(i).X); end = n > 0 ? tp.GetLineSize(n - 1).X : 0; w = Math.Min(room, Mathf.Ceil(w) + 3);
            if (raw.Contains('`')) w = Math.Min(room, w * 1.12f + 6); Control c = Label(Inline(raw, me, mine), size, fg, w); if (kind == "quote") { c = K.Panel(new StyleBoxFlat { BgColor = Colors.Transparent, BorderColor = Tokens.With(fg, 0.5f), BorderWidthLeft = 3, ContentMarginLeft = 11 }, c); w += 14; end = 0; }
            need = Math.Max(need, w); v.AddChild(c); lines.Clear();
        }
        for (int p = 0; p < parts.Length; p++)
        {
            if (p % 2 == 1)
            {
                var code = Regex.Replace(Regex.Replace(parts[p], @"^[a-z0-9+-]*\n", "", RegexOptions.IgnoreCase), @"\n$", ""); var h = K.H(6); var l = K.Text(code, size - 1, fg); l.LabelSettings.Font = Fonts.MonoFont; l.AutowrapMode = TextServer.AutowrapMode.Arbitrary; l.CustomMinimumSize = new(Math.Min(max - 60, Fonts.MonoFont.GetMultilineStringSize(code, HorizontalAlignment.Left, -1, (int)size - 1).X + 4), 0);
                l.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; h.AddChild(l); var copy = Ib("copy", "Copy", () => Live.Copy(code), 13, 26, false, fg); copy.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; h.AddChild(copy); v.AddChild(K.Panel(K.Box(mine ? new Color(0, 0, 0, 0.18f) : P.Bg2, 8, mine ? null : P.Line, 1, 10, 7), h)); need = Math.Max(need, l.CustomMinimumSize.X + 60); end = 0; continue;
            }
            var buf = new List<string>(); string kind = ""; var lines = parts[p].Split('\n'); if (parts.Length > 1) { lines = parts[p].Trim('\n').Split('\n'); if (lines.Length == 1 && lines[0] == "") continue; }
            foreach (var ln in lines)
            {
                var ul = Regex.Match(ln, @"^\s*[-•]\s+(.*)$"); var ol = Regex.Match(ln, @"^\s*\d+[.)]\s+(.*)$"); var q = Regex.Match(ln, @"^>\s?(.*)$"); var k = ul.Success ? "ul" : ol.Success ? "ol" : q.Success ? "quote" : "p";
                if (k != kind) { Para(buf, kind); kind = k; } buf.Add(ul.Success ? ul.Groups[1].Value : ol.Success ? ol.Groups[1].Value : q.Success ? q.Groups[1].Value : ln);
            }
            Para(buf, kind);
        }
        width = need; tail = v.GetChildCount() > 0 ? end : 0; return v;
    }
    /// <summary>One to three emoji and nothing else are shown large, without a bubble.</summary>
    public static bool BigEmoji(string s)
    {
        s = s.Trim(); if (s == "" || s.Length > 24) return false; var e = StringInfo.GetTextElementEnumerator(s); int n = 0;
        while (e.MoveNext()) { var r = ((string)e.Current).EnumerateRunes().First().Value; if (r < 0x203C || r is >= 0x2100 and < 0x2190 || !(r >= 0x1F000 || r is >= 0x2190 and < 0x3300)) return false; n++; } return n is > 0 and <= 3;
    }

    // ---------- pop-ups ----------
    public static void EmojiGrid(Control anchor, Action<string> pick, bool up = true)
    {
        var g = new GridContainer { Columns = 8 }; g.AddThemeConstantOverride("h_separation", 2); g.AddThemeConstantOverride("v_separation", 2); Overlay.Layer? l = null;
        foreach (var e in Emoji) { var h = new Hit { Normal = K.Empty(), Hover = K.Box(HoverC, 6), Click = () => { l?.Close(); pick(e); } }; var t = K.Text(e, 20, P.Text); t.HorizontalAlignment = HorizontalAlignment.Center; h.AddChild(t); g.AddChild(h.Fixed(33, 33)); }
        var r = anchor.GetGlobalRect(); var o = Overlay.I; float w = 298, hgt = 246; var pos = new Vector2(Mathf.Clamp(r.End.X - w, 8, o.Size.X - w - 8), up ? r.Position.Y - hgt - 6 : r.End.Y + 4); if (pos.Y < 8) pos.Y = r.End.Y + 4; if (pos.Y + hgt > o.Size.Y - 8) pos.Y = r.Position.Y - hgt - 6;
        l = o.Show("emoji", K.Panel(Overlay.SheetBox(12, 7), new Scroll(g)), new Rect2(pos, new(w, hgt)), r.GetCenter(), false);
    }
    public static void StatusMenu(Control anchor)
    {
        var v = K.V(2); Overlay.Layer? l = null; v.AddChild(K.Pad(10, 6, 10, 4, K.Text("Your status", 12, P.Muted, 600))); var text = Form.Box(new Field1("What are you up to? (optional)", 13, Chat.Status.text) { MaxLength = 100 });
        async void Set(string state, string note) { note = note.Trim(); var e = await Chat.SetStatus(state, note); if (e != "") { Overlay.I.Toast(e, true); return; } Overlay.I.Toast($"Status: {Chat.State(state).label}{(note != "" ? " — " + note : "")}"); l?.Close(); }
        foreach (var s in Chat.States)
        {
            var r = K.H(10); var d = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore }.Fixed(10, 10).Center(); d.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(s.color), 5)); r.AddChild(d); var t = K.V(0); t.AddChild(K.Text(s.label, 13, P.Text, 600)); if (s.hint != "") t.AddChild(K.Text(s.hint, 11.5f, P.Muted)); r.AddChild(t.Grow()); bool on = Chat.Status.state == s.id; if (on) r.AddChild(Icons.Rect("lucide:check", 14, P.Accent));
            var h = new Hit { Normal = K.Box(on ? SelC : Colors.Transparent, 8, null, 0, 10, 6), Hover = K.Box(HoverC, 8, null, 0, 10, 6), Click = () => Set(s.id, text.Text) }; h.AddChild(r); v.AddChild(h);
        }
        var row = K.H(6); row.AddChild(text); row.AddChild(U.Primary("Save", () => Set(Chat.Status.state, text.Text))); text.TextSubmitted += _ => Set(Chat.Status.state, text.Text); v.AddChild(K.Pad(4, 8, 4, 2, row));
        if (Chat.Status.state != "available" || Chat.Status.text != "") v.AddChild(K.Pad(4, 2, 4, 4, Link("Clear status", () => Set("available", ""))));
        var g = anchor.GetGlobalRect(); float hgt = v.GetCombinedMinimumSize().Y + 14; var y = g.End.Y + 6; if (y + hgt > Overlay.I.Size.Y - 8) y = Math.Max(8, g.Position.Y - hgt - 6); l = Overlay.I.Show("im-status", K.Panel(Overlay.SheetBox(12, 7), v), new Rect2(new(Mathf.Clamp(g.Position.X, 8, Overlay.I.Size.X - 298), y), new(290, 0)), g.GetCenter(), false);
    }
    /// <summary>A dialog with a title, a body that scrolls and buttons at the bottom.</summary>
    public static Overlay.Layer Dialog(string id, string title, Control body, float width, float height, params Control?[] foot)
    {
        Overlay.Layer? l = null; var w = K.V(0); var h = K.H(10); h.AddChild(K.Text(title, 17, P.Text, 700).Ellipsis()); h.AddChild(Ib("x", "Close", () => l?.Close(), 16)); w.AddChild(K.Pad(22, 12, 14, 10, h)); w.AddChild(Hr()); var pad = K.Pad(20, 14, 16, 14, body); pad.SizeFlagsVertical = Control.SizeFlags.ExpandFill; w.AddChild(pad);
        if (foot.Length > 0) { w.AddChild(Hr()); var f = K.H(8); foreach (var c in foot) if (c != null) f.AddChild(c); w.AddChild(K.Pad(20, 12, 16, 12, f)); }
        var o = Overlay.I; width = Math.Min(width, o.Size.X - 32); height = Math.Min(height, o.Size.Y - 60); return l = o.Show(id, K.Panel(Overlay.SheetBox(12), w), new Rect2((o.Size.X - width) / 2, (o.Size.Y - height) * 0.42f, width, height), o.Size / 2, true);
    }
    public static ColorRect Hr() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore };
    /// <summary>The search field of the chat (36 high, radius 10).</summary>
    public static (Control box, Field1 edit) Search(string hint, Action<string> changed, string icon = "search")
    {
        var e = new Field1(hint, 14).Bare(); var r = K.H(8); r.AddChild(Icons.Rect("lucide:" + icon, 15, P.Muted)); r.AddChild(e); var idle = K.Box(P.Card, 10, P.Line, 1, 10, 0); var fo = K.Box(P.Card, 10, P.Accent, 1, 10, 0); fo.ShadowColor = Tokens.With(P.Accent, 0.3f); fo.ShadowSize = 3;
        var b = K.Panel(idle, r).Fixed(0, 36); e.FocusEntered += () => b.AddThemeStyleboxOverride("panel", fo); e.FocusExited += () => b.AddThemeStyleboxOverride("panel", idle); e.TextChanged += t => changed(t); return (b, e);
    }
}
