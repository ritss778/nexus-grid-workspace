// KILO panel: header, tabs, the conversation and the message box, laid out as on the web (kilo.css: .kl-head, .kl-tabs,
// .kl-hello, .kl-msg, .kl-composer). The other tabs scroll inside the same frame.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class KiloPanelView
{
    public string StartTab = "chat"; public Action<string>? OnMood, OnTab; public Action? OnClose; public float Tall = 560; float _at = -1; int _count;
    static readonly Color A1 = Tokens.Hex("#7c5cff"), A2 = Tokens.Hex("#19b6ff"), A3 = Tokens.Hex("#2fe0a6");

    /// <summary>KILO's face in the panel: a slowly turning ring of colour with a highlight.</summary>
    sealed partial class Orb : Control
    {
        static readonly Shader S = new() { Code = @"shader_type canvas_item;
void fragment() { vec2 p = UV * 2.0 - 1.0; float r = length(p); float a = atan(p.y, p.x) / 6.28318 + 0.5 - TIME / 9.0; a = fract(a);
  vec3 c1 = vec3(0.486,0.361,1.0), c2 = vec3(0.098,0.714,1.0), c3 = vec3(0.184,0.878,0.651), c4 = vec3(1.0,0.616,0.361); float k = a * 4.0; vec3 c = k < 1.0 ? mix(c1, c2, k) : k < 2.0 ? mix(c2, c3, k - 1.0) : k < 3.0 ? mix(c3, c4, k - 2.0) : mix(c4, c1, k - 3.0);
  c = mix(c, vec3(1.0), 0.85 * (1.0 - smoothstep(0.0, 0.62, length((p - vec2(-0.3, -0.44)) / vec2(1.2, 1.0))))); c *= 1.0 - 0.25 * smoothstep(0.5, 1.0, p.y); float aa = fwidth(r); COLOR = vec4(c, 1.0 - smoothstep(1.0 - aa * 1.5, 1.0, r)); }" };
        public Orb(int size) { CustomMinimumSize = new(size, size); MouseFilter = MouseFilterEnum.Ignore; SizeFlagsVertical = SizeFlags.ShrinkBegin; SizeFlagsHorizontal = SizeFlags.ShrinkBegin; Material = new ShaderMaterial { Shader = S }; }
        public override void _Draw() => DrawRect(new(Vector2.Zero, Size), Colors.White);
    }
    static Control IconBtn(string icon, string tip, Action act, bool on = false) { var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : Colors.Transparent, 12), Hover = K.Box(Tokens.With(P.Text, 0.08f), 12), Tip = tip, Click = act, CustomMinimumSize = new(36, 36) }; var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(Icons.Rect(icon, 17, on ? P.AccentInk : P.Muted)); h.AddChild(c); h.SizeFlagsVertical = SizeFlags.ShrinkCenter; return h; }

    protected override void View(U u)
    {
        var head = K.H(10); head.AddChild(new Orb(34) { SizeFlagsVertical = SizeFlags.ShrinkCenter }); var t = K.V(0); t.AddChild(K.Text("KILO", 16, P.Text, 750)); var sm = K.H(6); sm.AddChild(U.Dot("ok", 7)); sm.AddChild(K.Text("Private assistant on our own server", 11.5f, P.Muted).Ellipsis()); t.AddChild(sm); head.AddChild(t.Grow().Center());
        if (_tab == "chat" && _msgs.Count > 0) head.AddChild(IconBtn("lucide:square-pen", "New chat", () => { _msgs.Clear(); _openAnswers.Clear(); SaveMsgs(); Redraw(); }));
        head.AddChild(IconBtn(_quiet ? "lucide:bell-off" : "lucide:bell", _quiet ? "Quiet mode is on: no pop-up bubbles or idle skits" : "Quiet mode: pause pop-up bubbles and idle skits", () => { _quiet = !_quiet; Local.Set("kilo-quiet", _quiet ? "1" : "0"); Redraw(); }, _quiet)); head.AddChild(IconBtn("lucide:x", "Close (Esc)", () => OnClose?.Invoke())); u.Add(head);

        var tabs = K.H(2); foreach (var (id, label, icon) in new[] { ("chat", "Chat", "lucide:message-circle"), ("tasks", "Tasks", "lucide:square-check"), ("tickets", "Tickets", "lucide:ticket"), ("hub", "Hub", "lucide:trophy") })
        {
            bool on = _tab == id; var nb = K.Box(on ? P.Card : Colors.Transparent, 10); if (on) { nb.ShadowColor = new(0, 0, 0, 0.16f); nb.ShadowSize = 4; nb.ShadowOffset = new(0, 1); } var h = new Hit { Normal = nb, Hover = on ? nb : K.Box(Tokens.With(P.Text, 0.05f), 10), Click = () => { _tab = id; _openTicketId = 0; _at = -1; OnTab?.Invoke(id); Redraw(); _ = Reload(); }, CustomMinimumSize = new(0, 32), SizeFlagsHorizontal = SizeFlags.ExpandFill };
            var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; var r = K.H(6); r.AddChild(Icons.Rect(icon, 14, on ? P.AccentInk : P.Muted).Center()); r.AddChild(K.Text(label, 12.5f, on ? P.Text : P.Muted, 600)); c.AddChild(r); h.AddChild(c); tabs.AddChild(h);
        }
        u.Add(K.Panel(K.Box(Tokens.With(P.Text, 0.06f), 14, null, 0, 4, 4), tabs));
        if (_tab == "chat") { Chat(u); return; }
        var v = K.V(10); var inner = new U(v, this); if (_tab == "tasks") ViewTasks(inner); else if (_tab == "tickets") ViewTickets(inner); else ViewHub(inner); u.Add(Hold(v, Tall - 122));
    }
    /// <summary>A scrolling area that stays where the reader left it; the conversation stays at its end while an answer is written.</summary>
    Control Hold(Control c, float h, bool end = false)
    {
        var s = new Scroll(K.Pad(0, 0, 10, 0, c)) { CustomMinimumSize = new(0, Math.Max(120, h)), SizeFlagsVertical = SizeFlags.Fill }; var at = _at; bool grow = _msgs.Count != _count; _count = _msgs.Count;
        Callable.From(() => { if (!IsInstanceValid(s)) return; var b = s.GetVScrollBar(); void Go() { if (IsInstanceValid(b)) b.Value = end && (at < 0 || grow) ? b.MaxValue : Math.Max(0, at); } Go(); GetTree().ProcessFrame += Once; void Once() { GetTree().ProcessFrame -= Once; if (!IsInstanceValid(b)) return; Go(); b.ValueChanged += x => _at = end && x + b.Page >= b.MaxValue - 24 ? -1 : (float)x; } }).CallDeferred(); return s;
    }

    void Chat(U u)
    {
        bool place = _placeLabel != "" && _placeOffers.Count > 0; float h = Tall - 122 - 142 - (place ? 64 : 0); var name = (Api.User.Txt("first_name") is { Length: > 0 } fn ? fn : Api.User.Txt("name")).Split(' ')[0]; var v = K.V(_msgs.Count == 0 ? 10 : 14); var l = new U(v, this);
        if (_msgs.Count == 0)
        {
            l.Gap(2); l.Add(new Orb(64)); var g = K.V(0); g.AddChild(K.Text(name != "" ? $"Hi {name}," : "Hi,", 24, P.Text, 750)); g.AddChild(K.Text("how can I help?", 24, P.AccentInk, 750)); l.Add(g);
            l.Add(U.Wrap("Ask where something is, how to do it, or what's new. Say “create a ticket” or “remind me to…” and I'll prepare it for you to confirm. I only see your own work and what you may read.", 13, P.Muted));
            Control Start(string icon, string b, string s, Action? act) { var x = new Hit { Normal = K.Box(Tokens.With(P.Card, 0.7f), 16, Tokens.With(P.Line, 0.8f)), Hover = K.Box(P.Card, 16, Tokens.Mix(P.Line, P.Accent, 0.45f)), Click = act, CustomMinimumSize = new(0, 58) }; if (act == null) x.Modulate = new(1, 1, 1, 0.55f); var r = K.H(10); var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(Icons.Rect(icon, 16, P.AccentInk)); r.AddChild(K.Panel(K.Box(Tokens.With(P.Accent, 0.13f), 10), c).Fixed(32, 32).Center()); var y = K.V(0); y.AddChild(K.Text(b, 13, P.Text, 650).Ellipsis()); y.AddChild(K.Text(s, 11.5f, P.Muted).Ellipsis()); r.AddChild(y.Grow().Center()); x.AddChild(K.Pad(12, 8, 12, 8, r)); return x; }
            var cards = new List<Control> { Start("lucide:sun", _briefLoading ? "Loading…" : "My briefing", "Your day at a glance", _busy || _briefLoading ? null : () => _ = ShowBriefing()) }; foreach (var (lbl, prompt, icon, hint) in Chips) cards.Add(Start(icon, lbl, hint, _busy ? null : () => OnChip(lbl, prompt))); l.Grid(150, cards, 8);
        }
        else for (int i = 0; i < _msgs.Count; i++) l.Add(Message(i, _msgs[i]));
        u.Add(Hold(v, h, _msgs.Count > 0));

        if (place)
        {
            var o = new List<Control?>(); foreach (var off in _placeOffers) { var c = new Hit { Normal = K.Box(Tokens.With(P.Accent, 0.09f), 15, Tokens.With(P.Accent, 0.25f)), Hover = K.Box(Tokens.With(P.Accent, 0.16f), 15, Tokens.With(P.Accent, 0.4f)), CustomMinimumSize = new(0, 30), Click = () => { if (off.IsOn("edit")) { _chatInput = off.Txt("say"); Redraw(); } else _ = SendChat(off.Txt("say") is { Length: > 0 } sy ? sy : off.Txt("label")); } }; c.AddChild(K.Pad(12, 0, 12, 0, K.Text(off.Txt("label"), 12.5f, P.Text, 550))); o.Add(c); }
            u.Add(K.Text($"On this page: {_placeLabel}", 11.5f, P.Muted).Ellipsis()); u.Gap(-6); u.Row(o.ToArray());
        }
        // the message box: the text on top, its buttons under it
        var inp = new Field1(_docs ? "Ask about company documents…" : "Ask KILO anything…", 14, _chatInput) { MaxLength = 1000, SizeFlagsHorizontal = SizeFlags.ExpandFill, CustomMinimumSize = new(0, 34) }; inp.TextChanged += s => { _chatInput = s; Keep("kilo-in", inp); }; inp.TextSubmitted += s => { Unkeep("kilo-in"); if (!_busy && !string.IsNullOrWhiteSpace(s)) _ = SendChat(s); }; inp.FocusExited += () => Unkeep("kilo-in"); inp.Bare(); Refocus("kilo-in", inp);
        var tools = K.H(6); if (_paperless) { var d = new Hit { Normal = K.Box(_docs ? Tokens.With(P.Accent, 0.12f) : Colors.Transparent, 16, _docs ? Tokens.With(P.Accent, 0.5f) : P.Line), Hover = K.Box(Tokens.With(P.Text, 0.05f), 16, P.LineHi), Tip = "Search only the company documents you may read", CustomMinimumSize = new(0, 32), Click = () => { _docs = !_docs; Redraw(); } }; var r = K.H(6); r.AddChild(Icons.Rect("lucide:file-text", 14, _docs ? P.AccentInk : P.Muted).Center()); r.AddChild(K.Text("Documents", 12, _docs ? P.AccentInk : P.Muted, 600)); d.AddChild(K.Pad(10, 0, 10, 0, r)); tools.AddChild(d); }
        tools.AddChild(new Control { MouseFilter = MouseFilterEnum.Ignore, SizeFlagsHorizontal = SizeFlags.ExpandFill }); var send = new Hit { Normal = K.Box(_busy ? A1 : P.Accent, 18), Hover = K.Box((_busy ? A1 : P.Accent).Lightened(0.08f), 18), CustomMinimumSize = new(36, 36), Tip = "Send", Click = () => { if (!_busy && !string.IsNullOrWhiteSpace(_chatInput)) { Unkeep("kilo-in"); _ = SendChat(_chatInput); } } }; var sc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; sc.AddChild(Icons.Rect(_busy ? "lucide:sparkles" : "lucide:arrow-up", 17, P.OnAccent)); send.AddChild(sc); tools.AddChild(send);
        var box = K.V(0); box.AddChild(inp); box.AddChild(tools); u.Add(K.Panel(K.Box(P.Card, 20, Tokens.With(P.Line, 0.9f), 1, 10, 6), box)); u.Gap(-4); u.Add(K.Text("KILO can make mistakes. Check important answers.", 11, P.Muted));
    }

    Control Message(int idx, JsonObject m)
    {
        if (m.Txt("role") == "user")
        {
            var text = U.Wrap(m.Txt("content"), 13.5f, P.OnAccent, 500); float w = Math.Min(300, Fonts.Get(500).GetMultilineStringSize(m.Txt("content"), HorizontalAlignment.Left, 300, 14).X + 6); text.CustomMinimumSize = new(w, 0); var sb = K.Box(P.Accent, 18, null, 0, 14, 9); sb.CornerRadiusBottomRight = 6; var bub = K.Panel(sb, text); bub.SizeFlagsHorizontal = SizeFlags.ShrinkEnd; return bub;
        }
        var row = K.H(10); row.AddChild(new Orb(24)); var body = K.V(8); body.SizeFlagsHorizontal = SizeFlags.ExpandFill; row.AddChild(body); var c = new U(body, this);
        if (m["briefing"] is JsonObject bf) DrawBriefing(c, bf);
        else if (m["fact"] is JsonObject fact)
        {
            var kind = fact.Txt("kind") + (fact.Txt("source") == "offline" ? " · from my memory banks" : ""); if (kind != "") c.Faint(kind); c.Text(fact.Txt("text"), 13.5f);
            if (fact.Txt("answer") is { Length: > 0 } ans) { bool open = _openAnswers.Contains(idx); c.Add(U.Small(open ? "Hide answer" : "Show answer", () => { if (!_openAnswers.Remove(idx)) _openAnswers.Add(idx); Redraw(); })); if (open) c.Add(U.T(ans, 13.5f, 700)); } c.Add(U.Small("Another one!", () => _ = Bored()));
        }
        else { var content = m.Txt("content"); if (content != "") c.Markdown(CleanReply(content, m["nav"] as JsonArray)); else if (m["card"] == null) { var w = K.Text(_docs ? "Reading the documents…" : "Thinking…", 13, P.Text); c.Add(w); if (Look.Effects != "light") { w.Modulate = new(1, 1, 1, 0.5f); w.TreeEntered += () => { var tw = w.CreateTween().SetLoops(); tw.TweenProperty(w, "modulate:a", 1f, 0.8f).SetTrans(Tween.TransitionType.Sine); tw.TweenProperty(w, "modulate:a", 0.45f, 0.8f).SetTrans(Tween.TransitionType.Sine); }; } } }
        if (m["card"] is JsonObject card) DrawCard(c, idx, card, m["cardState"] as JsonObject);
        if (m["sources"] is JsonArray { Count: > 0 } src) { var items = new List<Control?> { U.M("Read more:", 11.5f) }; foreach (var s in src) { var to = s.Txt("to"); var lbl = $"{s.Txt("title", "—")} · {SourceKindWord(s.Txt("kind"))}"; items.Add(to != "" ? U.Small(lbl, () => Go?.Invoke(to)) : U.Badge(lbl)); } c.Row(items.ToArray()); }
        if (m["nav"] is JsonArray { Count: > 0 } nav) c.Row(nav.Where(n => n.Txt("to") != "").Select(n => (Control?)U.Small($"Take me there: {n.Txt("label")} →", () => Go?.Invoke(n.Txt("to")), "", "primary")).ToArray());
        if (m["fact"] == null && m["briefing"] == null && m.Txt("content") is { Length: > 0 } tx && !(_busy && idx == _msgs.Count - 1)) c.Translate(tx); return row;
    }
}
