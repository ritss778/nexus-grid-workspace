// Chat & calls (web: pages/Chat.tsx): direct chats, groups and division rooms, with search, saved and scheduled messages,
// polls, threads, translation, KILO summary and calls. Live state in Data/Chat.cs; the server decides who can be reached.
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

public sealed record ChatPerson(string U, string Name, string Division, string Title);

[Route("/chat")]
public partial class ChatPage : Page
{
    public override bool Fills => true; public static ChatPage? I;
    public List<ChatPerson> People = new(); VBoxContainer _list = null!; HBoxContainer _cols = null!; Control _main = null!; Control? _info; Field1 _q = null!; Control _qclear = null!; HBoxContainer _filters = null!; Control _me = null!;
    ChatConversation? _conv; ChatInfo? _panel; string _filter = "all", _side = "", _sig = "", _shown = "-"; List<ChatEv>? _hits; List<JsonNode>? _items; bool _queued, _started; double _t, _sideT; string _infoSig = "";
    static ChatRoom? Room => Chat.Current != "" && Chat.Rooms.TryGetValue(Chat.Current, out var r) ? r : null;
    string Q(string k) { foreach (var kv in Path.Contains('?') ? Path[(Path.IndexOf('?') + 1)..].Split('&') : Array.Empty<string>()) { var p = kv.Split('=', 2); if (p[0] == k) return Uri.UnescapeDataString(p.Length > 1 ? p[1] : ""); } return ""; }

    public override void Build()
    {
        I = this; Chat.Start(); Chat.Looking = () => IsInstanceValid(I) && I!.IsVisibleInTree() && !ShellView.Covered; Chat.Changed += Queue; Chat.Fresh += OnFresh; var card = K.Panel(K.Box(P.Card, 12, P.Line)); card.SizeFlagsVertical = SizeFlags.ExpandFill; card.ClipContents = true; card.CustomMinimumSize = new(0, 420); AddChild(card);
        _cols = K.H(0); card.AddChild(_cols); var side = K.V(0); var sb = K.Box(P.CardSoft); sb.CornerRadiusTopLeft = sb.CornerRadiusBottomLeft = 11; var sp = K.Panel(sb, side).Fixed(330, 0); _cols.AddChild(sp); _cols.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 0), MouseFilter = MouseFilterEnum.Ignore });
        _main = K.V(0); _main.SizeFlagsHorizontal = SizeFlags.ExpandFill; _cols.AddChild(_main);
        var h = K.H(4); _me = K.H(0); h.AddChild(_me); h.AddChild(K.Pad(6, 0, 0, 0, K.Text("Chat", 20, P.Text, 700)).Grow()); h.AddChild(ChatBits.Ib("bookmark", "Saved messages", () => Side("saved"))); h.AddChild(ChatBits.Ib("clock", "Scheduled messages", () => Side("scheduled"))); Control? gear = null; h.AddChild(gear = ChatBits.Ib("settings", "Chat settings", () => Prefs(gear!)));
        var nw = new Hit { Normal = K.Box(P.Accent, 15, null, 0, 11, 0), Hover = K.Box(P.Accent.Lightened(0.08f), 15, null, 0, 11, 0), Click = NewChat, Tip = "New chat: everyone you can reach" }; var nr = K.H(5); nr.AddChild(Icons.Rect("lucide:plus", 15, P.OnAccent)); nr.AddChild(K.Text("New chat", 13, P.OnAccent, 600)); nw.AddChild(nr); h.AddChild(K.Pad(4, 0, 0, 0, nw.Fixed(0, 30)).Center()); side.AddChild(K.Pad(14, 14, 14, 8, h));
        var (box, q) = ChatBits.Search("Search chats, people or messages", _ => { _hits = null; _qclear.Visible = _q.Text != ""; Queue(); }); _q = q; _qclear = ChatBits.Ib("x", "Clear", () => { _q.Text = ""; _hits = null; _qclear.Visible = false; Queue(); }, 13, 24); _qclear.Visible = false; box.GetChild(0).AddChild(_qclear); q.TextSubmitted += t => { if (t.Trim().Length > 1) _ = Find(); }; side.AddChild(K.Pad(12, 4, 12, 8, box));
        _filters = K.H(6); side.AddChild(K.Pad(12, 0, 12, 8, _filters)); _list = K.V(0); var sc = new Scroll(K.Pad(6, 0, 6, 10, _list)); side.AddChild(sc);
        _ = LoadPeople(); Refresh(); First();
    }
    public override void _ExitTree() { Chat.Changed -= Queue; Chat.Fresh -= OnFresh; _conv?.Leave(); Chat.Current = ""; if (I == this) I = null; }
    void OnFresh(string room, ChatEv e) { if (room == Chat.Current) _conv?.OnFresh(e); }
    void Queue() { if (_queued) return; _queued = true; Callable.From(() => { _queued = false; if (IsInstanceValid(this) && IsInsideTree()) Refresh(); }).CallDeferred(); }
    async Task LoadPeople() { var d = await Api.Get("/api/im/people"); if (d == null || !IsInstanceValid(this)) return; People = d.Rows("people").Select(p => new ChatPerson(p.Txt("u"), p.Txt("name"), p.Txt("division"), p.Txt("title"))).ToList(); _sig = ""; Queue(); }

    /// <summary>/chat?with=login[&call=voice|video], ?room=id[&join=1|&start=voice], ?view=saved|scheduled|new, as on the web.</summary>
    async void First()
    {
        for (int i = 0; i < 80 && !(Chat.Ready && (Q("room") == "" || Chat.Rooms.ContainsKey(Q("room")))); i++) { await Task.Delay(100); if (!IsInstanceValid(this) || !IsInsideTree()) return; } if (_started) return; _started = true;
        string w = Q("with"), room = Q("room"), call = Q("call"), start = Q("start"), v = Q("view");
        if (w != "") await With(w, call is "voice" or "video" ? call : ""); else if (room != "" && Chat.Rooms.ContainsKey(room)) { Pick(room); if (Q("join") != "") Said(await Chat.Join(room)); else if (start is "voice" or "video") Said(await Chat.StartCall(room, start)); } else if (room != "") Overlay.I.Toast("That chat is not open to you.", true);
        if (v is "saved" or "scheduled") Side(v); else if (v == "new") NewChat();
    }
    public static void Said(string err) { if (err != "") Overlay.I.Toast(err, true); }
    public async Task With(string login, string call = "")
    {
        var (room, err) = await Chat.With(login); if (err != "") { Said(err); return; } for (int i = 0; i < 60 && !Chat.Rooms.ContainsKey(room); i++) await Task.Delay(100);        // a new chat arrives with the next sync
        if (!IsInstanceValid(this)) return; _q.Text = ""; _hits = null; Pick(room); if (call != "") Said(await Chat.StartCall(room, call));
    }
    public void Pick(string id, string jump = "") { Chat.Current = id; CloseInfo(); _sig = ""; Refresh(); if (jump != "") _conv?.Jump(jump); }

    public override void _Process(double d)
    {
        _t += d; if (_t < 30) return; _t = 0; _sig = ""; if (_side == "scheduled") _ = LoadSide(); Queue();         // "Last seen 5 min ago" moves on by itself
    }
    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (e is not InputEventKey { Pressed: true } k || !IsVisibleInTree()) return; bool typing = GetViewport().GuiGetFocusOwner() is LineEdit or TextEdit;
        if (k.CtrlPressed && k.Keycode == Key.Slash) { Shortcuts(); GetViewport().SetInputAsHandled(); }
        else if (k.Keycode == Key.Escape && !typing && (_info != null || _side != "")) { CloseInfo(); _side = ""; _sig = ""; Queue(); GetViewport().SetInputAsHandled(); }
        else if (k.AltPressed && k.Keycode is Key.Up or Key.Down && ((InputEventKey)e).AltPressed)
        {
            var l = Shown(); if (l.Count == 0) return; GetViewport().SetInputAsHandled(); int i = l.FindIndex(r => r.Id == Chat.Current); var key = (InputEventKey)e;
            if (key.ShiftPressed && key.Keycode == Key.Down) { var n = l.Skip(i + 1).Concat(l.Take(Math.Max(0, i))).FirstOrDefault(r => r.Unread > 0 && !r.Muted); if (n != null) Pick(n.Id); else Overlay.I.Toast("No unread chats"); return; }
            Pick(l[key.Keycode == Key.Down ? Math.Min(l.Count - 1, i + 1) : Math.Max(0, i - 1)].Id);
        }
    }

    // ---------- the list ----------
    List<ChatRoom> Shown()
    {
        var q = _q.Text.Trim(); return Chat.Rooms.Values.Where(r => !r.Encrypted && r.Archived == (_filter == "archived") && (_filter is "all" or "archived" || (_filter == "people" ? r.Dm != "" : _filter == "groups" ? r.Dm == "" : r.Unread > 0 && !r.Muted)) && (q == "" || r.Name.Contains(q, StringComparison.OrdinalIgnoreCase)))
            .OrderByDescending(r => r.Fav).ThenByDescending(r => r.Last?.Ts ?? 0).ToList();
    }
    public static string When(double ts) { if (ts <= 0) return ""; var d = DateTimeOffset.FromUnixTimeMilliseconds((long)ts).LocalDateTime; return d.Date == DateTime.Today ? d.ToString("HH:mm") : d.ToString("d MMM", Fmt.C); }

    void Refresh()
    {
        if (Chat.NotStaff) { if (_shown != "no") { _shown = "no"; foreach (var c in GetChildren()) c.QueueFree(); new U(this, null).Empty(Chat.Error, "", "lucide:message-square"); } return; }
        DrawList(); DrawMain();
    }
    void DrawList()
    {
        var rooms = Shown(); var q = _q.Text.Trim(); var sig = string.Join("|", _filter, _side, q, Chat.Ready, Chat.Current, Chat.Status, _hits?.Count, _items?.Count, People.Count, string.Join(";", rooms.Select(r => $"{r.Id}{r.Name}{r.Unread}{r.Fav}{r.Muted}{r.Last?.Id}{r.Last?.Body}{r.Last?.Type}{string.Join(",", r.Typing)}{Chat.Dot(Chat.Of(r.Dm))}")));
        if (sig == _sig) return; _sig = sig; foreach (var b in new Node[] { _list, _filters, _me }) foreach (var c in b.GetChildren()) { b.RemoveChild(c); c.QueueFree(); }
        var me = new Hit { Normal = K.Empty(), Hover = K.Empty(), Tip = $"Status: {Chat.State(Chat.Status.state).label}{(Chat.Status.text != "" ? " — " + Chat.Status.text : "")} (click to change)" }; var fw = new Control { MouseFilter = MouseFilterEnum.Ignore }.Fixed(34, 34); var a = Avatar.Make(Api.User.Txt("name", Chat.Me), Chat.Me != "" ? Chat.Me : Api.User.Txt("username"), "c", 34, true); a.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); fw.AddChild(a);
        var d = new Panel { MouseFilter = MouseFilterEnum.Ignore }; d.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(Chat.State(Chat.Status.state).color), 8, P.CardSoft, 2)); fw.AddChild(d.At(21, 21, 15, 15)); me.AddChild(fw); me.Click = () => ChatBits.StatusMenu(me); _me.AddChild(me.Center());
        foreach (var f in new[] { "all", "unread", "people", "groups" }) _filters.AddChild(ChatBits.Chip(Parts.Cap(f), _filter == f, () => { _filter = f; Queue(); })); int arch = Chat.Rooms.Values.Count(r => r.Archived && !r.Encrypted); if (arch > 0) _filters.AddChild(ChatBits.Chip($"{arch}", _filter == "archived", () => { _filter = _filter == "archived" ? "all" : "archived"; Queue(); }, "archive"));
        if (!Chat.Ready) { Faint("Connecting…"); return; } if (Chat.Error != "") Faint(Chat.Error);
        if (_side != "") { DrawSide(); return; }
        if (_hits != null)
        {
            Sec($"Messages matching “{q}”", () => { _hits = null; Queue(); }); if (_hits.Count == 0) Faint("No messages found.");
            foreach (var x in _hits) { Chat.Rooms.TryGetValue(x.Room, out var hr); Row(Avatar.Make(x.Name, x.Sender, "c", 34, true), hr?.Name ?? x.Name, When(x.Ts), $"{x.Name}: {Chat.Plain(x.Body)}", () => { _hits = null; _q.Text = ""; _qclear.Visible = false; if (hr != null) Pick(x.Room, x.Id); else Overlay.I.Toast("You are no longer in that chat."); }); } return;
        }
        foreach (var r in rooms) Row(ChatBits.RoomFace(r, 42), r.Name, When(r.Last?.Ts ?? 0), r.Typing.Count > 0 ? "typing…" : Chat.Preview(r.Last), () => Pick(r.Id), r.Id == Chat.Current, r);
        var dm = Chat.Rooms.Values.Where(r => r.Dm != "" && !r.Encrypted).Select(r => r.Dm).ToHashSet(); var hits = q.Length < 2 ? new() : People.Where(p => !dm.Contains(p.U) && $"{p.Name}\n{p.U}\n{p.Title}".Contains(q, StringComparison.OrdinalIgnoreCase)).Take(8).ToList();
        if (hits.Count > 0) Sec("Start a chat"); foreach (var p in hits) Row(ChatBits.Face(p.Name, p.U, 42), p.Name, "", Chat.Label(Chat.Of(p.U)) is { Length: > 0 } s ? s : p.Title != "" ? p.Title : p.U, () => _ = With(p.U));
        if (q.Length > 1) { var h = new Hit { Normal = K.Box(Colors.Transparent, 10, null, 0, 8, 9), Hover = K.Box(ChatBits.HoverC, 10, null, 0, 8, 9), Click = () => _ = Find() }; var rr = K.H(8); rr.Alignment = BoxContainer.AlignmentMode.Center; rr.AddChild(Icons.Rect("lucide:search", 15, P.Accent)); rr.AddChild(K.Text($"Search messages for “{q}”", 13, P.Accent)); h.AddChild(rr); _list.AddChild(h); }
        if (rooms.Count == 0 && hits.Count == 0 && q == "") { Faint("No chats yet."); _list.AddChild(K.Pad(6, 0, 0, 0, ChatBits.Link("Start one", NewChat))); }
    }
    void Faint(string s) { var l = U.Wrap(s, 13, P.Muted); _list.AddChild(K.Pad(10, 10, 10, 6, l)); }
    void Sec(string s, Action? close = null) { var h = K.H(6); h.AddChild(K.Text(s, 12, P.Muted, 600).Ellipsis()); if (close != null) h.AddChild(ChatBits.Link("close", close, "", 12)); _list.AddChild(K.Pad(8, 8, 6, 4, h)); }
    void Row(Control face, string name, string time, string sub, Action act, bool on = false, ChatRoom? r = null, Control? right = null, string small = "")
    {
        bool un = r is { Unread: > 0, Muted: false }; var h = new Hit { Normal = K.Box(on ? ChatBits.SelC : Colors.Transparent, 10, null, 0, 8, 8), Hover = K.Box(on ? ChatBits.SelC : ChatBits.HoverC, 10, null, 0, 8, 8), Click = act }; var row = K.H(10); row.AddChild(face); var t = K.V(2); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        var n = K.H(6); n.AddChild(K.Text(name, 14, P.Text, 600).Ellipsis()); if (r?.Fav == true) n.AddChild(Icons.Rect("lucide:pin", 12, P.Muted)); if (r?.Muted == true) n.AddChild(Icons.Rect("lucide:bell-off", 12, P.Muted)); if (time != "") n.AddChild(K.Text(time, 11, P.Muted)); t.AddChild(n);
        var s = K.H(6); s.AddChild(K.Text(sub, 12.5f, r is { Typing.Count: > 0 } ? P.Ok : un ? P.Text : P.Muted, un ? 600 : 400).Ellipsis()); if (r is { Unread: > 0 }) s.AddChild(K.Panel(K.Box(r.Muted ? P.Muted : P.Accent, 9, null, 0, 7, 1), K.Text(r.Unread > 99 ? "99+" : $"{r.Unread}", 11, P.OnAccent, 700)).Center()); t.AddChild(s); if (small != "") t.AddChild(K.Text(small, 11.5f, P.Muted).Ellipsis());
        row.AddChild(t); if (right != null) row.AddChild(right); h.AddChild(row); _list.AddChild(h); if (r != null) h.GuiInput += e => { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right } b) { RoomMenu(r, h, b.GlobalPosition); h.AcceptEvent(); } };
    }
    void RoomMenu(ChatRoom r, Control at, Vector2 pos) => Overlay.I.Menu("im-room", at, new (string, string, Action?, bool)[] { (r.Fav ? "lucide:pin-off" : "lucide:pin", r.Fav ? "Unpin" : "Pin to the top", () => _ = Tag(r, "fav", !r.Fav), false), (r.Muted ? "lucide:bell" : "lucide:bell-off", r.Muted ? "Unmute" : "Mute", () => _ = Tag(r, "mute", !r.Muted), false), ("lucide:archive", r.Archived ? "Unarchive" : "Archive", () => _ = Tag(r, "archive", !r.Archived), false), ("lucide:check-check", "Mark as read", r.Unread > 0 ? () => Chat.MarkRead(r.Id) : null, false) }, 200, at: pos);
    public static async Task Tag(ChatRoom r, string tag, bool on)
    {
        var (_, err, _) = await Api.Call("POST", r.Path + "/tag", new JsonObject { ["tag"] = tag, ["on"] = on }); if (err != "") { Said(err); return; }
        Overlay.I.Toast(tag == "fav" ? on ? "Pinned to the top" : "Unpinned" : tag == "mute" ? on ? "Muted: no pop-ups or counts" : "Unmuted" : on ? "Archived. Find it under the archive chip" : "Back in your chats");
    }
    async Task Find() { var q = _q.Text.Trim(); var (d, err, _) = await Api.Call("POST", "/api/im/search", new JsonObject { ["q"] = q }); if (err != "") { Said(err); return; } _hits = d.Rows("results").Select(ChatEv.From).ToList(); Queue(); }

    // ---------- saved and scheduled ----------
    void Side(string s) { _side = _side == s ? "" : s; _items = null; _sig = ""; Queue(); if (_side != "") _ = LoadSide(); }
    async Task LoadSide() { var s = _side; var d = await Api.Get("/api/im/" + s); if (s != _side || !IsInstanceValid(this)) return; _items = d.Rows("items"); _sig = ""; Queue(); }
    void DrawSide()
    {
        bool saved = _side == "saved"; Sec(saved ? "Saved messages" : "Scheduled messages", () => { _side = ""; Queue(); }); if (_items == null) { Faint("Loading…"); return; } if (_items.Count == 0) Faint(saved ? "No saved messages. Use the bookmark on any message to keep it here." : "Nothing scheduled. Use + → Schedule message in a chat.");
        foreach (var x in _items)
        {
            Chat.Rooms.TryGetValue(x.Txt("room"), out var r); var at = DateTimeOffset.FromUnixTimeMilliseconds((long)x.Dbl(saved ? "ts" : "at")).LocalDateTime.ToString("d MMM, HH:mm", Fmt.C);
            if (saved) { var e = ChatEv.From(x); Row(Avatar.Make(e.Name, e.Sender, "c", 34, true), e.Name, at, Chat.Brief(e), () => { if (r == null) { Overlay.I.Toast("You are no longer in that chat."); return; } _side = ""; Pick(r.Id, e.Id); }, false, null, ChatBits.Ib("x", "Remove from saved", async () => { var (_, err, _) = await Api.Call("POST", "/api/im/saved", new JsonObject { ["room"] = x.Txt("room"), ["event_id"] = e.Id, ["on"] = false }); Said(err); _ = LoadSide(); }, 15, 30), "in " + (r?.Name ?? "a chat")); }
            else Row(r != null ? ChatBits.RoomFace(r, 34) : Icons.Rect("lucide:clock", 20, P.Muted), r?.Name ?? "Chat", at, x.Txt("state") == "failed" ? "⚠ Not sent: " + x.Txt("error") : x.Txt("body"), () => { if (r != null) Pick(r.Id); }, false, null, ChatBits.Ib("trash-2", "Cancel", async () => { var (_, err, _) = await Api.Call("DELETE", $"/api/im/scheduled/{x.Num("id")}"); Overlay.I.Toast(err == "" ? "Cancelled" : err, err != ""); _ = LoadSide(); }, 15, 30));
        }
    }

    // ---------- the conversation and the panel beside it ----------
    void DrawMain()
    {
        var r = Room; var id = r?.Id ?? ""; if (Chat.Ready && _shown != id)
        {
            _shown = id; _conv?.Leave(); _conv = null; foreach (var c in _main.GetChildren()) { _main.RemoveChild(c); c.QueueFree(); }
            if (r != null) { _conv = new ChatConversation(r, this) { SizeFlagsVertical = SizeFlags.ExpandFill }; _main.AddChild(_conv); }
            else
            {
                var v = K.V(8); v.Alignment = BoxContainer.AlignmentMode.Center; v.SizeFlagsVertical = SizeFlags.ExpandFill; var ic = Icons.Rect("lucide:message-square", 44, P.Muted); ic.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; v.AddChild(ic); var t = K.Text("NEXUS-GRID Chat", 22, P.Text, 700); t.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(t);
                var s = U.Wrap("Message, call or video-call anyone you work with. Share your screen, hold group meetings and send files and voice notes.", 14, P.Muted); s.HorizontalAlignment = HorizontalAlignment.Center; s.CustomMinimumSize = new(420, 0); s.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; v.AddChild(s); var b = U.Primary("New chat", NewChat, "lucide:plus"); b.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; v.AddChild(K.Pad(0, 6, 0, 0, b)); _main.AddChild(v);
            }
        }
        _conv?.Refresh(); if (_info != null && r != null) { var s = $"{r.Name}{r.Topic}{r.Fav}{r.Muted}{r.Archived}{r.Members}{Chat.Label(Chat.Of(r.Dm))}{r.Events.Count(e => e.Thread != "")}"; if (s != _infoSig) { _infoSig = s; _panel?.Refresh(); } }
    }
    public void ToggleInfo() { if (_panel is { Thread: "" }) CloseInfo(); else OpenInfo(""); }
    public void OpenInfo(string thread, string tab = "about") { CloseInfo(); if (Room is not { } r) return; _panel = new ChatInfo(r, this, thread, tab); var w = K.H(0); w.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 0), MouseFilter = MouseFilterEnum.Ignore }); w.AddChild(_panel); _info = w; _cols.AddChild(w); _infoSig = ""; _conv?.Relayout(); }
    public void CloseInfo() { _info?.QueueFree(); _info = null; _panel = null; _conv?.Relayout(); }
    public bool InfoOpen => _info != null;

    // ---------- dialogs ----------
    void Prefs(Control at)
    {
        bool on = Chat.Sound; Overlay.I.Menu("im-prefs", at, new (string, string, Action?, bool)[] { (on ? "lucide:volume-2" : "lucide:volume-x", on ? "Message sounds: on" : "Message sounds: off", () => { Chat.Sound = !on; if (!on) Tone.Play("message"); }, false), ("lucide:keyboard", "Keyboard shortcuts", Shortcuts, false), ("lucide:users", "New group", NewGroup, false) }, 220, true);
    }
    public static void Shortcuts()
    {
        var v = K.V(8); foreach (var (k, t) in new[] { ("Enter", "Send"), ("Shift + Enter", "New line"), ("↑ (empty box)", "Edit your last message"), ("Esc", "Cancel reply / edit, close panels"), ("Ctrl + B", "Bold"), ("Ctrl + I", "Italic"), ("Alt + ↑ / ↓", "Previous / next chat"), ("Alt + Shift + ↓", "Next unread chat"), ("@name", "Mention someone (groups)"), ("Ctrl + /", "This list"), ("Hold Space (in a call, muted)", "Talk while held") })
        { var h = K.H(12); var kb = K.Panel(K.Box(P.Bg2, 6, P.Line, 1, 8, 3), K.Text(k, 12, P.Text, 600)); kb.CustomMinimumSize = new(170, 0); h.AddChild(kb); h.AddChild(K.Text(t, 13, P.Text2).Ellipsis()); v.AddChild(h); }
        v.AddChild(U.Wrap("Formatting: **bold**, _italic_, ~~strike~~, `code`, ```code block```, “> ” quote, “- ” list.", 13, P.Muted)); ChatBits.Dialog("im-keys", "Keyboard shortcuts", v, 460, 520);
    }
    public void NewChat()
    {
        var body = K.V(8); var list = K.V(0); string q = "", div = ""; Overlay.Layer? l = null; var chips = new HFlowContainer(); chips.AddThemeConstantOverride("h_separation", 6); chips.AddThemeConstantOverride("v_separation", 6); var (box, e) = ChatBits.Search("Name, job title or login", t => { q = t.Trim(); Draw(); });
        void Draw()
        {
            foreach (var b in new Node[] { list, chips }) foreach (var c in b.GetChildren()) { b.RemoveChild(c); c.QueueFree(); } bool On(ChatPerson p) => Chat.Of(p.U)?.On == true;
            chips.AddChild(ChatBits.Chip($"Everyone ({People.Count})", div == "", () => { div = ""; Draw(); })); chips.AddChild(ChatBits.Chip($"● Online ({People.Count(On)})", div == "online", () => { div = "online"; Draw(); })); var divs = People.Select(p => p.Division).Distinct().ToList(); if (divs.Count > 1) foreach (var d in divs) chips.AddChild(ChatBits.Chip(ChatBits.Div.GetValueOrDefault(d, d), div == d, () => { div = d; Draw(); }));
            var shown = People.Where(p => (div == "" || (div == "online" ? On(p) : p.Division == div)) && (q == "" || $"{p.Name}\n{p.Title}\n{p.U}".Contains(q, StringComparison.OrdinalIgnoreCase))).ToList(); string at = "";
            foreach (var p in shown.Take(120))
            {
                var k = p.Name == "" ? "#" : p.Name[..1].ToUpperInvariant(); if (k != at) { at = k; list.AddChild(K.Pad(8, 8, 8, 4, K.Text(k, 12, P.Muted, 600))); }
                var r = K.H(2); var who = new Hit { Normal = K.Box(Colors.Transparent, 10, null, 0, 8, 6), Hover = K.Box(ChatBits.HoverC, 10, null, 0, 8, 6), Click = () => { l?.Close(); _ = With(p.U); } }; var w = K.H(10); w.AddChild(ChatBits.Face(p.Name, p.U, 40)); var t = K.V(1); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(p.Name, 14, P.Text, 600).Ellipsis()); t.AddChild(K.Text(Fmt.Join(p.Title != "" ? p.Title : p.U, Chat.Label(Chat.Of(p.U))), 12, P.Muted).Ellipsis()); w.AddChild(t); who.AddChild(w); r.AddChild(who.Grow());
                foreach (var (ic, tip, call) in new[] { ("message-square", "Message ", ""), ("phone", "Call ", "voice"), ("video", "Video call ", "video") }) r.AddChild(ChatBits.Ib(ic, tip + p.Name, () => { l?.Close(); _ = With(p.U, call); })); list.AddChild(r);
            }
            if (shown.Count == 0) list.AddChild(K.Pad(10, 10, 10, 10, K.Text("Nobody found.", 13, P.Muted))); else if (shown.Count > 120) list.AddChild(K.Pad(10, 10, 10, 10, K.Text($"{shown.Count - 120} more. Type a name to find them.", 13, P.Muted)));
        }
        body.AddChild(box); body.AddChild(chips); var g = new Hit { Normal = K.Box(Colors.Transparent, 10, null, 0, 8, 6), Hover = K.Box(ChatBits.HoverC, 10, null, 0, 8, 6), Click = () => { l?.Close(); NewGroup(); } }; var gr = K.H(10); gr.AddChild(U.IconTile("lucide:users", P.Accent, P.Accent.Lerp(Colors.Black, 0.45f), 40, 12, 18)); var gt = K.V(1); gt.SizeFlagsVertical = SizeFlags.ShrinkCenter; gt.AddChild(K.Text("New group", 14, P.Text, 600)); gt.AddChild(K.Text("Chat and meet with several people", 12, P.Muted)); gr.AddChild(gt); g.AddChild(gr); body.AddChild(g);
        body.AddChild(new Scroll(list)); Draw(); l = ChatBits.Dialog("im-new", "New chat", body, 560, 640); e.GrabFocus();
    }
    /// <summary>A list of rows with a tick box; keeps what is chosen in <paramref name="sel"/>.</summary>
    static void Choose(VBoxContainer list, IEnumerable<(string id, Control face, string name, string sub)> rows, HashSet<string> sel, Action changed, int max = int.MaxValue)
    {
        foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); }
        foreach (var (id, face, name, sub) in rows)
        {
            bool on = sel.Contains(id); var h = new Hit { Normal = K.Box(on ? ChatBits.SelC : Colors.Transparent, 8, null, 0, 8, 6), Hover = K.Box(on ? ChatBits.SelC : ChatBits.HoverC, 8, null, 0, 8, 6) }; var r = K.H(10); var tick = K.Panel(K.Box(on ? P.Accent : P.CardSoft, 5, on ? P.Accent : P.LineHi)).Fixed(18, 18).Center(); if (on) tick.AddChild(Icons.Rect("lucide:check", 12, P.OnAccent)); r.AddChild(tick); r.AddChild(face);
            var t = K.V(0); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(name, 14, P.Text, 600).Ellipsis()); if (sub != "") t.AddChild(K.Text(sub, 12, P.Muted).Ellipsis()); r.AddChild(t); h.AddChild(r); h.Click = () => { if (!sel.Remove(id) && sel.Count < max) sel.Add(id); changed(); }; list.AddChild(h);
        }
    }
    public void NewGroup()
    {
        var body = K.V(8); var list = K.V(2); var sel = new HashSet<string>(); string q = ""; Overlay.Layer? l = null; var count = K.Text("0 selected", 13, P.Muted); count.SizeFlagsHorizontal = SizeFlags.ExpandFill; var name = Form.Box(new Field1("e.g. Steel — Sales team") { MaxLength = 80 }); var (box, _) = ChatBits.Search("Find people", t => { q = t.Trim(); Draw(); });
        void Draw() { count.Text = $"{sel.Count} selected"; Choose(list, People.Where(p => sel.Contains(p.U) || q == "" || $"{p.Name}\n{p.Title}".Contains(q, StringComparison.OrdinalIgnoreCase)).OrderByDescending(p => sel.Contains(p.U)).Take(80).Select(p => (p.U, Avatar.Make(p.Name, p.U, "c", 30, true), p.Name, p.Title)), sel, Draw); }
        async void Make() { var n = name.Text.Trim(); if (n.Length < 2 || sel.Count == 0) { Overlay.I.Toast("Give the group a name and choose at least one person.", true); return; } var (d, err, _) = await Api.Call("POST", "/api/im/group", new JsonObject { ["name"] = n, ["members"] = new JsonArray(sel.Select(x => (JsonNode)x).ToArray()) }); if (err != "") { Said(err); return; } l?.Close(); Overlay.I.Toast("Group created"); var id = d.Txt("room"); for (int i = 0; i < 60 && !Chat.Rooms.ContainsKey(id); i++) await Task.Delay(100); if (IsInstanceValid(this)) Pick(id); }
        body.AddChild(K.Text("Group name", 13, P.Text2, 500)); body.AddChild(name); body.AddChild(box); body.AddChild(new Scroll(list)); Draw(); l = ChatBits.Dialog("im-group", "New group", body, 520, 620, count, U.Btn("Cancel", () => l?.Close()), U.Primary("Create group", Make)); name.GrabFocus();
    }
    public void Forward(ChatRoom from, ChatEv ev)
    {
        var body = K.V(8); var list = K.V(2); var sel = new HashSet<string>(); string q = ""; Overlay.Layer? l = null; var count = K.Text("", 13, P.Muted); count.SizeFlagsHorizontal = SizeFlags.ExpandFill; var (box, e) = ChatBits.Search("Find a chat", t => { q = t.Trim(); Draw(); });
        void Draw() { count.Text = $"{sel.Count} selected (up to 10)"; Choose(list, Chat.Rooms.Values.Where(r => !r.Encrypted && r.Id != from.Id && (sel.Contains(r.Id) || q == "" || r.Name.Contains(q, StringComparison.OrdinalIgnoreCase))).OrderByDescending(r => r.Last?.Ts ?? 0).Select(r => (r.Id, ChatBits.RoomFace(r, 30), r.Name, r.Dm != "" ? "Direct chat" : Fmt.S(r.Members, "member"))), sel, Draw, 10); }
        async void Send() { if (sel.Count == 0) return; var (_, err, _) = await Api.Call("POST", from.Path + "/forward", new JsonObject { ["event_id"] = ev.Id, ["to"] = new JsonArray(sel.Select(x => (JsonNode)x).ToArray()) }); if (err != "") { Said(err); return; } l?.Close(); Overlay.I.Toast($"Forwarded to {Fmt.S(sel.Count, "chat")}"); }
        var qv = K.V(1); qv.AddChild(K.Text(ev.Name, 12.5f, P.Text, 600)); qv.AddChild(U.Wrap(Cut(Chat.Brief(ev), 160), 12.5f, P.Text2)); body.AddChild(K.Panel(new StyleBoxFlat { BgColor = P.CardSoft, BorderColor = P.Muted, BorderWidthLeft = 3, ContentMarginLeft = 10, ContentMarginTop = 5, ContentMarginBottom = 5, ContentMarginRight = 8 }, qv)); body.AddChild(box); body.AddChild(new Scroll(list)); Draw(); l = ChatBits.Dialog("im-fwd", "Forward message", body, 460, 600, count, U.Btn("Cancel", () => l?.Close()), U.Primary("Forward", Send)); e.GrabFocus();
    }
    public static string Cut(string s, int n) => s.Length > n ? s[..n] + "…" : s;
}
