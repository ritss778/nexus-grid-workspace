// The phone (web: Softphone.tsx): the panel with keypad, colleagues and recent calls, the card of an incoming call and the
// small bar of the running ones, which stay on top of every program.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class PhoneLayer : Node
{
    static Palette P => Tokens.P; public static PhoneLayer? I; Pop? _ring, _bar; string _ringOf = "", _barOf = ""; double _t; readonly Dictionary<string, Label> _times = new(); static string _pad = "", _move = "", _moveTo = "", _tone = "";
    static JsonNode? _people, _history; static string _peopleErr = "", _historyErr = "", _tab = "keypad", _dial = "", _find = ""; Action? _panel;
    static readonly (string k, string l)[] Keys = { ("1", ""), ("2", "ABC"), ("3", "DEF"), ("4", "GHI"), ("5", "JKL"), ("6", "MNO"), ("7", "PQRS"), ("8", "TUV"), ("9", "WXYZ"), ("*", ""), ("0", "+"), ("#", "") };
    public override void _Ready() { I = this; Phone.Changed += Draw; Phone.Start(); }
    public override void _ExitTree() { Phone.Changed -= Draw; if (I == this) I = null; Phone.Stop(); if (_tone != "") Tone.Ring(_tone = ""); }
    public override void _Process(double d) { if (_times.Count == 0 || (_t += d) < 0.5) return; _t = 0; foreach (var (id, l) in _times) if (Phone.Calls.FirstOrDefault(c => c.Id == id) is { Since: not null } c && IsInstanceValid(l)) { var s = Length((DateTime.Now - c.Since.Value).TotalSeconds); if (!c.Held && l.Text != s) l.Text = s; } }
    static string Length(double s) { var t = TimeSpan.FromSeconds(Math.Max(0, Math.Floor(s))); return t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss") : t.ToString(@"m\:ss"); }
    static string State() => Phone.Status switch { "ready" => "Ready", "connecting" => Phone.Why != "" ? Phone.Why : "Connecting…", "off" => "Phone is off on this PC", "none" => Phone.Why != "" ? Phone.Why : "No phone line assigned", _ => Phone.Why != "" ? Phone.Why : "Problem connecting" };

    void Draw()
    {
        var ringing = Phone.Calls.Where(c => c.In && c.State == "ringing").ToList(); var others = Phone.Calls.Where(c => !(c.In && c.State == "ringing")).ToList(); var tone = ringing.Count > 0 ? others.Any(c => c.Live) ? "back" : "ring" : others.Any(c => !c.In && c.State == "ringing" && !c.Answered) ? "back" : ""; if (tone != _tone) Tone.Ring(_tone = tone);
        if (Phone.Busy && _people == null) _ = LoadPeople(); var key = string.Join("|", ringing.Select(c => c.Id + c.Name)); if (key != _ringOf) { _ringOf = key; _ring?.Close(); _ring = null; if (ringing.Count > 0) { Ring(ringing); NoticeLayer.I?.Announce((ringing[0].Name != "" ? ringing[0].Name : ringing[0].Peer) + " is calling you", "phone", !others.Any(c => c.Live)); } else NoticeLayer.I?.Quiet("phone"); }
        key = string.Join("|", others.Select(c => $"{c.Id}{c.Name}{c.State}{c.Note}{c.Muted}{c.Held}")) + _pad + _move + P.Dark; if (key != _barOf) { _barOf = key; Bar(others); } _panel?.Invoke();
    }
    static Control Round(string icon, Color c, int size, int px) => K.Panel(K.Box(P.Card.Lerp(c, 0.18f), size / 2f), Icons.Rect("lucide:" + icon, px, c).Center()).Fixed(size, size);
    static Hit Big(string label, string icon, Color c, Action act) { var h = K.H(8); h.Alignment = BoxContainer.AlignmentMode.Center; h.AddChild(Icons.Rect("lucide:" + icon, 18, Colors.White).Center()); h.AddChild(K.Text(label, 15, Colors.White, 700)); var b = new Hit { Normal = K.Box(c, 12), Hover = K.Box(c.Lightened(0.08f), 12), Down = K.Box(c.Darkened(0.08f), 12), Click = act, Tip = label, CustomMinimumSize = new(0, 48), SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; b.AddChild(h); return b; }
    static Color Go => P.Dark ? Tokens.Hex("#1c8a5a") : P.Ok; static Color No => P.Dark ? Tokens.Hex("#c8372d") : P.Crit;
    void Ring(List<PhoneCall> calls)
    {
        var all = K.V(10); foreach (var c in calls)
        {
            bool second = Phone.Calls.Any(x => x != c && x.Live && !(x.In && x.State == "ringing")) || c != calls[0]; var tone = second ? P.Warn : P.Ok; var v = K.V(second ? 8 : 12); var h = K.H(10); h.AddChild(Round("phone-call", tone, second ? 34 : 42, second ? 18 : 22).Center()); var t = K.V(2); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            t.AddChild(K.Text(second ? "SECOND INCOMING CALL" : "INCOMING CALL", 12, tone, 700)); t.AddChild(K.Text(c.Name != "" ? c.Name : c.Peer, second ? 16 : 20, P.Text, 700).Ellipsis()); var n = K.Text(c.Peer, 13.5f, P.Muted); n.LabelSettings.Font = Fonts.MonoFont; t.AddChild(n); h.AddChild(t); v.AddChild(h);
            if (second) v.AddChild(K.Text("Answering puts your current call on hold", 12.5f, P.Muted)); var id = c.Id; var b = K.H(10); b.AddChild(Big("Answer", "phone", Go, () => Phone.Answer(id))); b.AddChild(Big("Decline", "phone-off", No, () => Phone.Hangup(id))); v.AddChild(b); var box = K.Box(P.Card, 18, tone, second ? 1 : 2, second ? 14 : 18, second ? 14 : 18); var p = K.Panel(box, v); p.MouseFilter = Control.MouseFilterEnum.Stop; all.AddChild(p);
        }
        Put(ref _ring, all, 380, true);
    }
    static void Put(ref Pop? pop, Control c, float w, bool top)
    {
        c.CustomMinimumSize = new(w, 0); pop?.Close(); float room = ShellView.I!.Size.Y; Vector2 S() => new(w, Mathf.Ceil(c.GetCombinedMinimumSize().Y)); var p = pop = new Pop(c, S(), true, 16, top ? room - S().Y - 66 : -1);
        Callable.From(() => { if (p.Open && IsInstanceValid(c)) p.Place(S()); }).CallDeferred();
    }

    void Bar(List<PhoneCall> calls)
    {
        _times.Clear(); if (calls.Count == 0) { _bar?.Close(); _bar = null; _pad = _move = ""; return; } var all = K.V(8);
        foreach (var c in calls)
        {
            var id = c.Id; var v = K.V(10); var h = K.H(10); var t = K.V(2); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.AddChild(K.Text(c.Name != "" ? c.Name : c.Peer, 14.5f, P.Text, 700).Ellipsis()); var n = K.Text(c.Peer + (c.Muted && c.Live ? "   Muted" : ""), 12.5f, P.Muted); t.AddChild(n); h.AddChild(t);
            var s = K.Text(!c.Live ? "Ended" : c.Held ? "On hold" : c.State == "active" ? Length((DateTime.Now - (c.Since ?? DateTime.Now)).TotalSeconds) : c.State == "ringing" ? "Ringing…" : "Connecting…", 12.5f, !c.Live ? P.Muted : c.Held ? P.Warn : c.State == "active" ? P.Ok : P.Muted, 700); s.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; if (c.State == "active") _times[id] = s; h.AddChild(s); v.AddChild(h); if (c.Note != "") v.AddChild(U.Wrap(c.Note, 12.5f, P.Muted));
            if (c.Live)
            {
                bool on = c.State == "active"; var r = K.H(6); r.AddChild(Ctrl(c.Muted ? "mic-off" : "mic", c.Muted ? "Unmute" : "Mute", c.Muted, () => Phone.Mute(id, !c.Muted))); r.AddChild(Ctrl(c.Held ? "play" : "pause", c.Held ? "Resume" : "Hold", c.Held, () => Phone.Hold(id, !c.Held), on)); r.AddChild(Ctrl("grid-3x3", "Keypad", _pad == id, () => { _pad = _pad == id ? "" : id; _move = ""; Draw(); }, on)); r.AddChild(Ctrl("forward", "Transfer", _move == id, () => { _move = _move == id ? "" : id; _pad = _moveTo = ""; Draw(); }, on));
                r.AddChild(K.Spacer(0, 0, true)); var end = new Hit { Normal = K.Box(No, 10), Hover = K.Box(No.Lightened(0.08f), 10), Down = K.Box(No.Darkened(0.08f), 10), Click = () => Phone.Hangup(id), Tip = "Hang up", CustomMinimumSize = new(42, 38) }; end.AddChild(Icons.Rect("lucide:phone-off", 16, Colors.White).Center()); r.AddChild(end); v.AddChild(r);
                if (_pad == id) { v.AddChild(Line()); var g = new GridContainer { Columns = 3 }; g.AddThemeConstantOverride("h_separation", 6); g.AddThemeConstantOverride("v_separation", 6); foreach (var (k, _) in Keys) g.AddChild(PadKey(k, "", 40, () => { Phone.Key(id, k[0]); Tone.Play("key"); })); v.AddChild(g); }
                if (_move == id) { v.AddChild(Line()); v.AddChild(Move(id)); }
            }
            var p = K.Panel(K.Box(P.Card, 16, P.Line, 1, 14, 12), v); p.MouseFilter = Control.MouseFilterEnum.Stop; all.AddChild(p);
        }
        Put(ref _bar, all, 368, false);
    }
    static Control Line() => new ColorRect { Color = P.Line, CustomMinimumSize = new(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore };
    static Hit Ctrl(string icon, string tip, bool on, Action act, bool enabled = true) { var h = new Hit { Normal = K.Box(on ? P.Accent : P.Card, 10, on ? P.Accent : P.Line, 1), Hover = K.Box(on ? P.Accent : P.CardSoft, 10, on ? P.Accent : P.LineHi, 1), Tip = tip, CustomMinimumSize = new(38, 38), Click = enabled ? act : null }; h.AddChild(Icons.Rect("lucide:" + icon, 16, on ? P.OnAccent : P.Text).Center()); if (!enabled) h.Modulate = new(1, 1, 1, 0.5f); return h; }
    static Hit PadKey(string k, string l, int height, Action act) { var v = K.V(1); v.Alignment = BoxContainer.AlignmentMode.Center; var a = K.Text(k, height > 44 ? 20 : 16, P.Text, 700); a.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(a); if (height > 44) { var b = K.Text(l == "" ? " " : l, 10, P.Muted); b.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(b); } var h = new Hit { Normal = K.Box(P.Card, height > 44 ? 14 : 10, P.Line, 1), Hover = K.Box(P.CardSoft, height > 44 ? 14 : 10, P.LineHi, 1), Down = K.Box(P.Bg2, height > 44 ? 14 : 10, P.Accent, 1), Click = act, Tip = "", CustomMinimumSize = new(0, height), SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; h.AddChild(v); return h; }
    Control Move(string id)
    {
        var v = K.V(6); var r = K.H(6); var f = Form.Box(new Field1("Colleague or number", 14, _moveTo)); f.CustomMinimumSize = new(0, 40); r.AddChild(f.Grow()); void Send(string n) { Phone.Transfer(id, n); _move = _moveTo = ""; Draw(); } r.AddChild(U.Primary("Transfer", () => { if (Phone.Number.IsMatch(Phone.Clean(f.Text))) Send(f.Text); else Overlay.I.Toast("Enter a number, or choose a colleague.", true); }).Center()); v.AddChild(r); var list = K.V(4); v.AddChild(list);
        void Fill() { foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); } foreach (var p in People().Where(p => !p.IsOn("mine") && Has(p, _moveTo)).Take(4)) { var h = K.H(8); h.AddChild(K.Text(p.Txt("name", "Ext " + p.Txt("ext")), 13, P.Text).Ellipsis().Grow()); h.AddChild(K.Text(p.Txt("ext"), 13, P.Muted)); var n = p.Txt("ext"); var b = new Hit { Normal = K.Box(P.Card, 8, P.Line, 1, 10, 7), Hover = K.Box(P.CardSoft, 8, P.LineHi, 1, 10, 7), Click = () => Send(n), Tip = "" }; b.AddChild(h); list.AddChild(b); } }
        f.TextChanged += t => { _moveTo = t; Fill(); }; Fill(); return v;
    }

    // ---- colleagues and history ----
    static IEnumerable<JsonNode> People() => _people?["items"] is JsonArray a ? a.OfType<JsonNode>() : Array.Empty<JsonNode>();
    static bool Has(JsonNode p, string q) => q.Trim() == "" || $"{p.Txt("name")} {p.Txt("ext")} {p.Txt("username")} {p.Txt("title")} {p.Txt("department")}".Contains(q.Trim(), StringComparison.OrdinalIgnoreCase);
    async System.Threading.Tasks.Task LoadPeople() { var (d, e, _) = await Api.Call("GET", "/daily/phones"); if (d != null) { _people = d; Phone.Learn(People().Select(p => (p.Txt("ext"), p.Txt("name")))); foreach (var c in Phone.Calls.Where(c => c.Name == "")) c.Name = People().FirstOrDefault(p => p.Txt("ext") == c.Peer).Txt("name"); } _peopleErr = d == null ? e : ""; if (IsInstanceValid(this)) Draw(); }
    async System.Threading.Tasks.Task LoadHistory() { var (d, e, _) = await Api.Call("GET", "/phone/history?days=14"); if (d != null) _history = d; _historyErr = d == null ? e : ""; if (IsInstanceValid(this)) _panel?.Invoke(); }

    /// <summary>Opens the panel; with a number the keypad already shows it.</summary>
    public void Open(string number = "", string tab = "")
    {
        if (tab != "") _tab = tab;
        if (number != "") { _dial = Phone.Clean(number); _tab = "keypad"; } _ = LoadPeople(); if (_tab == "recent") _ = LoadHistory(); Overlay.Layer? l = null; var o = Overlay.I; var v = K.V(0); var inner = K.V(14); var h = K.H(10); var t = K.V(2); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.AddChild(K.Text("Phone", 17, P.Text, 700)); var sub = K.Text(Sub(), 12.5f, P.Muted).Ellipsis(); t.AddChild(sub); h.AddChild(t); h.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => l?.Close()).Fixed(34, 34).Center());
        v.AddChild(K.Pad(18, 14, 14, 12, h)); v.AddChild(Line()); v.AddChild(new Scroll(K.Pad(18, 6, 14, 24, inner)) { SizeFlagsVertical = Control.SizeFlags.ExpandFill }); void Close() => l?.Close(); string was = ""; bool typing = false;
        void Fill(bool force) { if (!IsInstanceValid(inner)) { _panel = null; return; } var key = $"{Phone.Status}{Phone.Why}{Phone.Line}{_tab}{P.Dark}{_people?.GetHashCode()}{_history?.GetHashCode()}{_peopleErr}{_historyErr}"; if (!force && (key == was || typing)) return; was = key; sub.Text = Sub(); foreach (var c in inner.GetChildren()) { inner.RemoveChild(c); c.QueueFree(); } Body(inner, Close, () => Fill(true)); }
        Fill(true); _panel = () => Callable.From(() => Fill(false)).CallDeferred(); float w = Math.Min(520, o.Size.X - 24); l = o.Show("phone", K.Panel(Overlay.SheetBox(14), v), new Rect2(o.Size.X - w - 12, 12, w, o.Size.Y - 24), new Vector2(o.Size.X, o.Size.Y / 2), true); typing = false;
    }
    /// <summary>Preview only: calls the test number, tries every button and writes down whether sound flows.</summary>
    public async void Test(string number)
    {
        if (!Env.Preview || number is not ("198" or "199")) return; async System.Threading.Tasks.Task S(double s) => await ToSignal(GetTree().CreateTimer(s), SceneTreeTimer.SignalName.Timeout);
        float top = 0; var tm = new Godot.Timer { WaitTime = 0.04, Autostart = true }; AddChild(tm); tm.Timeout += () => top = Math.Max(top, Native.PhoneSound.Stats(Phone.Calls.FirstOrDefault()?.Sound ?? 0).theirs);
        void Say(string w) { var c = Phone.Calls.FirstOrDefault(); var x = Native.PhoneSound.Stats(c?.Sound ?? 0); GD.Print($"[phone] {w}: {Phone.Status} {c?.State} {c?.Name} held={c?.Held} note='{c?.Note}' sound={x.state} sent={x.sent} got={x.got} lost={x.lost} mine={x.mine:0.000} theirs={top:0.000}"); top = 0; }
        for (int i = 0; i < 40 && Phone.Status != "ready"; i++) await S(0.5); Say("line"); Phone.Call(number); await S(1); Say("calling"); await S(5); Say("talking"); var id = Phone.Calls.FirstOrDefault()?.Id ?? ""; Phone.Mute(id, true); await S(1); Say("muted"); Phone.Mute(id, false); Phone.Hold(id, true); await S(3); Say("on hold"); Phone.Hold(id, false); await S(3); Say("resumed"); Phone.Key(id, '5'); await S(1); Phone.Hangup(id); await S(0.3); Say("hung up");
        for (int i = 0; i < 40 && !Phone.Calls.Any(c => c.In && c.State == "ringing"); i++) await S(0.5); Say("incoming"); await S(2); id = Phone.Calls.FirstOrDefault()?.Id ?? ""; Phone.Answer(id); await S(4); Say("answered"); await S(5); Say("after the other side hung up"); Phone.Call("2999"); await S(2); Say("not allowed");
    }
    static string Sub() => Phone.Line != "" ? $"Your number is {Phone.Line} · {State()}" : State();
    void Body(VBoxContainer v, Action close, Action again)
    {
        bool ready = Phone.Status == "ready"; var bar = K.H(10); bar.AddChild(U.Dot(Phone.Status switch { "ready" => "ok", "problem" => "crit", "connecting" => "warn", _ => "" }, 9)); bar.AddChild(U.Wrap(Sub(), 13.5f, P.Text).Grow()); var sw = new Toggle(Phone.Status != "off", on => Phone.Power(on)); bar.AddChild(sw.Center()); bar.AddChild(K.Text("Ring on this PC", 13, P.Text, 600).Center()); v.AddChild(K.Panel(K.Box(P.Card, 12, P.Line, 1, 12, 12), bar));
        if (Phone.Status == "none") { v.AddChild(K.Panel(K.Box(P.Card, 14, P.Line, 1, 18, 18), U.Wrap(Phone.Why != "" ? Phone.Why : "You do not have a phone line yet. Ask an administrator to assign one to you.", 14, P.Text))); return; } if (Phone.Status == "problem") v.AddChild(U.Btn("Try again", Phone.Again, "lucide:refresh-cw"));
        var tabs = K.H(4); foreach (var (id, label) in new[] { ("keypad", "Keypad"), ("colleagues", "Colleagues"), ("recent", "Recent") }) { bool on = _tab == id; var b = new Hit { Normal = K.Box(on ? P.Accent : Colors.Transparent, 8), Hover = K.Box(on ? P.Accent : P.CardSoft, 8), Click = () => { _tab = id; if (id == "recent") _ = LoadHistory(); again(); }, Tip = "", CustomMinimumSize = new(0, 38), SizeFlagsHorizontal = Control.SizeFlags.ExpandFill }; var x = K.Text(label, 13.5f, on ? P.OnAccent : P.Muted, 600); x.HorizontalAlignment = HorizontalAlignment.Center; x.VerticalAlignment = VerticalAlignment.Center; b.AddChild(x); tabs.AddChild(b); } v.AddChild(K.Panel(K.Box(P.Card, 12, P.Line, 1, 4, 4), tabs));
        void Dial(string n, string name = "") { if (!ready) { Overlay.I.Toast(State(), true); return; } close(); Phone.Call(n, name); } Label? Hint() { if (ready) return null; var x = U.Wrap(State(), 12.5f, P.Warn); v.AddChild(x); return x; }
        if (_tab == "keypad")
        {
            var r = K.H(8); var f = Form.Box(new Field1("Enter number", 20, _dial)); f.CustomMinimumSize = new(0, 44); f.Alignment = HorizontalAlignment.Center; f.AddThemeFontOverride("font", Fonts.MonoBold); f.MaxLength = 20; r.AddChild(f.Grow()); Hit? call = null; void Look() { if (call != null) call.Modulate = new(1, 1, 1, ready && Phone.Number.IsMatch(Phone.Clean(_dial)) ? 1 : 0.5f); }
            void To(string s) { _dial = s; f.Text = s; f.CaretColumn = s.Length; Look(); } f.TextChanged += s => { _dial = s; Look(); }; void Go() { if (Phone.Number.IsMatch(Phone.Clean(_dial))) { var n = Phone.Clean(_dial); Dial(n); if (ready) _dial = ""; } } f.TextSubmitted += _ => Go(); r.AddChild(Ctrl("arrow-left", "Backspace", false, () => To(_dial.Length > 0 ? _dial[..^1] : "")).Fixed(46, 44)); v.AddChild(r);
            var g = new GridContainer { Columns = 3 }; g.AddThemeConstantOverride("h_separation", 8); g.AddThemeConstantOverride("v_separation", 8); foreach (var (k, l) in Keys) g.AddChild(PadKey(k, l, 54, () => { if (_dial.Length < 20) To(_dial + k); Tone.Play("key"); })); v.AddChild(g); call = Big("Call", "phone-call", Go_, Go); v.AddChild(call); Look(); var vm = U.Btn("Voicemail", () => Dial("*97", "Voicemail"), "lucide:inbox", "", ready); vm.SizeFlagsHorizontal = Control.SizeFlags.Fill; vm.CustomMinimumSize = new(0, 40); v.AddChild(vm); Hint(); f.CallDeferred(Control.MethodName.GrabFocus); return;
        }
        if (_tab == "colleagues")
        {
            var list = K.V(8); var (box, _) = ChatBits.Search("Search name or number…", s => { _find = s; Rows(); }); v.AddChild(box); Hint(); v.AddChild(list); void Rows()
            {
                foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); } var u = new U(list, null); if (_people == null) { if (_peopleErr != "") u.Empty("Could not load colleagues", _peopleErr, "lucide:triangle-alert", U.Primary("Try again", () => _ = LoadPeople())); else u.Faint("Loading…"); return; } var rows = People().Where(p => Has(p, _find)).ToList(); if (rows.Count == 0) u.Empty("No colleagues match your search.", "", "lucide:phone");
                foreach (var p in rows.Take(150)) { var st = p.Txt("state"); var (tone, word) = st switch { "free" => ("ok", "Free"), "busy" => ("crit", "Busy"), "ringing" => ("warn", "Ringing"), _ => ("", "Not signed in") }; var s = K.H(8); s.AddChild(K.Text(p.Txt("ext", "—"), 12.5f, P.Muted)); s.AddChild(U.Dot(tone)); s.AddChild(K.Text(word, 12, U.Tone(tone) ?? P.Muted, 600)); string n = p.Txt("ext"), name = p.Txt("name"); list.AddChild(Row(K.Text(name != "" ? name : "Ext " + n, 14, P.Text, 700).Ellipsis(), s, p.IsOn("mine") ? K.Text("You", 12.5f, P.Muted) : U.Btn("Call", () => Dial(n, name), "lucide:phone-call", "primary sm", ready))); }
            }
            Rows(); return;
        }
        Hint(); var w = new U(v, null); if (_history == null) { if (_historyErr != "") w.Empty("Could not load recent calls", _historyErr, "lucide:triangle-alert", U.Primary("Try again", () => _ = LoadHistory())); else w.Faint("Loading…"); return; } var items = _history["items"] as JsonArray; if (items == null || items.Count == 0) { w.Empty("No recent calls yet.", "", "lucide:history"); return; }
        foreach (var x in items.OfType<JsonNode>()) { bool missed = !x.IsOn("out") && !x.IsOn("answered"); string n = Phone.Clean(x.Txt("peer")), name = x.Txt("name"); var a = K.H(6); a.AddChild(Icons.Rect(x.IsOn("out") ? "lucide:arrow-up" : "lucide:arrow-down", 14, P.Muted).Center()); a.AddChild(K.Text(name != "" ? name : n != "" ? n : "—", 14, missed ? P.Crit : P.Text, 700).Ellipsis().Grow()); var s = K.H(8); if (missed) s.AddChild(K.Text("Missed", 12.5f, P.Crit, 700)); if (name != "" && n != "") s.AddChild(K.Text(n, 12.5f, P.Muted)); s.AddChild(K.Text(Fmt.When(x.Txt("at")), 12.5f, P.Muted)); s.AddChild(K.Text(x.IsOn("answered") && x.Dbl("seconds") > 0 ? Length(x.Dbl("seconds")) : "—", 12.5f, P.Muted)); v.AddChild(Row(a, s, U.Btn("Call back", () => Dial(n, name), "lucide:phone-call", "sm", ready && Phone.Number.IsMatch(n)))); }
    }
    static Color Go_ => Go;
    static Control Row(Control title, Control sub, Control right) { var h = K.H(10); var t = K.V(2); t.AddChild(title); t.AddChild(sub); h.AddChild(t.Grow()); h.AddChild(right.Center()); return K.Panel(K.Box(P.Card, 12, P.Line, 1, 12, 10), h); }
}
