// Notifications on the desktop, on top of every program: notices, alerts and meetings as cards, as soon as the server has them
// (backend/app/notifyhub.py, long poll). Chat messages and calls have their own cards (ChatLayer, PhoneLayer); here KILO only says who calls.
using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class NoticeLayer : Node
{
    static Palette P => Tokens.P; public static NoticeLayer? I; public static Action? Fresh; readonly Queue<JsonNode> _wait = new(); Pop? _pop; double _left, _again, _duck; bool _hold; string _tag = "", _call = "", _words = ""; bool _loud;
    public override void _Ready() { I = this; _ = Listen(); }
    public override void _ExitTree() { if (I == this) I = null; Native.Say.Stop(); }

    async Task Listen()
    {
        double since = -1;
        while (IsInstanceValid(this) && I == this)
        {
            if (!Api.SignedIn) { since = -1; await Task.Delay(3000); continue; }
            var r = await Api.Get($"/notify/wait?since={since:0}"); if (!IsInstanceValid(this)) return;
            if (r == null) { await Task.Delay(8000); continue; }
            since = r.Dbl("next"); foreach (var e in r.List("events")) if (e != null) Got(e); if (r.List("events").Count == 0) await Task.Delay(300);
        }
    }

    void Got(JsonNode e)
    {
        switch (e.Txt("kind"))
        {
            case "message": return;                                                      // ChatLayer shows it
            case "call": if (e.IsOn("test")) { Close(); Card(e); _left = 12; Announce(e.Txt("say"), e.Txt("call_id"), true); } return;
            case "call_end": if (e.Txt("call_id") == _call) { if (e.Txt("call_id").StartsWith("test")) Close(); Quiet(_call); } return;
        }
        Fresh?.Invoke(); bool critical = e.Txt("sev") == "critical";
        if (Mute.Quiet && !(critical && Mute.Critical) || e.Txt("kind") == "alert" && Mute.Hidden(e)) return;
        _wait.Enqueue(e); while (_wait.Count > 4) _wait.Dequeue(); if (e.Txt("say") is { Length: > 0 } s && !Mute.Quiet) { KiloCorner.I?.Tell(s); _ = Native.Say.Out(s); }
    }

    /// <summary>KILO says who is calling, now and every nine seconds, until <see cref="Quiet"/>.</summary>
    public void Announce(string text, string id, bool loud) { if (_call == id) return; _call = id; _words = text; _loud = loud && !Mute.Quiet; _again = 0.9; KiloCorner.I?.Tell(text); }
    public void Quiet(string id) { if (_call != id || id == "") return; _call = _words = ""; Native.Say.Stop(); KiloCorner.I?.Tell(""); }

    public override void _Process(double d)
    {
        if (_words != "" && (_again -= d) <= 0) { _again = 9; if (_loud) { _ = Native.Say.Out(_words); if (Native.Say.On) { Tone.Duck(true); _duck = 3.2; } } }
        if (_duck > 0 && (_duck -= d) <= 0) Tone.Duck(false);
        if (_pop != null) { if (!_hold && (_left -= d) <= 0) Close(); return; }
        if (_wait.Count > 0 && !ChatLayer.Showing && _call == "") Card(_wait.Dequeue());
    }
    void Close() { _pop?.Close(); _pop = null; }

    void Card(JsonNode e)
    {
        bool alert = e.Txt("kind") == "alert", critical = e.Txt("sev") == "critical", meeting = e.Txt("sub") == "meeting.soon"; _hold = false; _left = critical || meeting ? 25 : 9; if (critical ? Tone.Chime : Chat.Sound && !Mute.Quiet) Tone.Play(critical ? "alert" : "message");
        var tone = critical ? P.Crit : alert ? P.Warn : P.Accent; var row = K.H(10); var ic = K.Panel(K.Box(P.Card.Lerp(tone, 0.18f), 18), Icons.Rect("lucide:" + (alert ? "triangle-alert" : meeting ? "calendar" : e.Txt("kind") == "call" ? "phone" : "bell"), 18, tone).Center()).Fixed(36, 36); ic.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; row.AddChild(ic);
        var v = K.V(2); v.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; v.AddChild(K.Text(alert ? critical ? "Critical alert" : "Alert" : meeting ? "Meeting" : e.Txt("kind") == "call" ? "Call" : "Notice", 11.5f, tone, 700)); var t = U.Wrap(e.Txt("title"), 14, P.Text); t.MaxLinesVisible = 2; t.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; v.AddChild(t);
        if (e.Txt("body") is { Length: > 0 } b) { var x = U.Wrap(b, 13, P.Text2); x.MaxLinesVisible = 3; x.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; v.AddChild(x); }
        var link = e.Txt("link"); if (link.StartsWith('/') && !link.StartsWith("//")) v.AddChild(K.Pad(0, 6, 0, 0, U.RowOf(U.Small("Open", () => { Close(); ShellView.I?.Navigate(link); }, "", "primary")))); row.AddChild(v);
        var a = K.V(2); a.AddChild(Pages.ChatBits.Ib("x", "Dismiss", Close, 15, 28)); row.AddChild(a);
        var c = K.Panel(K.Box(P.Card, 16, critical ? P.Crit : P.Line, 1, 12, 12), row); c.MouseFilter = Control.MouseFilterEnum.Stop; c.MouseEntered += () => _hold = true; c.MouseExited += () => _hold = false; c.CustomMinimumSize = new(360, 0);
        var pop = _pop = new Pop(c, new(360, Mathf.Ceil(c.GetCombinedMinimumSize().Y)), true);
        Callable.From(() => { if (pop.Open && IsInstanceValid(c)) pop.Place(new(360, Mathf.Ceil(c.GetCombinedMinimumSize().Y))); }).CallDeferred();
    }
}
