// Everything that floats above the page: menus, sheets, dialogs, toasts. Each opens from the control that called it with a
// critically damped spring (Apple: scale and fade from the trigger, no bounce, always interruptible) and closes the same way;
// Esc and a click outside close the top one. With "light" effects it only fades.
using System;
using System.Collections.Generic;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

/// <summary>A spring in Apple's terms: response (seconds) and damping ratio. Retargets from the live value and speed.</summary>
public struct Spring
{
    public float Value, Velocity, Target, Response, Damping;
    public Spring(float v, float response = 0.35f, float damping = 1f) { Value = Target = v; Velocity = 0; Response = response; Damping = damping; }
    public bool Done => Mathf.Abs(Value - Target) < 0.001f && Mathf.Abs(Velocity) < 0.01f;
    public float Step(double delta)
    {
        float w = Mathf.Tau / Response; int n = Math.Max(1, (int)Math.Ceiling(delta / 0.004)); float dt = (float)Math.Min(delta, 0.05) / n;
        for (int i = 0; i < n; i++) { Velocity += (-w * w * (Value - Target) - 2 * Damping * w * Velocity) * dt; Value += Velocity * dt; }
        if (Done) { Value = Target; Velocity = 0; }
        return Value;
    }
}

public partial class Overlay : Control
{
    public static Overlay I { get; private set; } = null!;
    static Palette P => Tokens.P;

    public sealed partial class Layer : Control
    {
        public Control Panel = null!; public ColorRect? Scrim; public Vector2 Origin; public Action? Closed; public bool Closing; public string Id = "";
        Spring _s = new(0, 0.32f);
        public void Open() { _s.Target = 1; Apply(0); }
        public void Close() { if (Closing) return; Closing = true; _s.Response = 0.22f; _s.Target = 0; MouseFilter = MouseFilterEnum.Ignore; Closed?.Invoke(); }
        public override void _Process(double delta)
        {
            if (_s.Done && !Closing) return;
            var v = _s.Step(delta); Apply(v);
            if (Closing && v < 0.02f) QueueFree();
        }
        void Apply(float v)
        {
            Panel.PivotOffset = Origin - Panel.Position;
            float k = Look.Effects == "light" ? 1 : 0.94f + 0.06f * v;
            Panel.Scale = new Vector2(k, k); Panel.Modulate = new Color(1, 1, 1, Mathf.Clamp(v, 0, 1));
            if (Scrim != null) Scrim.Color = new Color(0, 0, 0, 0.58f * Mathf.Clamp(v, 0, 1));
        }
    }

    readonly List<Layer> _layers = new();
    VBoxContainer _toasts = null!;
    public bool Any => _layers.Exists(l => !l.Closing);
    public bool IsOpen(string id) => _layers.Exists(l => l.Id == id && !l.Closing);

    public override void _Ready()
    {
        if (_toasts != null) return; I = this; SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); MouseFilter = MouseFilterEnum.Ignore; ZIndex = 50;
        _toasts = K.V(8); _toasts.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); _toasts.Alignment = BoxContainer.AlignmentMode.End; _toasts.MouseFilter = MouseFilterEnum.Ignore; _toasts.OffsetBottom = -Dock.Reserve - 22;
        AddChild(_toasts);
    }

    /// <summary>Messages stay clear of the dock.</summary>
    public void Room() { if (_toasts != null) _toasts.OffsetBottom = -Dock.Reserve - 22; }

    /// <summary>Puts a panel at a rectangle. <paramref name="origin"/> is where it grows from (the button that opened it).</summary>
    public Layer Show(string id, Control panel, Rect2 at, Vector2 origin, bool scrim, Action? closed = null)
    {
        if (_layers.Count == 0) Front.Raise(this, false);
        var l = new Layer { Panel = panel, Origin = origin, Closed = closed, Id = id, MouseFilter = MouseFilterEnum.Stop };
        l.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        if (scrim) { l.Scrim = new ColorRect { Color = Colors.Transparent, MouseFilter = MouseFilterEnum.Ignore }; l.Scrim.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); l.AddChild(l.Scrim); }
        l.GuiInput += e => { if (e is InputEventMouseButton { Pressed: true }) Close(l); };
        panel.Position = at.Position; panel.Size = at.Size; if (at.Size.Y > 0) panel.CustomMinimumSize = at.Size; else panel.CustomMinimumSize = new Vector2(at.Size.X, 0);
        panel.MouseFilter = MouseFilterEnum.Stop;
        l.AddChild(panel); AddChild(l); _layers.Add(l); MoveChild(_toasts, -1); l.Open();
        l.TreeExited += () => { if (!l.IsQueuedForDeletion()) return; _layers.Remove(l); if (_layers.Count == 0) Callable.From(Rest).CallDeferred(); };
        return l;
    }
    void Rest() { if (_layers.Count == 0 && _toasts.GetChildCount() == 0) Front.Lower(this); }
    public void Close(Layer l) => l.Close();
    public void CloseTop() { var l = _layers.FindLast(x => !x.Closing); l?.Close(); }
    public void CloseAll() { foreach (var l in _layers.ToArray()) l.Close(); }

    /// <summary>A panel that uses the first Esc itself (a search field that is cleared first).</summary>
    public interface IEsc { bool TakesEsc { get; } }
    // Before the text fields see it: a field would only stop editing on the first Esc, and the panel would need a second one.
    public override void _Input(InputEvent e)
    {
        if (e is not InputEventKey { Pressed: true, Echo: false, Keycode: Key.Escape } || !Any) return; var top = _layers.FindLast(x => !x.Closing);
        if (top?.Panel is IEsc { TakesEsc: true }) return; CloseTop(); GetViewport().SetInputAsHandled();
    }

    public static StyleBoxFlat SheetBox(float radius = 12, float pad = 0)
    {
        var s = K.Box(P.Card, radius, P.Line, 1, pad, pad);
        s.ShadowColor = new Color(0, 0, 0, P.Dark ? 0.5f : 0.18f); s.ShadowSize = 22; s.ShadowOffset = new Vector2(0, 12);
        return s;
    }

    /// <summary>The web's .nx-menu under (or beside) a control: heading rows, items with an icon, separators.</summary>
    public void Menu(string id, Control anchor, IEnumerable<(string icon, string label, Action? act, bool danger)> items, float width = 227, bool alignRight = false, string heading = "", bool above = false, Vector2? at = null)
    {
        if (IsOpen(id)) { CloseTop(); return; }
        var v = K.V(0);
        if (heading != "") v.AddChild(K.Pad(10, 6, 10, 4, K.Text(heading, 12, P.Muted, 600)));
        Layer? layer = null; int rows = 0, seps = 0;
        foreach (var (icon, label, act, danger) in items)
        {
            if (label == "-") { v.AddChild(K.Pad(4, 5, 4, 5, new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1) })); seps++; continue; }
            var h = new Hit { Normal = K.Box(Colors.Transparent, 6), Hover = K.Box(P.CardSoft, 6) };
            var r = K.H(10); if (icon != "") r.AddChild(Icons.Rect(icon, 15, danger ? P.Crit : P.Muted)); r.AddChild(K.Text(label, 13, act == null ? P.Muted : danger ? P.Crit : P.Text).Ellipsis());
            h.AddChild(K.Pad(10, 0, 10, 0, r)); h.CustomMinimumSize = new Vector2(0, 34);
            h.Click = () => { if (act == null) return; layer?.Close(); act(); };
            v.AddChild(h); rows++;
        }
        var g = at is Vector2 mouse ? new Rect2(mouse, Vector2.Zero) : anchor.GetGlobalRect(); float hgt = 14 + rows * 34 + seps * 11 + (heading != "" ? 27 : 0);
        var pos = new Vector2(alignRight ? g.End.X - width : g.Position.X, above ? g.Position.Y - hgt - 6 : g.End.Y + (at == null ? 6 : 0));
        pos.X = Mathf.Clamp(pos.X, 8, Size.X - width - 8); pos.Y = Mathf.Clamp(pos.Y, 8, Math.Max(8, Size.Y - hgt - 8));
        bool tall = hgt > Size.Y - 16; layer = Show(id, K.Panel(SheetBox(12, 7), tall ? new Scroll(v) : v), new Rect2(pos, new Vector2(width, tall ? Size.Y - 16 : 0)), g.GetCenter(), false);
    }

    /// <summary>The list of a drop-down: a tick on the current choice, scrolled so it is in view; arrow keys and Enter work.</summary>
    public void Pick(Control anchor, IList<(string id, string label)> options, string current, Action<string> pick)
    {
        var v = K.V(0); Layer? layer = null; var g = anchor.GetGlobalRect(); Hit? at = null;
        foreach (var (id, label) in options)
        {
            bool on = id == current; var h = new Hit { Normal = K.Box(on ? P.CardSoft : Colors.Transparent, 6), Hover = K.Box(P.CardSoft, 6) };
            var r = K.H(10); r.AddChild(K.Text(label, 13, P.Text, on ? 600 : 400).Ellipsis()); if (on) { r.AddChild(Icons.Rect("lucide:check", 14, P.Accent)); at = h; }
            h.AddChild(K.Pad(10, 0, 10, 0, r)); h.CustomMinimumSize = new Vector2(0, 32); h.Click = () => { layer?.Close(); if (id != current) pick(id); }; v.AddChild(h);
        }
        float w = Math.Max(g.Size.X, 160), hgt = Math.Min(options.Count * 32 + 14, 330), y = g.End.Y + 4; if (y + hgt > Size.Y - 8) y = Math.Max(8, g.Position.Y - hgt - 4);
        var sc = new Scroll(v); layer = Show("pick", K.Panel(SheetBox(10, 6), sc), new Rect2(new Vector2(Mathf.Clamp(g.End.X - w, 8, Size.X - w - 8), y), new Vector2(w, hgt)), g.GetCenter(), false);
        if (at != null) Callable.From(() => { if (IsInstanceValid(sc) && IsInstanceValid(at)) sc.EnsureControlVisible(at); }).CallDeferred();
    }

    /// <summary>A yes/no question. Used only before something is removed or cannot be undone.</summary>
    public void Confirm(string title, string text, string yes, Action act, bool danger = true)
    {
        var v = K.V(10); Layer? l = null;
        v.AddChild(K.Text(title, 17, P.Text, 700));
        var t = K.Text(text, 14, P.Text2); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; t.CustomMinimumSize = new Vector2(380, 0); v.AddChild(t);
        var row = K.H(8); row.Alignment = BoxContainer.AlignmentMode.End; row.AddChild(Parts.Btn("Cancel", null, () => l?.Close()));
        var y = Parts.Btn(yes, null, () => { l?.Close(); act(); }, !danger);
        if (danger) { y.Normal = K.Box(P.Crit, 8); y.Hover = K.Box(P.Crit.Lightened(0.08f), 8); y.Down = K.Box(P.Crit.Darkened(0.08f), 8); foreach (var lb in Labels(y)) lb.LabelSettings.FontColor = Tokens.OnAccent(P.Crit, P.Crit); }
        row.AddChild(y); v.AddChild(K.Pad(0, 8, 0, 0, row));
        l = Show("confirm", K.Panel(SheetBox(14, 20), v), new Rect2((Size - new Vector2(420, 190)) / 2, new Vector2(420, 0)), Size / 2, true);
    }
    static IEnumerable<Label> Labels(Node n) { foreach (var c in n.GetChildren()) { if (c is Label l) yield return l; foreach (var x in Labels(c)) yield return x; } }

    public void Toast(string text, bool error = false, string act = "", Action? run = null)
    {
        if (_layers.Count == 0) Front.Raise(this, true);
        var row = K.H(8); row.AddChild(Icons.Rect(error ? "lucide:circle-alert" : "lucide:circle-check", 16, error ? P.Crit : P.Ok)); row.AddChild(K.Text(text.Length > 160 ? text[..160] + "…" : text, 13, P.Text, 500)); if (run != null) { PanelContainer? me = null; row.AddChild(U.Small(act, () => { run(); me = row.GetParent() as PanelContainer; me?.Hide(); })); }
        var b = SheetBox(12, 14); b.ContentMarginTop = b.ContentMarginBottom = 10;
        var p = K.Panel(b, row); p.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; p.Modulate = new Color(1, 1, 1, 0); _toasts.AddChild(p); if (run != null) Callable.From(() => { if (IsInstanceValid(p)) Front.Hold(p.GetGlobalRect().Grow(14)); }).CallDeferred();
        var tw = p.CreateTween(); tw.TweenProperty(p, "modulate:a", 1f, 0.16); tw.TweenInterval(error ? 5 : run != null ? 7 : 2.6); tw.TweenProperty(p, "modulate:a", 0f, 0.2); tw.TweenCallback(Callable.From(() => { p.QueueFree(); GetTree().CreateTimer(0.1).Timeout += Rest; }));
    }
}
