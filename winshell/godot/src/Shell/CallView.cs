// The window of a call (web: chat/CallLayer.tsx, CallExtras.tsx): tiles, screen sharing, chat, raised hands, reactions, devices.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Pages;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class CallView : Control
{
    static readonly Color Bg = Tokens.Hex("#0d1117"), TileBg = Tokens.Hex("#1a2029"), Ink = Tokens.Hex("#eef1f5"), PanelBg = Tokens.Hex("#161c24"); static Color Soft(float a) => Tokens.With(Ink, a);
    static readonly string[] Reacts = { "👍", "👏", "😂", "❤️", "🎉", "😮" };
    readonly ChatCall _a; readonly Rtc _r = new(); public Pop? Pop; bool _min, _full, _micWanted = true, _ptt, _ended, _waitTone, _busy; string _err = "", _pin = "", _side = "", _sig = "", _lk = "";
    readonly HashSet<string> _hands = new(); readonly List<(string from, string name, string text, DateTime at)> _msgs = new(); int _unseen; readonly Dictionary<string, Tile> _tiles = new(); double _sec; JsonArray? _members;
    readonly Label _sub, _ptl; readonly Panel _bg; readonly Hit _head; readonly HBoxContainer _headRow, _bar; readonly PanelContainer _errBox, _barBox, _pttBox; readonly Label _errText; readonly Control _stage, _floats; Panel _dot; Control? _panel, _rx, _menu;

    public CallView(ChatCall a)
    {
        _a = a; MouseFilter = MouseFilterEnum.Stop; FocusMode = FocusModeEnum.All; ClipContents = true;
        _bg = new Panel { MouseFilter = MouseFilterEnum.Ignore }; AddChild(_bg);
        _dot = new Panel { CustomMinimumSize = new(9, 9), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore }; _sub = K.Text("", 12.5f, Soft(0.75f)); _headRow = K.H(10); _head = new Hit { Normal = K.Box(new Color(1, 1, 1, 0.04f), 0, null, 0, 14, 8) }; _head.AddChild(_headRow); _head.GuiInput += e => { if (!_full && e is InputEventMouseButton { ButtonIndex: MouseButton.Left, Pressed: true } b) { if (b.DoubleClick) SetMin(!_min); else Pop?.Drag(); } }; AddChild(_head);
        _errText = U.Wrap("", 13, Tokens.Hex("#ffd8b0")); _errBox = K.Panel(K.Box(Tokens.Hex("#3a2a1a"), 0, null, 0, 14, 7), _errText); _errBox.Visible = false; AddChild(_errBox);
        _stage = new Control { ClipContents = true, MouseFilter = MouseFilterEnum.Ignore }; AddChild(_stage); _floats = new Control { MouseFilter = MouseFilterEnum.Ignore, ClipContents = true }; AddChild(_floats);
        _bar = K.H(14); _bar.Alignment = BoxContainer.AlignmentMode.Center; _barBox = K.Panel(K.Empty(12, 12, 12, 12), _bar); AddChild(_barBox);
        _ptl = K.Text("", 12.5f, Ink); _pttBox = K.Panel(K.Box(new Color(0, 0, 0, 0.55f), 14, null, 0, 12, 4), _ptl); _pttBox.MouseFilter = MouseFilterEnum.Ignore; _pttBox.Visible = false; AddChild(_pttBox);
        Resized += Lay; _r.Changed += () => _sig = ""; _r.Data += OnData; _r.Left += () => { if (_a.Dm != "" && _r.HadOthers) _ = Chat.HangUp(); };
    }
    public override void _Ready() { Head(); Bar(); Lay(); Chat.Declined += Declined; _ = Connect(); GrabFocus(); }
    public override void _ExitTree() { Chat.Declined -= Declined; End(); }
    public void End() { if (_ended) return; _ended = true; Tone.Ring(""); _r.Close(); }
    void Fail(string e) { _err = e; if (IsInsideTree()) { ShowErr(); Lay(); } }
    void ShowErr() { var t = _r.State == "reconnecting" ? "Connection lost — reconnecting…" : _err; _errText.Text = t; _errBox.Visible = t != "" && !_min; }

    async Task Connect()
    {
        if (!Rtc.Ready) { Fail("This call opens in the browser: the call library is missing on this PC."); Launch.External((Api.Base + "/chat?room=" + Uri.EscapeDataString(_a.Room) + "&join=1")); return; }
        var e = await _r.Connect(_a.Url, _a.Token); if (_ended) return; if (e != "") { Fail("Could not connect the call: " + e); return; }
        e = await _r.SetMic(true); if (e != "") { _micWanted = false; Fail("Microphone: " + e); }
        if (_a.Media == "video") await Camera(true); if (_a.Media == "screen") Share(null);
    }
    bool Waiting => _a.Outgoing && !_r.HadOthers;
    async void Declined(string room, string call, string name) { if (room != _a.Room || call != _a.CallId || _a.Dm == "" || _r.HadOthers) return; Fail(name + " declined the call."); await Task.Delay(1500); if (!_ended) await Chat.HangUp(); }
    async Task Camera(bool on, string id = "") { if (_busy) return; _busy = true; var e = await _r.SetCamera(on, id == "" ? Local.Get("call.cam") : id); _busy = false; if (e != "") Fail("Camera: " + e); else if (_err.StartsWith("Camera")) Fail(""); Bar(); }
    async void Mic(bool on) { var e = await _r.SetMic(on); _micWanted = e == ""; if (e != "") Fail("Microphone: " + e); else if (_err.StartsWith("Microphone")) Fail(""); Bar(); }
    async void Share(Control? at)
    {
        if (_r.ScreenOn) { await _r.SetScreen(false); Bar(); return; }
        async void Go(int sc) { var e = await _r.SetScreen(true, new Rect2I(DisplayServer.ScreenGetPosition(sc), DisplayServer.ScreenGetSize(sc))); if (e != "") Fail("Screen share: " + e); else SetMin(true); Bar(); }
        int n = DisplayServer.GetScreenCount(); if (n < 2 || at == null) { Go(DisplayServer.GetPrimaryScreen()); return; }
        var v = K.V(4); v.AddChild(K.Text("Which display?", 13, Ink, 650)); for (int i = 0; i < n; i++) { int k = i; var z = DisplayServer.ScreenGetSize(i); v.AddChild(Row("monitor", $"Display {i + 1} · {z.X} × {z.Y}" + (i == DisplayServer.GetPrimaryScreen() ? " (main)" : ""), () => { CloseMenu(); Go(k); })); } Menu(v);
    }

    // ---------- messages between the people in the call ----------
    void OnData(RtcPerson p, string json)
    {
        if (JsonNode.Parse(json) is not JsonObject d) return;
        switch (d.Txt("t"))
        {
            case "msg": var t = d.Txt("text"); if (t == "") return; _msgs.Add((p.Id, p.Name, t.Length > 2000 ? t[..2000] : t, DateTime.Now)); if (_msgs.Count > 200) _msgs.RemoveAt(0); if (_side == "chat") Side(); else { _unseen++; Bar(); } break;
            case "hand": bool on = d["on"]?.GetValue<bool>() == true; if (on) { _hands.Add(p.Id); Tone.Play("hand"); } else _hands.Remove(p.Id); _sig = ""; Bar(); if (_side == "people") Side(); break;
            case "react": if (Reacts.Contains(d.Txt("e"))) Float(d.Txt("e"), p.Name); break;
        }
    }
    async void Tell(JsonObject d) { if (!await _r.Tell(d.ToJsonString()) && !_ended) Fail("Could not reach the others — check your connection."); }
    void Float(string e, string name)
    {
        if (_min) return; var v = K.V(0); v.MouseFilter = MouseFilterEnum.Ignore; var l = K.Text(e, 38, Colors.White); l.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(l); var n = K.Panel(K.Box(new Color(0, 0, 0, 0.5f), 8, null, 0, 6, 0), K.Text(name, 11, Ink)); n.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; v.AddChild(n); _floats.AddChild(v);
        float x = _floats.Size.X * (float)GD.RandRange(0.1, 0.85), y = _floats.Size.Y * 0.96f; v.Position = new(x, y - 60); var t = v.CreateTween().SetParallel(); t.TweenProperty(v, "position:y", y - 60 - Mathf.Min(420, _floats.Size.Y * 0.7f), 3.2).SetEase(Tween.EaseType.Out).SetTrans(Tween.TransitionType.Quad); t.TweenProperty(v, "modulate:a", 0f, 1.2).SetDelay(2.0); t.Chain().TweenCallback(Callable.From(v.QueueFree));
    }

    /// <summary>Preview pictures (Linux build only).</summary>
    public void Demo(string what) { foreach (var w in what.Split('+')) switch (w) { case "chat" or "people": _side = w; Side(); break; case "rx": Rx(true); Float("🎉", "Jonas"); break; case "dev": Devices(); break; case "min": SetMin(true); break; case "mute": Mic(false); break; case "screen": Share(null); break; case "hand": _hands.Add(_r.Me.Id); Tell(new JsonObject { ["t"] = "hand", ["on"] = true }); Tell(new JsonObject { ["t"] = "msg", ["text"] = "Can you see the new plan?" }); break; } Bar(); }

    // ---------- head and buttons ----------
    static Hit Small(string icon, string tip, Action act) { var h = new Hit { Normal = K.Box(Colors.Transparent, 8), Hover = K.Box(new Color(1, 1, 1, 0.1f), 8), Tip = tip, Click = act }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:" + icon, 16, Ink)); h.AddChild(m); return h.Fixed(32, 32).Center(); }
    /// <summary>A round call button.</summary>
    public static Hit Round(string icon, string tip, string color, Action act, int size = 52, string ink = "#ffffff", string badge = "")
    {
        var c = Tokens.Hex(color); var h = new Hit { Normal = K.Box(c, size / 2f), Hover = K.Box(c.Lightened(0.09f), size / 2f), Tip = tip, Click = act }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:" + icon, size < 40 ? 16 : 20, Tokens.Hex(ink))); h.AddChild(m); h.Fixed(size, size).Center();
        if (badge != "") { var o = new Control { MouseFilter = MouseFilterEnum.Ignore }; var b = K.Panel(K.Box(Tokens.Hex("#e5484d"), 9, null, 0, 5, 0), K.Text(badge, 11, Colors.White, 700)); b.MouseFilter = MouseFilterEnum.Ignore; o.AddChild(b); b.Position = new(size - 18, -4); h.AddChild(o); }
        return h;
    }
    void Head()
    {
        if (_sub.GetParent() is { } sp) sp.RemoveChild(_sub); foreach (var c in _headRow.GetChildren()) { _headRow.RemoveChild(c); c.QueueFree(); } _dot = new Panel { CustomMinimumSize = new(9, 9), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore }; _dot.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(_r.State == "connected" ? "#34c77b" : "#f0a43a"), 5)); _headRow.AddChild(_dot);
        var t = K.Text(_a.Title, 15, Ink, 650).Ellipsis(); if (_min) t.SizeFlagsHorizontal = SizeFlags.ExpandFill; else t.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; t.CustomMinimumSize = new(_min ? 0 : Mathf.Min(420, Fonts.Get(650).GetStringSize(_a.Title, HorizontalAlignment.Left, -1, 15).X + 2), 0); _headRow.AddChild(t); _headRow.AddChild(_sub); if (!_min) _headRow.AddChild(new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, MouseFilter = MouseFilterEnum.Ignore });
        if (!_min) _headRow.AddChild(Small("maximize", _full ? "Leave full screen" : "Full screen", () => { _full = !_full; if (_full) Pop?.Screen(); else Pop?.Place(default, true); Head(); })); _headRow.AddChild(Small(_min ? "maximize-2" : "minimize-2", _min ? "Make bigger" : "Make smaller (keep working)", () => SetMin(!_min)));
    }
    public void SetMin(bool on) { _min = on; _full = false; CloseMenu(); Rx(false); if (on) { _side = ""; Side(); } _sig = ""; Head(); Bar(); ShowErr(); Pop?.Place(new(340, 250), !on); }
    void Bar()
    {
        if (!IsInsideTree()) return; foreach (var c in _bar.GetChildren()) { _bar.RemoveChild(c); c.QueueFree(); } int s = _min ? 40 : 52; _bar.AddThemeConstantOverride("separation", _min ? 8 : 14); bool mic = _r.Me.Mic, cam = _r.CameraOn, scr = _r.ScreenOn; string N = "#2a323d", Off = "#4b2a2a", On = "#" + Tokens.P.Accent.ToHtml(false);
        Hit B(string icon, string tip, bool off, bool on, Action act, string badge = "") => Round(icon, tip, off ? Off : on ? On : N, act, s, off ? "#ffb4ad" : "#ffffff", badge); Hit? share = null;
        _bar.AddChild(B(mic ? "mic" : "mic-off", mic ? "Mute" : "Unmute", !mic, false, () => Mic(!_r.Me.Mic))); _bar.AddChild(B(cam ? "video" : "video-off", cam ? "Camera off" : "Camera on", !cam, false, () => _ = Camera(!_r.CameraOn))); share = B("monitor", scr ? "Stop sharing" : "Share your screen", false, scr, () => Share(share)); _bar.AddChild(share);
        if (!_min)
        {
            bool hand = _hands.Contains(_r.Me.Id) && _r.Me.Id != ""; _bar.AddChild(B("hand", hand ? "Lower hand" : "Raise hand", false, hand, () => { if (_r.Me.Id == "") return; bool on = _hands.Add(_r.Me.Id); if (!on) _hands.Remove(_r.Me.Id); Tell(new JsonObject { ["t"] = "hand", ["on"] = on }); _sig = ""; Bar(); }));
            _bar.AddChild(B("smile", "Send a reaction", false, _rx != null, () => { Rx(_rx == null); Bar(); })); _bar.AddChild(B("message-square", "Chat in this call", false, _side == "chat", () => { _side = _side == "chat" ? "" : "chat"; _unseen = 0; Side(); Bar(); }, _unseen > 0 && _side != "chat" ? _unseen.ToString() : ""));
            _bar.AddChild(B("users", "People and meeting link", false, _side == "people", () => { _side = _side == "people" ? "" : "people"; Side(); Bar(); }, _hands.Count > 0 ? "✋" + _hands.Count : "")); _bar.AddChild(B("settings-2", "Microphone and camera", false, _menu != null, Devices));
        }
        _bar.AddChild(Round("phone-off", "Leave call", "#e5484d", () => _ = Chat.HangUp(Waiting && _a.Dm != ""), s)); Lay();
    }

    // ---------- small panels ----------
    static Hit Row(string icon, string text, Action act, bool on = false) { var r = K.H(8); r.AddChild(Icons.Rect("lucide:" + icon, 15, on ? Tokens.Hex("#34c77b") : Soft(0.8f))); r.AddChild(K.Text(text, 13, Ink).Ellipsis().Grow()); var h = new Hit { Normal = K.Empty(8, 6, 8, 6), Hover = K.Box(new Color(1, 1, 1, 0.08f), 8, null, 0, 8, 6), Click = act }; h.AddChild(r); return h; }
    void CloseMenu() { _menu?.QueueFree(); _menu = null; }
    void Menu(Control c) { CloseMenu(); _menu = K.Panel(K.Box(PanelBg, 12, new Color(1, 1, 1, 0.1f), 1, 12, 12), c); _menu.CustomMinimumSize = new(300, 0); _menu.MouseFilter = MouseFilterEnum.Stop; AddChild(_menu); Lay(); Callable.From(Lay).CallDeferred(); }
    async void Devices()
    {
        if (_menu != null) { CloseMenu(); Bar(); return; } var (mics, spk) = _r.Devices(); var cams = await CameraIn.List(); if (_ended || !IsInsideTree()) return; var v = K.V(2);
        void Part(string title, string icon, List<(string id, string name)> l, string cur, string none, Action<string> use) { v.AddChild(K.Pad(4, v.GetChildCount() > 0 ? 8 : 0, 0, 2, K.Text(title, 12, Soft(0.6f), 650))); if (l.Count == 0) v.AddChild(K.Pad(8, 0, 0, 0, K.Text(none, 13, Soft(0.7f)))); foreach (var (id, name) in l) v.AddChild(Row(id == cur ? "check" : icon, name, () => { use(id); CloseMenu(); Bar(); }, id == cur)); }
        void Err(string e) { if (e != "") Fail(e); } Part("Microphone", "mic", mics, Local.Get("call.mic"), "No microphone found", id => { Local.Set("call.mic", id); Err(_r.UseMic(id)); }); Part("Speaker", "volume-2", spk, Local.Get("call.speaker"), "No speaker found", id => { Local.Set("call.speaker", id); Err(_r.UseSpeaker(id)); }); Part("Camera", "video", cams, Local.Get("call.cam"), "No camera found", id => { Local.Set("call.cam", id); if (_r.CameraOn) _ = Camera(true, id); });
        Menu(v); Bar();
    }
    void Rx(bool on)
    {
        _rx?.QueueFree(); _rx = null; if (!on) return; var r = K.H(4); foreach (var e in Reacts) { var h = new Hit { Normal = K.Box(Colors.Transparent, 22), Hover = K.Box(new Color(1, 1, 1, 0.1f), 22), Click = () => { Tell(new JsonObject { ["t"] = "react", ["e"] = e }); Float(e, "You"); Rx(false); Bar(); } }; var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(K.Text(e, 26, Colors.White)); h.AddChild(m); r.AddChild(h.Fixed(44, 44)); }
        _rx = K.Panel(K.Box(PanelBg, 26, new Color(1, 1, 1, 0.12f), 1, 6, 6), r); _rx.MouseFilter = MouseFilterEnum.Stop; AddChild(_rx); Lay();
    }
    static Field1 Edit(string hint) { var f = new Field1(hint, 13.5f); foreach (var st in new[] { "normal", "focus", "read_only" }) f.AddThemeStyleboxOverride(st, K.Box(Bg, 19, new Color(1, 1, 1, st == "focus" ? 0.35f : 0.15f), 1, 12, 8)); f.AddThemeColorOverride("font_color", Ink); f.AddThemeColorOverride("font_uneditable_color", Ink); f.AddThemeColorOverride("caret_color", Ink); f.AddThemeColorOverride("font_placeholder_color", Soft(0.55f)); f.CustomMinimumSize = new(0, 38); return f; }
    void Side()
    {
        var typed = _panel?.FindChild("say", true, false) is Field1 old ? old.Text : ""; bool had = _panel?.FindChild("say", true, false) is Field1 { } o2 && o2.HasFocus(); _panel?.QueueFree(); _panel = null; if (_side == "") return; var v = K.V(0); var h = K.H(0); h.AddChild(K.Text(_side == "chat" ? "Chat in this call" : "People", 14, Ink, 650).Center()); h.AddChild(new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, MouseFilter = MouseFilterEnum.Ignore }); h.AddChild(Small("x", "Close", () => { _side = ""; Side(); Bar(); })); v.AddChild(K.Pad(12, 6, 8, 6, h)); v.AddChild(new ColorRect { Color = new(1, 1, 1, 0.08f), CustomMinimumSize = new(0, 1) });
        var l = K.V(8); var sc = new Scroll(K.Pad(12, 10, 12, 10, l)); v.AddChild(sc);
        if (_side == "chat")
        {
            if (_msgs.Count == 0) l.AddChild(U.Wrap("Messages here are only seen by people in the call and are not saved.", 13, Soft(0.65f)));
            foreach (var m in _msgs) { bool me = m.from == _r.Me.Id; var b = K.V(2); b.AddChild(K.Text((me ? "You" : m.name) + " · " + m.at.ToString("HH:mm"), 11, Soft(0.6f))); var t = U.Wrap(m.text, 13.5f, Ink); t.CustomMinimumSize = new(Mathf.Min(240, Fonts.Get(400).GetMultilineStringSize(m.text, HorizontalAlignment.Left, -1, 14).X + 4), 0); var box = K.Panel(K.Box(me ? Tokens.P.Accent.Darkened(0.35f) : TileBg, 12, null, 0, 10, 6), t); box.SizeFlagsHorizontal = me ? SizeFlags.ShrinkEnd : SizeFlags.ShrinkBegin; if (me) b.GetChild<Label>(0).HorizontalAlignment = HorizontalAlignment.Right; b.AddChild(box); l.AddChild(b); }
            var f = Edit("Message everyone"); f.Name = "say"; f.MaxLength = 2000; f.Text = typed; void Go() { var t = f.Text.Trim(); if (t == "") return; Tell(new JsonObject { ["t"] = "msg", ["text"] = t }); _msgs.Add((_r.Me.Id, "You", t, DateTime.Now)); f.Text = ""; Side(); } f.TextSubmitted += _ => Go(); var r = K.H(6); r.AddChild(f.Grow()); r.AddChild(Round("send", "Send", "#2a323d", Go, 38)); v.AddChild(new ColorRect { Color = new(1, 1, 1, 0.08f), CustomMinimumSize = new(0, 1) }); v.AddChild(K.Pad(8, 8, 8, 8, r)); if (had || typed == "") f.CallDeferred(Control.MethodName.GrabFocus);
            Callable.From(() => { if (IsInstanceValid(sc)) sc.ScrollVertical = 1 << 20; }).CallDeferred();
        }
        else
        {
            Label Sec(string t) => K.Text(t, 12, Soft(0.6f), 650); Control Man(string name, string id, bool dim, bool hand, bool muted) { var r = K.H(8); r.AddChild(Avatar.Make(name, id, "c", 26, true)); r.AddChild(K.Text(name, 13.5f, Soft(dim ? 0.6f : 1)).Ellipsis().Grow()); if (hand) r.AddChild(K.Text("✋", 14, Ink)); if (muted) r.AddChild(Icons.Rect("lucide:mic-off", 13, Soft(0.7f))); return r; }
            l.AddChild(Sec($"In the call ({_r.People.Count})")); foreach (var p in _r.People.Values.OrderByDescending(p => _hands.Contains(p.Id))) l.AddChild(Man(p.Name + (p.Me ? " (you)" : ""), p.Id, false, _hands.Contains(p.Id), !p.Mic));
            var miss = _members?.OfType<JsonObject>().Where(m => !_r.People.ContainsKey(m.Txt("u"))).ToList() ?? new(); if (miss.Count > 0) { l.AddChild(Sec($"Not here yet ({miss.Count})")); foreach (var m in miss) l.AddChild(Man(m.Txt("name"), m.Txt("u"), true, false, false)); }
            l.AddChild(Sec("Meeting link")); l.AddChild(U.Wrap("Anyone in this chat can open it to join.", 13, Soft(0.65f))); var link = (Api.Base + "/chat?room=" + Uri.EscapeDataString(_a.Room) + "&join=1"); var f = Edit(""); f.Text = link; f.Editable = false; f.FocusEntered += f.SelectAll; var r = K.H(6); r.AddChild(f.Grow()); r.AddChild(Round("copy", "Copy link", "#2a323d", () => { DisplayServer.ClipboardSet(link); Overlay.I.Toast("Link copied"); }, 38)); l.AddChild(r); if (_members == null) _ = Members();
        }
        _panel = K.Panel(K.Box(PanelBg, 14, new Color(1, 1, 1, 0.1f), 1), v); _panel.MouseFilter = MouseFilterEnum.Stop; AddChild(_panel); Lay();
    }
    async Task Members() { _members = new JsonArray(); var (d, _, _) = await Api.Call("GET", "/api/im/rooms/" + Uri.EscapeDataString(_a.Room) + "/members"); _members = d?["members"] as JsonArray ?? new JsonArray(); if (_side == "people" && !_ended) Side(); }

    // ---------- keys: hold Space to talk ----------
    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (_min || _ended || e is not InputEventKey { Keycode: Key.Space } k || k.Echo) return; if (k.Pressed && !_r.Me.Mic && _micWanted && !_ptt && _r.State == "connected") { _ptt = true; _ = _r.SetMic(true); } else if (!k.Pressed && _ptt) { _ptt = false; _ = _r.SetMic(false); } else return; GetViewport().SetInputAsHandled(); Bar();
    }

    // ---------- layout ----------
    public override void _Process(double d)
    {
        if (_ended) return; _r.Pump(); _sec += d; if (_sec > 0.25) { _sec = 0; Tick(); }
        var sig = _min + "|" + _pin + "|" + string.Join(",", _r.People.Values.Select(p => p.Id + (p.Camera != null) + (p.Screen != null))); if (sig != _sig) { _sig = sig; Tiles(); if (_side == "people") Side(); Bar(); }
    }
    void Tick()
    {
        var s = (int)(DateTime.Now - _a.Started).TotalSeconds; var t = s >= 3600 ? $"{s / 3600}:{s / 60 % 60:00}:{s % 60:00}" : $"{s / 60}:{s % 60:00}"; _sub.Text = Waiting ? (_a.Dm != "" ? "Ringing…" : "Waiting for others to join…") : _r.State == "connected" ? $"{t} · {_r.People.Count} in call" : _r.State;
        if (_lk != _r.State) { _lk = _r.State; Head(); ShowErr(); Lay(); } bool tone = Waiting && _a.Dm != "" && _r.State == "connected"; if (tone != _waitTone) { _waitTone = tone; Tone.Ring(tone ? "back" : ""); } if (Waiting && _a.Dm != "" && s >= 45) _ = Chat.HangUp(true);
        var pt = _min || _r.State != "connected" ? "" : _ptt ? "Talking…" : !_r.Me.Mic && _micWanted ? "Muted · hold Space to talk" : ""; if (_ptl.Text != pt) { _ptl.Text = pt; _pttBox.Visible = pt != ""; _pttBox.AddThemeStyleboxOverride("panel", K.Box(_ptt ? Tokens.Hex("#238636") : new Color(0, 0, 0, 0.55f), 14, null, 0, 12, 4)); Callable.From(Lay).CallDeferred(); }
    }
    void Lay()
    {
        if (!IsInsideTree() || Size.X < 10) return; var z = Size; _bg.Size = z; _bg.AddThemeStyleboxOverride("panel", K.Box(Bg, _full ? 0 : 16, new Color(1, 1, 1, 0.08f), _full ? 0 : 1)); float hh = Mathf.Max(48, _head.GetCombinedMinimumSize().Y); _head.Position = Vector2.Zero; _head.Size = new(z.X, hh); float y = hh; if (_errBox.Visible) { _errBox.Position = new(0, y); _errBox.Size = new(z.X, 0); _errBox.ResetSize(); _errBox.Size = new(z.X, _errBox.GetCombinedMinimumSize().Y); y += _errBox.Size.Y; }
        float bh = _min ? 52 : 76; _barBox.AddThemeStyleboxOverride("panel", K.Empty(12, _min ? 6 : 12, 12, _min ? 6 : 12)); _barBox.Position = new(0, z.Y - bh); _barBox.Size = new(z.X, bh); float p = _min ? 6 : 10; _stage.Position = new(p, y + p); _stage.Size = new(z.X - 2 * p, z.Y - bh - y - 2 * p); _floats.Position = new(0, y); _floats.Size = new(z.X, z.Y - bh - y);
        void Mid(Control? c, float bottom) { if (c == null) return; c.ResetSize(); c.Position = new((z.X - c.Size.X) / 2, z.Y - bottom - c.Size.Y); } Mid(_rx, 88); Mid(_pttBox, _rx == null ? 88 : 152); if (_panel != null) { _panel.Position = new(z.X - 332, 56); _panel.Size = new(320, z.Y - 56 - 86); } if (_menu != null) { _menu.ResetSize(); _menu.Position = new(z.X - 14 - _menu.Size.X, z.Y - 82 - _menu.Size.Y); } Place();
    }
    void Tiles()
    {
        var want = new List<string>(); foreach (var p in _r.People.Values) { if (p.Screen != null) want.Add("s:" + p.Id); want.Add(p.Id); }
        foreach (var k in _tiles.Keys.Where(k => !want.Contains(k)).ToList()) { _tiles[k].QueueFree(); _tiles.Remove(k); }
        foreach (var k in want) if (!_tiles.ContainsKey(k)) { bool scr = k.StartsWith("s:"); var id = scr ? k[2..] : k; var t = new Tile(_r.People[id], scr, () => { if (scr || _r.People.Count < 2) return; _pin = _pin == id ? "" : id; }, () => _hands.Contains(id)); _tiles[k] = t; _stage.AddChild(t); } Place();
    }
    void Place()
    {
        var z = _stage.Size; if (z.X < 10 || z.Y < 10) return; float g = _min ? 6 : 10; var scr = _tiles.Where(t => t.Key.StartsWith("s:")).Select(t => t.Value).ToList(); var all = _tiles.Where(t => !t.Key.StartsWith("s:")).Select(t => t.Value).ToList(); var big = scr.Count > 0 ? scr : _pin != "" && _tiles.TryGetValue(_pin, out var pt) && all.Count > 1 ? new List<Tile> { pt } : new(); var rest = big.Count > 0 && scr.Count == 0 ? all.Where(t => t != big[0]).ToList() : all;
        float x = 0; if (big.Count > 0) { float w = _min ? z.X : (z.X - g) * (big.Count * 3f / (big.Count * 3 + 1)), one = (w - g * (big.Count - 1)) / big.Count; foreach (var t in big) { t.Put(new Rect2(x, 0, one, z.Y), 96); x += one + g; } } foreach (var t in rest) t.Visible = big.Count == 0 || !_min; if (big.Count > 0 && _min || rest.Count == 0) return;
        float rw = z.X - x; int n = rest.Count, cols = big.Count > 0 ? 1 : _min ? Math.Min(2, n) : n == 1 ? 1 : n == 2 ? 2 : Math.Clamp((int)((rw + g) / (240 + g)), 1, (int)Math.Ceiling(Math.Sqrt(n))), rows = (n + cols - 1) / cols; float cw = (rw - g * (cols - 1)) / cols, ch = Mathf.Max(big.Count > 0 ? 110 : 60, (z.Y - g * (rows - 1)) / rows); if (big.Count > 0) ch = Mathf.Min(ch, cw * 0.75f);
        for (int i = 0; i < n; i++) rest[i].Put(new Rect2(x + i % cols * (cw + g), i / cols * (ch + g), cw, ch), _min ? 40 : n <= 2 && !rest[i].Mine ? 96 : 64);
    }

    // ---------- one person or one shared screen ----------
    sealed partial class Tile : Control
    {
        readonly RtcPerson _p; readonly bool _scr; readonly Action _click; readonly Func<bool> _hand; readonly TextureRect _pic; readonly ShaderMaterial _m = new() { Shader = Yuv }; readonly ImageTexture?[] _t = new ImageTexture?[3]; long _seen = -1; int _face; Control? _av; readonly PanelContainer _name; readonly HBoxContainer _nameRow; readonly Label _hl; string _was = ""; float _tm; int _w, _h; public bool Mine => _p.Me;
        public Tile(RtcPerson p, bool scr, Action click, Func<bool> hand)
        {
            _p = p; _scr = scr; _click = click; _hand = hand; MouseFilter = MouseFilterEnum.Stop; ClipContents = false; if (!scr) MouseDefaultCursorShape = CursorShape.PointingHand; var white = new GradientTexture2D { Width = 2, Height = 2, Gradient = new Gradient { Colors = new[] { Colors.White, Colors.White }, Offsets = new[] { 0f, 1f } } };
            _pic = new TextureRect { Texture = white, StretchMode = TextureRect.StretchModeEnum.Scale, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, Material = _m, MouseFilter = MouseFilterEnum.Ignore, Visible = false }; AddChild(_pic); _nameRow = K.H(4); _name = K.Panel(K.Box(new Color(0, 0, 0, 0.55f), 6, null, 0, 8, 2), _nameRow); _name.MouseFilter = MouseFilterEnum.Ignore; AddChild(_name); _hl = K.Text("✋", 22, Colors.White); _hl.Position = new(8, 6); _hl.Visible = false; _hl.PivotOffset = new(12, 24); AddChild(_hl);
        }
        public void Put(Rect2 r, int face) { Position = r.Position; Size = r.Size; Visible = true; _pic.Position = Vector2.Zero; _pic.Size = r.Size; _face = (int)Mathf.Min(face, r.Size.Y * 0.55f); _was = ""; QueueRedraw(); }
        public override void _GuiInput(InputEvent e) { if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left, Pressed: false }) _click(); }
        public override void _Draw()
        {
            DrawStyleBox(K.Box(_scr && _pic.Visible ? Colors.Black : TileBg, 12), new Rect2(Vector2.Zero, Size)); if (_p.Speaking && !_scr) { var s = K.Box(Colors.Transparent, 13, Tokens.Hex("#34c77b"), 2); DrawStyleBox(s, new Rect2(-1, -1, Size.X + 2, Size.Y + 2)); }
        }
        public override void _Process(double d)
        {
            var f = _scr ? _p.Screen : _p.Camera; if (f != null && f.Count != _seen) lock (f.Gate) { _seen = f.Count; Up(f); } bool on = f != null && _w > 0 && f.Count > 0; if (on != _pic.Visible) { _pic.Visible = on; _was = ""; QueueRedraw(); }
            if (on) { _m.SetShaderParameter("size", Size); _m.SetShaderParameter("video", new Vector2(_w, _h)); _m.SetShaderParameter("fit", _scr ? 1f : 0f); _m.SetShaderParameter("mirror", _p.Me && !_scr ? 1f : 0f); }
            bool hand = !_scr && _hand(); if (_hl.Visible != hand) _hl.Visible = hand; if (hand) { _tm += (float)d; _hl.Rotation = Mathf.Sin(_tm * 5.2f) * 0.22f; } var now = $"{_p.Name}{_p.Mic}{_p.Speaking}{on}{_face}{_p.Bars}"; if (now == _was) return; _was = now; QueueRedraw();
            foreach (var c in _nameRow.GetChildren()) { _nameRow.RemoveChild(c); c.QueueFree(); } if (!_p.Mic && !_scr) _nameRow.AddChild(Icons.Rect("lucide:mic-off", 12, Ink)); _nameRow.AddChild(K.Text(_p.Name + (_scr ? " · screen" : "") + (_p.Me ? " (you)" : ""), 12, Ink)); if (!_scr && _p.Bars >= 0) _nameRow.AddChild(new Bars(_p.Bars)); Callable.From(() => { if (!IsInstanceValid(_name)) return; _name.ResetSize(); _name.Position = new(8, Size.Y - 8 - _name.Size.Y); }).CallDeferred();
            _av?.QueueFree(); _av = null; if (!on && _face > 8) { _av = Avatar.Make(_p.Name, _p.Id, "c", _face, true); _av.MouseFilter = MouseFilterEnum.Ignore; AddChild(_av); MoveChild(_av, 0); _av.Position = (Size - new Vector2(_face, _face)) / 2; _av.Size = new(_face, _face); }
        }
        void Up(RtcFeed f)
        {
            if (f.W == 0) return; int cw = (f.W + 1) / 2, ch = (f.H + 1) / 2; void One(int i, byte[] b, int w, int h, string name) { var img = Image.CreateFromData(w, h, false, Image.Format.L8, b); if (_t[i] is { } t && t.GetWidth() == w && t.GetHeight() == h) t.Update(img); else { _t[i] = ImageTexture.CreateFromImage(img); _m.SetShaderParameter(name, _t[i]!); } }
            One(0, f.Y, f.W, f.H, "ty"); One(1, f.U, cw, ch, "tu"); One(2, f.V, cw, ch, "tv"); bool side = f.Turn is 1 or 3; _w = side ? f.H : f.W; _h = side ? f.W : f.H; _m.SetShaderParameter("turn", f.Turn);
        }
        static readonly Shader Yuv = new() { Code = @"shader_type canvas_item;
uniform sampler2D ty : filter_linear; uniform sampler2D tu : filter_linear; uniform sampler2D tv : filter_linear; uniform vec2 size = vec2(320.0, 180.0); uniform vec2 video = vec2(16.0, 9.0); uniform float fit = 0.0; uniform float mirror = 0.0; uniform int turn = 0;
float sd(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void fragment() {
  float a = size.x / size.y, v = video.x / video.y; vec2 k = vec2(1.0); if ((a > v) == (fit < 0.5)) k.y = v / a; else k.x = a / v; if (fit > 0.5 && false) k = vec2(1.0);
  vec2 u = (UV - 0.5) * k + 0.5; float ins = step(0.0, u.x) * step(u.x, 1.0) * step(0.0, u.y) * step(u.y, 1.0); if (mirror > 0.5) u.x = 1.0 - u.x;
  vec2 s = turn == 1 ? vec2(u.y, 1.0 - u.x) : turn == 2 ? 1.0 - u : turn == 3 ? vec2(1.0 - u.y, u.x) : u;
  float y = 1.1643 * (texture(ty, s).r - 0.0627), cb = texture(tu, s).r - 0.5, cr = texture(tv, s).r - 0.5; vec3 c = clamp(vec3(y + 1.5958 * cr, y - 0.39173 * cb - 0.8129 * cr, y + 2.017 * cb), 0.0, 1.0);
  vec2 p = UV * size - size * 0.5; float d = sd(p, size * 0.5, 12.0); COLOR = vec4(c * ins, 1.0 - smoothstep(-0.7, 0.7, d)); }" };
    }
    sealed partial class Bars : Control
    {
        readonly int _n; public Bars(int n) { _n = n; CustomMinimumSize = new(13, 12); SizeFlagsVertical = SizeFlags.ShrinkCenter; MouseFilter = MouseFilterEnum.Ignore; }
        public override void _Draw() { var on = Tokens.Hex(_n >= 3 ? "#3fb950" : _n == 2 ? "#d29922" : "#f85149"); float[] h = { 5, 8, 12 }; for (int i = 0; i < 3; i++) DrawRect(new Rect2(i * 5, 12 - h[i], 3, h[i]), i < _n ? on : new Color(1, 1, 1, 0.25f)); }
    }
}
