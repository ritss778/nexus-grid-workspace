// The controls of this PC: Wi-Fi, Bluetooth, sound, printers and power. Each is one panel, used both inside quick settings and
// on its "This PC" page. IT policy (Agent.Hw) decides what a person may change; the agent checks it again.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

/// <summary>Redraws itself when the PC's state changes, but not while something in it is being typed.</summary>
public abstract partial class PcPanel : VBoxContainer
{
    protected static Palette P => Tokens.P; protected static bool User(string part) => PipeProto.Str(Agent.Hw, part, "user") == "user";
    string _key = "?"; protected bool Hold;
    protected PcPanel() { AddThemeConstantOverride("separation", 6); SizeFlagsHorizontal = SizeFlags.ExpandFill; }
    public override void _EnterTree() => Sys.Changed += On;
    public override void _ExitTree() => Sys.Changed -= On;
    public override void _Ready() { Again(); _ = Sys.Refresh(true); }
    void On() => Callable.From(() => { if (IsInstanceValid(this) && !Hold && State() != _key) Again(); }).CallDeferred();
    protected void Again() { if (!IsInstanceValid(this)) return; _key = State(); foreach (var c in GetChildren()) { RemoveChild(c); c.QueueFree(); } Fill(); }
    protected abstract string State();
    protected abstract void Fill();

    protected void Note(string text, string icon = "lucide:info") { if (text == "") return; var r = K.H(8); r.AddChild(Icons.Rect(icon, 14, P.Muted).Center()); var t = K.Text(text, 12.5f, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; r.AddChild(t.Grow()); AddChild(K.Pad(6, 4, 6, 4, r)); }
    protected void Error(string text) { if (text == "") return; var t = K.Text(text, 12.5f, P.Crit, 500); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; AddChild(K.Pad(10, 0, 10, 4, t)); }
    protected void Head(string text, Control? right = null) { var r = K.H(8); r.AddChild(K.Text(text, 12, P.Muted, 600).Grow()); if (right != null) r.AddChild(right); AddChild(K.Pad(6, 6, 6, 0, r)); }
    protected static Hit Line(string icon, string title, string sub, Control? right, Action? click, bool on = false)
    {
        var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : Colors.Transparent, 10), Hover = K.Box(on ? Tokens.With(P.Accent, 0.22f) : P.CardSoft, 10), Click = click }; if (click == null) { h.Hover = h.Normal; h.MouseDefaultCursorShape = CursorShape.Arrow; }
        var r = K.H(12); r.AddChild(Icons.Rect(icon, 18, on ? P.AccentInk : P.Muted).Center());
        var v = K.V(1); v.SizeFlagsVertical = SizeFlags.ShrinkCenter; v.AddChild(K.Text(title, 13.5f, P.Text, 600).Ellipsis()); if (sub != "") v.AddChild(K.Text(sub, 12, P.Muted).Ellipsis()); r.AddChild(v.Grow()); if (right != null) r.AddChild(right);
        h.AddChild(K.Pad(10, 7, 10, 7, r)); h.CustomMinimumSize = new Vector2(0, 44); return h;
    }
    protected void Add(string label, Action run) { var b = Parts.Btn(label, "lucide:plus", run); b.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; AddChild(K.Pad(6, 8, 6, 2, b)); }
    protected static Control Buttons(params Control[] b) { var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.End; foreach (var x in b) r.AddChild(x); return K.Pad(10, 2, 10, 8, r); }
    /// <summary>A slider with its icon (a button when it can mute) and the figure at the end.</summary>
    public static Control SlideRow(string icon, string name, int value, int max, Action<int>? set, Action? tapIcon, Action? more = null)
    {
        var r = K.H(10); var fig = K.Text(value < 0 ? "–" : value.ToString(), 12.5f, P.Muted, 600); fig.HorizontalAlignment = HorizontalAlignment.Right; fig.CustomMinimumSize = new Vector2(26, 0);
        var ic = new Hit { Normal = K.Box(Colors.Transparent, 9), Hover = tapIcon == null ? K.Box(Colors.Transparent, 9) : K.Box(P.CardSoft, 9), Tip = name, Click = tapIcon }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect(icon, 18, P.Text2)); ic.AddChild(cc); r.AddChild(ic.Fixed(34, 34).Center());
        var s = new GSlider(0, max, Math.Max(0, value), v => { fig.Text = ((int)v).ToString(); set?.Invoke((int)v); }) { SizeFlagsVertical = SizeFlags.ShrinkCenter, TooltipText = name }; if (set == null) { s.MouseFilter = MouseFilterEnum.Ignore; s.Modulate = new Color(1, 1, 1, 0.4f); } r.AddChild(s.Grow()); r.AddChild(fig.Center());
        if (more != null) r.AddChild(Sidebar.IconButton("lucide:chevron-right", 16, "More", more).Fixed(28, 34).Center());
        return r;
    }
}

public partial class WifiPanel : PcPanel
{
    string _open = "", _busy = "", _err = ""; double _t; bool _show;
    protected override string State() => $"{WinRadio.Wifi}|{Sys.WifiNote}|{User("wifi")}|{string.Join(";", Sys.Nets.Select(n => $"{n.Ssid}{n.Connected}{n.Known}{n.Icon}"))}|{Sys.Link?.Ip}";
    public override void _Ready() { base._Ready(); _ = Task.Run(WinNet.Scan); }
    public override void _Process(double d) { _t += d; if (_t < 12) return; _t = 0; if (_busy == "") { _ = Task.Run(WinNet.Scan); _ = Sys.Refresh(); } }
    protected override void Fill()
    {
        bool may = User("wifi"), on = WinRadio.Wifi == true;
        if (!Sys.HasWifi) { Note("This PC has no Wi-Fi.", "lucide:wifi-off"); Cable(); return; }
        AddChild(Line(on ? "lucide:wifi" : "lucide:wifi-off", "Wi-Fi", may ? on ? "On" : "Off" : "Set by IT", new Toggle(on, v => _ = Switch(v)) { MouseFilter = may ? MouseFilterEnum.Stop : MouseFilterEnum.Ignore, Modulate = new Color(1, 1, 1, may ? 1 : 0.45f) }, null));
        if (!on) { Cable(); return; }
        Note(Sys.WifiNote);
        foreach (var n in Sys.Nets)
        {
            bool busy = _busy == n.Ssid; var sub = busy ? "Connecting…" : n.Connected ? "Connected" : n.Known ? "Saved" : n.Security;
            AddChild(Line(n.Icon, n.Ssid, sub, n.Secured ? Icons.Rect("lucide:lock", 13, P.Muted).Center() : null, () => { _open = _open == n.Ssid ? "" : n.Ssid; _err = ""; Again(); }, n.Connected));
            if (_open == n.Ssid && !busy) Detail(n, may);
        }
        if (Sys.Nets.Count == 0 && Sys.WifiNote == "") Note("Looking for networks…", "lucide:search"); Cable();
    }
    void Cable() { foreach (var l in Sys.Links.Where(l => l.Kind != "Wi-Fi" && l.Up)) AddChild(Line(l.Kind == "VPN" ? "lucide:shield-check" : "lucide:ethernet-port", l.Name, $"{l.Kind} · {l.Ip}" + (l.Speed > 0 && l.Kind == "Cable" ? $" · {l.Speed / 1_000_000} Mbit/s" : ""), null, null, l.Gateway != "")); }
    void Detail(WifiNet n, bool may)
    {
        Error(_err); if (!may && !n.Known) { Note("Wi-Fi networks are set by IT on this PC."); return; }
        if (n.Connected) { AddChild(Buttons(may ? Parts.Btn("Forget", null, () => Forget(n)) : K.Spacer(), Parts.Btn("Disconnect", null, () => { WinNet.Disconnect(); _open = ""; _ = Sys.Refresh(); }))); return; }
        if (n.Known) { AddChild(Buttons(may ? Parts.Btn("Forget", null, () => Forget(n)) : K.Spacer(), Parts.Btn("Connect", null, () => _ = Join(n, null), true))); return; }
        if (n.Company) { Note("This network signs in with a company account. Ask IT to set it up."); return; }
        if (!n.Secured) { Note("Open network: others nearby may see what you send.", "lucide:triangle-alert"); AddChild(Buttons(Parts.Btn("Connect", null, () => _ = Join(n, null), true))); return; }
        var f = new Field1("Wi-Fi password", 14, "", !_show).Boxed(); f.FocusEntered += () => Hold = true; f.FocusExited += () => Hold = false; f.TextSubmitted += pw => { _ = Join(n, pw); };
        var r = K.H(6); r.AddChild(f.Grow()); r.AddChild(Parts.IconBtn("lucide:eye", "Show or hide the password", () => { _show = !_show; f.Secret = !_show; })); AddChild(K.Pad(10, 0, 10, 2, r)); AddChild(Buttons(Parts.Btn("Cancel", null, () => { _open = ""; Hold = false; Again(); }), Parts.Btn("Connect", null, () => _ = Join(n, f.Text), true))); Callable.From(() => { if (IsInstanceValid(f)) f.GrabFocus(); }).CallDeferred();
    }
    async Task Switch(bool on) { if (!await WinRadio.Set(false, on)) Overlay.I.Toast("Windows did not switch the Wi-Fi", true); await Sys.Refresh(); Again(); }
    async Task Join(WifiNet n, string? pw) { Hold = false; _busy = n.Ssid; _err = ""; Again(); var e = await WinNet.Connect(n, pw); _busy = ""; _err = e == "password" ? "This network needs a password." : e; if (e == "") { _open = ""; Overlay.I.Toast($"Connected to {n.Ssid}"); } await Sys.Refresh(); if (IsInstanceValid(this)) Again(); }
    void Forget(WifiNet n) => Overlay.I.Confirm($"Forget {n.Ssid}?", "This PC won't connect to it by itself any more. You will need the password to join again.", "Forget", () => { if (!WinNet.Forget(n)) Overlay.I.Toast("Windows did not remove this network. It may be set by IT.", true); _open = ""; _ = Sys.Refresh(); });
}

public partial class BluetoothPanel : PcPanel
{
    List<BtDevice> _all = new(); IDisposable? _watch; bool _search; string _busy = "", _err = "", _open = "";
    protected override string State() => $"{WinRadio.Bluetooth}|{User("bluetooth")}|{_search}|{_busy}|{string.Join(";", _all.Select(d => d.Id + d.Paired + d.Connected))}";
    public override void _Ready() { base._Ready(); Watch(false); }
    public override void _ExitTree() { base._ExitTree(); _watch?.Dispose(); }
    void Watch(bool search) { _watch?.Dispose(); _search = search; _watch = WinRadio.Watch(search, l => Callable.From(() => { if (!IsInstanceValid(this)) return; _all = l; Again(); }).CallDeferred()); }
    static string Icon(BtDevice d) { var s = (d.Kind + " " + d.Name).ToLowerInvariant(); return s.Contains("mouse") ? "lucide:mouse" : s.Contains("keyboard") ? "lucide:keyboard" : s.Contains("audio") || s.Contains("head") || s.Contains("speaker") || s.Contains("buds") ? "lucide:headphones" : s.Contains("phone") || s.Contains("tab") ? "lucide:smartphone" : "lucide:bluetooth"; }
    protected override void Fill()
    {
        bool may = User("bluetooth"), on = WinRadio.Bluetooth == true; if (WinRadio.Bluetooth == null) { Note("This PC has no Bluetooth.", "lucide:bluetooth-off"); return; }
        AddChild(Line(on ? "lucide:bluetooth" : "lucide:bluetooth-off", "Bluetooth", may ? on ? "On" : "Off" : "Set by IT", new Toggle(on, v => _ = Switch(v)) { MouseFilter = may ? MouseFilterEnum.Stop : MouseFilterEnum.Ignore, Modulate = new Color(1, 1, 1, may ? 1 : 0.45f) }, null)); if (!on) return;
        var mine = _all.Where(d => d.Paired).ToList(); Head("Your devices"); if (mine.Count == 0) Note("Nothing is paired yet.", "lucide:bluetooth");
        foreach (var d in mine) { AddChild(Line(Icon(d), d.Name, d.Connected ? "Connected" : "Paired", null, () => { _open = _open == d.Id ? "" : d.Id; Again(); }, d.Connected)); if (_open == d.Id && may) AddChild(Buttons(Parts.Btn("Remove", null, () => Overlay.I.Confirm($"Remove {d.Name}?", "You can pair it again later.", "Remove", () => _ = Drop(d))))); }
        if (!may) { Note("New Bluetooth devices are set by IT on this PC."); return; }
        if (!_search) { Add("Add a device", () => { _err = ""; Watch(true); Again(); }); return; }
        Head("In range", Parts.Btn("Stop", null, () => { Watch(false); Again(); })); Error(_err); var near = _all.Where(d => !d.Paired).ToList(); if (near.Count == 0) Note("Put the device in pairing mode. It appears here within a few seconds.", "lucide:search");
        foreach (var d in near) AddChild(Line(Icon(d), d.Name, _busy == d.Id ? "Pairing…" : "Ready to pair", null, _busy != "" ? null : () => _ = Pair(d)));
    }
    async Task Switch(bool on) { if (!await WinRadio.Set(true, on)) Overlay.I.Toast("Windows did not switch Bluetooth", true); await Sys.Refresh(); if (!IsInstanceValid(this)) return; if (on) Watch(false); Again(); }
    async Task Drop(BtDevice d) { if (!await WinRadio.Unpair(d.Id)) Overlay.I.Toast($"{d.Name} could not be removed", true); }
    async Task Pair(BtDevice d) { _busy = d.Id; _err = ""; Again(); _err = await WinRadio.Pair(d.Id, Ask); _busy = ""; if (_err == "") Overlay.I.Toast($"{d.Name} is paired"); if (IsInstanceValid(this)) Again(); }
    /// <summary>Windows asks for the code on its own thread; the question is shown on the desktop.</summary>
    static Task<string?> Ask(string pin, bool type)
    {
        var t = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        Callable.From(() =>
        {
            Overlay.Layer? l = null; var v = K.V(12); v.AddChild(K.Text(type ? "Type the code of the device" : "Does the device show this code?", 17, P.Text, 700)); Field1? f = null;
            if (type) { f = new Field1("Code, often 0000 or 1234").Boxed(); f.TextSubmitted += _ => { t.TrySetResult(f.Text); l?.Close(); }; v.AddChild(f); } else { var c = K.Text(pin, 30, P.Text, 700); c.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(c); }
            var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.End; r.AddChild(Parts.Btn("Cancel", null, () => l?.Close())); r.AddChild(Parts.Btn("Pair", null, () => { t.TrySetResult(type ? f!.Text : "yes"); l?.Close(); }, true)); v.AddChild(K.Pad(0, 6, 0, 0, r));
            l = Overlay.I.Show("pair", K.Panel(Overlay.SheetBox(14, 20), v), new Rect2((Overlay.I.Size - new Vector2(380, 190)) / 2, new Vector2(380, 0)), Overlay.I.Size / 2, true, () => t.TrySetResult(null)); f?.GrabFocus();
        }).CallDeferred(); return t.Task;
    }
}

public partial class SoundPanel : PcPanel
{
    List<AudioDevice> _out = Sys.Speakers(), _in = Sys.Speakers(true); int _mic = Env.Preview ? 70 : WinAudio.MicLevel; bool _micOff = !Env.Preview && WinAudio.MicMute; double _t;
    protected override string State() => $"{(int)Sys.Volume}|{Sys.Muted}|{string.Join(";", _out.Concat(_in).Select(d => d.Id + d.Default))}|{_micOff}";
    public override void _Process(double d) { _t += d; if (_t < 3 || Input.IsMouseButtonPressed(MouseButton.Left)) return; _t = 0; _out = Sys.Speakers(); _in = Sys.Speakers(true); _ = Sys.Refresh(); }
    protected override void Fill()
    {
        bool locked = PipeProto.Bool(Agent.Hw, "mute_lock"); int max = PipeProto.Int(Agent.Hw, "max_volume", 100);
        if (Sys.Volume < 0) Note("This PC has no speakers.", "lucide:volume-x"); else AddChild(K.Pad(4, 0, 8, 0, SlideRow(Sys.VolumeIcon, "Volume", Sys.Muted ? 0 : Sys.Volume, 100, locked ? null : Sys.SetVolume, locked ? null : () => { Sys.SetMuted(!Sys.Muted); Again(); })));
        if (locked) Note("Sound is muted by IT."); else if (max < 100) Note($"Volume is limited to {max}% by IT.");
        if (_out.Count > 0) Head("Play sound on"); foreach (var d in _out) AddChild(Line(d.Name.Contains("ead") ? "lucide:headphones" : "lucide:speaker", d.Name, "", d.Default ? Icons.Rect("lucide:check", 16, P.AccentInk).Center() : null, d.Default ? null : () => Use(d), d.Default));
        Head("Microphone"); if (_in.Count == 0) { Note("No microphone is connected.", "lucide:mic-off"); return; }
        AddChild(K.Pad(4, 0, 8, 0, SlideRow(_micOff ? "lucide:mic-off" : "lucide:mic", "Microphone level", _micOff ? 0 : _mic, 100, v => { _mic = v; _micOff = false; if (!Env.Preview) WinAudio.MicLevel = v; }, () => { _micOff = !_micOff; if (!Env.Preview) WinAudio.MicMute = _micOff; Again(); })));
        foreach (var d in _in) AddChild(Line("lucide:mic", d.Name, "", d.Default ? Icons.Rect("lucide:check", 16, P.AccentInk).Center() : null, d.Default ? null : () => Use(d), d.Default));
    }
    void Use(AudioDevice d) { if (!Env.Preview && !WinAudio.Use(d.Id)) Overlay.I.Toast("Windows did not change the device", true); _out = Sys.Speakers(); _in = Sys.Speakers(true); Again(); }
}

public partial class PrinterPanel : PcPanel
{
    List<PrinterInfo>? _all; string _open = ""; double _t = 9;
    protected override string State() => _all == null ? "-" : string.Join(";", _all.Select(p => p.Name + p.Default + p.State)) + _open;
    public override void _Process(double d) { _t += d; if (_t < 6) return; _t = 0; _ = Load(); }
    async Task Load() { var l = await Task.Run(Sys.Printers); if (!IsInstanceValid(this)) return; var was = State(); _all = l; if (was != State()) Again(); }
    protected override void Fill()
    {
        if (_all == null) { Note("Looking for printers…", "lucide:printer"); return; } if (_all.Count == 0) Note("No printer is set up on this PC.", "lucide:printer");
        foreach (var p in _all)
        {
            var sub = p.State + (p.Location != "" ? " · " + p.Location : ""); AddChild(Line("lucide:printer", p.Name, sub, p.Default ? Parts.Badge("Default", "ok") : p.Bad ? Parts.Badge(p.State, "warn") : null, () => { _open = _open == p.Name ? "" : p.Name; Again(); }, p.Default));
            if (_open != p.Name) continue; var b = new List<Control>(); if (!p.Default) b.Add(Parts.Btn("Make default", null, () => { if (!Env.Preview && !WinPrint.Use(p.Name)) Overlay.I.Toast("Windows did not change the default printer", true); _t = 9; }));
            b.Add(Parts.Btn("Test page", null, () => { WinPrint.TestPage(p.Name); Overlay.I.Toast("Test page sent to " + p.Name); })); b.Add(Parts.Btn("Open queue", null, () => WinPrint.Queue(p.Name))); AddChild(Buttons(b.ToArray()));
        }
        Add("Add a printer", WinPrint.Add);
    }
}

public static class PowerMenu
{
    static readonly (string id, string icon, string label, string ask, Action run)[] All =
    {
        ("lock", "lucide:lock", "Lock", "", Power.Lock), ("sleep", "lucide:moon-star", "Sleep", "", Power.Sleep),
        ("signout", "lucide:log-out", "Sign out", "Close all programs and sign out of this PC? Save your work first.", Power.SignOut),
        ("restart", "lucide:rotate-ccw", "Restart", "Close all programs and restart this PC? Save your work first.", Power.Restart),
        ("shutdown", "lucide:power", "Shut down", "Close all programs and switch this PC off? Save your work first.", Power.ShutDown),
    };
    public static IEnumerable<(string icon, string label, Action run)> Items => All.Where(a => Agent.Power.Contains(a.id)).Select(a => (a.icon, a.label, a.ask == "" ? a.run : (Action)(() => Overlay.I.Confirm(a.label, a.ask, a.label, a.run))));
    public static Control Row() { var r = K.H(8); foreach (var (icon, label, run) in Items) { var b = Parts.IconBtn(icon, label, run, 40); b.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; r.AddChild(b); } return r; }
}
