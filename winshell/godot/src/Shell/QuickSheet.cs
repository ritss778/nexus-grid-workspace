// Quick settings, opened from the tray in the top bar: switches, brightness and sound, what is playing, and power. A tile's
// arrow opens its panel inside the same sheet, so nothing jumps away from the button that opened it.
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class QuickSheet : PanelContainer
{
    static Palette P => Tokens.P; public const int Wide = 372;
    public Action? Close, ToggleTheme, Appearance; public Action<string>? Go; string _at = "", _key = ""; VBoxContainer _v = null!; double _t; int _bright = -1; bool _brightDirty; double _brightT;
    public QuickSheet() { AddThemeStyleboxOverride("panel", Overlay.SheetBox(18, 14)); }
    public override void _EnterTree() => Sys.Changed += On;
    public override void _ExitTree() => Sys.Changed -= On;
    public override void _Ready() { _v = K.V(12); AddChild(_v); Fill(); _ = Sys.Refresh(true); }
    string State() => $"{WinRadio.Wifi}|{WinRadio.Bluetooth}|{Sys.Net?.Ssid}|{Sys.Link?.Name}|{Sys.HasWifi}|{Sys.VolumeIcon}|{Sys.Volume}|{Sys.Brightness}|{Sys.Now?.Title}|{Sys.Now?.IsPlaying}|{Sys.Battery}|{Night.On}|{Mute.Quiet}|{P.Dark}|{Agent.Hw.ToJsonString()}";
    void On() => Callable.From(() => { if (IsInstanceValid(this) && _at == "" && !Input.IsMouseButtonPressed(MouseButton.Left) && State() != _key) Fill(); }).CallDeferred();
    public override void _Process(double d)
    {
        _t += d; if (_t > 3) { _t = 0; if (_at == "" && !Input.IsMouseButtonPressed(MouseButton.Left)) _ = Sys.Refresh(); }
        if (_brightDirty && (_brightT += d) > 0.12) { _brightT = 0; _brightDirty = false; _ = Sys.SetBrightness(_bright); }        // a monitor answers slowly: at most 8 changes a second while dragging
    }

    void Fill()
    {
        _key = State(); foreach (var c in _v.GetChildren()) { _v.RemoveChild(c); c.QueueFree(); }
        if (_at != "") { Inside(); return; }
        var head = K.H(8); head.AddChild(K.Text("Quick settings", 15, P.Text, 700).Grow()); if (Sys.Battery is var (pct, charging)) { var b = K.H(5); b.AddChild(Icons.Rect(charging ? "lucide:battery-charging" : pct < 20 ? "lucide:battery-low" : pct < 70 ? "lucide:battery-medium" : "lucide:battery-full", 18, pct < 20 && !charging ? P.Crit : P.Muted).Center()); b.AddChild(K.Text($"{pct}%", 12.5f, P.Muted, 600).Center()); head.AddChild(b); }
        head.AddChild(Sidebar.IconButton("lucide:settings", 16, "All settings of this PC", () => { Close?.Invoke(); Go?.Invoke("/pc/settings"); }).Fixed(32, 32).Center()); _v.AddChild(K.Pad(4, 0, 0, 0, head));

        var g = new GridContainer { Columns = 2 }; g.AddThemeConstantOverride("h_separation", 8); g.AddThemeConstantOverride("v_separation", 8); _v.AddChild(g); var hw = Agent.Hw; bool wifiUser = PipeProto.Str(hw, "wifi", "user") == "user", btUser = PipeProto.Str(hw, "bluetooth", "user") == "user";
        bool wifi = WinRadio.Wifi == true; var link = Sys.Link;
        if (Sys.HasWifi) g.AddChild(Tile(wifi ? "lucide:wifi" : "lucide:wifi-off", "Wi-Fi", wifi ? Sys.Net?.Ssid ?? (link?.Kind == "Cable" ? "Cable in use" : "Not connected") : "Off", wifi, wifiUser ? () => _ = Radio(false, !wifi) : null, "wifi"));
        else g.AddChild(Tile("lucide:ethernet-port", "Network", link != null ? link.Kind + " connected" : "Not connected", link != null, null, "wifi"));
        if (WinRadio.Bluetooth != null) { bool bt = Sys.BluetoothOn; g.AddChild(Tile(bt ? "lucide:bluetooth" : "lucide:bluetooth-off", "Bluetooth", bt ? "On" : "Off", bt, btUser ? () => _ = Radio(true, !bt) : null, "bluetooth")); }
        g.AddChild(Tile("lucide:sunset", "Night light", Night.On ? "On" : "Off", Night.On, () => { Night.Mode = Night.On ? "off" : "on"; Fill(); }, "night"));
        g.AddChild(Tile(P.Dark ? "lucide:moon" : "lucide:sun", "Dark theme", P.Dark ? "On" : "Off", P.Dark, () => { ToggleTheme?.Invoke(); }));
        g.AddChild(Tile(Mute.Quiet ? "lucide:bell-off" : "lucide:bell", "Do not disturb", Mute.Quiet ? "On" : "Off", Mute.Quiet, () => { Mute.Dnd = Mute.Quiet ? 0 : -1; Fill(); }));
        g.AddChild(Tile("lucide:monitor", "Displays", Displays.All().Count is var n && n > 1 ? $"{n} connected" : "Size and layout", false, () => { Close?.Invoke(); Go?.Invoke("/pc/displays"); }));

        var sl = K.V(4); bool brightUser = PipeProto.Str(hw, "brightness", "user") == "user", muteLock = PipeProto.Bool(hw, "mute_lock"); int max = PipeProto.Int(hw, "max_volume", 100);
        if (Sys.Brightness >= 0) sl.AddChild(PcPanel.SlideRow("lucide:sun", "Brightness", Sys.Brightness, 100, brightUser ? v => { _bright = Math.Max(5, v); _brightDirty = true; } : null, null));
        if (Sys.Volume >= 0) sl.AddChild(PcPanel.SlideRow(Sys.VolumeIcon, "Volume", Sys.Muted ? 0 : Sys.Volume, 100, muteLock ? null : Sys.SetVolume, muteLock ? null : () => { Sys.SetMuted(!Sys.Muted); Fill(); }, () => Open("sound")));
        if (sl.GetChildCount() > 0) _v.AddChild(sl);

        if (Sys.Now is { } now)
        {
            var r = K.H(12); if (now.Cover != null) { var im = new Image(); if ((now.Cover.Length > 3 && now.Cover[0] == 0x89 ? im.LoadPngFromBuffer(now.Cover) : im.LoadJpgFromBuffer(now.Cover)) == Godot.Error.Ok) r.AddChild(new TextureRect { Texture = ImageTexture.CreateFromImage(im), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, CustomMinimumSize = new Vector2(42, 42), ClipContents = true }.Center()); } else r.AddChild(Icons.Rect("lucide:music", 20, P.Muted).Center());
            var t = K.V(1); t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(now.Title, 13, P.Text, 600).Ellipsis()); if (now.Artist != "") t.AddChild(K.Text(now.Artist, 12, P.Muted).Ellipsis()); r.AddChild(t.Grow());
            foreach (var (ic, tip, act) in new[] { ("lucide:skip-back", "Previous", "prev"), (now.IsPlaying ? "lucide:pause" : "lucide:play", now.IsPlaying ? "Pause" : "Play", "play"), ("lucide:skip-forward", "Next", "next") }) r.AddChild(Sidebar.IconButton(ic, 16, tip, () => _ = Media(act)).Fixed(32, 32).Center());
            _v.AddChild(K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 12, 8), r));
        }
        var row = K.H(8); foreach (var (icon, label, at) in new[] { ("lucide:printer", "Printers", "printers"), ("lucide:sliders-horizontal", "Appearance", "") }) { var b = Parts.Btn(label, icon, () => { if (at == "") { Close?.Invoke(); Appearance?.Invoke(); } else Open(at); }); b.SizeFlagsHorizontal = SizeFlags.ExpandFill; row.AddChild(b); } _v.AddChild(row);
        _v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }); _v.AddChild(PowerMenu.Row());
        var notes = new List<string>(); if (!wifiUser) notes.Add("Wi-Fi"); if (!btUser && WinRadio.Bluetooth != null) notes.Add("Bluetooth"); if (!brightUser) notes.Add("Brightness"); if (muteLock || max < 100) notes.Add(muteLock ? "Sound (muted)" : $"Volume (up to {max}%)");
        if (notes.Count > 0) { var t = K.Text("Set by IT: " + string.Join(", ", notes), 11.5f, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; _v.AddChild(K.Pad(4, 0, 4, 0, t)); }
        Shrink();
    }
    void Shrink() => Callable.From(() => { if (IsInstanceValid(this)) Size = new Vector2(Size.X, 0); }).CallDeferred();
    public void Open(string at) { _at = at; Fill(); }
    void Inside()
    {
        var (title, body, page) = _at switch { "wifi" => (Sys.HasWifi ? "Wi-Fi" : "Network", (Control)new WifiPanel(), "/pc/network"), "bluetooth" => ("Bluetooth", new BluetoothPanel(), "/pc/bluetooth"), "sound" => ("Sound", new SoundPanel(), "/pc/sound"), "printers" => ("Printers", new PrinterPanel(), "/pc/printers"), _ => ("Night light", (Control)new NightPanel(), "/pc/displays") };
        var h = K.H(8); h.AddChild(Sidebar.IconButton("lucide:chevron-left", 18, "Back", () => Open("")).Fixed(32, 32).Center()); h.AddChild(K.Text(title, 15, P.Text, 700).Grow().Center()); h.AddChild(Sidebar.IconButton("lucide:external-link", 15, "Open as a page", () => { Close?.Invoke(); Go?.Invoke(page); }).Fixed(32, 32).Center()); _v.AddChild(h);
        var s = new Scroll(body) { CustomMinimumSize = new Vector2(0, Mathf.Min(420, Overlay.I.Size.Y - 190)) }; _v.AddChild(s); Shrink();
    }
    async Task Radio(bool bt, bool on) { if (!await WinRadio.Set(bt, on)) Overlay.I.Toast("Windows did not switch it", true); await Sys.Refresh(); if (IsInstanceValid(this) && _at == "") Fill(); }
    async Task Media(string a) { await WinRadio.Media(a); await Task.Delay(350); await Sys.Refresh(); }

    /// <summary>A switch tile: accent when on. The main part switches, the arrow opens the panel.</summary>
    Control Tile(string icon, string label, string sub, bool on, Action? tap, string more = "")
    {
        var fg = on ? P.OnAccent : P.Text; var mut = on ? Tokens.With(P.OnAccent, 0.8f) : P.Muted; var box = K.Box(on ? P.Accent : P.CardSoft, 14, on ? null : P.Line); var hov = K.Box(on ? P.Accent.Lightened(0.06f) : P.Card.Lerp(P.LineHi, 0.35f), 14, on ? null : P.LineHi);
        Action? act = tap ?? (more != "" ? () => Open(more) : null); var h = new Hit { Normal = box, Hover = hov, Down = box, Click = act, SizeFlagsHorizontal = SizeFlags.ExpandFill, Tip = tap == null && more == "" ? "" : label };
        var r = K.H(0); var a = K.H(10); a.AddChild(Icons.Rect(icon, 18, fg).Center()); var t = K.V(1); t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(label, 13, fg, 650).Ellipsis()); t.AddChild(K.Text(sub, 11.5f, mut).Ellipsis()); a.AddChild(t.Grow()); r.AddChild(K.Pad(12, 0, 4, 0, a).Grow());
        if (more != "") { var m = new Hit { Normal = K.Box(Colors.Transparent, 12), Hover = K.Box(on ? Tokens.With(P.OnAccent, 0.14f) : P.LineHi, 12), Click = () => Open(more), Tip = label + " options" }; var c = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; c.AddChild(Icons.Rect("lucide:chevron-right", 16, mut)); m.AddChild(c); r.AddChild(m.Fixed(34, 46).Center()); }
        h.AddChild(K.Pad(0, 0, 4, 0, r)); h.CustomMinimumSize = new Vector2(0, 56); return h;
    }
}

/// <summary>Night light: warmer colours in the evening, by hand or between two times.</summary>
public static class Night
{
    public static string Mode { get => Local.Get("night", "off"); set { Local.Set("night", value); Apply(); } }
    public static int Strength { get => int.TryParse(Local.Get("night-warmth", "45"), out var v) ? v : 45; set { Local.Set("night-warmth", value.ToString()); Apply(); } }
    public static bool On { get { if (Mode != "auto") return Mode == "on"; var h = DateTime.Now.Hour; return h >= 19 || h < 6; } }
    static int _was;
    public static void Apply() { int w = On ? Strength : 0; if (w == _was) return; _was = w; if (!WinBright.SetWarmth(w)) Log.I("night light: this graphics driver does not take a colour table"); }
    /// <summary>Windows forgets the colours when a display changes or wakes.</summary>
    public static void Again() { _was = -1; Apply(); }
}
public partial class NightPanel : VBoxContainer
{
    public override void _Ready()
    {
        AddThemeConstantOverride("separation", 12); var P = Tokens.P; AddChild(Parts.Seg(new List<(string, string, string?)> { ("off", "Off", null), ("on", "On", null), ("auto", "19:00 to 06:00", null) }, Night.Mode, v => Night.Mode = v, true));
        AddChild(PcPanel.SlideRow("lucide:sunset", "Warmth", Night.Strength, 100, v => Night.Strength = v, null)); var t = K.Text("Warmer colours are easier on the eyes in the evening.", 12.5f, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; AddChild(t);
    }
}
