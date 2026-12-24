// The dashboard's top bar (.nx-top): frosted, 56 px, breadcrumb on the left; on the right the call button, the estate status
// pill, search, apps, notifications, light/dark and appearance — plus the PC's own tray (Wi-Fi, Bluetooth, sound, clock),
// which opens the native quick settings.
using System;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Header : Control
{
    public const int Height = 56;
    public Action? OpenSearch, ToggleTheme, OpenPhone, ExpandSide, OpenCalendar;
    public Action<Control>? OpenAppearance, OpenNotifications, OpenApps, OpenQuick, OpenStatus;
    HBoxContainer? _crumb, _right;
    Label? _clock;
    Control? _status, _bellBadge, _tray;
    static Palette P => Tokens.P;

    public void Build()
    {
        foreach (var c in GetChildren()) c.QueueFree();
        MouseFilter = MouseFilterEnum.Stop;
        var frost = new Frost(P.TopBar); frost.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); AddChild(frost);
        var line = new ColorRect { Color = P.Line, MouseFilter = MouseFilterEnum.Ignore };
        line.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomWide); line.OffsetTop = -1; AddChild(line);

        _crumb = K.H(8); _crumb.Position = new Vector2(24, 18); _crumb.Size = new Vector2(600, 18);
        AddChild(_crumb);

        _right = K.H(4);
        _right.SetAnchorsAndOffsetsPreset(LayoutPreset.CenterRight); _right.GrowHorizontal = GrowDirection.Begin;
        _right.OffsetRight = -20; _right.OffsetTop = -18; _right.OffsetBottom = 18;
        _right.Alignment = BoxContainer.AlignmentMode.End;
        AddChild(_right); _right.Resized += FitCrumb; Resized += FitCrumb;

        _music = K.H(0); _right.AddChild(_music); SetMusic();
        _tray = Tray(); _right.AddChild(_tray);
        _right.AddChild(K.Spacer(6, 0));
        _right.AddChild(Sidebar.IconButton("lucide:phone", 16, "Phone", () => OpenPhone?.Invoke()).Fixed(34, 34).Center());
        _status = K.H(0);
        _right.AddChild(_status);
        var sb = new Hit { Normal = K.Box(P.Card, 18, P.Line), Hover = K.Box(P.CardSoft, 18, P.LineHi), Tip = "Search (Ctrl K)" };
        var sc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; sc.AddChild(Icons.Rect("lucide:search", 17, P.Muted)); sb.AddChild(sc);
        sb.Click = () => OpenSearch?.Invoke();
        _right.AddChild(K.Pad(6, 0, 0, 0, sb.Fixed(36, 36)).Center());
        Control apps = null!; apps = Sidebar.IconButton("lucide:grid-3x3", 17, "Apps and consoles", () => OpenApps?.Invoke(apps)).Fixed(34, 34).Center();
        _right.AddChild(apps);
        var bellWrap = new Control { CustomMinimumSize = new Vector2(34, 34), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Pass };
        var bell = Sidebar.IconButton("lucide:bell", 17, "Notifications", () => OpenNotifications?.Invoke(bellWrap));
        bell.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); bellWrap.AddChild(bell);
        _bellBadge = new Control { MouseFilter = MouseFilterEnum.Ignore, Position = new Vector2(9, 3) };
        bellWrap.AddChild(_bellBadge);
        _right.AddChild(bellWrap);
        _right.AddChild(Sidebar.IconButton(P.Dark ? "lucide:sun" : "lucide:moon", 17, P.Dark ? "Light theme" : "Dark theme", () => ToggleTheme?.Invoke()).Fixed(34, 34).Center());
        Control look = null!; look = Sidebar.IconButton("lucide:sliders-horizontal", 17, "Appearance", () => OpenAppearance?.Invoke(look)).Fixed(34, 34).Center();
        _right.AddChild(look);
        Tick();
    }

    Hit? _expand;
    /// <summary>With the sidebar closed the bar starts with the button that brings it back (web: .nx-expand).</summary>
    public void SetCollapsed(bool c)
    {
        _expand?.QueueFree(); _expand = null; if (_crumb == null) return; _crumb.Position = new Vector2(c ? 62 : 24, 18); if (!c) return;
        _expand = Sidebar.IconButton("lucide:panel-left", 16, "Expand sidebar  [", () => ExpandSide?.Invoke()); AddChild(_expand); _expand.Position = new Vector2(20, 11); _expand.Size = new Vector2(34, 34);
    }

    public void SetCrumb(string[] parts)
    {
        if (_crumb == null) return;
        foreach (var c in _crumb.GetChildren()) c.QueueFree();
        for (int i = 0; i < parts.Length; i++)
        {
            bool last = i == parts.Length - 1;
            if (i > 0) _crumb.AddChild(K.Text("/", 13, P.LineHi));
            _crumb.AddChild(K.Text(parts[i], 13, last ? P.Text : P.Muted, last ? 600 : 400));
        }
        Callable.From(FitCrumb).CallDeferred();
    }

    /// <summary>Too little room beside the buttons: the first parts of the trail go, the page's own name stays.</summary>
    void FitCrumb()
    {
        if (_crumb == null || _right == null || !IsInstanceValid(_crumb)) return;
        var kids = _crumb.GetChildren().OfType<Control>().Where(c => !c.IsQueuedForDeletion()).ToList(); foreach (var c in kids) c.Visible = true;
        float room = _right.Position.X - _crumb.Position.X - 16, w = kids.Sum(c => c.GetCombinedMinimumSize().X + 8);
        foreach (var c in kids.SkipLast(1)) { if (w <= room) break; w -= c.GetCombinedMinimumSize().X + 8; c.Visible = false; }
        if (kids.Count > 1 && kids.FirstOrDefault(c => c.Visible) is Label { Text: "/" } first) first.Visible = false;
    }

    /// <summary>Estate pill: shown only when the dashboard returned estate alerts for this person (it refuses them otherwise).</summary>
    public void SetStatus(int critical, int warnings, bool visible)
    {
        if (_status == null || _right == null) return;
        foreach (var c in _status.GetChildren()) c.QueueFree();
        if (!visible) return;
        var (txt, dot) = critical > 0 ? ($"{critical} critical", P.Crit) : warnings > 0 ? ($"{warnings} warning{(warnings == 1 ? "" : "s")}", P.Warn) : ("All clear", P.Ok);
        var h = new Hit { Normal = K.Box(P.Card, 6, P.Line), Hover = K.Box(P.CardSoft, 6, P.LineHi), Tip = "Estate alerts" };
        var row = K.H(7);
        var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = SizeFlags.ShrinkCenter };
        d.AddThemeStyleboxOverride("panel", K.Box(dot, 2));
        row.AddChild(d);
        row.AddChild(K.Text(txt, 12.5f, P.Text2, 600));
        h.AddChild(K.Pad(11, 0, 11, 0, row));
        h.Click = () => OpenStatus?.Invoke(h);
        _status.AddChild(h.Fixed(0, 30).Center());
    }

    public void SetBell(int count, Color tone)
    {
        if (_bellBadge == null) return;
        foreach (var c in _bellBadge.GetChildren()) c.QueueFree();
        if (count <= 0) return;
        var b = K.Panel(K.Box(tone, 8, P.Bg, 2, 4, 0), K.Text(count > 99 ? "99+" : count.ToString(), 10, Tokens.Hex("#0b1220"), 650));
        b.CustomMinimumSize = new Vector2(24, 16);
        b.GetChild<Label>(0).HorizontalAlignment = HorizontalAlignment.Center;
        _bellBadge.AddChild(b);
    }

    HBoxContainer? _music; string _musicKey = "";
    /// <summary>The Music pill, for the people who have it on the web.</summary>
    public void SetMusic()
    {
        if (_music == null) return; bool narrow = Size.X is > 0 and < 1120; var key = MusicUi.State + narrow; if (_music.GetChildCount() > 0 && key == _musicKey) return; _musicKey = key; foreach (var c in _music.GetChildren()) { _music.RemoveChild(c); c.QueueFree(); }
        if (Music.Allowed) { _music.AddChild(MusicUi.Pill(narrow)); _music.AddChild(K.Spacer(6, 0)); }
    }

    public Control TrayPill => _tray!;
    string _trayKey = "";
    static string TrayKey() => $"{Native.Sys.WifiIcon}|{Native.Sys.BluetoothOn}|{Native.Sys.VolumeIcon}|{Native.Sys.Battery}";
    /// <summary>The PC's state changed (sound, network, battery): new icons in the same place.</summary>
    public void RefreshTray() { if (_right == null || _tray == null || TrayKey() == _trayKey) return; int at = _tray.GetIndex(); _right.RemoveChild(_tray); _tray.QueueFree(); _tray = Tray(); _right.AddChild(_tray); _right.MoveChild(_tray, at); Tick(); }
    Control Tray()
    {
        _trayKey = TrayKey();
        var h = new Hit { Normal = K.Box(Tokens.With(P.Card, 0.75f), 17, P.Line), Hover = K.Box(P.CardSoft, 17, P.LineHi), Tip = "Wi-Fi, Bluetooth, sound, brightness and power" };
        var row = K.H(9);
        row.AddChild(Icons.Rect(Native.Sys.WifiIcon, 15, P.Text2));
        row.AddChild(Icons.Rect(Native.Sys.BluetoothOn ? "lucide:bluetooth" : "lucide:bluetooth-off", 15, P.Text2));
        row.AddChild(Icons.Rect(Native.Sys.VolumeIcon, 15, P.Text2));
        if (Native.Sys.Battery is var (pct, charging)) row.AddChild(Icons.Rect(charging ? "lucide:battery-charging" : pct < 20 ? "lucide:battery-low" : pct < 70 ? "lucide:battery-medium" : "lucide:battery-full", 16, pct < 20 && !charging ? P.Crit : P.Text2));
        _clock = K.Text("", 12.5f, P.Text, 600);
        var day = new Hit { Normal = K.Box(Colors.Transparent, 9, null, 0, 6, 0), Hover = K.Box(P.LineHi, 9, null, 0, 6, 0), Tip = "Calendar", Click = () => OpenCalendar?.Invoke() }; _clock.VerticalAlignment = VerticalAlignment.Center; day.AddChild(_clock); row.AddChild(day.Fixed(0, 26).Center());
        h.AddChild(K.Pad(12, 0, 6, 0, row));
        h.Click = () => OpenQuick?.Invoke(h);
        return h.Fixed(0, 34).Center();
    }

    double _t;
    public override void _Process(double delta)
    {
        _t += delta;
        if (_t >= 1) { _t = 0; Tick(); }
    }
    void Tick()
    {
        if (_clock == null) return;
        var s = DateTime.Now.ToString("HH:mm");
        if (_clock.Text != s) _clock.Text = s;
    }
}
