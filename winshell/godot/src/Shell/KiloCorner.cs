// KILO in the corner of the desktop (web: components/kilo/Kilo.tsx): the 3D robot, its moods and small talk, the badge with
// what needs you today, and the assistant's panel. Only the robot's body and the panel catch the pointer.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class KiloCorner : Control
{
    static Palette P => Tokens.P; public static KiloCorner? I { get; private set; } public Action<string>? Go; public string Route = "/";
    KiloBot _bot = null!; Control _hit = null!, _box = null!; Control? _bubble, _badge, _panel; KiloPanelView? _view; Spring _s = new(0, 0.32f); bool _open, _hover, _brief, _greeted, _visited; string _tab = "chat"; JsonNode? _me;
    double _until, _active, _skit, _poll, _tick, _bubbleTo, _tip; readonly List<double> _clicks = new(); int _fresh; readonly HashSet<string> _seen = new(); string _told = "";
    static double Now => Time.GetTicksMsec() / 1000.0; static bool Quiet => Local.Get("kilo-quiet", "0") == "1"; public bool IsOpen => _open;

    static readonly string[] Lines =
    {
        "Small steps still count. Tick one thing off and I'll do a happy dance. 💃", "Hydration check! 💧 A glass of water is a tiny productivity hack.", "You're doing better than you think. Seriously. My sensors say so. 🤖", "Stuck? Break it into the smallest next step. Then do just that one.",
        "Two-minute rule: if it takes less than two minutes, do it now!", "Stretch break! Roll those shoulders — robots can't, so do it for me. 🙆", "Done is better than perfect. Ship it! 🚀", "Focus mode tip: close the tabs you don't need. I'll guard this one.", "Remember to thank a colleague today — it makes two people's day. 💙",
        "Great work deserves a shout-out. Who helped you this week?", "Eat the frog: do the hardest task first, the rest feels easy after.", "Got an idea to make work easier? Share it on the Ideas board! 💡", "Deep breath in… and out. Okay, let's crush the next task.", "Fun fact: robots don't need coffee, but you might. ☕ Just saying.", "Your future self will thank you for the task you finish right now.",
    };
    static string Hello(string first, int h) => $"{(h < 5 ? "Burning the midnight oil" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening")}, {first}! 👋";
    static string StatusLine(JsonNode? m)
    {
        int late = (int)m.Dbl("tasks_late"), today = (int)m.Dbl("tasks_today"), open = (int)m.Dbl("tickets_open");
        return late > 0 ? $"{late} task{(late == 1 ? " is" : "s are")} overdue — want help picking where to start?" : today > 0 ? $"{today} task{(today == 1 ? "" : "s")} due today. You've got this! 💪" : open > 0 ? $"You have {open} open ticket{(open == 1 ? "" : "s")}. I'm keeping an eye on them." : "Your plate looks clear. Perfect time for something you enjoy! ✨";
    }

    public override void _Ready()
    {
        I = this; SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); MouseFilter = MouseFilterEnum.Ignore; _active = Now; _skit = Now + 30 + GD.Randf() * 30; _poll = 0; _tip = Now + 60;
        _box = new Control { MouseFilter = MouseFilterEnum.Ignore }; _box.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomRight); _box.OffsetLeft = -178; _box.OffsetRight = -2; _box.OffsetTop = -218; _box.OffsetBottom = 8; AddChild(_box);
        _bot = new KiloBot(); _bot.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _box.AddChild(_bot);
        var hit = new Hit { Click = Tap, Tip = "KILO, your assistant" }; hit.Position = new(40, 44); hit.Size = new(96, 140); hit.CustomMinimumSize = new(96, 140); _hit = hit; _box.AddChild(hit); hit.MouseEntered += Enter; hit.MouseExited += LeaveBot; Badge();
    }
    public override void _ExitTree() { if (I == this) I = null; }

    // ---------- moods ----------
    void Play(string m, double secs) { _bot.SetMood(m); _until = Now + secs; }
    string Rest() => _open ? (_tab is "tasks" or "tickets" ? "tap" : "attentive") : _hover ? "hover" : "idle";
    void Enter() { _hover = true; _active = Now; if (_until > 0) return; if (_bot.Mood == "sleepy") Play("attentive", 0.7); else _bot.SetMood(_open ? "attentive" : "hover"); }
    void LeaveBot() { _hover = false; if (_until <= 0) _bot.SetMood(Rest()); }
    void Tap()
    {
        _clicks.RemoveAll(t => Now - t > 2.5); _clicks.Add(Now); if (_clicks.Count >= 5) { _clicks.Clear(); Play("dizzy", 2.6); Say("Whoa whoa… the room is spinning! 😵‍💫", true); return; }
        _bot.Poke(); if (_open) { Close(); _bot.SetMood("hover"); } else Open(); Say("", true);
    }
    /// <summary>A finished task or a solved ticket, anywhere on the desktop.</summary>
    public void Celebrate(string what = "tasks") { Play("celebrate", 2.6); Say(what == "tickets" ? "Ticket solved! You're a legend. 🎫✨" : "Task done! High five! ✋🎉"); }
    /// <summary>What the panel is doing: "think" while an answer is on its way, "attentive" when it is there.</summary>
    public void Mood(string m) { if (m is "think" or "attentive") { _until = 0; _bot.SetMood(m); } else Play(m, 4.5); }

    void Say(string text, bool force = false)
    {
        if (text != "" && (Quiet && !force || _open)) return; if (IsInstanceValid(_bubble)) _bubble!.QueueFree(); _bubble = null; if (text == "") return;
        var l = K.Text(text, 13, P.Text, 500); l.AutowrapMode = TextServer.AutowrapMode.WordSmart; float w = Math.Min(270, Fonts.Get(500).GetStringSize(text, HorizontalAlignment.Left, -1, 13).X + 4); l.CustomMinimumSize = new Vector2(w, 0);
        var sb = K.Box(P.Card, 16, P.Accent, 1); sb.CornerRadiusBottomRight = 4; sb.ShadowColor = new Color(0, 0, 0, 0.22f); sb.ShadowSize = 16; sb.ShadowOffset = new Vector2(0, 8); var h = new Hit { Normal = sb, Hover = sb, Click = () => { var b = _brief; _brief = false; Say("", true); Open(); if (b) _view?.Briefing(); } }; h.AddChild(K.Pad(14, 10, 14, 10, l));
        h.SetAnchorsPreset(LayoutPreset.BottomRight); h.GrowHorizontal = GrowDirection.Begin; h.GrowVertical = GrowDirection.Begin; h.OffsetRight = h.OffsetLeft = -48; h.OffsetBottom = h.OffsetTop = -200; _bubble = h; AddChild(h); _bubbleTo = Now + 8; h.Modulate = new(1, 1, 1, 0); h.CreateTween().TweenProperty(h, "modulate:a", 1f, 0.2f);
    }
    /// <summary>Something that cannot wait (somebody calls, a meeting starts): shown also in quiet mode. "" takes it away.</summary>
    public void Tell(string text) { Say(text, true); if (text != "") Play("point", 5); }
    void Badge()
    {
        if (IsInstanceValid(_badge)) _badge!.QueueFree(); _badge = null; int n = (int)(_me.Dbl("tasks_late") + _me.Dbl("tasks_today") + _me.Dbl("tickets_open")) + _fresh; if (n <= 0 || _open) return;
        var l = K.Text(n > 9 ? "9+" : $"{n}", 11, P.OnAccent, 700); l.HorizontalAlignment = HorizontalAlignment.Center; l.VerticalAlignment = VerticalAlignment.Center; var p = K.Panel(K.Box(P.Crit, 10, null, 0, 6, 1), l); p.MouseFilter = MouseFilterEnum.Ignore; p.CustomMinimumSize = new(20, 20); p.SetAnchorsPreset(LayoutPreset.TopRight); p.GrowHorizontal = GrowDirection.Begin; p.OffsetLeft = p.OffsetRight = -34; p.OffsetTop = 48; _badge = p; _box.AddChild(p);
    }

    // ---------- the panel ----------
    public void Open(string q = "", string tab = "")
    {
        if (!Api.SignedIn) return; if (tab != "") _tab = tab; Say("", true); if (_open) { if (_view != null && (q != "" || tab != "")) _view.OpenTab(_tab, q); return; }
        _open = true; Badge(); float w = Math.Min(420, Size.X - 16), h = Math.Min(660, Size.Y - 236); var p = new Control { ClipContents = false, MouseFilter = MouseFilterEnum.Stop }; p.SetAnchorsPreset(LayoutPreset.BottomRight); p.OffsetRight = -8; p.OffsetLeft = -8 - w; p.OffsetBottom = -200; p.OffsetTop = -200 - h;
        var shade = new Panel { MouseFilter = MouseFilterEnum.Ignore }; var ss = K.Box(Colors.Transparent, 24); ss.ShadowColor = new Color(0.04f, 0.047f, 0.12f, Look.Dark ? 0.38f : 0.17f); ss.ShadowSize = 34; ss.ShadowOffset = new(0, 18); shade.AddThemeStyleboxOverride("panel", ss); var glass = new Frost(Tokens.With(P.Card, 0.97f), 24); var edge = new Panel { MouseFilter = MouseFilterEnum.Ignore }; edge.AddThemeStyleboxOverride("panel", K.Box(Colors.Transparent, 24, Tokens.With(P.LineHi, 0.8f)));
        foreach (var c in new Control[] { shade, glass, edge }) { c.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); p.AddChild(c); }
        _view = new KiloPanelView { Go = x => Go?.Invoke(x), PendingRoute = Route, PendingQ = q, StartTab = _tab, OnMood = Mood, OnTab = t => { _tab = t; if (_until <= 0) _bot.SetMood(Rest()); }, OnClose = Close, Tall = h }; var pad = K.Pad(14, 12, 14, 14, _view); pad.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); p.AddChild(pad); _view.Build(); _panel = p; AddChild(p); MoveChild(_box, -1); _s = new(0, 0.32f) { Target = 1 }; Step(0); if (_until <= 0) _bot.SetMood("attentive");
    }
    public void Close() { if (!_open) return; _open = false; _s.Response = 0.2f; _s.Target = 0; if (_until <= 0) _bot.SetMood(Rest()); Badge(); }
    void Step(float v) { if (!IsInstanceValid(_panel)) return; _panel!.PivotOffset = _panel.Size * new Vector2(0.92f, 1); float k = Look.Effects == "light" ? 1 : 0.94f + 0.06f * v; _panel.Scale = new(k, k); _panel.Modulate = new(1, 1, 1, Mathf.Clamp(v, 0, 1)); }
    public override void _UnhandledKeyInput(InputEvent e) { if (_open && e is InputEventKey { Pressed: true, Keycode: Key.Escape }) { Close(); GetViewport().SetInputAsHandled(); } }
    public override void _Input(InputEvent e) { if (e is InputEventMouseMotion or InputEventKey or InputEventScreenDrag) _active = Now; }

    // ---------- clockwork ----------
    public void Visit(string path)
    {
        Route = path; if (_view != null) _view.PendingRoute = path; var p = path.Split('?')[0]; if (Api.SignedIn && _seen.Add(p)) _ = Api.Call("POST", "/api/kilo/visit", new JsonObject { ["route"] = p });
    }
    public override void _Process(double delta)
    {
        if (IsInstanceValid(_panel) && (!_s.Done || !_open)) { var v = _s.Step(delta); Step(v); if (!_open && v < 0.02f) { _panel!.QueueFree(); _panel = null; _view = null; } }
        bool hidden = ShellView.Covered; _bot.Visible = !hidden; if (hidden) return; var m = GetViewport().GetMousePosition(); var r = _box.GetGlobalRect(); _bot.Look2(new((m.X - r.GetCenter().X) / 500, (m.Y - (r.Position.Y + r.Size.Y * 0.35f)) / 400));
        if ((_tick += delta) < 0.4) return; _tick = 0; double now = Now; if (_bubble != null && now > _bubbleTo) { _brief = false; Say("", true); }
        if (Api.SignedIn && now > _poll) { _poll = now + 120; _ = Poll(); }
        if (_until > 0 && now > _until) { _until = 0; _bot.SetMood(Rest()); } if (_until > 0) return; if (now > _tip) { _tip = now + 900 + GD.Randf() * 600; if (_greeted && !Quiet) { Say(Lines[GD.RandRange(0, Lines.Length - 1)]); Play("hover", 2); return; } }
        if (!_open && !_hover && now - _active > 180) { _bot.SetMood("sleepy"); return; } if (_bot.Mood == "sleepy" && now - _active < 2) { Play("attentive", 0.7); return; }
        if (!_open && !_hover && !Quiet && Look.Effects != "light" && now > _skit) { Play(KiloBot.Skits[GD.RandRange(0, KiloBot.Skits.Length - 1)], 5.5); _skit = now + 35 + GD.Randf() * 40; }
    }
    async Task Poll()
    {
        var me = await Api.Get("/kilo/me"); if (me == null || !IsInstanceValid(this)) return; _me = me; var earned = me.List("earned").Select(x => x?.ToString() ?? "").ToList(); var raw = Local.Get("kilo-seen-ach", "");
        if (raw == "") Local.Set("kilo-seen-ach", new JsonArray(earned.Select(x => (JsonNode?)x).ToArray()).ToJsonString()); else { List<string> had; try { had = (JsonNode.Parse(raw) as JsonArray)?.Select(x => x?.ToString() ?? "").ToList() ?? new(); } catch { had = new(); } var nw = earned.Except(had).ToList(); _fresh = nw.Count; if (nw.Count > 0 && _told != string.Join(',', nw)) { _told = string.Join(',', nw); Play("celebrate", 2.8); Say("🏆 New achievement unlocked! Tap me to see it in the Hub.", true); } }
        Badge(); if (!_greeted) { _greeted = true; GetTree().CreateTimer(2.5).Timeout += () => _ = Greet(); }
    }
    async Task Greet()
    {
        if (!IsInstanceValid(this)) return; int h = _me?["hour"] != null ? (int)_me.Dbl("hour") : DateTime.Now.Hour; var day = DateTime.Now.ToString("yyyy-MM-dd"); var first = _me.Txt("first", "there"); string text = $"{Hello(first, h)} {StatusLine(_me)}";
        if (!Quiet && h >= 5 && h < 12 && Local.Get("kilo-brief-day", "") != day && await Api.Get("/kilo/briefing") is { } b && IsInstanceValid(this)) { Local.Set("kilo-brief-day", day); int n = b.List("items").Count(); first = b.Txt("first", first); text = n > 0 ? $"Good morning {first}! {n} {(n == 1 ? "thing needs" : "things need")} you today." : $"Good morning {first}! Nothing urgent today."; _brief = true; }
        if (_open || !IsInstanceValid(this)) return; Say(text); Play("hover", 2.5);
    }
}
