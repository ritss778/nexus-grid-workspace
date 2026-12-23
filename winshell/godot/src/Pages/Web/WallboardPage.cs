// Always-dark TV operations wallboard (web: pages/Wallboard.tsx).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/wallboard")]
public partial class WallboardPage : Live
{
    protected override string Title => "Wallboard";
    protected override string HeadIcon => "lucide:monitor";
    protected override double Every => 0; // managed by internal 30 s timer so stale/age/countdown stay exact

    const int SlideSeconds = 20;
    const double PollSeconds = 30;
    const double StaleSeconds = 120;

    static (string Label, string Tz)[] Clocks = Array.Empty<(string, string)>();        // the sites of Settings, sent by the server

    static readonly (int X, int Y)[] DriftOffsets =
    {
        (0, 0), (2, 0), (2, 2), (0, 2), (-1, 1), (-1, -1), (1, -1),
    };

    // Always-dark wallboard palette (web: wallboard.css, readable from 4 m)
    static readonly Color BgDark = Tokens.Hex("#070b12");
    static readonly Color CardDark = Tokens.Hex("#0f1623");
    static readonly Color CardDark2 = Tokens.Hex("#151f30");
    static readonly Color CardBorder = Tokens.Hex("#243249");
    static readonly Color TextHi = Tokens.Hex("#f5f7fb");
    static readonly Color TextLo = Tokens.Hex("#9eb0c9");
    static readonly Color ColOk = Tokens.Hex("#34d399");
    static readonly Color ColWarn = Tokens.Hex("#fbbf24");
    static readonly Color ColCrit = Tokens.Hex("#f87171");
    static readonly Color ColInfo = Tokens.Hex("#58a6ff");

    int _slideIdx;
    int _countdown = SlideSeconds;
    bool _paused;
    bool _showCtl = true;
    bool _polling;
    string _pollErr = "";
    DateTimeOffset? _lastGood;
    double _secAcc, _pollAcc, _ctlAcc, _driftAcc;
    int _driftIdx;
    WallboardCanvas? _canvas;
    Control? _ctlBar;
    Label? _clockLbl, _statusLbl, _footLbl;
    HBoxContainer? _dotsBox;

    protected override async Task Load()
    {
        await PollOnce();
    }

    async Task PollOnce()
    {
        if (_polling) return;
        _polling = true;
        var (d, err, st) = await Api.Call("GET", "/api/ops/wallboard");
        _polling = false;
        if (!IsInstanceValid(this)) return;
        if (err == "")
        {
            D["d"] = d; Clocks = d.Rows("clocks").Select(c => (c.Txt("label"), c.Txt("tz", "UTC"))).ToArray();
            _lastGood = DateTimeOffset.Now;
            _pollErr = "";
            if (!Loaded) { Loaded = true; Redraw(); }
            else RefreshUi();
        }
        else
        {
            _pollErr = err != "" ? err : "Could not load wallboard data.";
            if (!Loaded && Err == "") { Err = _pollErr; ErrTitle = st == 403 ? "Not for your account" : ""; }
            if (Loaded) RefreshUi();
        }
    }

    static bool? OptBool(JsonNode? n, string k)
    {
        if (n?[k] is JsonValue v)
        {
            if (v.TryGetValue<bool>(out var b)) return b;
            if (v.TryGetValue<string>(out var s))
            {
                if (bool.TryParse(s, out var bs)) return bs;
            }
        }
        return null;
    }

    static double? OptDbl(JsonNode? n, string k)
    {
        if (n?[k] is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d) && double.IsFinite(d)) return d;
            if (v.TryGetValue<long>(out var l)) return l;
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<string>(out var s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var sd) && double.IsFinite(sd)) return sd;
        }
        return null;
    }

    static double[] ReadNums(JsonNode? n, string k)
    {
        var arr = n.List(k);
        var list = new List<double>(arr.Count);
        foreach (var x in arr)
        {
            if (x is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d)) list.Add(d);
            else if (x is JsonValue vl && vl.TryGetValue<long>(out var l)) list.Add(l);
        }
        return list.ToArray();
    }

    static string FormatClock(string tzId, DateTimeOffset now)
    {
        try { return TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(tzId)).ToString("HH:mm", CultureInfo.InvariantCulture); }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException) { return "—"; }
    }

    static string Pct(double? v) => v is double d && double.IsFinite(d) ? $"{Math.Round(d):0}%" : "—";

    static string FormatBackup(double? h)
    {
        if (h is not double v || !double.IsFinite(v)) return "—";
        if (v < 1) return "< 1 h ago";
        if (v < 48) return $"{Math.Round(v):0} h ago";
        return $"{Math.Round(v / 24):0} d ago";
    }

    static (string cls, string label) StorageState(double used)
    {
        if (used > 95) return ("crit", "Critical");
        if (used > 85) return ("warn", "High");
        return ("ok", "OK");
    }

    static string SlideTitle(string id) => id switch
    {
        "overview" => "Overview",
        "erp" => "ERP servers",
        "server" => "Server and storage",
        "network" => "Internet and security",
        _ => "Overview",
    };

    List<string> Slides()
    {
        var d = D["d"];
        if (d == null) return new List<string> { "overview" };
        var list = new List<string> { "overview" };
        if (d.Rows("erp").Count > 0) list.Add("erp");
        if (d["server"] is JsonObject || d.Rows("storage").Count > 0) list.Add("server");
        if (d["internet"] is JsonObject || d["security"] is JsonObject || (d["alerts"] as JsonObject).Rows("kinds").Count > 0) list.Add("network");
        return list;
    }

    static (string word, string cls) ComputeOverallState(JsonNode? d)
    {
        if (d == null) return ("No data", "none");
        var erp = d.Rows("erp");
        var storage = d.Rows("storage");
        var server = d["server"] as JsonObject;
        var services = d["services"] as JsonObject;
        var alerts = d["alerts"] as JsonObject;

        bool hasAny = erp.Any(e => OptBool(e, "up") != null)
            || server != null
            || storage.Count > 0
            || services != null
            || alerts != null;
        if (!hasAny) return ("No data", "none");

        bool erpDown = erp.Any(e => OptBool(e, "up") == false);
        bool critAlerts = alerts != null && alerts.Num("critical") > 0;
        bool storCrit = storage.Any(s => (OptDbl(s, "used") ?? 0) > 95);
        if (erpDown || critAlerts || storCrit) return ("Problem", "crit");

        bool warnAlerts = alerts != null && alerts.Num("warning") > 0;
        bool svcDown = services != null && (services.List("down").Count > 0 || services.Num("up") < services.Num("total"));
        bool oldBackup = erp.Any(e => OptDbl(e, "backup_hours") is double bh && bh > 24);
        bool storWarn = storage.Any(s => (OptDbl(s, "used") ?? 0) > 85);
        if (warnAlerts || svcDown || oldBackup || storWarn) return ("Attention", "warn");

        return ("All good", "ok");
    }

    static Color StateColor(string cls) => cls switch
    {
        "ok" => ColOk,
        "warn" => ColWarn,
        "crit" => ColCrit,
        _ => TextLo,
    };

    bool IsStale() => _lastGood.HasValue && (DateTimeOffset.Now - _lastGood.Value).TotalSeconds > StaleSeconds;

    void GoSlide(int nextIdx)
    {
        var slides = Slides();
        if (slides.Count == 0) return;
        _slideIdx = ((nextIdx % slides.Count) + slides.Count) % slides.Count;
        _countdown = SlideSeconds;
        RefreshUi();
    }

    void BumpControls()
    {
        _showCtl = true;
        _ctlAcc = 0;
        if (_ctlBar != null && IsInstanceValid(_ctlBar)) _ctlBar.Modulate = Colors.White;
    }

    static bool IsFullscreen()
    {
        var m = DisplayServer.WindowGetMode();
        return m is DisplayServer.WindowMode.Fullscreen or DisplayServer.WindowMode.ExclusiveFullscreen;
    }

    void ToggleFullscreen()
    {
        DisplayServer.WindowSetMode(IsFullscreen() ? DisplayServer.WindowMode.Windowed : DisplayServer.WindowMode.Fullscreen);
        RefreshUi();
    }

    void CloseWallboard()
    {
        if (IsFullscreen()) DisplayServer.WindowSetMode(DisplayServer.WindowMode.Windowed);
        Back();
    }

    public override void _Input(InputEvent e)
    {
        if (!IsVisibleInTree()) return;
        if (e is InputEventMouseMotion || e is InputEventScreenTouch)
        {
            BumpControls();
            return;
        }
        if (e is InputEventKey { Pressed: true, Echo: false } k)
        {
            if (GetViewport().GuiGetFocusOwner() is LineEdit or TextEdit) return;
            var slides = Slides();
            int safeIdx = slides.Count > 0 ? _slideIdx % slides.Count : 0;
            if (k.Keycode == Key.Right) { GoSlide(safeIdx + 1); BumpControls(); GetViewport().SetInputAsHandled(); }
            else if (k.Keycode == Key.Left) { GoSlide(safeIdx - 1); BumpControls(); GetViewport().SetInputAsHandled(); }
            else if (k.Keycode == Key.Space) { _paused = !_paused; BumpControls(); RefreshUi(); GetViewport().SetInputAsHandled(); }
            else if (k.Keycode == Key.F) { ToggleFullscreen(); GetViewport().SetInputAsHandled(); }
            else if (k.Keycode == Key.Escape) { CloseWallboard(); GetViewport().SetInputAsHandled(); }
        }
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (!IsVisibleInTree()) return;

        // Browser Screen Wake Lock has no direct Godot desktop equivalent.
        _pollAcc += delta;
        if (_pollAcc >= PollSeconds)
        {
            _pollAcc = 0;
            _ = PollOnce();
        }

        _ctlAcc += delta;
        if (_showCtl && _ctlAcc >= 4.0)
        {
            _showCtl = false;
            if (_ctlBar != null && IsInstanceValid(_ctlBar)) _ctlBar.Modulate = new Color(1, 1, 1, 0);
        }

        _driftAcc += delta;
        if (_driftAcc >= 60.0)
        {
            _driftAcc = 0;
            _driftIdx = (_driftIdx + 1) % DriftOffsets.Length;
            if (_canvas != null && IsInstanceValid(_canvas))
                _canvas.Drift = new Vector2(DriftOffsets[_driftIdx].X, DriftOffsets[_driftIdx].Y);
        }

        _secAcc += delta;
        if (_secAcc >= 1.0)
        {
            _secAcc -= 1.0;
            var slides = Slides();
            if (slides.Count > 1 && !_paused)
            {
                if (_countdown <= 1)
                {
                    _slideIdx = (_slideIdx + 1) % slides.Count;
                    _countdown = SlideSeconds;
                }
                else _countdown--;
            }
            RefreshUi();
        }
    }

    void RefreshUi()
    {
        var d = D["d"];
        var slides = Slides();
        int safeIdx = slides.Count > 0 ? _slideIdx % slides.Count : 0;
        var active = slides[safeIdx];
        var now = DateTimeOffset.Now;

        if (_clockLbl != null && IsInstanceValid(_clockLbl))
            _clockLbl.Text = FormatClock(Clocks.Length > 0 ? Clocks[0].Tz : TimeZoneInfo.Local.Id, now);
        if (_statusLbl != null && IsInstanceValid(_statusLbl))
            _statusLbl.Text = _paused ? "Paused" : slides.Count > 1 ? $"Next in {_countdown} s" : "Live";

        if (_footLbl != null && IsInstanceValid(_footLbl))
        {
            string age = _lastGood.HasValue ? $"Updated {Math.Max(0, (int)Math.Round((now - _lastGood.Value).TotalSeconds))} s ago" : "Waiting for update";
            string next = slides.Count > 1 && !_paused ? $" · Next slide in {_countdown} s" : "";
            _footLbl.Text = age + next;
        }

        if (_canvas != null && IsInstanceValid(_canvas))
            _canvas.UpdateState(d, active, IsStale(), _lastGood, _pollErr, now);

        if (_dotsBox != null && IsInstanceValid(_dotsBox))
        {
            foreach (var c in _dotsBox.GetChildren()) c.QueueFree();
            for (int i = 0; i < slides.Count; i++)
            {
                int idx = i;
                bool on = i == safeIdx;
                var dot = new Hit
                {
                    Normal = K.Box(on ? ColInfo : Tokens.With(TextLo, 0.35f), 5),
                    Hover = K.Box(on ? ColInfo : TextLo, 5),
                    CustomMinimumSize = new Vector2(on ? 28 : 10, 10),
                    Tip = SlideTitle(slides[i]),
                    Click = () => { GoSlide(idx); BumpControls(); },
                };
                _dotsBox.AddChild(dot);
            }
        }
    }

    protected override void View(U u)
    {
        var d = D["d"];
        var slides = Slides();
        int safeIdx = slides.Count > 0 ? _slideIdx % slides.Count : 0;
        var active = slides[safeIdx];
        var now = DateTimeOffset.Now;

        // Always-dark outer frame
        var rootV = K.V(12);
        rootV.SizeFlagsHorizontal = SizeFlags.ExpandFill;

        // Top bar with slide title, main site clock, countdown, and auto-hiding controls
        var topRow = K.H(12);
        var titleLbl = K.Text(SlideTitle(active), 28, TextHi, 700);
        titleLbl.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        topRow.AddChild(titleLbl);

        _clockLbl = K.Text(FormatClock(Clocks.Length > 0 ? Clocks[0].Tz : TimeZoneInfo.Local.Id, now), 20, TextHi, 650);
        _statusLbl = K.Text(_paused ? "Paused" : slides.Count > 1 ? $"Next in {_countdown} s" : "Live", 14, TextLo, 500);
        topRow.AddChild(_clockLbl.Center());
        topRow.AddChild(_statusLbl.Center());

        // Toolbar controls (idle-hide after 4 s)
        var ctl = K.H(6);
        ctl.AddChild(WbBtn(_paused ? "lucide:play" : "lucide:pause", _paused ? "Resume rotation" : "Pause rotation", () => { _paused = !_paused; BumpControls(); Redraw(); }));
        if (slides.Count > 1)
        {
            ctl.AddChild(WbBtn("lucide:chevron-left", "Previous slide", () => { GoSlide(safeIdx - 1); BumpControls(); Redraw(); }));
            ctl.AddChild(WbBtn("lucide:chevron-right", "Next slide", () => { GoSlide(safeIdx + 1); BumpControls(); Redraw(); }));
        }
        ctl.AddChild(WbBtn(IsFullscreen() ? "lucide:minimize-2" : "lucide:maximize-2", IsFullscreen() ? "Exit full screen" : "Full screen", () => { ToggleFullscreen(); Redraw(); }));
        ctl.AddChild(WbBtn("lucide:x", "Close wallboard", CloseWallboard));
        _ctlBar = ctl;
        _ctlBar.Modulate = _showCtl ? Colors.White : new Color(1, 1, 1, 0);
        topRow.AddChild(ctl.Center());
        rootV.AddChild(topRow);

        // Stale banner (wallboard.css .wb-stale-banner)
        if (IsStale() && _lastGood.HasValue)
        {
            var staleLbl = K.Text($"Not updated since {_lastGood.Value.LocalDateTime:HH:mm}", 18, Tokens.Hex("#ffe4e6"), 700);
            staleLbl.HorizontalAlignment = HorizontalAlignment.Center;
            var staleBox = K.Panel(K.Box(Tokens.Hex("#451217"), 14, ColCrit, 2, 18, 12), staleLbl);
            rootV.AddChild(staleBox);
        }

        if (d == null && _pollErr != "")
        {
            var ev = K.V(6);
            ev.AddChild(K.Text("Could not load wallboard", 22, TextHi, 700));
            ev.AddChild(K.Text(_pollErr, 14, TextLo));
            ev.AddChild(U.Small("Try again", () => _ = PollOnce(), "lucide:refresh-cw"));
            rootV.AddChild(K.Panel(K.Box(CardDark, 14, CardBorder, 1, 24, 24), ev));
        }
        else if (d == null)
        {
            rootV.AddChild(K.Panel(K.Box(CardDark, 14, CardBorder, 1, 24, 24), K.Text("Loading…", 18, TextLo, 500)));
        }
        else
        {
            _canvas = new WallboardCanvas(d, active, IsStale(), _lastGood, _pollErr, now)
            {
                CustomMinimumSize = new Vector2(0, 500),
                SizeFlagsHorizontal = SizeFlags.ExpandFill,
                Drift = new Vector2(DriftOffsets[_driftIdx].X, DriftOffsets[_driftIdx].Y),
            };
            rootV.AddChild(_canvas);
        }

        // Footer: slide dots + updated age
        var foot = K.H(12);
        _dotsBox = K.H(8);
        _dotsBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        foot.AddChild(_dotsBox.Center());
        string age = _lastGood.HasValue ? $"Updated {Math.Max(0, (int)Math.Round((now - _lastGood.Value).TotalSeconds))} s ago" : "Waiting for update";
        string next = slides.Count > 1 && !_paused ? $" · Next slide in {_countdown} s" : "";
        _footLbl = K.Text(age + next, 13, TextLo, 500);
        foot.AddChild(_footLbl.Center());
        rootV.AddChild(foot);

        // Populate dots right away
        for (int i = 0; i < slides.Count; i++)
        {
            int idx = i;
            bool on = i == safeIdx;
            var dot = new Hit
            {
                Normal = K.Box(on ? ColInfo : Tokens.With(TextLo, 0.35f), 5),
                Hover = K.Box(on ? ColInfo : TextLo, 5),
                CustomMinimumSize = new Vector2(on ? 28 : 10, 10),
                Tip = SlideTitle(slides[i]),
                Click = () => { GoSlide(idx); BumpControls(); Redraw(); },
            };
            _dotsBox.AddChild(dot);
        }

        var shell = K.Panel(K.Box(BgDark, 16, CardBorder, 1, 22, 18), rootV);
        shell.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Add(shell);
    }

    static Hit WbBtn(string icon, string tip, Action click)
    {
        var h = new Hit
        {
            Normal = K.Box(CardDark, 8, CardBorder),
            Hover = K.Box(Tokens.Hex("#1e293b"), 8, Tokens.Hex("#3b4c68")),
            Tip = tip,
            Click = click,
            CustomMinimumSize = new Vector2(36, 36),
        };
        var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore };
        cc.AddChild(Icons.Rect(icon, 18, TextHi));
        h.AddChild(cc);
        return h;
    }

    /// <summary>Custom dark TV canvas drawing Overview, ERP servers, Server &amp; storage, and Internet &amp; security slides.</summary>
    sealed partial class WallboardCanvas : Control
    {
        JsonNode? _d;
        string _slide;
        bool _stale;
        DateTimeOffset? _lastGood;
        string _err;
        DateTimeOffset _now;
        public Vector2 Drift;

        public WallboardCanvas(JsonNode? d, string slide, bool stale, DateTimeOffset? lastGood, string err, DateTimeOffset now)
        {
            _d = d; _slide = slide; _stale = stale; _lastGood = lastGood; _err = err; _now = now;
            MouseFilter = MouseFilterEnum.Ignore;
            ClipContents = true;
            Resized += QueueRedraw;
        }

        public void UpdateState(JsonNode? d, string slide, bool stale, DateTimeOffset? lastGood, string err, DateTimeOffset now)
        {
            _d = d; _slide = slide; _stale = stale; _lastGood = lastGood; _err = err; _now = now;
            QueueRedraw();
        }

        void DrawCard(Rect2 r, Color? borderOverride = null)
        {
            DrawStyleBox(K.Box(CardDark, 14, borderOverride ?? CardBorder, 1), r);
        }

        void DrawTxt(string s, Vector2 pos, float sz, Color c, int w = 400, float maxW = -1, HorizontalAlignment align = HorizontalAlignment.Left)
        {
            var f = Fonts.Get(w);
            DrawString(f, pos, s, align, maxW, (int)MathF.Round(sz), c);
        }

        void DrawSpark(double[] pts, Rect2 r, Color color)
        {
            if (pts.Length < 2) return;
            double max = pts.Max(), min = pts.Min(), span = max - min;
            if (span <= 1e-9) span = 1;
            var line = new Vector2[pts.Length];
            var poly = new Vector2[pts.Length + 2];
            for (int i = 0; i < pts.Length; i++)
            {
                float x = r.Position.X + (i / (float)(pts.Length - 1)) * r.Size.X;
                float y = r.End.Y - 4 - (float)((pts[i] - min) / span) * (r.Size.Y - 12);
                line[i] = new Vector2(x, y);
                poly[i] = new Vector2(x, y);
            }
            poly[pts.Length] = new Vector2(r.End.X, r.End.Y);
            poly[pts.Length + 1] = new Vector2(r.Position.X, r.End.Y);
            DrawColoredPolygon(poly, Tokens.With(color, 0.16f));
            DrawPolyline(line, color, 2.2f, true);
        }

        public override void _Draw()
        {
            if (_d == null) return;
            float w = Size.X, h = Size.Y;
            if (w < 100 || h < 100) return;

            if (_stale) Modulate = new Color(1, 1, 1, 0.45f);
            else Modulate = Colors.White;

            DrawSetTransform(Drift, 0, Vector2.One);

            switch (_slide)
            {
                case "overview": DrawOverview(w, h); break;
                case "erp": DrawErp(w, h); break;
                case "server": DrawServer(w, h); break;
                case "network": DrawNetwork(w, h); break;
                default: DrawOverview(w, h); break;
            }
        }

        void DrawOverview(float w, float h)
        {
            var d = _d!;
            var (word, cls) = ComputeOverallState(d);
            var stCol = StateColor(cls);
            string sub = cls switch
            {
                "crit" => "Immediate attention needed",
                "warn" => "Check items below",
                "ok" => "All monitored systems running",
                _ => "Waiting for data",
            };

            // Hero status card (wallboard.css .wb-hero)
            var heroR = new Rect2(0, 0, w, 108);
            DrawCard(heroR);
            DrawTxt(word, new Vector2(28, 62), 50, stCol, 800, w - 56);
            DrawTxt(sub, new Vector2(30, 90), 17, TextLo, 500, w - 60);

            // 4 KPI cards
            float gy = 124, gap = 16, cw = (w - gap * 3) / 4f, ch = MathF.Max(144, h - gy - 114);
            var svc = d["services"] as JsonObject;
            var al = d["alerts"] as JsonObject;
            var req = d["requests"] as JsonObject;

            string svcVal = svc != null ? $"{svc.Num("up")} / {svc.Num("total")}" : "No data";
            Color svcCol = svc == null ? TextHi : svc.Num("up") < svc.Num("total") ? ColWarn : ColOk;
            var downList = svc != null ? svc.List("down").Select(x => x?.ToString() ?? "").Where(x => x != "").Take(3).ToList() : new List<string>();
            string svcSub = svc == null ? "—" : downList.Count > 0 ? "Down: " + string.Join(", ", downList) : "All up";

            string critVal = al != null ? al.Num("critical").ToString() : "No data";
            Color critCol = al == null ? TextHi : al.Num("critical") > 0 ? ColCrit : ColOk;

            string warnVal = al != null ? al.Num("warning").ToString() : "No data";
            Color warnCol = al == null ? TextHi : al.Num("warning") > 0 ? ColWarn : ColOk;

            string reqVal = req != null ? req.Num("open").ToString() : "No data";

            (string lbl, string val, Color col, string s)[] cards =
            {
                ("Services", svcVal, svcCol, svcSub),
                ("Critical alerts", critVal, critCol, "active now"),
                ("Warnings", warnVal, warnCol, "active now"),
                ("Open requests", reqVal, TextHi, "waiting"),
            };

            for (int i = 0; i < 4; i++)
            {
                var r = new Rect2(i * (cw + gap), gy, cw, ch);
                DrawCard(r);
                DrawTxt(cards[i].lbl, new Vector2(r.Position.X + 20, r.Position.Y + 34), 15, TextLo, 600, cw - 40);
                DrawTxt(cards[i].val, new Vector2(r.Position.X + 20, r.Position.Y + ch * 0.56f), 40, cards[i].col, 750, cw - 40);
                DrawTxt(cards[i].s, new Vector2(r.Position.X + 20, r.End.Y - 22), 14, TextLo, 400, cw - 40);
            }

            // site clocks
            float cy = h - 92, ckw = (w - gap * Math.Max(0, Clocks.Length - 1)) / Math.Max(1, Clocks.Length), ckh = 82;
            for (int i = 0; i < Clocks.Length; i++)
            {
                var r = new Rect2(i * (ckw + gap), cy, ckw, ckh);
                DrawCard(r);
                DrawTxt(FormatClock(Clocks[i].Tz, _now), new Vector2(r.Position.X + 16, r.Position.Y + 42), 28, TextHi, 700, ckw - 32);
                DrawTxt(Clocks[i].Label, new Vector2(r.Position.X + 16, r.End.Y - 14), 14, TextLo, 500, ckw - 32);
            }
        }

        void DrawErp(float w, float h)
        {
            var erp = _d.Rows("erp");
            if (erp.Count == 0)
            {
                DrawTxt("No ERP server data", new Vector2(12, 60), 22, TextLo, 500);
                return;
            }
            int cols = erp.Count <= 2 ? Math.Max(1, erp.Count) : erp.Count <= 4 ? 2 : 3;
            int rows = (int)Math.Ceiling(erp.Count / (float)cols);
            float gap = 16, cw = (w - gap * (cols - 1)) / cols, ch = Math.Min(230, (h - gap * (rows - 1)) / rows);

            for (int i = 0; i < erp.Count; i++)
            {
                var e = erp[i];
                int cx = i % cols, ry = i / cols;
                var r = new Rect2(cx * (cw + gap), ry * (ch + gap), cw, ch);
                bool? up = OptBool(e, "up");
                Color border = up == true ? Tokens.With(ColOk, 0.5f) : up == false ? Tokens.With(ColCrit, 0.7f) : CardBorder;
                DrawCard(r, border);

                DrawTxt(e.Txt("name"), new Vector2(r.Position.X + 20, r.Position.Y + 36), 22, TextHi, 700, cw - 130);
                string bTxt = up == true ? "Up" : up == false ? "Down" : "No data";
                Color bCol = up == true ? ColOk : up == false ? ColCrit : TextLo;
                var br = new Rect2(r.End.X - 98, r.Position.Y + 14, 78, 30);
                DrawStyleBox(K.Box(Tokens.With(bCol, 0.16f), 8, Tokens.With(bCol, 0.55f), 1), br);
                DrawTxt(bTxt, new Vector2(br.Position.X, br.Position.Y + 20), 13, bCol, 700, br.Size.X, HorizontalAlignment.Center);

                double? mem = OptDbl(e, "memory"), disk = OptDbl(e, "disk"), bh = OptDbl(e, "backup_hours");
                bool? cloud = OptBool(e, "cloud_ok");

                Color memCol = mem > 90 ? ColCrit : mem > 80 ? ColWarn : TextHi;
                Color diskCol = disk > 95 ? ColCrit : disk > 85 ? ColWarn : TextHi;
                Color bkCol = bh > 24 ? ColWarn : TextHi;
                Color clCol = cloud == true ? ColOk : cloud == false ? ColCrit : TextHi;

                float my = r.Position.Y + 86, halfW = (cw - 48) / 2f;
                DrawKv(new Vector2(r.Position.X + 20, my), halfW, "Memory", Pct(mem), memCol);
                DrawKv(new Vector2(r.Position.X + 28 + halfW, my), halfW, "Disk", Pct(disk), diskCol);
                DrawKv(new Vector2(r.Position.X + 20, my + 68), halfW, "Last backup", FormatBackup(bh), bkCol);
                DrawKv(new Vector2(r.Position.X + 28 + halfW, my + 68), halfW, "Cloud copy", cloud == true ? "OK" : cloud == false ? "Failed" : "—", clCol);
            }
        }

        void DrawKv(Vector2 p, float w, string lbl, string val, Color col)
        {
            DrawTxt(lbl, new Vector2(p.X, p.Y), 13, TextLo, 500, w);
            DrawTxt(val, new Vector2(p.X, p.Y + 32), 26, col, 700, w);
        }

        void DrawServer(float w, float h)
        {
            var d = _d!;
            var srv = d["server"] as JsonObject;
            var stor = d.Rows("storage").OrderByDescending(s => OptDbl(s, "used") ?? 0).ToList();
            float gap = 18, lw = (w - gap) * 0.42f, rw = w - gap - lw;

            if (srv != null)
            {
                float ch = (h - gap) / 2f;
                double cpu = OptDbl(srv, "cpu") ?? 0;
                double mem = OptDbl(srv, "memory") ?? 0;

                var r1 = new Rect2(0, 0, lw, ch);
                DrawCard(r1);
                DrawTxt("CPU", new Vector2(22, 34), 16, TextLo, 600);
                DrawTxt(Pct(cpu), new Vector2(22, 92), 48, cpu > 90 ? ColCrit : cpu > 75 ? ColWarn : TextHi, 750);
                var spark = ReadNums(srv, "spark");
                if (spark.Length >= 2)
                    DrawSpark(spark, new Rect2(20, 114, lw - 40, Math.Max(40, ch - 134)), ColInfo);

                var r2 = new Rect2(0, ch + gap, lw, ch);
                DrawCard(r2);
                DrawTxt("Memory", new Vector2(22, r2.Position.Y + 34), 16, TextLo, 600);
                DrawTxt(Pct(mem), new Vector2(22, r2.Position.Y + 98), 48, mem > 90 ? ColCrit : mem > 80 ? ColWarn : TextHi, 750);
                DrawTxt("current usage", new Vector2(22, r2.End.Y - 24), 15, TextLo, 400);
            }
            else
            {
                var r1 = new Rect2(0, 0, lw, 160);
                DrawCard(r1);
                DrawTxt("Server", new Vector2(22, 34), 16, TextLo, 600);
                DrawTxt("No data", new Vector2(22, 96), 34, TextHi, 700);
            }

            // Storage list
            var rs = new Rect2(lw + gap, 0, rw, h);
            DrawCard(rs);
            DrawTxt("Storage", new Vector2(rs.Position.X + 22, 34), 16, TextLo, 600);
            if (stor.Count == 0)
            {
                DrawTxt("No data", new Vector2(rs.Position.X + 22, 96), 34, TextHi, 700);
                return;
            }
            float y = 62, rowH = Math.Min(68, (h - 82) / Math.Max(1, stor.Count));
            foreach (var st in stor)
            {
                double used = OptDbl(st, "used") ?? 0;
                double? freeTb = OptDbl(st, "free_tb");
                var (cls, tag) = StorageState(used);
                var col = StateColor(cls);

                DrawTxt(st.Txt("name"), new Vector2(rs.Position.X + 22, y + 18), 16, TextHi, 650, rw - 240);
                var tagPos = new Vector2(rs.Position.X + 22 + Math.Min(rw - 260, Fonts.Get(650).GetStringSize(st.Txt("name"), HorizontalAlignment.Left, -1, 16).X + 12), y + 18);
                DrawTxt(tag, tagPos, 13, col, 700);

                string right = Pct(used) + (freeTb.HasValue ? $" · {freeTb.Value:0.0} TB free" : "");
                DrawTxt(right, new Vector2(rs.Position.X + 22, y + 18), 15, TextHi, 650, rw - 44, HorizontalAlignment.Right);

                var track = new Rect2(rs.Position.X + 22, y + 30, rw - 44, 14);
                DrawStyleBox(K.Box(Tokens.Hex("#1e293b"), 7), track);
                float fillW = Math.Clamp((float)(used / 100.0), 0f, 1f) * track.Size.X;
                if (fillW > 2) DrawStyleBox(K.Box(col, 7), new Rect2(track.Position, new Vector2(fillW, track.Size.Y)));

                y += rowH;
                if (y > h - 30) break;
            }
        }

        void DrawNetwork(float w, float h)
        {
            var d = _d!;
            var net = d["internet"] as JsonObject;
            var sec = d["security"] as JsonObject;
            var al = d["alerts"] as JsonObject;
            var kinds = al.Rows("kinds").Take(6).ToList();
            float gap = 18, cw = (w - gap) / 2f;

            // Internet throughput
            var r1 = new Rect2(0, 0, cw, h);
            DrawCard(r1);
            DrawTxt("Internet throughput", new Vector2(22, 34), 16, TextLo, 600);
            if (net != null)
            {
                double down = OptDbl(net, "down") ?? 0, up = OptDbl(net, "up") ?? 0;
                DrawKv(new Vector2(22, 74), (cw - 56) / 2f, "Download", $"{Math.Round(down):0} Mbit/s", TextHi);
                DrawKv(new Vector2(34 + (cw - 56) / 2f, 74), (cw - 56) / 2f, "Upload", $"{Math.Round(up):0} Mbit/s", TextHi);
                var spark = ReadNums(net, "spark");
                if (spark.Length >= 2)
                    DrawSpark(spark, new Rect2(20, 148, cw - 40, Math.Max(100, h - 178)), ColOk);
            }
            else
            {
                DrawTxt("No data", new Vector2(22, 96), 34, TextHi, 700);
            }

            // Security & Alert kinds
            var r2 = new Rect2(cw + gap, 0, cw, h);
            DrawCard(r2);
            DrawTxt("Security", new Vector2(r2.Position.X + 22, 34), 16, TextLo, 600);
            if (sec != null)
            {
                long blocked = (long)(OptDbl(sec, "blocked") ?? 0);
                long attacks = (long)(OptDbl(sec, "attacks_24h") ?? 0);
                DrawKv(new Vector2(r2.Position.X + 22, 74), (cw - 56) / 2f, "Blocked addresses", blocked.ToString("N0"), TextHi);
                DrawKv(new Vector2(r2.Position.X + 34 + (cw - 56) / 2f, 74), (cw - 56) / 2f, "Attacks (24 h)", attacks.ToString("N0"), attacks > 0 ? ColWarn : ColOk);
            }
            else
            {
                DrawTxt("No data", new Vector2(r2.Position.X + 22, 96), 34, TextHi, 700);
            }

            if (kinds.Count > 0)
            {
                float ky = 172;
                DrawTxt("Alert kinds", new Vector2(r2.Position.X + 22, ky), 15, TextLo, 600);
                ky += 22;
                foreach (var k in kinds)
                {
                    var kr = new Rect2(r2.Position.X + 22, ky, cw - 44, 38);
                    DrawStyleBox(K.Box(Tokens.Hex("#162033"), 8, CardBorder, 1), kr);
                    DrawTxt(k.Txt("name"), new Vector2(kr.Position.X + 14, kr.Position.Y + 25), 15, TextHi, 500, kr.Size.X - 80);
                    DrawTxt(k.Num("count").ToString(), new Vector2(kr.Position.X + 14, kr.Position.Y + 25), 16, ColInfo, 700, kr.Size.X - 28, HorizontalAlignment.Right);
                    ky += 46;
                    if (ky > h - 42) break;
                }
            }
        }
    }
}
