// The panel beside a chat: about, files, pinned, members and stats, or one thread (web: InfoPanel, ThreadPanel, StatsTab).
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

public partial class ChatInfo : VBoxContainer
{
    static Palette P => Tokens.P; readonly ChatRoom R; readonly ChatPage Pg; public readonly string Thread; string _tab; readonly VBoxContainer _top = K.V(0), _body = K.V(4); Scroll? _sc; int _live = -1; bool _edit;
    List<(string u, string name, string title)> _members = new(); List<ChatEv>? _files, _pins; JsonNode? _stats; bool _admin, _fixed; string _add = ""; (ChatEv root, List<ChatEv> events)? _thread; TextEdit? _ta;

    public ChatInfo(ChatRoom r, ChatPage pg, string thread, string tab) { R = r; Pg = pg; Thread = thread; _tab = tab; CustomMinimumSize = new(320, 0); AddThemeConstantOverride("separation", 0); }
    public override void _Ready()
    {
        var h = K.H(8); h.AddChild(K.Text(Thread != "" ? "Thread" : "Chat info", 15, P.Text, 650).Ellipsis()); h.AddChild(ChatBits.Ib("x", "Close", Pg.CloseInfo, 16)); AddChild(K.Pad(16, 12, 10, 8, h));
        if (Thread != "") { _sc = new Scroll(K.Pad(16, 4, 12, 8, _body)); AddChild(_sc); AddChild(ChatBits.Hr()); Composer(); Body(); _ = LoadThread(); return; }
        AddChild(_top); _sc = new Scroll(K.Pad(14, 10, 10, 14, _body)); AddChild(_sc); Refresh(); _ = LoadMembers(); _ = LoadMeta(); Load();
    }
    public void Refresh()
    {
        if (Thread != "") { int n = R.Events.Count(e => e.Thread == Thread); if (_live >= 0 && n != _live && _thread != null && n > _thread.Value.events.Count) _ = LoadThread(); _live = n; return; }
        Top(); if (_tab is "about" or "members") Body();
    }
    async Task LoadMembers() { var d = await Api.Get(R.Path + "/members"); if (d == null || !IsInstanceValid(this)) return; _members = d.Rows("members").Select(m => (m.Txt("u"), m.Txt("name"), m.Txt("title"))).ToList(); Top(); if (_tab == "members") Body(); }
    async Task LoadMeta() { var d = await Api.Get(R.Path + "/info"); if (d == null || !IsInstanceValid(this)) return; _admin = d.IsOn("admin"); _fixed = d.IsOn("fixed"); Refresh(); }
    async void Load()
    {
        var t = _tab; if (t == "files") { _files = null; Body(); var d = await Api.Get(R.Path + "/files"); _files = d.Rows("files").Select(ChatEv.From).ToList(); } else if (t == "pinned") { _pins = null; Body(); var d = await Api.Get(R.Path + "/pins"); _pins = d.Rows("pins").Select(ChatEv.From).ToList(); } else if (t == "stats") { _stats = null; Body(); _stats = await Api.Get(R.Path + "/stats") ?? new JsonObject(); }
        if (IsInstanceValid(this) && IsInsideTree() && t == _tab) Body();
    }
    void Top()
    {
        foreach (var c in _top.GetChildren()) { _top.RemoveChild(c); c.QueueFree(); } var v = K.V(4); v.AddChild(Mid(ChatBits.RoomFace(R, 72)));
        if (_edit)
        {
            var name = Form.Box(new Field1("Group name", 14, R.Name) { MaxLength = 80 }); var topic = new TextEdit { Text = R.Topic, PlaceholderText = "Description (optional)", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new(0, 62) }; Form.Style(topic); v.AddThemeConstantOverride("separation", 8); v.AddChild(name); v.AddChild(topic); var b = K.H(8); b.Alignment = AlignmentMode.End; b.AddChild(U.Btn("Cancel", () => { _edit = false; Top(); }));
            b.AddChild(U.Primary("Save", async () => { var (_, err, _) = await Api.Call("POST", R.Path + "/settings", new JsonObject { ["name"] = name.Text.Trim(), ["topic"] = topic.Text.Trim() }); if (err != "") { ChatPage.Said(err); return; } _edit = false; Overlay.I.Toast("Saved"); if (IsInstanceValid(this)) Top(); })); v.AddChild(b);
        }
        else
        {
            var partner = Pg.People.Find(p => p.U == R.Dm); int n = R.Members > 0 ? R.Members : _members.Count; var t = U.Wrap(R.Name, 17, P.Text, 700); t.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(K.Pad(0, 6, 0, 0, t)); var s = U.Wrap(R.Dm != "" ? partner?.Title is { Length: > 0 } x ? x : R.Dm : R.Topic != "" ? R.Topic : Fmt.S(n, "member"), 13, P.Muted); s.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(s);
            if (R.Dm != "" && Chat.Label(Chat.Of(R.Dm)) is { Length: > 0 } st) { var h = K.H(6); h.AddChild(ChatBits.Dot(R.Dm, 9)); h.AddChild(K.Text(st, 12.5f, P.Text2)); v.AddChild(Mid(h)); } if (R.Dm == "" && _admin) v.AddChild(Mid(ChatBits.Link("Rename / description", () => { _edit = true; Top(); })));
        }
        _top.AddChild(K.Pad(16, 4, 16, 10, v)); var g = new HFlowContainer { Alignment = FlowContainer.AlignmentMode.Center }; g.AddThemeConstantOverride("h_separation", 6); g.AddThemeConstantOverride("v_separation", 6); bool can = Chat.Active == null;
        void Act(string icon, string text, Action a, bool on = true) { var h = new Hit { Normal = K.Box(P.CardSoft, 10, P.Line), Hover = K.Box(ChatBits.HoverC, 10, P.LineHi), Click = on ? a : null }; var c = K.V(4); c.Alignment = AlignmentMode.Center; c.AddChild(Mid(Icons.Rect("lucide:" + icon, 18, P.Text2))); var l = K.Text(text, 11, P.Text2); l.HorizontalAlignment = HorizontalAlignment.Center; c.AddChild(l); h.AddChild(c); h.Modulate = new Color(1, 1, 1, on ? 1 : 0.45f); g.AddChild(h.Fixed(R.Dm != "" ? 54 : 88, 54)); }
        Act("phone", "Call", async () => ChatPage.Said(await Chat.StartCall(R.Id, "voice")), can); Act("video", "Video", async () => ChatPage.Said(await Chat.StartCall(R.Id, "video")), can); Act(R.Fav ? "pin-off" : "pin", R.Fav ? "Unpin" : "Pin", () => _ = ChatPage.Tag(R, "fav", !R.Fav)); Act(R.Muted ? "bell" : "bell-off", R.Muted ? "Unmute" : "Mute", () => _ = ChatPage.Tag(R, "mute", !R.Muted)); Act("archive", R.Archived ? "Unarchive" : "Archive", () => _ = ChatPage.Tag(R, "archive", !R.Archived));
        if (R.Dm == "") Act("link", "Meeting link", () => Live.Copy((Api.Base + "/chat?room=" + Uri.EscapeDataString(R.Id) + "&join=1"), "Meeting link copied — anyone in this group can open it to join the call.")); _top.AddChild(K.Pad(10, 0, 10, 10, g));
        var tabs = K.H(2); tabs.Alignment = AlignmentMode.Center; foreach (var (id, l) in new[] { ("about", "About"), ("files", "Files"), ("pinned", "Pinned"), ("members", $"Members ({_members.Count})"), ("stats", "Stats") }) { if (id == "members" && R.Dm != "") continue; bool on = _tab == id; StyleBoxFlat B(Color c) => new() { BgColor = Colors.Transparent, BorderColor = c, BorderWidthBottom = 2, ContentMarginLeft = 7, ContentMarginRight = 7, ContentMarginTop = 6, ContentMarginBottom = 6 }; var h = new Hit { Normal = B(on ? P.Accent : Colors.Transparent), Hover = B(on ? P.Accent : P.LineHi), Click = () => { _tab = id; Top(); Body(); Load(); } }; h.AddChild(K.Text(l, 12.5f, on ? P.Text : P.Muted, on ? 600 : 500)); tabs.AddChild(h); }
        _top.AddChild(tabs); _top.AddChild(ChatBits.Hr());
    }
    static Control Mid(Control c) { c.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; return c; }
    void Faint(string s) => _body.AddChild(U.Wrap(s, 13, P.Muted));
    void Item(Control face, string name, string sub, string time, Action? click, params Control?[] right)
    {
        var h = new Hit { Normal = K.Box(Colors.Transparent, 10, null, 0, 6, 6), Hover = K.Box(click != null ? ChatBits.HoverC : Colors.Transparent, 10, null, 0, 6, 6), Click = click }; var r = K.H(10); r.AddChild(face); var t = K.V(1); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter; var n = K.H(6); n.AddChild(K.Text(name, 13.5f, P.Text, 600).Ellipsis()); if (time != "") n.AddChild(K.Text(time, 11, P.Muted)); t.AddChild(n); if (sub != "") t.AddChild(K.Text(sub, 12, P.Muted).Ellipsis()); r.AddChild(t); foreach (var c in right) if (c != null) r.AddChild(c); h.AddChild(r); _body.AddChild(h);
    }
    void Body()
    {
        foreach (var c in _body.GetChildren()) { _body.RemoveChild(c); c.QueueFree(); } if (Thread != "") { ThreadBody(); return; }
        switch (_tab)
        {
            case "about":
                if (R.Dm != "" && Pg.People.Find(p => p.U == R.Dm) is { } pr) { var h = K.H(8); h.AddChild(K.Text("Division", 13, P.Text, 600)); h.AddChild(K.Text(ChatBits.Div.GetValueOrDefault(pr.Division, pr.Division), 13, P.Text2)); _body.AddChild(h); }
                _body.AddChild(U.Wrap("Messages are stored on NEXUS-GRID's own server. Use ⋯ on a message to react, reply, forward, or turn it into a ticket or task.", 13, P.Text2)); if (_fixed) Faint("This company room follows the division list.");
                else if (R.Dm == "") { var b = U.Btn("Leave chat", () => Overlay.I.Confirm("Leave chat", $"Leave {R.Name}? You will no longer see its messages.", "Leave", async () => { var (_, err, _) = await Api.Call("POST", R.Path + "/leave", new JsonObject()); if (err != "") { ChatPage.Said(err); return; } Chat.Rooms.Remove(R.Id); if (IsInstanceValid(Pg)) Pg.Pick(""); }), "lucide:log-out", "danger"); b.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; _body.AddChild(K.Pad(0, 8, 0, 0, b)); }
                break;
            case "files":
                if (_files == null) { Faint("Loading…"); break; } if (_files.Count == 0) Faint("No files shared yet."); var pics = _files.Where(f => f.Type == "m.image").ToList(); if (pics.Count > 0) { var g = new GridContainer { Columns = 3 }; g.AddThemeConstantOverride("h_separation", 6); g.AddThemeConstantOverride("v_separation", 6); foreach (var f in pics) g.AddChild(U.Photo(f.Url, 92, 92)); _body.AddChild(K.Pad(0, 0, 0, 6, g)); }
                foreach (var f in _files.Where(f => f.Type != "m.image")) Item(Icons.Rect(f.Type == "m.audio" ? "lucide:mic" : f.Type == "m.video" ? "lucide:video" : "lucide:file", 20, P.Text2), f.Body, Fmt.Join(f.Name, ChatPage.When(f.Ts), ChatConversation.SizeOf(f.Size)), "", () => ChatConversation.Get(f), Icons.Rect("lucide:download", 15, P.Muted)); break;
            case "pinned": if (_pins == null) { Faint("Loading…"); break; } if (_pins.Count == 0) Faint("No pinned messages. Use ⋯ → Pin on a message."); foreach (var p in _pins) Item(Avatar.Make(p.Name, p.Sender, "c", 30, true), p.Name, Chat.Brief(p), ChatPage.When(p.Ts), () => Pg.Pick(R.Id, p.Id)); break;
            case "members":
                if (!_fixed) { var hits = K.V(2); var (box, e) = ChatBits.Search("Add someone", t => { _add = t.Trim(); Hits(); }, "user-plus"); e.Text = _add; _body.AddChild(box); _body.AddChild(hits); void Hits() { foreach (var c in hits.GetChildren()) { hits.RemoveChild(c); c.QueueFree(); } if (_add.Length < 2) return; var keep = _body.GetChildCount(); foreach (var p in Pg.People.Where(p => !_members.Exists(m => m.u == p.U) && p.Name.Contains(_add, StringComparison.OrdinalIgnoreCase)).Take(6)) { Item(Avatar.Make(p.Name, p.U, "c", 30, true), p.Name, p.Title, "", () => _ = Invite(p.U), Icons.Rect("lucide:plus", 15, P.Accent)); var n = _body.GetChild(_body.GetChildCount() - 1); _body.RemoveChild(n); hits.AddChild(n); } } Hits(); }
                foreach (var m in _members) { bool me = m.u == Chat.Me; var st = me ? "" : Chat.Label(Chat.Of(m.u)); Item(me ? Avatar.Make(m.name, m.u, "c", 32, true) : ChatBits.Face(m.name, m.u, 32), m.name + (me ? " (you)" : ""), st != "" ? st : m.title, "", null, me ? null : ChatBits.Ib("message-square", "Message", () => _ = Pg.With(m.u), 15, 28), _admin && !_fixed && !me ? ChatBits.Ib("user-minus", "Remove from group", () => Overlay.I.Confirm("Remove from group", $"Remove {m.name} from {R.Name}?", "Remove", async () => { var (_, err, _) = await Api.Call("POST", R.Path + "/remove", new JsonObject { ["user"] = m.u }); ChatPage.Said(err); if (IsInstanceValid(this)) _ = LoadMembers(); }), 15, 28) : null); } break;
            case "stats": Stats(); break;
        }
    }
    async Task Invite(string u) { var (_, err, _) = await Api.Call("POST", R.Path + "/invite", new JsonObject { ["user"] = u }); if (err != "") { ChatPage.Said(err); return; } Overlay.I.Toast("Added"); _add = ""; if (IsInstanceValid(this)) await LoadMembers(); }
    void Stats()
    {
        if (_stats == null) { Faint("Counting…"); return; } var top = _stats.List("top"); var days = _stats.List("days"); var k = K.H(8); foreach (var (v, l) in new[] { ($"{_stats.Num("messages")}", "messages"), ($"{_stats.Num("files")}", "files"), ($"{top.Count}", "people posting") }) { var c = K.V(0); var a = K.Text(v, 20, P.Text, 700); var b = K.Text(l, 11, P.Muted); a.HorizontalAlignment = b.HorizontalAlignment = HorizontalAlignment.Center; c.AddChild(a); c.AddChild(b); k.AddChild(K.Panel(K.Box(P.CardSoft, 10, P.Line, 1, 6, 8), c).Grow()); } _body.AddChild(k);
        static (string n, int c) Pair(JsonNode? x) => (x?[0]?.ToString() ?? "", int.TryParse(x?[1]?.ToString(), out var i) ? i : 0); Sec("Most active"); var l2 = top.Select(Pair).ToList(); double max = l2.Count > 0 ? Math.Max(1, l2.Max(x => x.c)) : 1; if (l2.Count == 0) Faint("No messages yet.");
        foreach (var (n, c) in l2) { var h = K.H(8); var t = K.Text(n, 12.5f, P.Text2); t.CustomMinimumSize = new(104, 0); t.ClipText = true; t.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; h.AddChild(t); var m = U.Meter(100 * c / max); m.SizeFlagsHorizontal = SizeFlags.ExpandFill; m.SizeFlagsVertical = SizeFlags.ShrinkCenter; h.AddChild(m); h.AddChild(K.Text($"{c}", 12, P.Text, 600)); _body.AddChild(h); }
        if (days.Count > 0) { Sec("Messages per day"); var d = days.Select(Pair).ToList(); double dm = Math.Max(1, d.Max(x => x.c)); var h = K.H(2); h.CustomMinimumSize = new(0, 70); foreach (var (n, c) in d) { var b = new Panel { TooltipText = $"{n}: {c}", SizeFlagsHorizontal = SizeFlags.ExpandFill, SizeFlagsVertical = SizeFlags.ShrinkEnd, CustomMinimumSize = new(2, (float)Math.Max(4, 70 * c / dm)) }; b.AddThemeStyleboxOverride("panel", K.Box(P.Accent, 2)); h.AddChild(b); } _body.AddChild(h); var f = K.H(0); f.AddChild(K.Text(Cut5(d[0].n), 11, P.Muted).Ellipsis()); f.AddChild(K.Text(Cut5(d[^1].n), 11, P.Muted)); _body.AddChild(f); }
        Faint("Based on the latest 500 messages."); static string Cut5(string s) => s.Length > 5 ? s[5..] : s;
    }
    void Sec(string s) => _body.AddChild(K.Pad(0, 10, 0, 2, K.Text(s, 12, P.Muted, 600)));

    // ---------- one thread ----------
    async Task LoadThread()
    {
        var (d, err, _) = await Api.Call("GET", $"{R.Path}/thread/{Uri.EscapeDataString(Thread)}"); if (!IsInstanceValid(this) || !IsInsideTree()) return; if (err != "" || d?["root"] == null) { ChatPage.Said(err); return; } _thread = (ChatEv.From(d["root"]!), d.Rows("events").Select(ChatEv.From).Where(e => e.Kind == "msg").ToList()); Body(); await ToSignal(GetTree().CreateTimer(0.08), "timeout"); if (IsInstanceValid(this)) _sc!.ScrollVertical = (int)_sc.GetVScrollBar().MaxValue;
    }
    void ThreadBody()
    {
        if (_thread is not { } t) { Faint("Loading…"); return; } int i = 0; foreach (var e in t.events.Prepend(t.root))
        {
            var r = K.H(8); var av = Avatar.Make(e.Name, e.Sender, "c", 28, true); av.SizeFlagsVertical = SizeFlags.ShrinkBegin; r.AddChild(av); var v = K.V(1); v.SizeFlagsHorizontal = SizeFlags.ExpandFill; var h = K.H(6); h.AddChild(K.Text(e.Name, 13, P.Text, 600)); h.AddChild(K.Text(e.At.ToString("HH:mm"), 11, P.Muted)); v.AddChild(h);
            v.AddChild(e.Type == "m.image" ? U.Photo(e.Url, 200, 130) : e.Url != "" ? ChatBits.Link(Chat.Brief(e), () => ChatConversation.Get(e)) : ChatBits.Text(e.Body, Api.User.Txt("name", Chat.Me), false, 236, out _, out _)); r.AddChild(v); _body.AddChild(K.Pad(0, 5, 0, 5, r)); if (i++ == 0) _body.AddChild(ChatBits.Hr());
        }
        if (t.events.Count == 0) Faint("No replies yet — start the thread.");
    }
    void Composer()
    {
        var r = K.H(8); _ta = new TextEdit { PlaceholderText = "Reply in thread", WrapMode = TextEdit.LineWrappingMode.Boundary, SizeFlagsHorizontal = SizeFlags.ExpandFill, CustomMinimumSize = new(0, 40) }; Form.Style(_ta); _ta.AddThemeStyleboxOverride("normal", K.Box(P.CardSoft, 18, P.Line, 1, 14, 9)); _ta.AddThemeStyleboxOverride("focus", K.Box(P.CardSoft, 18, P.Accent, 1, 14, 9)); r.AddChild(_ta); bool busy = false;
        async void Send() { var b = _ta.Text.Trim(); if (b == "" || busy) return; busy = true; var (_, err, _) = await Api.Call("POST", R.Path + "/send", new JsonObject { ["body"] = b, ["thread"] = Thread }); busy = false; if (!IsInstanceValid(this)) return; if (err != "") { ChatPage.Said(err); return; } _ta.Text = ""; await Task.Delay(600); if (IsInstanceValid(this)) await LoadThread(); }
        _ta.GuiInput += e => { if (e is InputEventKey { Pressed: true, ShiftPressed: false, Keycode: Key.Enter or Key.KpEnter } && !_ta.HasImeText()) { Send(); _ta.AcceptEvent(); } }; _ta.TextChanged += () => _ta.CustomMinimumSize = new(0, Math.Clamp(20 + _ta.GetLineHeight() * Enumerable.Range(0, _ta.GetLineCount()).Sum(i => _ta.GetLineWrapCount(i) + 1), 40, 140));
        var s = new Hit { Normal = K.Box(P.Accent, 20), Hover = K.Box(P.Accent.Lightened(0.08f), 20), Tip = "Send", Click = Send }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:send", 17, P.OnAccent)); s.AddChild(m); s.SizeFlagsVertical = SizeFlags.ShrinkEnd; r.AddChild(s.Fixed(40, 40)); AddChild(K.Pad(12, 10, 12, 12, r)); _ta.CallDeferred(Control.MethodName.GrabFocus);
    }
}
