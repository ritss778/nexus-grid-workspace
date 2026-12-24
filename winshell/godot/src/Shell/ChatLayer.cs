// Chat on every page: a card for a new message with a reply field, and somebody calling (web: QuickReply.tsx, IncomingCard).
using System;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Pages;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class ChatLayer : Node
{
    static Palette P => Tokens.P; Pop? _msg, _ring, _call; double _left; bool _hold; public static bool Showing { get; private set; } CallView? _view;
    public override void _Ready() { Chat.Announce += New; Chat.CallChanged += Calls; }
    public override void _ExitTree() { Chat.Announce -= New; Chat.CallChanged -= Calls; Tone.Ring(""); }
    public override void _Process(double d) { if (_msg == null || _hold) return; _left -= d; if (_left <= 0) Dismiss(); }
    void Dismiss() { _msg?.Close(); _msg = null; Showing = false; }

    void New(ChatRoom r, ChatEv e)
    {
        if (Chat.Dnd || Mute.Quiet) return; if (Chat.Sound) Tone.Play("message"); if (ChatPage.I != null && Chat.Looking()) return; Dismiss(); _hold = false; _left = 8; Showing = true;
        var row = K.H(10); var av = Avatar.Make(e.Name, e.Sender, "c", 36, true); av.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin; row.AddChild(av); var v = K.V(2); v.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; var h = K.H(4); h.AddChild(K.Text(e.Name, 13.5f, P.Text, 650)); if (r.Dm == "") h.AddChild(K.Text("· " + r.Name, 12, P.Muted).Ellipsis()); v.AddChild(h);
        var t = U.Wrap(Chat.Brief(e), 13.5f, P.Text2); t.MaxLinesVisible = 2; t.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis; v.AddChild(t); var f = Form.Box(new Field1("Reply…", 13.5f) { MaxLength = 20000 }); f.CustomMinimumSize = new(0, 34); var fr = K.H(4); fr.AddChild(f.Grow()); bool busy = false;
        async void Send() { var b = f.Text.Trim(); if (b == "" || busy) return; busy = true; var (_, err, _) = await Api.Call("POST", r.Path + "/send", new JsonObject { ["body"] = b }); busy = false; if (err != "") { Overlay.I.Toast(err, true); return; } Overlay.I.Toast("Sent to " + r.Name); Dismiss(); }
        f.TextSubmitted += _ => Send(); f.FocusEntered += () => _hold = true; f.GuiInput += ev => { if (ev is InputEventKey { Pressed: true, Keycode: Key.Escape }) Dismiss(); }; fr.AddChild(ChatBits.Ib("send", "Send", Send, 15)); v.AddChild(K.Pad(0, 6, 0, 0, fr)); row.AddChild(v);
        var a = K.V(2); a.AddChild(ChatBits.Ib("x", "Dismiss", Dismiss, 15, 28)); a.AddChild(ChatBits.Ib("external-link", "Open the chat", () => { Dismiss(); ShellView.I?.Navigate("/chat?room=" + Uri.EscapeDataString(r.Id)); }, 15, 28)); row.AddChild(a);
        var box = K.Box(P.Card, 16, P.Line, 1, 12, 12); var c = K.Panel(box, row); c.MouseFilter = Control.MouseFilterEnum.Stop; c.MouseEntered += () => _hold = true; c.CustomMinimumSize = new(360, 0); _msg = new Pop(c, new(360, Mathf.Ceil(c.GetCombinedMinimumSize().Y)), true);
        var pop = _msg; Callable.From(() => { if (pop.Open && GodotObject.IsInstanceValid(c)) pop.Place(new(360, Mathf.Ceil(c.GetCombinedMinimumSize().Y))); }).CallDeferred();
    }

    void Calls()
    {
        if (Chat.Incoming is { } i && Chat.Active == null)
        {
            if (_ring != null) return; Dismiss(); Showing = true; var g = i.Title != i.Name ? i.Title : "";
            NoticeLayer.I?.Announce(i.Media == "screen" ? $"{i.Name} wants to share a screen with you" : g != "" ? $"{i.Name} is starting a {(i.Media == "video" ? "video " : "")}meeting in {g}" : $"{i.Name} is {(i.Media == "video" ? "video " : "")}calling you", "chat", !Chat.Dnd);
            if (!Chat.Dnd) Tone.Ring("ring"); var w = Tokens.Hex("#eef1f5"); var row = K.H(12); row.AddChild(Avatar.Make(i.Name, i.From, "c", 52, true)); var t = K.V(1); t.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; t.AddChild(K.Text(i.Name, 15, w, 650).Ellipsis()); t.AddChild(K.Text((i.Media == "video" ? "Video call" : i.Media == "screen" ? "Wants to share a screen" : "Voice call") + (i.Title != i.Name ? " · " + i.Title : ""), 12.5f, Tokens.With(w, 0.75f)).Ellipsis()); row.AddChild(t);
            row.AddChild(CallView.Round("phone-off", "Decline", "#e5484d", () => _ = Chat.Decline())); row.AddChild(CallView.Round(i.Media == "video" ? "video" : "phone", "Answer", "#2fb36c", async () => { var e = await Chat.Accept(); if (e != "") Overlay.I.Toast(e, true); })); var c = K.Panel(K.Box(Tokens.Hex("#0d1117"), 16, new Color(1, 1, 1, 0.08f), 1, 16, 14), row); c.MouseFilter = Control.MouseFilterEnum.Stop; _ring = new Pop(c, new(370, 82), true);
        }
        else if (_ring != null) { NoticeLayer.I?.Quiet("chat"); _ring.Close(); _ring = null; Showing = false; Tone.Ring(""); }
        if (Chat.Active is { } a) { if (_call == null) { Tone.Ring(""); Native.Voice.Quiet(); _view = new CallView(a); _call = new Pop(_view, Vector2.Zero, false); _view.Pop = _call; _call.Place(default, true); } }
        else if (_call != null) { _view?.End(); _call.Close(); _call = null; _view = null; }
    }
}
