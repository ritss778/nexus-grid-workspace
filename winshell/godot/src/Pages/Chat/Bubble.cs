// The drawn parts of one chat message: bubble, poll, voice note, file and the time in the corner (web: .im-bub and Polls.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

/// <summary>Text with the time beside its last line when there is room, else under it.</summary>
public partial class TailBox : Container
{
    readonly Control _a, _b; readonly float _w, _tail, _max;
    public TailBox(Control text, Control time, float width, float tail, float max) { _a = text; _b = time; _w = width; _tail = tail; _max = max; MouseFilter = MouseFilterEnum.Ignore; AddChild(text); AddChild(time); }
    bool Beside(out float w) { var m = _b.GetCombinedMinimumSize().X; w = Math.Max(_w, m); if (_tail <= 0 || _tail + 10 + m > _max) return false; w = Math.Max(_w, _tail + 10 + m); return true; }
    public override Vector2 _GetMinimumSize() { bool s = Beside(out var w); return new(w, _a.GetCombinedMinimumSize().Y + (s ? 0 : _b.GetCombinedMinimumSize().Y)); }
    public override void _Notification(int what)
    {
        if (what != NotificationSortChildren) return; var m = _b.GetCombinedMinimumSize(); FitChildInRect(_a, new Rect2(0, 0, Size.X, _a.GetCombinedMinimumSize().Y)); FitChildInRect(_b, new Rect2(Size.X - m.X, Size.Y - m.Y + 2, m.X, m.Y));
    }
}

public sealed class PollTally
{
    public Dictionary<int, int> Counts = new(); public List<int> Mine = new(); public int Voters; public Dictionary<int, string> Who = new();
    public static PollTally From(JsonNode? n)
    {
        var t = new PollTally { Voters = n.Num("voters"), Mine = n.List("mine").Select(x => int.TryParse(x?.ToString(), out var i) ? i : -1).ToList() };
        if (n?["counts"] is JsonObject c) foreach (var (k, v) in c) t.Counts[int.Parse(k)] = int.TryParse(v?.ToString(), out var i) ? i : 0; if (n?["who"] is JsonObject w) foreach (var (k, v) in w) t.Who[int.Parse(k)] = string.Join(", ", (v as JsonArray)?.Select(x => x?.ToString()) ?? Array.Empty<string>()); return t;
    }
    public string Sig => $"{Voters}:{string.Join(",", Counts.Select(c => $"{c.Key}={c.Value}"))}:{string.Join(",", Mine)}";
}

/// <summary>One answer of a poll: the share fills the row behind the words.</summary>
public partial class PollRow : Hit
{
    static Palette P => Tokens.P; readonly float _to; float _k;
    public PollRow(string text, int n, int pct, bool on, bool multi, string who, Action click)
    {
        _to = pct / 100f; _k = _to; ClipContents = true; Tip = who; Click = click; Normal = K.Box(P.CardSoft, 10, on ? P.Accent : P.Line, 1, 10, 6); Hover = K.Box(P.CardSoft.Lerp(P.Text, 0.04f), 10, on ? P.Accent : P.LineHi, 1, 10, 6); CustomMinimumSize = new(0, 38);
        var r = K.H(8); if (on) r.AddChild(Icons.Rect("lucide:circle-check", 15, P.Accent)); else { var b = new Panel { MouseFilter = MouseFilterEnum.Ignore }.Fixed(15, 15).Center(); b.AddThemeStyleboxOverride("panel", K.Box(Colors.Transparent, multi ? 4 : 7.5f, P.Muted, 2)); r.AddChild(b); }
        r.AddChild(K.Text(text, 13.5f, P.Text).Ellipsis()); if (n > 0) r.AddChild(K.Text($"{pct}% · {n}", 12, P.Muted)); AddChild(r);
    }
    public override void _Draw() { if (_k > 0) DrawStyleBox(K.Box(Tokens.With(P.Accent, 0.16f), 9), new Rect2(1, 1, (Size.X - 2) * _k, Size.Y - 2)); base._Draw(); }
}

/// <summary>A voice note: play/pause, a bar that follows and can be clicked, and the time.</summary>
public partial class VoiceBar : Control
{
    readonly string _url; readonly Color _fg; readonly bool _mine; Hit _btn = null!; Label _time = null!; string _state = "-"; bool _busy; double _t; static Palette P => Tokens.P;
    public VoiceBar(string url, bool mine) { _url = url; _mine = mine; _fg = mine ? P.OnAccent : P.Text; CustomMinimumSize = new(250, 36); }
    public override void _Ready()
    {
        _btn = new Hit { Normal = K.Box(Tokens.With(_fg, 0.14f), 17), Hover = K.Box(Tokens.With(_fg, 0.24f), 17), Tip = "Play", Click = Play }; AddChild(_btn.At(0, 1, 34, 34)); _time = K.Text("0:00", 11, Tokens.With(_fg, 0.8f)); AddChild(_time.At(214, 10, 40, 16)); Tick();
        MouseFilter = MouseFilterEnum.Stop; GuiInput += e => { if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left } b && b.Position.X is > 44 and < 206 && Native.Voice.Playing == _url) { Native.Voice.Seek(Native.Voice.Now.len * (b.Position.X - 44) / 162); AcceptEvent(); } };
    }
    async void Play() { if (_busy) return; _busy = true; var e = await Native.Voice.Toggle(_url); _busy = false; if (e != "") Overlay.I.Toast(e, true); }
    void Tick()
    {
        bool me = Native.Voice.Playing == _url; var n = me ? Native.Voice.Now : default; var s = _busy ? "loader-circle" : me && n.on ? "pause" : "play"; if (s != _state) { _state = s; foreach (var c in _btn.GetChildren()) c.QueueFree(); var m = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; m.AddChild(Icons.Rect("lucide:" + s, 16, _fg)); _btn.AddChild(m); }
        var t = me && n.len > 0 ? $"{(int)n.at / 60}:{(int)n.at % 60:00}" : "0:00"; if (_time.Text != t) _time.Text = t; if (me && n.len > 0 && n.at >= n.len - 0.05 && !n.on) Native.Voice.Quiet(); QueueRedraw();
    }
    public override void _Process(double d) { _t += d; if (_t < 0.1 || !IsVisibleInTree()) return; _t = 0; if (_busy || Native.Voice.Playing == _url || _state != "play") Tick(); }
    public override void _Draw()
    {
        var n = Native.Voice.Playing == _url ? Native.Voice.Now : default; float k = n.len > 0 ? (float)(n.at / n.len) : 0; var rnd = (uint)_url.GetHashCode();
        for (int i = 0; i < 40; i++) { rnd = rnd * 1103515245 + 12345; float h = 5 + (rnd >> 16) % 17; float x = 46 + i * 4; DrawStyleBox(K.Box(Tokens.With(_mine ? P.OnAccent : P.Accent, i / 40f < k ? 1 : 0.38f), 1), new Rect2(x, 18 - h / 2, 2.4f, h)); }
    }
}
