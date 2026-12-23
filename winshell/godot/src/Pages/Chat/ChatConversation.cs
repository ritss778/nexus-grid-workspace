// One open chat: header, pinned bar, messages and the message field (web: Conversation in pages/Chat.tsx).
// Every message is one row that is kept as long as nothing about it changed, so a new message does not redraw the rest.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class ChatConversation : VBoxContainer
{
    static Palette P => Tokens.P; readonly ChatRoom R; readonly ChatPage Pg; string Self => Api.User.Txt("name", Chat.Me);
    sealed class Row { public string Sig = ""; public Control Node = null!; public ChatEv? Ev; public Control? Bubble; }
    readonly Dictionary<string, Row> _rows = new(); readonly HBoxContainer _head = K.H(8), _comp = K.H(8); readonly VBoxContainer _pin = K.V(0), _tl = K.V(0), _ctx = K.V(0); Control _stage = null!; Scroll _sc = null!; Hit _down = null!; Label _downN = null!; Control _downB = null!, _drop = null!; TextEdit _ta = null!; Control _send = null!;
    PanelContainer _acts = null!; ChatEv? _over; bool _stick = true, _loading = true; double _keep = -1, _max, _t; float _w; string _headSig = "", _pinSig = "-", _sendSig = "", _firstUnread = "-", _pendingJump = "";
    ChatEv? _reply, _edit; List<ChatEv> _pins = new(); int _pinAt; readonly HashSet<string> _saved = new(); readonly Dictionary<string, (string text, string from)?> _tr = new(); readonly Dictionary<string, PollTally> _polls = new();
    List<(string u, string name)> _members = new(), _inCall = new(), _ment = new(); int _mentAt = -1; string _mentQ = ""; double _typingAt, _lookT, _pinT, _pollT; bool _busy, _fmt, _older; DateTime _rec; Label? _recL; string DraftKey => "nexus-im-draft:" + R.Id;

    public ChatConversation(ChatRoom r, ChatPage pg) { R = r; Pg = pg; AddThemeConstantOverride("separation", 0); MouseFilter = MouseFilterEnum.Pass; }
    public override void _Ready()
    {
        AddChild(K.Pad(14, 10, 10, 10, _head)); AddChild(ChatBits.Hr()); AddChild(_pin); _stage = new Control { SizeFlagsVertical = SizeFlags.ExpandFill, ClipContents = true, MouseFilter = MouseFilterEnum.Pass }; AddChild(_stage);
        _sc = new Scroll(K.Pad(18, 14, 18, 8, _tl)); _sc.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _stage.AddChild(_sc); _sc.GetVScrollBar().ValueChanged += _ => OnScroll(); _sc.GuiInput += e => { if (e is InputEventMouseButton { Pressed: true }) _keep = -1; }; Resized += Relayout; _stage.Resized += () => { if (_stick) _max = -1; };
        _acts = K.Panel(K.Box(P.Card, 8, P.Line, 1, 2, 2)); _acts.Visible = false; ((StyleBoxFlat)_acts.GetThemeStylebox("panel")).ShadowSize = 6; ((StyleBoxFlat)_acts.GetThemeStylebox("panel")).ShadowColor = new Color(0, 0, 0, 0.25f); _stage.AddChild(_acts);
        _down = new Hit { Normal = K.Box(P.Card, 20, P.Line), Hover = K.Box(P.CardSoft, 20, P.LineHi), Tip = "Latest messages", Click = Bottom, Visible = false }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:chevron-down", 18, P.Text)); _down.AddChild(m); _down.SetAnchorsPreset(LayoutPreset.BottomRight); _down.OffsetLeft = -62; _down.OffsetRight = -22; _down.OffsetTop = -54; _down.OffsetBottom = -14; _stage.AddChild(_down);
        _downN = K.Text("", 11, P.OnAccent, 700); _downB = K.Panel(K.Box(P.Accent, 9, null, 0, 6, 1), _downN); _downB.Visible = false; _downB.SetAnchorsPreset(LayoutPreset.BottomRight); _downB.OffsetLeft = -34; _downB.OffsetTop = -62; _downB.OffsetRight = -14; _downB.OffsetBottom = -44; _stage.AddChild(_downB);
        AddChild(K.Pad(14, 0, 14, 0, _ctx)); var foot = K.Pad(14, 10, 14, 12, _comp); AddChild(foot); void Room() { float over = ShellView.I == null ? 0 : GetGlobalRect().End.X - (ShellView.I.Size.X - 134); foot.AddThemeConstantOverride("margin_right", 14 + (int)Mathf.Clamp(over, 0, 120)); } Resized += () => Callable.From(() => { if (IsInstanceValid(foot) && IsInsideTree()) Room(); }).CallDeferred(); Composer(); GetWindow().FilesDropped += Dropped; Fresh();
    }
    public void Leave() { Voice(); if (IsInsideTree()) GetWindow().FilesDropped -= Dropped; if (Native.Voice.Recording) _ = Native.Voice.Stop(true); void Voice() => Native.Voice.Quiet(); }
    async void Fresh()
    {
        _ = LoadPins(); _ = LookCall(); var sv = Api.Get("/api/im/saved"); if (R.Dm == "") _ = Members(); var e = await Chat.Open(R.Id); if (!IsInstanceValid(this)) return; ChatPage.Said(e); _loading = false; foreach (var x in (await sv).Rows("items")) _saved.Add(x.Txt("id")); if (!IsInstanceValid(this) || !IsInsideTree()) return; Refresh(); _ta.GrabFocus(); if (_pendingJump != "") { var j = _pendingJump; _pendingJump = ""; await ToSignal(GetTree().CreateTimer(0.35), "timeout"); if (IsInstanceValid(this)) Jump(j); }
    }
    async Task LoadPins() { var d = await Api.Get(R.Path + "/pins"); if (d == null || !IsInstanceValid(this)) return; _pins = d.Rows("pins").Select(ChatEv.From).ToList(); Refresh(); }
    async Task Members() { var d = await Api.Get(R.Path + "/members"); if (d != null) _members = d.Rows("members").Select(m => (m.Txt("u"), m.Txt("name"))).ToList(); }
    async Task LookCall() { var d = await Api.Get(R.Path + "/call"); if (d == null || !IsInstanceValid(this)) return; _inCall = d.Rows("in_call").Select(m => (m.Txt("u"), m.Txt("name"))).ToList(); Refresh(); }
    async Task LoadPolls() { var ids = string.Join(",", R.Events.Where(e => e.Poll != null && !e.Deleted).Select(e => e.Id).TakeLast(40)); if (ids == "") return; Tally(await Api.Get(R.Path + "/polls?ids=" + Uri.EscapeDataString(ids))); }
    void Tally(JsonNode? d) { if (d?["polls"] is not JsonObject o || !IsInstanceValid(this)) return; foreach (var (k, v) in o) _polls[k] = PollTally.From(v); Refresh(); }
    /// <summary>A live event of this chat: somebody joined or left a call.</summary>
    public void OnFresh(ChatEv e) { if (e.Kind == "call") GetTree().CreateTimer(1.5).Timeout += () => { if (IsInstanceValid(this)) _ = LookCall(); }; }

    public override void _Process(double d)
    {
        if (!IsVisibleInTree() || ShellView.Covered) return; double max = _sc.GetVScrollBar().MaxValue;
        if (max != _max) { _max = max; if (_stick) _sc.ScrollVertical = (int)max; else if (_keep >= 0) _sc.ScrollVertical = (int)(max - _keep); }
        HoverRow(); _t += d; if (_t < 0.25) return; _lookT += _t; _pinT += _t; _pollT += _t; _t = 0; if (_recL != null) _recL.Text = $"Recording {(int)(DateTime.Now - _rec).TotalMinutes}:{(DateTime.Now - _rec).Seconds:00}";
        if (_lookT > 12) { _lookT = 0; _ = LookCall(); } if (_pinT > 60) { _pinT = 0; _ = LoadPins(); } if (_pollT > 15) { _pollT = 0; _ = LoadPolls(); }
    }

    // ---------- scrolling ----------
    void OnScroll()
    {
        var b = _sc.GetVScrollBar(); bool bottom = b.MaxValue - b.Value - b.Page < 80; if (b.MaxValue == _max) { _stick = bottom; if (_keep >= 0 && Math.Abs(b.MaxValue - b.Value - _keep) > 4) _keep = -1; }
        if (_down.Visible == bottom) { _down.Visible = !bottom; if (bottom && GetWindow().HasFocus()) Chat.MarkRead(R.Id); } DownCount(); _acts.Visible = false; _over = null; if (b.Value < 60 && b.MaxValue > b.Page && R.Prev != "" && !_loading) Older();
    }
    void DownCount() { int n = _down.Visible ? R.Unread : 0; _downB.Visible = n > 0; _downN.Text = $"{n}"; }
    async void Older() { if (_older) return; _older = true; _keep = _sc.GetVScrollBar().MaxValue - _sc.ScrollVertical; _stick = false; await Chat.Older(R.Id); _older = false; }
    void Bottom() { _keep = -1; var tw = CreateTween().SetEase(Tween.EaseType.Out).SetTrans(Tween.TransitionType.Cubic); tw.TweenProperty(_sc, "scroll_vertical", (int)_sc.GetVScrollBar().MaxValue, 0.3); tw.TweenCallback(Callable.From(() => _stick = true)); }
    public void Jump(string id)
    {
        if (_loading) { _pendingJump = id; return; } if (!_rows.TryGetValue(id, out var r) || r.Bubble == null) { Overlay.I.Toast("That message is further back — scroll up to load older messages."); return; }
        _stick = false; _keep = -1; float y = r.Node.Position.Y + 14 + r.Node.Size.Y / 2 - _sc.Size.Y / 2; CreateTween().SetEase(Tween.EaseType.Out).SetTrans(Tween.TransitionType.Cubic).TweenProperty(_sc, "scroll_vertical", (int)Math.Max(0, y), 0.3);
        r.Bubble.Modulate = new Color(1.6f, 1.5f, 1.1f); CreateTween().TweenProperty(r.Bubble, "modulate", Colors.White, 1.6).SetDelay(0.3);
    }
    /// <summary>The space for the chat changed: bubbles measure again.</summary>
    public void Relayout() { float w = Mathf.Floor(Size.X / 24) * 24; if (w == _w || !IsInsideTree()) return; _w = w; Callable.From(() => { if (IsInstanceValid(this) && IsInsideTree()) Refresh(); }).CallDeferred(); }

    // ---------- header, pinned bar ----------
    void Head()
    {
        var pr = Chat.Of(R.Dm); var partner = Pg.People.Find(p => p.U == R.Dm); var st = Chat.Label(pr); bool typing = R.Typing.Count > 0; bool canCall = Chat.Active == null; bool here = Chat.Active?.Room == R.Id;
        var sub = typing ? string.Join(", ", R.Typing) + " typing…" : R.Dm != "" ? st != "" ? st : partner?.Title is { Length: > 0 } t ? t : "Direct chat" : Fmt.Join(Fmt.S(R.Members, "member"), R.Topic); var sig = $"{R.Name}|{sub}|{typing}|{canCall}|{here}|{_inCall.Count}|{Chat.Dot(pr)}|{Pg.InfoOpen}"; if (sig == _headSig) return; _headSig = sig;
        foreach (var c in _head.GetChildren()) { _head.RemoveChild(c); c.QueueFree(); } var who = new Hit { Normal = K.Empty(), Hover = K.Empty(), Tip = "Chat info", Click = Pg.ToggleInfo }; var w = K.H(10); w.AddChild(ChatBits.RoomFace(R, 38)); var v = K.V(1); v.SizeFlagsHorizontal = SizeFlags.ExpandFill; v.SizeFlagsVertical = SizeFlags.ShrinkCenter; v.AddChild(K.Text(R.Name, 15, P.Text, 600).Ellipsis()); v.AddChild(K.Text(sub, 12.5f, typing || pr is { On: true, State: "" or "available" } && st != "" ? P.Ok : P.Muted).Ellipsis()); w.AddChild(v); who.AddChild(w); _head.AddChild(who.Grow());
        if (_inCall.Count > 0 && !here) _head.AddChild(U.Primary($"Join call ({_inCall.Count})", async () => ChatPage.Said(await Chat.Join(R.Id)), "lucide:phone").Center());
        var b = K.H(2); b.AddChild(ChatBits.Ib("phone", R.Dm != "" ? "Voice call" : "Start a voice meeting", () => Call("voice"), 18, enabled: canCall)); b.AddChild(ChatBits.Ib("video", R.Dm != "" ? "Video call" : "Start a video meeting", () => Call("video"), 18, enabled: canCall)); b.AddChild(ChatBits.Ib("monitor", "Share your screen", () => Call("screen"), 18, enabled: canCall)); b.AddChild(ChatBits.Ib("info", "Chat info, files, members", Pg.ToggleInfo, 18, on: Pg.InfoOpen));
        Hit more = null!; more = ChatBits.Ib("ellipsis", "More", () => Overlay.I.Menu("im-more", more, new (string, string, Action?, bool)[] { ("lucide:info", "Chat info, files, members", () => Pg.OpenInfo(""), false), ("lucide:sparkles", "Summarise with KILO AI", () => ChatForms.Summary(R), false), ("lucide:monitor", "Share your screen", canCall ? () => Call("screen") : null, false), ("lucide:download", "Export chat (.txt)", () => ChatForms.Export(R), false), ("lucide:keyboard", "Keyboard shortcuts", ChatPage.Shortcuts, false) }, 240, true), 18); b.AddChild(more); _head.AddChild(b);
    }
    async void Call(string media) => ChatPage.Said(await Chat.StartCall(R.Id, media));
    void PinBar()
    {
        var sig = $"{_pinAt}|{string.Join(",", _pins.Select(p => p.Id + p.Body))}"; if (sig == _pinSig) return; _pinSig = sig; foreach (var c in _pin.GetChildren()) { _pin.RemoveChild(c); c.QueueFree(); } if (_pins.Count == 0) return; int k = _pinAt % _pins.Count; var e = _pins[k]; var bg = P.Card.Lerp(P.Warn, 0.08f);
        var h = new Hit { Normal = K.Box(bg, 0, null, 0, 16, 7), Hover = K.Box(bg.Lerp(P.Text, 0.04f), 0, null, 0, 16, 7), Tip = "Jump to the pinned message (click again for the next one)", Click = () => { _pinAt = k + 1; Jump(e.Id); PinBar(); } }; var r = K.H(8); r.AddChild(Icons.Rect("lucide:pin", 14, P.Warn)); r.AddChild(K.Text("Pinned" + (_pins.Count > 1 ? $" · {k + 1} of {_pins.Count}" : ""), 13, P.Text, 600)); r.AddChild(K.Text($"{e.Name}: {ChatPage.Cut(Chat.Brief(e), 140)}", 13, P.Text).Ellipsis()); h.AddChild(r); _pin.AddChild(h); _pin.AddChild(ChatBits.Hr());
    }

    // ---------- the messages ----------
    static string DayName(DateTime d) => d.Date == DateTime.Today ? "Today" : d.Date == DateTime.Today.AddDays(-1) ? "Yesterday" : d.ToString(d.Year == DateTime.Today.Year ? "ddd d MMM" : "ddd d MMM yyyy", Fmt.C);
    static string Full(DateTime d) => d.ToString("dddd d MMMM yyyy, HH:mm", Fmt.C);
    public void Refresh()
    {
        if (!IsInsideTree()) return; if (_w == 0) _w = Mathf.Floor(Math.Max(Size.X, 400) / 24) * 24; Head(); PinBar(); SendButton();
        if (_firstUnread == "-" && !_loading) { var other = R.Events.Where(e => e.Kind == "msg" && e.Sender != Chat.Me).ToList(); _firstUnread = R.Unread > 0 && other.Count >= R.Unread ? other[^R.Unread].Id : ""; }
        if (!_loading && _stick && GetWindow().HasFocus() && !ShellView.Covered) Chat.MarkRead(R.Id); DownCount(); if (R.Events.Exists(e => e.Poll != null && !_polls.ContainsKey(e.Id)) && _pollT > 1) { _pollT = 0; _ = LoadPolls(); }
        var want = new List<string>(); string day = "", sender = ""; double last = 0; void Put(string key, string sig, Func<Row> make) { want.Add(key); if (_rows.TryGetValue(key, out var o)) { if (o.Sig == sig) return; _tl.RemoveChild(o.Node); o.Node.QueueFree(); } var r = make(); r.Sig = sig; _rows[key] = r; _tl.AddChild(r.Node); }
        if (_loading && R.Events.Count == 0) Put("load", "", () => new Row { Node = Center(K.Text("Loading…", 13, P.Muted), 20, 0) }); else if (R.Prev != "") Put("older", "", () => new Row { Node = Center(ChatBits.Link("Load earlier messages", Older), 2, 6) });
        var by = new Dictionary<string, ChatEv>(); foreach (var e in R.Events) by[e.Id] = e; var threads = R.Events.Where(e => e.Thread != "" && e.Kind == "msg").GroupBy(e => e.Thread).ToDictionary(g => g.Key, g => (n: g.Count(), last: g.Max(x => x.Ts))); var pinned = _pins.Select(p => p.Id).ToHashSet();
        var idx = new Dictionary<string, int>(); for (int i = 0; i < R.Events.Count; i++) idx[R.Events[i].Id] = i; var mineLast = R.Events.FindLast(e => e.Kind == "msg" && e.Sender == Chat.Me && e.Thread == ""); string seen = "", seenId = mineLast?.Id ?? "";
        if (mineLast != null) { int li = idx[mineLast.Id]; if (R.Dm != "") seen = R.Reads.TryGetValue(R.Dm, out var x) && idx.TryGetValue(x, out var i) && i >= li ? "dm" : ""; else { var n = R.Reads.Where(k => k.Key != Chat.Me && idx.GetValueOrDefault(k.Value, -1) >= li).Select(k => Pg.People.Find(p => p.U == k.Key)?.Name ?? k.Key).ToList(); seen = string.Join(", ", n); } }
        foreach (var e in R.Events)
        {
            if (e.Thread != "" && e.Kind == "msg") continue; var dn = DayName(e.At); if (dn != day) { day = dn; sender = ""; Put("d" + e.At.ToString("yyyyMMdd"), dn, () => new Row { Node = Center(K.Panel(K.Box(P.CardSoft, 11, P.Line, 1, 10, 2), K.Text(dn, 11.5f, P.Muted)), 14, 8) }); }
            if (e.Id == _firstUnread) Put("new", "", () => { var h = K.H(10); ColorRect Ln() => new() { Color = Tokens.With(P.Crit, 0.45f), CustomMinimumSize = new(0, 1), SizeFlagsHorizontal = SizeFlags.ExpandFill, SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore }; h.AddChild(Ln()); h.AddChild(K.Text("New messages", 11.5f, P.Crit, 600)); h.AddChild(Ln()); return new Row { Node = K.Pad(0, 10, 0, 4, h) }; });
            if (e.Kind == "notice") { sender = ""; Put(e.Id, e.Body, () => new Row { Node = Center(U.Wrap($"{e.Body} · {e.At:HH:mm}", 12, P.Muted), 4, 4, true) }); continue; }
            if (e.Kind == "call") { sender = ""; Put(e.Id, $"{e.Act}{e.Missed}{Chat.Active != null}", () => new Row { Node = CallRow(e) }); continue; } if (e.Kind != "msg") continue;
            bool mine = e.Sender == Chat.Me, cont = sender == e.Sender && e.Ts - last < 300_000; sender = e.Sender; last = e.Ts; var rx = R.Reacts.Where(r => r.Of == e.Id && r.Key != "").GroupBy(r => r.Key).ToList(); threads.TryGetValue(e.Id, out var th); bool hasTr = _tr.TryGetValue(e.Id, out var tr); by.TryGetValue(e.ReplyTo, out var rep); _polls.TryGetValue(e.Id, out var poll); var sn = e.Id == seenId ? seen : "";
            var sig = string.Join("|", e.Body, e.Type, e.Edited, cont, _w, pinned.Contains(e.Id), _saved.Contains(e.Id), th.n, hasTr, tr?.text, rep?.Body, rep?.Type, poll?.Sig, sn, string.Join(",", rx.Select(g => g.Key + g.Count() + g.Any(r => r.Sender == Chat.Me)))); var eCopy = e;
            Put(e.Id, sig, () => Message(eCopy, mine, cont, rep, rx, th, hasTr, tr, poll, pinned.Contains(eCopy.Id), sn));
        }
        if (!_loading && R.Events.Count == 0) Put("none", "", () => new Row { Node = Center(K.Text("No messages yet. Say hello.", 13, P.Muted), 30, 0) }); var keep = want.ToHashSet(); foreach (var k in _rows.Keys.Where(k => !keep.Contains(k)).ToList()) { _tl.RemoveChild(_rows[k].Node); _rows[k].Node.QueueFree(); _rows.Remove(k); }
        for (int i = 0; i < want.Count; i++) { var n = _rows[want[i]].Node; if (n.GetIndex() != i) _tl.MoveChild(n, i); }
    }
    static Control Center(Control c, int top, int bottom, bool wide = false) { c.SizeFlagsHorizontal = wide ? SizeFlags.ExpandFill : SizeFlags.ShrinkCenter; if (c is Label l) l.HorizontalAlignment = HorizontalAlignment.Center; return K.Pad(0, top, 0, bottom, c); }
    Control CallRow(ChatEv e)
    {
        var txt = e.Act == "ring" ? $"{e.Name} started a {(e.Media == "video" ? "video" : e.Media == "screen" ? "screen-share" : "voice")} call" : e.Act == "decline" ? $"{e.Name} declined the call" : e.Missed ? $"Missed call from {e.Name}" : $"{e.Name} left the call"; var c = e.Missed ? P.Crit : P.Text2; var h = K.H(6);
        h.AddChild(Icons.Rect(e.Missed ? "lucide:phone-off" : e.Media == "video" ? "lucide:video" : "lucide:phone", 14, c)); h.AddChild(K.Text($"{txt} · {e.At:HH:mm}", 12.5f, c)); if (e.Missed && e.Sender != Chat.Me && R.Dm != "") h.AddChild(ChatBits.Link("Call back", () => Call("voice"), "", 12.5f)); return Center(K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 12, 4), h), 6, 6);
    }

    Row Message(ChatEv e, bool mine, bool cont, ChatEv? rep, List<IGrouping<string, ChatEv>> rx, (int n, double last) th, bool hasTr, (string text, string from)? tr, PollTally? poll, bool pinned, string seen)
    {
        float max = Math.Min(640, (_w - 36) * 0.72f) - (mine ? 0 : 0); float inner = max - 24; var row = K.H(8); row.Alignment = mine ? BoxContainer.AlignmentMode.End : BoxContainer.AlignmentMode.Begin; row.MouseFilter = MouseFilterEnum.Ignore;
        if (!mine) { Control av = cont ? K.Spacer(32, 1) : Avatar.Make(e.Name, e.Sender, "c", 32, true); av.CustomMinimumSize = new(32, cont ? 1 : 32); av.SizeFlagsVertical = SizeFlags.ShrinkEnd; row.AddChild(av); }
        var col = K.V(0); col.MouseFilter = MouseFilterEnum.Ignore; row.AddChild(col); if (!mine && !cont && R.Dm == "") col.AddChild(K.Pad(10, 0, 0, 2, K.Text(e.Name, 12, P.Accent, 600)));
        bool pl = e.Poll != null && !e.Deleted, pic = e.Type == "m.image" && e.Url != "", big = e.IsText && !pl && ChatBits.BigEmoji(e.Body); var fg = pl || big ? P.Text : mine ? P.OnAccent : P.Text; bool acc = mine && !pl && !big;
        var time = K.H(4); if (_saved.Contains(e.Id)) time.AddChild(Icons.Rect("lucide:bookmark", 11, Tokens.With(fg, 0.7f))); time.AddChild(K.Text((e.Edited ? "edited · " : "") + e.At.ToString("HH:mm"), 10.5f, pic ? Colors.White : Tokens.With(fg, 0.65f))); if (seen == "dm") { time.AddChild(Icons.Rect("lucide:check-check", 12, pic ? Colors.White : Tokens.With(fg, 0.8f))); time.AddChild(K.Text("Seen", 10.5f, pic ? Colors.White : Tokens.With(fg, 0.65f))); }
        var box = K.Box(big ? Colors.Transparent : pl ? P.Card : mine ? P.Accent : P.CardSoft, 16, acc || big ? null : P.Line, 1, pic ? 4 : big ? 2 : 11, pic ? 4 : 7); if (!cont && !big) { if (mine) box.CornerRadiusBottomRight = 5; else box.CornerRadiusBottomLeft = 5; } if (e.Deleted) box.BgColor = Tokens.With(box.BgColor, 0.6f);
        var v = K.V(4); v.MouseFilter = MouseFilterEnum.Ignore; Control Mini(string icon, string t) { var h = K.H(4); h.AddChild(Icons.Rect("lucide:" + icon, 12, Tokens.With(fg, 0.75f))); h.AddChild(K.Text(t, 11.5f, Tokens.With(fg, 0.75f))); return h; }
        if (e.Fwd != "") v.AddChild(Mini("forward", "Forwarded from " + e.Fwd)); if (pinned) v.AddChild(Mini("pin", "Pinned"));
        if (rep != null) { var q = new Hit { Normal = Quote(0.08f), Hover = Quote(0.14f), Click = () => Jump(rep.Id) }; var qv = K.V(0); qv.AddChild(K.Text(rep.Name, 12.5f, fg, 600)); var ql = K.Text(ChatPage.Cut(Chat.Brief(rep), 140), 12.5f, Tokens.With(fg, 0.85f)); float qw = Math.Min(inner - 20, Fonts.Get(400).GetStringSize(ql.Text, HorizontalAlignment.Left, -1, 13).X + 6); ql.CustomMinimumSize = new(qw, 0); ql.ClipText = true; ql.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; qv.AddChild(ql); q.AddChild(qv); v.AddChild(q); }
        StyleBoxFlat Quote(float a) => new() { BgColor = Tokens.With(fg, a), BorderColor = Tokens.With(fg, 0.85f), BorderWidthLeft = 3, ContentMarginLeft = 11, ContentMarginRight = 8, ContentMarginTop = 2, ContentMarginBottom = 3, CornerRadiusTopLeft = 4, CornerRadiusBottomLeft = 4, CornerRadiusTopRight = 4, CornerRadiusBottomRight = 4 };
        void Tail(Control? c) { if (c != null) v.AddChild(c); time.SizeFlagsHorizontal = SizeFlags.ShrinkEnd; v.AddChild(time); }
        if (pl) Tail(PollCard(e, poll, Math.Min(320, inner)));
        else if (pic)
        {
            float w = e.W > 0 ? e.W : 280, h = e.H > 0 ? e.H : 200, k = Math.Min(1, Math.Min(Math.Min(360, inner) / w, 360 / h)); w = Math.Max(60, w * k); h = Math.Max(40, h * k); var st = new Control { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new(w, h) }; var ph = U.Photo(e.Url, w, h); st.AddChild(ph.At(0, 0, w, h));
            var tag = K.Panel(K.Box(new Color(0, 0, 0, 0.45f), 6, null, 0, 6, 1), time); st.AddChild(tag); tag.SetAnchorsPreset(LayoutPreset.BottomRight); tag.GrowHorizontal = GrowDirection.Begin; tag.GrowVertical = GrowDirection.Begin; tag.OffsetRight = -6; tag.OffsetBottom = -6; tag.OffsetLeft = -6; tag.OffsetTop = -6; st.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; v.AddChild(st);
        }
        else if (e.Type == "m.audio" && e.Url != "") { var h = K.H(8); h.AddChild(Icons.Rect("lucide:mic", 16, fg)); h.AddChild(new VoiceBar(e.Url, mine)); Tail(h); }
        else if (e.Url != "" && !e.Deleted) Tail(FileRow(e, fg, Math.Min(320, inner), e.Type == "m.video"));
        else
        {
            var t = ChatBits.Text(e.Body, Self, acc, inner, out var w, out var tail, big ? 40 : 14); if (e.Deleted) t.Modulate = new Color(1, 1, 1, 0.75f); v.AddChild(new TailBox(t, time, w, tail, inner));
        }
        var bub = K.Panel(box, v); bub.MouseFilter = MouseFilterEnum.Pass; bub.SizeFlagsHorizontal = mine ? SizeFlags.ShrinkEnd : SizeFlags.ShrinkBegin; bub.TooltipText = ""; col.AddChild(bub);
        if (hasTr) { Control c; if (tr == null) c = K.Text("Translating…", 13, P.Muted); else { var tv = K.V(3); tv.AddChild(U.Wrap(tr.Value.text, 13.5f, P.Text)); var th2 = K.H(4); th2.AddChild(K.Text($"Translated from {tr.Value.from} ·", 11.5f, P.Muted)); th2.AddChild(ChatBits.Link("Hide", () => { _tr.Remove(e.Id); Refresh(); }, "", 11.5f)); tv.AddChild(th2); tv.CustomMinimumSize = new(Math.Min(inner, 380), 0); c = tv; } var tp = K.Panel(K.Box(Tokens.With(P.Accent, 0.07f), 10, P.Line, 1, 10, 7), c); tp.SizeFlagsHorizontal = mine ? SizeFlags.ShrinkEnd : SizeFlags.ShrinkBegin; col.AddChild(K.Pad(0, 4, 0, 0, tp)); }
        if (th.n > 0) { var l = ChatBits.Link($"{(th.n == 1 ? "1 reply" : th.n + " replies")} · last {DateTimeOffset.FromUnixTimeMilliseconds((long)th.last).LocalDateTime:HH:mm}", () => Pg.OpenInfo(e.Id), "message-circle", 12.5f); l.SizeFlagsHorizontal = mine ? SizeFlags.ShrinkEnd : SizeFlags.ShrinkBegin; col.AddChild(l); }
        if (seen is not ("" or "dm")) { var h = K.H(4); h.Alignment = BoxContainer.AlignmentMode.End; h.AddChild(Icons.Rect("lucide:check-check", 12, P.Muted)); var names = seen.Split(", "); h.AddChild(K.Text("Seen by " + (names.Length > 3 ? $"{names.Length}" : seen), 11.5f, P.Muted)); h.TooltipText = seen; h.MouseFilter = MouseFilterEnum.Pass; col.AddChild(K.Pad(0, 2, 0, 0, h)); }
        if (rx.Count > 0) { var h = K.H(4); h.Alignment = mine ? BoxContainer.AlignmentMode.End : BoxContainer.AlignmentMode.Begin; foreach (var g in rx) { bool me = g.Any(r => r.Sender == Chat.Me); var b = K.Box(me ? ChatBits.SelC : P.Card, 12, me ? P.Accent : P.Line, 1, 8, 1); var c = new Hit { Normal = b, Hover = K.Box(ChatBits.HoverC, 12, me ? P.Accent : P.LineHi, 1, 8, 1), Tip = string.Join(", ", g.Select(r => r.Name)), Click = () => React(e, g.Key) }; c.AddChild(K.Text(g.Count() > 1 ? $"{g.Key} {g.Count()}" : g.Key, 13, P.Text)); h.AddChild(c); } col.AddChild(K.Pad(0, 3, 0, 0, h)); }
        return new Row { Node = K.Pad(0, cont ? 2 : 8, 0, 0, row), Ev = e, Bubble = bub };
    }
    static Hit FileRow(ChatEv e, Color fg, float w, bool video)
    {
        var h = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(fg, 0.07f), 8), Tip = video ? "Play" : "Save in Downloads", Click = () => Get(e, video) }; var r = K.H(10); r.AddChild(Icons.Rect(video ? "lucide:circle-play" : "lucide:file", 22, fg)); var t = K.V(0); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.AddChild(K.Text(e.Body == "" ? "File" : e.Body, 14, fg, 600).Ellipsis()); if (e.Size > 0) t.AddChild(K.Text(SizeOf(e.Size), 11.5f, Tokens.With(fg, 0.7f))); r.AddChild(t); r.AddChild(Icons.Rect("lucide:download", 16, fg)); h.AddChild(r); h.CustomMinimumSize = new(Math.Max(220, Math.Min(w, 120 + Fonts.Get(600).GetStringSize(e.Body, HorizontalAlignment.Left, -1, 14).X)), 0); return h;
    }
    public static string SizeOf(double n) => n <= 0 ? "" : n > 1048576 ? $"{n / 1048576:0.0} MB" : $"{Math.Max(1, Math.Round(n / 1024))} KB";
    /// <summary>Saves a file of the chat in Downloads; videos then open in the PC's player.</summary>
    public static async void Get(ChatEv e, bool open = false)
    {
        var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads"); var name = e.Body == "" ? "file" : e.Body; foreach (var c in System.IO.Path.GetInvalidFileNameChars()) name = name.Replace(c, '_'); System.IO.Directory.CreateDirectory(dir); var f = System.IO.Path.Combine(dir, name); var stem = System.IO.Path.GetFileNameWithoutExtension(name); var ext = System.IO.Path.GetExtension(name); for (int i = 1; System.IO.File.Exists(f); i++) f = System.IO.Path.Combine(dir, $"{stem} ({i}){ext}");
        if (!await Api.Download(e.Url, f)) { Overlay.I.Toast("That file is no longer available.", true); return; } if (open) Native.Programs.OpenFile(f); else Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(f)}", false, "Open", () => Native.Programs.OpenFile(f));
    }
    Control PollCard(ChatEv e, PollTally? t, float w)
    {
        var v = K.V(6); v.CustomMinimumSize = new(w, 0); var q = K.H(6); q.AddChild(Icons.Rect("lucide:vote", 15, P.Text)); q.AddChild(U.Wrap(e.Poll.Txt("q"), 15, P.Text, 650)); v.AddChild(q); bool multi = e.Poll.IsOn("multi"); v.AddChild(K.Text((multi ? "Pick one or more" : "Pick one") + (e.Poll.IsOn("anon") ? " · anonymous" : ""), 11.5f, P.Muted)); int all = t?.Counts.Values.Sum() ?? 0; var o = e.Poll.List("options");
        for (int i = 0; i < o.Count; i++)
        {
            int k = i, n = t?.Counts.GetValueOrDefault(i) ?? 0; bool on = t?.Mine.Contains(i) == true; v.AddChild(new PollRow(o[i]?.ToString() ?? "", n, all > 0 ? (int)Math.Round(100.0 * n / all) : 0, on, multi, t?.Who.GetValueOrDefault(i) ?? "", async () =>
            {
                var mine = t?.Mine ?? new(); var next = multi ? on ? mine.Where(x => x != k).ToList() : mine.Append(k).ToList() : on ? new List<int>() : new List<int> { k }; var (d, err, _) = await Api.Call("POST", R.Path + "/vote", new JsonObject { ["event_id"] = e.Id, ["options"] = new JsonArray(next.Select(x => (JsonNode)x).ToArray()) }); if (err != "") ChatPage.Said(err); else Tally(d);
            }));
        }
        v.AddChild(U.Wrap((t != null ? $"{(t.Voters == 1 ? "1 person" : t.Voters + " people")} voted" : "Loading votes…") + (t?.Mine.Count > 0 ? " · tap your answer again to take it back" : ""), 11.5f, P.Muted)); return v;
    }

    // ---------- what can be done with a message ----------
    void HoverRow()
    {
        var m = _stage.GetLocalMousePosition(); if (Overlay.I.Any) return; if (_acts.Visible && new Rect2(_acts.Position, _acts.Size).Grow(3).HasPoint(m)) return; if (!new Rect2(Vector2.Zero, _stage.Size).HasPoint(m)) { _acts.Visible = false; _over = null; return; }
        ChatEv? hit = null; Row? row = null; var g = GetGlobalMousePosition(); foreach (var r in _rows.Values) if (r.Ev != null && r.Node.GetGlobalRect().HasPoint(g)) { hit = r.Ev; row = r; break; } if (hit == _over && _acts.Visible == (hit != null)) return; _over = hit; if (hit == null || hit.Deleted || row?.Bubble == null) { _acts.Visible = false; return; }
        foreach (var c in _acts.GetChildren()) { _acts.RemoveChild(c); c.QueueFree(); } var h = K.H(2); foreach (var q in ChatBits.Quick.Take(3)) { var b = new Hit { Normal = K.Empty(4, 2, 4, 2), Hover = K.Box(ChatBits.HoverC, 6, null, 0, 4, 2), Tip = "React " + q, Click = () => React(hit, q) }; b.AddChild(K.Text(q, 15, P.Text)); h.AddChild(b); }
        Hit em = null!; em = ChatBits.Ib("smile", "More reactions", () => ChatBits.EmojiGrid(em, k => React(hit, k), false), 14, 26); h.AddChild(em); h.AddChild(ChatBits.Ib("corner-up-left", "Reply", () => Reply(hit), 14, 26)); h.AddChild(ChatBits.Ib("message-circle", "Reply in thread", () => Pg.OpenInfo(hit.Id), 14, 26)); h.AddChild(ChatBits.Ib("forward", "Forward", () => Pg.Forward(R, hit), 14, 26)); Hit mo = null!; mo = ChatBits.Ib("ellipsis", "More", () => MoreMenu(hit, mo, null), 14, 26); h.AddChild(mo); _acts.AddChild(h);
        var br = row.Bubble.GetGlobalRect(); var o = _stage.GlobalPosition; var sz = _acts.GetCombinedMinimumSize(); _acts.Size = sz; bool mine = hit.Sender == Chat.Me; float x = mine ? br.Position.X - o.X - sz.X - 8 : br.End.X - o.X + 8, y = br.Position.Y - o.Y + (br.Size.Y - sz.Y) / 2; if (x < 6 || x + sz.X > _stage.Size.X - 14) { x = mine ? br.End.X - o.X - sz.X : br.Position.X - o.X; y = br.Position.Y - o.Y - sz.Y - 2; } _acts.Position = new(Mathf.Clamp(x, 6, _stage.Size.X - sz.X - 14), Mathf.Clamp(y, 4, _stage.Size.Y - sz.Y - 4)); _acts.Visible = true;
    }
    public override void _Input(InputEvent ev)
    {
        if (ev is not InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Right } b || !IsVisibleInTree() || Overlay.I.Any || !_stage.GetGlobalRect().HasPoint(b.GlobalPosition)) return;
        foreach (var r in _rows.Values) if (r.Ev is { Deleted: false } e && r.Node.GetGlobalRect().HasPoint(b.GlobalPosition)) { MoreMenu(e, _stage, b.GlobalPosition); GetViewport().SetInputAsHandled(); return; }
    }
    void Reply(ChatEv e) { _reply = e; _edit = null; Context(); _ta.GrabFocus(); }
    void Edit(ChatEv e) { _edit = e; _reply = null; _ta.Text = e.Body; Caret(e.Body.Length); Typed(); Context(); _ta.GrabFocus(); }
    void MoreMenu(ChatEv e, Control at, Vector2? pos)
    {
        bool mine = e.Sender == Chat.Me, pin = _pins.Exists(p => p.Id == e.Id), saved = _saved.Contains(e.Id), text = e.IsText && e.Poll == null; var l = new List<(string, string, Action?, bool)>(); void A(string i, string t, Action a, bool danger = false) => l.Add(("lucide:" + i, t, a, danger));
        if (pos != null) { A("corner-up-left", "Reply", () => Reply(e)); A("message-circle", "Reply in thread", () => Pg.OpenInfo(e.Id)); A("forward", "Forward", () => Pg.Forward(R, e)); } if (e.IsText) A("copy", "Copy text", () => Live.Copy(e.Body)); if (e.Url != "") A("download", "Save in Downloads", () => Get(e)); A(pin ? "pin-off" : "pin", pin ? "Unpin" : "Pin for everyone", () => Pin(e, !pin)); A(saved ? "bookmark-check" : "bookmark", saved ? "Unsave" : "Save for later", () => Save(e, !saved));
        if (text) A("languages", _tr.ContainsKey(e.Id) ? "Hide translation" : "Translate", () => Translate(e)); if (e.IsText) { A("ticket", "Make a ticket", () => Act(e, "ticket")); A("square-check", "Add to my tasks", () => Act(e, "task")); } if (mine && text) A("pencil", "Edit", () => Edit(e)); if (mine) A("trash-2", "Delete", () => Delete(e), true);
        Overlay.I.Menu("im-msg", at, l, 230, false, Full(e.At), false, pos);
    }
    async void React(ChatEv e, string key)
    {
        var mine = R.Reacts.Find(r => r.Of == e.Id && r.Key == key && r.Sender == Chat.Me); var (_, err, _) = mine != null ? await Api.Call("DELETE", $"{R.Path}/event/{Uri.EscapeDataString(mine.Id)}") : await Api.Call("POST", R.Path + "/react", new JsonObject { ["event_id"] = e.Id, ["key"] = key }); ChatPage.Said(err);
    }
    async void Pin(ChatEv e, bool on) { var (_, err, _) = await Api.Call("POST", R.Path + "/pin", new JsonObject { ["event_id"] = e.Id, ["on"] = on }); if (err != "") { ChatPage.Said(err); return; } Overlay.I.Toast(on ? "Pinned for everyone in this chat" : "Unpinned"); _ = LoadPins(); }
    async void Save(ChatEv e, bool on) { var (_, err, _) = await Api.Call("POST", "/api/im/saved", new JsonObject { ["room"] = R.Id, ["event_id"] = e.Id, ["on"] = on }); if (err != "") { ChatPage.Said(err); return; } if (on) _saved.Add(e.Id); else _saved.Remove(e.Id); Overlay.I.Toast(on ? "Saved — find it under the bookmark at the top of your chats" : "Removed from saved"); Refresh(); }
    async void Act(ChatEv e, string kind) { var (d, err, _) = await Api.Call("POST", "/api/im/action", new JsonObject { ["room"] = R.Id, ["text"] = e.Body, ["kind"] = kind }); Overlay.I.Toast(err != "" ? err : Regex.Replace(d.Txt("message"), " Follow it.*$", ""), err != ""); }
    void Delete(ChatEv e) => Overlay.I.Confirm("Delete message", "Delete this message for everyone?", "Delete", async () => { var (_, err, _) = await Api.Call("DELETE", $"{R.Path}/event/{Uri.EscapeDataString(e.Id)}"); ChatPage.Said(err); }, true);
    static readonly Dictionary<string, string> Langs = new() { ["en"] = "English", ["fr"] = "French", ["ar"] = "Arabic", ["es"] = "Spanish", ["pt"] = "Portuguese", ["zh"] = "Chinese", ["ru"] = "Russian", ["hi"] = "Hindi" };
    async void Translate(ChatEv e)
    {
        if (_tr.Remove(e.Id)) { Refresh(); return; } _tr[e.Id] = null; Refresh(); var to = OS.GetLocaleLanguage(); if (!Langs.ContainsKey(to)) to = "en"; Task<(JsonNode? data, string error, int status)> Ask() => Api.Call("POST", "/api/translate", new JsonObject { ["q"] = e.Body, ["source"] = "auto", ["target"] = to });
        var (d, err, _) = await Ask(); if (err == "" && d.Txt("detected") == to) { to = to == "fr" ? "en" : to == "en" ? "fr" : "en"; (d, err, _) = await Ask(); } if (!IsInstanceValid(this)) return; if (err != "") { _tr.Remove(e.Id); ChatPage.Said(err); } else _tr[e.Id] = (d.Txt("text"), Langs.GetValueOrDefault(d.Txt("detected"), "another language")); Refresh();
    }

    // ---------- writing ----------
    void Caret(int at) { int line = 0; foreach (var l in _ta.Text.Split('\n')) { if (at <= l.Length) { _ta.SetCaretLine(line); _ta.SetCaretColumn(at); return; } at -= l.Length + 1; line++; } }
    int CaretPos() { int p = 0, line = _ta.GetCaretLine(); for (int i = 0; i < line; i++) p += _ta.GetLine(i).Length + 1; return p + _ta.GetCaretColumn(); }
    void Composer()
    {
        foreach (var c in _comp.GetChildren()) { _comp.RemoveChild(c); c.QueueFree(); } _sendSig = ""; _recL = null;
        if (Native.Voice.Recording)
        {
            _comp.AddChild(ChatBits.Ib("trash-2", "Cancel recording", () => StopRec(true), 18, 40)); var h = K.H(8); var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore }.Fixed(10, 10).Center(); dot.AddThemeStyleboxOverride("panel", K.Box(P.Crit, 5)); h.AddChild(dot); _recL = K.Text("Recording 0:00", 14, P.Text); h.AddChild(_recL); _comp.AddChild(h.Grow()); var tw = dot.CreateTween().SetLoops(); tw.TweenProperty(dot, "modulate:a", 0.25f, 0.6); tw.TweenProperty(dot, "modulate:a", 1f, 0.6); _comp.AddChild(Round("send", "Send voice message", () => StopRec(false))); return;
        }
        Hit plus = null!; plus = ChatBits.Ib("plus", "Attach, poll, schedule", () => Overlay.I.Menu("im-plus", plus, new (string, string, Action?, bool)[] { ("lucide:paperclip", "File or photo (up to 25 MB)", () => FilePicker.Open("Send a file", Array.Empty<string>(), "Downloads", f => _ = Upload(new[] { f })), false), ("lucide:vote", "Poll", () => ChatForms.Poll(R), false), ("lucide:clock", "Schedule message", () => ChatForms.Schedule(R, _ta.Text, () => { _ta.Text = ""; Typed(); }), false), ("lucide:mic", "Voice message", StartRec, false), ("lucide:type", _fmt ? "Hide formatting help" : "Show formatting help", () => { _fmt = !_fmt; Context(); }, false) }, 250, above: true), 19, 40); _comp.AddChild(plus);
        plus.SizeFlagsVertical = SizeFlags.ShrinkEnd; var keep = _ta != null && IsInstanceValid(_ta) ? _ta.Text : Local.Get(DraftKey, ""); _ta = new TextEdit { Text = keep, PlaceholderText = $"Message {R.Name}", WrapMode = TextEdit.LineWrappingMode.Boundary, ContextMenuEnabled = true, SizeFlagsHorizontal = SizeFlags.ExpandFill, CaretBlink = true }; Form.Style(_ta); var n = K.Box(P.CardSoft, 18, P.Line, 1, 14, 9); var fo = K.Box(P.CardSoft, 18, P.Accent, 1, 14, 9); n.ContentMarginRight = fo.ContentMarginRight = 44; fo.ShadowColor = Tokens.With(P.Accent, 0.22f); fo.ShadowSize = 3; _ta.AddThemeStyleboxOverride("normal", n); _ta.AddThemeStyleboxOverride("focus", fo);
        var wrap = new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, MouseFilter = MouseFilterEnum.Ignore }; _ta.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); wrap.AddChild(_ta); Hit em = null!; em = ChatBits.Ib("smile", "Emoji", () => ChatBits.EmojiGrid(em, k => { _ta.InsertTextAtCaret(k); _ta.GrabFocus(); }), 18, 32); em.SetAnchorsPreset(LayoutPreset.BottomRight); em.OffsetLeft = -40; em.OffsetRight = -8; em.OffsetTop = -36; em.OffsetBottom = -4; wrap.AddChild(em); _comp.AddChild(wrap);
        _ta.TextChanged += Typed; _ta.GuiInput += Keys; _ta.Resized += Grow; _send = K.H(0); _send.SizeFlagsVertical = SizeFlags.ShrinkEnd; _comp.AddChild(_send); SendButton(); Grow();
    }
    void Grow() { if (_recL != null || !IsInstanceValid(_ta)) return; int lines = 0; for (int i = 0; i < _ta.GetLineCount(); i++) lines += _ta.GetLineWrapCount(i) + 1; float h = Math.Min(160, 20 + _ta.GetLineHeight() * Math.Clamp(lines, 1, 7)); var w = _ta.GetParent<Control>(); h = Math.Max(40, h); if (w.CustomMinimumSize.Y != h) w.CustomMinimumSize = new(0, h); }
    Hit Round(string icon, string tip, Action act) { var h = new Hit { Normal = K.Box(P.Accent, 20), Hover = K.Box(P.Accent.Lightened(0.08f), 20), Tip = tip, Click = act }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:" + icon, 17, P.OnAccent)); h.AddChild(m); h.SizeFlagsVertical = SizeFlags.ShrinkEnd; return h.Fixed(40, 40); }
    void SendButton() { if (_recL != null || !IsInstanceValid(_send) || !IsInstanceValid(_ta)) return; var s = _ta.Text.Trim() != "" ? "send" : "mic"; if (s == _sendSig) return; _sendSig = s; foreach (var c in _send.GetChildren()) { _send.RemoveChild(c); c.QueueFree(); } _send.AddChild(s == "send" ? Round("send", "Send (Enter)", Send) : Round("mic", "Record a voice message", StartRec)); }
    void Typed()
    {
        var t = _ta.Text; Local.Set(DraftKey, t); SendButton(); Grow(); int c = Math.Min(CaretPos(), t.Length); var m = Regex.Match(t[..c], @"(^|\s)@([A-Za-zÀ-ÿ]{0,20})$"); var was = _mentAt; _mentAt = R.Dm == "" && m.Success ? c - m.Groups[2].Length - 1 : -1; _mentQ = m.Success ? m.Groups[2].Value : ""; _ment = _mentAt < 0 ? new() : _members.Where(x => x.u != Chat.Me && x.name.Contains(_mentQ, StringComparison.OrdinalIgnoreCase)).Take(6).ToList(); if (_mentAt >= 0 || was >= 0) Context();
        if (t != "" && Chat.Now - _typingAt > 5000) { _typingAt = Chat.Now; _ = Api.Call("POST", R.Path + "/typing", new JsonObject { ["on"] = true }); }
    }
    void Mention(string name) { var t = _ta.Text; var w = "@" + string.Join(" ", name.Split(' ').Take(2)) + " "; _ta.Text = t[.._mentAt] + w + t[Math.Min(t.Length, _mentAt + 1 + _mentQ.Length)..]; Caret(_mentAt + w.Length); _mentAt = -1; _ment.Clear(); Typed(); Context(); _ta.GrabFocus(); }
    void Mark(string m) { if (_ta.HasSelection()) { var s = _ta.GetSelectedText(); _ta.InsertTextAtCaret(m + s + m); } else { _ta.InsertTextAtCaret(m + m); _ta.SetCaretColumn(_ta.GetCaretColumn() - m.Length); } }
    void Keys(InputEvent ev)
    {
        if (ev is not InputEventKey { Pressed: true } k) return; bool plain = !k.CtrlPressed && !k.AltPressed && !k.ShiftPressed;
        if (k.CtrlPressed && !k.AltPressed && k.Keycode is Key.B or Key.I && k.CtrlPressed) { Mark(k.Keycode == Key.B ? "**" : "_"); _ta.AcceptEvent(); }
        else if (k.CtrlPressed && k.Keycode == Key.V && Paste()) _ta.AcceptEvent();
        else if (_ment.Count > 0 && _mentAt >= 0 && k.Keycode is Key.Enter or Key.KpEnter or Key.Tab && _ment.Count > 0 && _mentAt >= 0) { Mention(_ment[0].name); _ta.AcceptEvent(); }
        else if (k.Keycode is Key.Enter or Key.KpEnter && !k.ShiftPressed) { if (_ta.HasImeText()) return; Send(); _ta.AcceptEvent(); }
        else if (k.Keycode == Key.Escape && (_reply != null || _edit != null || _mentAt >= 0)) { bool ed = _edit != null; _reply = null; _edit = null; _mentAt = -1; _ment.Clear(); if (ed) { _ta.Text = ""; Typed(); } Context(); _ta.AcceptEvent(); }
        else if (k.Keycode == Key.Up && plain && _ta.Text == "") { var m = R.Events.FindLast(x => x.Sender == Chat.Me && x.Kind == "msg" && x.IsText && x.Poll == null); if (m != null) { Edit(m); _ta.AcceptEvent(); } }
        else if (k.AltPressed && k.Keycode is Key.Up or Key.Down && k.AltPressed) { Pg._UnhandledKeyInput(ev); _ta.AcceptEvent(); }
    }
    bool Paste()
    {
        var (files, _) = Native.FileOps.GetClip(); if (files.Count > 0) { _ = Upload(files.Where(System.IO.File.Exists)); return true; } if (DisplayServer.ClipboardHas() || !DisplayServer.ClipboardHasImage()) return false;
        var img = DisplayServer.ClipboardGetImage(); if (img == null || img.IsEmpty()) return false; var f = System.IO.Path.Combine(Native.Voice.Dir, $"photo-{DateTime.Now:yyyyMMdd-HHmmss}.png"); img.SavePng(f); _ = Upload(new[] { f }, true); return true;
    }
    async void Send()
    {
        var body = _ta.Text.Trim(); if (body == "" || _busy) return; _busy = true; var (_, err, _) = await Api.Call("POST", R.Path + "/send", new JsonObject { ["body"] = body, ["reply_to"] = _reply?.Id ?? "", ["edit"] = _edit?.Id ?? "" }); _busy = false; if (!IsInstanceValid(this)) return; if (err != "") { ChatPage.Said(err); return; }
        _ta.Text = ""; _reply = null; _edit = null; _mentAt = -1; _ment.Clear(); _stick = true; _max = -1; Typed(); Context(); _typingAt = 0; _ = Api.Call("POST", R.Path + "/typing", new JsonObject { ["on"] = false }); _ta.GrabFocus();
    }
    async Task Upload(IEnumerable<string> files, bool temp = false)
    {
        foreach (var f in files.ToList())
        {
            var n = Live.ReadUpload(f, 25); if (temp) try { System.IO.File.Delete(f); } catch (Exception) { } if (n == null) continue; if (n.Txt("name").EndsWith(".m4a")) n["mime"] = "audio/mp4"; n.Remove("size"); if (n["data"]!.ToString().Length > 3_000_000) Overlay.I.Toast($"Sending {n.Txt("name")}…"); var (_, err, _) = await Api.Call("POST", R.Path + "/file", n); if (!IsInstanceValid(this)) return; if (err != "") ChatPage.Said(err); else { _stick = true; _max = -1; }
        }
    }
    void Dropped(string[] files) { if (IsVisibleInTree() && !Overlay.I.Any) _ = Upload(files.Where(System.IO.File.Exists)); }
    async void StartRec() { var e = await Native.Voice.Record(); if (e != "") { Overlay.I.Toast(e, true); return; } if (!IsInstanceValid(this)) { _ = Native.Voice.Stop(true); return; } _rec = DateTime.Now; Composer(); }
    async void StopRec(bool cancel) { var f = await Native.Voice.Stop(cancel); if (!IsInstanceValid(this)) return; Composer(); if (f == "") return; var to = System.IO.Path.Combine(Native.Voice.Dir, $"Voice message {DateTime.Now:HH.mm}.m4a"); System.IO.File.Move(f, to, true); await Upload(new[] { to }, true); }
    /// <summary>The strip above the field: the message replied to or edited, people to mention, formatting help.</summary>
    void Context()
    {
        foreach (var c in _ctx.GetChildren()) { _ctx.RemoveChild(c); c.QueueFree(); }
        if (_reply != null || _edit != null)
        {
            var h = K.H(8); h.AddChild(Icons.Rect(_edit != null ? "lucide:pencil" : "lucide:corner-up-left", 14, P.Accent)); h.AddChild(K.Text(_edit != null ? "Editing" : "Reply to " + _reply!.Name, 13, P.Text, 600)); h.AddChild(K.Text(ChatPage.Cut(Chat.Brief((_edit ?? _reply)!), 120), 13, P.Text2).Ellipsis()); h.AddChild(ChatBits.Ib("x", "Cancel", () => { bool ed = _edit != null; _reply = null; _edit = null; if (ed) { _ta.Text = ""; Typed(); } Context(); }, 14, 26));
            _ctx.AddChild(K.Panel(new StyleBoxFlat { BgColor = P.CardSoft, BorderColor = P.Accent, BorderWidthLeft = 3, ContentMarginLeft = 11, ContentMarginRight = 6, ContentMarginTop = 4, ContentMarginBottom = 4, CornerRadiusTopRight = 6, CornerRadiusBottomRight = 6 }, h));
        }
        if (_mentAt >= 0 && _ment.Count > 0) { var v = K.V(0); foreach (var (u, name) in _ment) { var r = K.H(8); r.AddChild(ChatBits.Face(name, u, 24)); r.AddChild(K.Text(name, 13.5f, P.Text)); if (Chat.Label(Chat.Of(u)) is { Length: > 0 } s) r.AddChild(K.Text("· " + s, 12, P.Muted)); var h = new Hit { Normal = K.Box(Colors.Transparent, 8, null, 0, 8, 5), Hover = K.Box(ChatBits.HoverC, 8, null, 0, 8, 5), Click = () => Mention(name) }; h.AddChild(r); v.AddChild(h); } _ctx.AddChild(K.Pad(0, 6, 0, 0, K.Panel(K.Box(P.Card, 10, P.Line, 1, 4, 4), v))); }
        if (_fmt) _ctx.AddChild(K.Pad(4, 6, 4, 0, U.Wrap("**bold**   _italic_   ~~strike~~   `code`   ```block```   > quote   - list   Ctrl+B / Ctrl+I", 12, P.Muted)));
    }
}
