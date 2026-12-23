// Notification quiet settings popover matching the web's mute panel (web/components/Notifications.tsx + lib/notifyState.ts).
// Uses Data/Mute.cs for do-not-disturb, category mutes, rule mutes and snoozed/dismissed counts.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class QuietSheet : PanelContainer
{
    static Palette P => Tokens.P;
    public const int Wide = 360;
    public Action? Close;
    public Action<string>? Go;

    readonly Dictionary<string, string> _cats = new();
    VBoxContainer _root = null!;

    public QuietSheet(JsonNode? cats = null)
    {
        AddThemeStyleboxOverride("panel", Overlay.SheetBox(14, 14));
        if (cats is JsonObject obj)
        {
            foreach (var (k, v) in obj)
            {
                var label = v is JsonValue ? v.ToString() : v.Txt("label", Parts.Cap(k));
                if (!string.IsNullOrWhiteSpace(k)) _cats[k] = label;
            }
        }
    }

    /// <summary>Opens the quiet settings popover anchored under <paramref name="anchor"/>.</summary>
    public static Overlay.Layer Open(Control anchor, JsonNode? cats = null, Action<string>? go = null)
    {
        Overlay.Layer? layer = null;
        var sheet = new QuietSheet(cats)
        {
            Close = () => layer?.Close(),
            Go = go,
        };
        var o = Overlay.I;
        var r = anchor.GetGlobalRect();
        float x = Mathf.Clamp(r.End.X - Wide, 8, o.Size.X - Wide - 8);
        float y = Mathf.Clamp(r.End.Y + 6, 8, Math.Max(8, o.Size.Y - 480));
        layer = o.Show("quiet", sheet, new Rect2(x, y, Wide, 0), r.GetCenter(), false);
        return layer;
    }

    public override void _EnterTree() => Mute.Changed += OnChanged;
    public override void _ExitTree() => Mute.Changed -= OnChanged;

    public override void _Ready()
    {
        _root = K.V(10);
        AddChild(_root);
        Fill();
    }

    void OnChanged() => Callable.From(() =>
    {
        if (IsInstanceValid(this) && IsInsideTree()) Fill();
    }).CallDeferred();

    // Extra per-device notification preferences matching web/lib/notifyState.ts.
    static JsonObject ReadExtra()
    {
        try
        {
            if (JsonNode.Parse(Local.Get("notify-extra", "{}")) is JsonObject o) return o;
        }
        catch { }
        return new JsonObject();
    }

    static void SaveExtra(Action<JsonObject> edit)
    {
        var o = ReadExtra();
        edit(o);
        Local.Set("notify-extra", o.ToJsonString());
    }

    static long NowMs => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    static double HoursUntilMorning()
    {
        var now = DateTime.Now;
        var tom8 = now.Date.AddDays(now.Hour >= 8 ? 1 : 0).AddHours(8);
        return Math.Max(0.1, (tom8 - now).TotalHours);
    }

    static string DndSummary(JsonObject extra)
    {
        double dnd = Mute.Dnd;
        if (dnd < 0) return "until turned back on";
        if (dnd > NowMs)
        {
            var dt = DateTimeOffset.FromUnixTimeMilliseconds((long)dnd).LocalDateTime;
            bool sameDay = dt.Date == DateTime.Today;
            var t = dt.ToString("HH:mm", CultureInfo.InvariantCulture);
            return sameDay ? $"until {t}" : $"until tomorrow {t}";
        }
        if (InQuietHours(extra)) return $"quiet hours until {extra.Txt("quietTo", "07:00")}";
        return "";
    }

    static int ToMins(string t)
    {
        var parts = (t ?? "0:0").Split(':');
        int h = parts.Length > 0 && int.TryParse(parts[0], out var hv) ? hv : 0;
        int m = parts.Length > 1 && int.TryParse(parts[1], out var mv) ? mv : 0;
        return h * 60 + m;
    }

    static bool InQuietHours(JsonObject extra)
    {
        if (!extra.IsOn("quietOn")) return false;
        int n = DateTime.Now.Hour * 60 + DateTime.Now.Minute;
        int a = ToMins(extra.Txt("quietFrom", "22:00"));
        int b = ToMins(extra.Txt("quietTo", "07:00"));
        return a <= b ? n >= a && n < b : n >= a || n < b;
    }

    void SetDndHours(double hours)
    {
        if (hours == 0) Mute.Dnd = 0;
        else if (hours < 0) Mute.Dnd = Mute.Dnd < 0 ? 0 : -1;
        else Mute.Dnd = NowMs + hours * 3600_000;
        Overlay.I.Toast(hours == 0 ? "Notifications unmuted" : "Do not disturb updated");
        Fill();
    }

    static ColorRect Line() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore };

    void Fill()
    {
        foreach (var c in _root.GetChildren()) { _root.RemoveChild(c); c.QueueFree(); }
        var extra = ReadExtra();
        bool quietNow = Mute.Quiet || InQuietHours(extra);
        bool critThrough = !extra.ContainsKey("critThrough") || extra.IsOn("critThrough");
        bool quietOn = extra.IsOn("quietOn");
        string qFrom = extra.Txt("quietFrom", "22:00");
        string qTo = extra.Txt("quietTo", "07:00");
        bool desktop = extra.IsOn("desktop");
        bool sound = extra.IsOn("sound");

        // Header
        var head = K.H(8);
        head.AddChild(Icons.Rect(quietNow ? "lucide:bell-off" : "lucide:bell", 16, quietNow ? P.Warn : P.Text).Center());
        head.AddChild(K.Text("Quiet settings", 15, P.Text, 700).Grow());
        head.AddChild(Sidebar.IconButton("lucide:x", 15, "Close", () => Close?.Invoke()).Fixed(30, 30).Center());
        _root.AddChild(head);

        // Active muted banner
        if (quietNow)
        {
            var barRow = K.H(8);
            barRow.AddChild(Icons.Rect("lucide:bell-off", 14, P.Warn).Center());
            var sum = DndSummary(extra);
            var msg = "Muted" + (sum != "" ? " " + sum : "") + (critThrough ? " · critical still breaks through" : "");
            barRow.AddChild(U.Wrap(msg, 12.5f, P.Text).Grow());
            if (Mute.Dnd != 0) barRow.AddChild(U.Small("Turn off", () => SetDndHours(0)));
            var barStyle = K.Box(Tokens.With(P.Warn, 0.14f), 10, Tokens.With(P.Warn, 0.34f), 1, 10, 8);
            _root.AddChild(K.Panel(barStyle, barRow));
        }

        // DND pause chips
        _root.AddChild(K.Text("Pause pop-ups, sound and desktop alerts", 12, P.Muted, 600));
        var chips = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
        chips.AddThemeConstantOverride("h_separation", 6);
        chips.AddThemeConstantOverride("v_separation", 6);
        chips.AddChild(Chip("1 hour", false, () => SetDndHours(1)));
        chips.AddChild(Chip("4 hours", false, () => SetDndHours(4)));
        chips.AddChild(Chip("Until 8:00", false, () => SetDndHours(HoursUntilMorning())));
        chips.AddChild(Chip("Indefinite", Mute.Dnd < 0, () => SetDndHours(-1)));
        _root.AddChild(chips);

        _root.AddChild(Line());

        // Daily quiet hours
        var qRow = K.H(8);
        qRow.AddChild(new Toggle(quietOn, on => { SaveExtra(o => o["quietOn"] = on); Fill(); }));
        qRow.AddChild(K.Text("Daily quiet hours", 13, P.Text, 500).Grow());
        _root.AddChild(qRow);

        var tRow = K.H(6);
        tRow.AddChild(K.Text("From", 12, P.Muted));
        var fromBox = TimeInput(qFrom, val => { SaveExtra(o => o["quietFrom"] = val); Fill(); });
        tRow.AddChild(fromBox);
        tRow.AddChild(K.Text("to", 12, P.Muted));
        var toBox = TimeInput(qTo, val => { SaveExtra(o => o["quietTo"] = val); Fill(); });
        tRow.AddChild(toBox);
        _root.AddChild(tRow);

        // Critical breakthrough
        var critRow = K.H(10);
        critRow.AddChild(new Toggle(critThrough, on => { SaveExtra(o => o["critThrough"] = on); Fill(); }));
        critRow.AddChild(U.Wrap("Let critical alerts break through do not disturb", 12.5f, P.Text2).Grow());
        _root.AddChild(critRow);

        // Desktop & sound toggles
        var optRow = K.H(12);
        var dPair = K.H(6);
        dPair.AddChild(new Toggle(desktop, on => { SaveExtra(o => o["desktop"] = on); }));
        dPair.AddChild(K.Text("Desktop", 12.5f, P.Text2));
        optRow.AddChild(dPair);

        var sPair = K.H(6);
        sPair.AddChild(new Toggle(sound, on =>
        {
            SaveExtra(o => o["sound"] = on);
            if (on) Tone.Play("message");
        }));
        sPair.AddChild(K.Text("Sound", 12.5f, P.Text2));
        optRow.AddChild(sPair);
        _root.AddChild(optRow);

        // Hide categories
        if (_cats.Count > 0)
        {
            _root.AddChild(Line());
            _root.AddChild(K.Text("Hide categories", 12, P.Muted, 600));
            var catFlow = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
            catFlow.AddThemeConstantOverride("h_separation", 6);
            catFlow.AddThemeConstantOverride("v_separation", 6);
            foreach (var (k, label) in _cats)
            {
                var key = k;
                bool muted = Mute.CatMuted(key);
                var c = Chip(label, !muted, () => Mute.Cat(key), muted);
                catFlow.AddChild(c);
            }
            _root.AddChild(catFlow);
        }

        // Muted rules and silenced alerts
        var rules = Mute.Rules;
        int silenced = Mute.Silenced;
        if (rules.Count > 0 || silenced > 0)
        {
            _root.AddChild(Line());
            if (rules.Count > 0)
            {
                _root.AddChild(K.Text($"Muted kinds ({rules.Count})", 12, P.Muted, 600));
                foreach (var (rule, title) in rules.Take(6))
                {
                    var rKey = rule;
                    var rTitle = title;
                    var rr = K.H(8);
                    rr.AddChild(K.Text(rTitle == "" ? rKey : rTitle, 12.5f, P.Text2).Ellipsis());
                    rr.AddChild(U.Small("Unmute", () => Mute.Rule(rKey, rTitle)));
                    _root.AddChild(rr);
                }
            }
            if (silenced > 0)
            {
                var sr = K.H(8);
                sr.AddChild(K.Text($"{silenced} snoozed or dismissed", 12.5f, P.Muted).Grow());
                sr.AddChild(U.Small("Restore all", () => { Mute.Reset(); Overlay.I.Toast("Muted and dismissed alerts restored"); }));
                _root.AddChild(sr);
            }
        }

        _root.AddChild(Line());

        // Links matching web popover
        _root.AddChild(LinkRow("lucide:settings", "Quiet mode and sound settings", () => { Close?.Invoke(); Go?.Invoke("/settings?tab=quiet"); }));
        _root.AddChild(LinkRow("lucide:smartphone", "Mobile push alerts", () => { Close?.Invoke(); Go?.Invoke("/push"); }));

        Callable.From(() => { if (IsInstanceValid(this)) Size = new Vector2(Size.X, 0); }).CallDeferred();
    }

    static Hit Chip(string text, bool active, Action act, bool dimmed = false)
    {
        var fg = active ? P.OnAccent : P.Text2;
        var bg = active ? P.Accent : P.CardSoft;
        var bd = active ? P.Accent : P.Line;
        var h = new Hit
        {
            Normal = K.Box(bg, 14, bd, 1, 11, 4),
            Hover = K.Box(active ? P.Accent.Lightened(0.06f) : P.Bg2, 14, active ? P.Accent : P.LineHi, 1, 11, 4),
            Click = act,
            Modulate = new Color(1f, 1f, 1f, dimmed ? 0.5f : 1f),
        };
        h.AddChild(K.Text(text, 12, fg, active ? 600 : 500));
        return h;
    }

    static Control TimeInput(string val, Action<string> onValid)
    {
        var f = new Field1("HH:MM", 12.5f, val) { MaxLength = 5 };
        Form.Box(f);
        f.CustomMinimumSize = new Vector2(72, 30);
        f.TextSubmitted += s => Apply(s);
        f.FocusExited += () => Apply(f.Text);
        void Apply(string s)
        {
            var m = System.Text.RegularExpressions.Regex.Match(s.Trim(), @"^([01]?\d|2[0-3]):([0-5]\d)$");
            if (m.Success) onValid($"{int.Parse(m.Groups[1].Value):00}:{m.Groups[2].Value}");
            else f.Text = val;
        }
        return f;
    }

    static Hit LinkRow(string icon, string text, Action act)
    {
        var r = K.H(8);
        r.AddChild(Icons.Rect(icon, 14, P.Muted));
        r.AddChild(K.Text(text, 12.5f, P.Text, 500).Grow());
        r.AddChild(Icons.Rect("lucide:chevron-right", 14, P.Muted));
        var h = new Hit
        {
            Normal = K.Box(P.CardSoft, 8, P.Line, 1, 10, 6),
            Hover = K.Box(P.Bg2, 8, P.LineHi, 1, 10, 6),
            Click = act,
        };
        h.AddChild(r);
        return h;
    }
}
