// The cards on Home (web: components/HomeCards.tsx, HomeFeatureCards.tsx, QuickLinks.tsx, Overnight.tsx, DeskStrip.tsx,
// PrivateCards.tsx, HomeWidgets.tsx). A card without anything to say returns null and takes no room, as on the web.
using Godot;

namespace Nexus.Shell.Pages;

public partial class HomePage
{
    int _focusMin = 25; double _focusLeft = 25 * 60; bool _focusOn; Label? _clock; string _note = "", _alertSev = "all", _punchErr = ""; bool _punching, _nightAll, _linksEdit; readonly HashSet<string> _wished = new(); readonly Dictionary<string, double> _cool = new();

    List<Slot> Slots()
    {
        bool V(params string[] v) => v.Contains(_view); bool mine = V("all", "focus"), ops = Staff && V("all", "ops"); var tabs = Departments(); var priv = Data("cards").Rows("items"); var panels = Api.Me?["layout"].List("home_panels").Select(x => x?.ToString()).ToHashSet() ?? new(); var jump = Consoles();
        return new List<Slot>
        {
            new("wf", "Requests & approvals", "left", mine, Requests), new("my-hr", "My HR", "right", mine, MyHr), new("attendance", "Attendance", "right", mine, Attendance), new("trips", "My trips", "left", mine, Trips),
            new("stores", "Stores", "right", mine, Stores), new("expiry", "Expiring documents", "right", mine, Expiry), new("alerts", "Alert triage", "left", ops && Alerts, AlertCard), new("requests", "Requests", "left", ops, Approvals),
            new("your-day", "Your day", "left", mine, YourDay), new("my-tasks", "My tasks", "left", mine && Api.Can("tab:tickets"), MyTasks), new("desk", "Desk and overnight", "left", ops, Desk), new("now-playing", "Now playing", "right", mine && Music.Allowed, NowPlaying), new("focus-notes", "Focus and notes", "right", mine, FocusNotes),
            new("pulse", "Company Pulse", "right", mine, Pulse), new("consoles", "Pinned & recent consoles", "right", Staff && jump.Count > 0, () => Card("Pinned & recent consoles", "layout-grid", "/control", "All consoles", b => Links(b, jump.Select(j => (j.icon, j.title, "/consoles/" + j.key))))),
            new("dept", "Department workspaces", "right", tabs.Count > 0, () => Card("Department workspaces", "layers", "", "", b => Links(b, tabs.Select(t => (t.Txt("icon", "layers"), t.Txt("label"), "/t/" + t.Txt("key")))), K.Text(Api.Me?["layout"].Txt("name") ?? "", 11.5f, P.Muted))),
            new("personal", "Personal", "right", priv.Count > 0, () => Private(priv)), new("switches", "Company switches", "right", Super && Data("switches").Rows("switches").Count > 0, Switches), new("tools", "Workplace tools", "right", !Staff || panels.Contains("for-you"), Tools),
            new("quick-links", "Quick links", "right", true, QuickLinks), new("kpi", "Key numbers", "right", !Staff, KeyNumbers),
        };
    }

    Control NowPlaying() => Card("Now Playing", "music", "", "", b => { var box = K.V(0); b.Add(box); string was = ""; void Fill() { if (!IsInstanceValid(box)) { Native.Sys.Changed -= Later; return; } if (was == Shell.MusicUi.State) return; was = Shell.MusicUi.State; foreach (var c in box.GetChildren()) { box.RemoveChild(c); c.QueueFree(); } box.AddChild(Shell.MusicUi.Now()); } void Later() => Callable.From(Fill).CallDeferred(); Fill(); Native.Sys.Changed += Later; }, U.Small("Queue", Shell.MusicUi.Open, "lucide:list"));

    // ---------- the common frame ----------
    static float CardPad => 18;
    Control Card(string title, string icon, string to, string action, Action<U> body, Control? extra = null)
    {
        var v = K.V(0); var h = K.H(9); var ic = K.Panel(K.Box(P.Bg2, 9, P.Line), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }); ic.GetChild(0).AddChild(Icons.Rect(icon, 15, P.Text2)); h.AddChild(ic.Fixed(28, 28).Center()); h.AddChild(K.Text(title, 14, P.Text, 650).Ellipsis()); if (extra != null) h.AddChild(extra.Center());
        if (to != "") { var l = new Hit { Click = () => Go?.Invoke(to) }; var r = K.H(3); r.AddChild(K.Text(action == "" ? "Open" : action, 12.5f, P.AccentInk, 600)); r.AddChild(Icons.Rect("chevron", 12, P.AccentInk)); l.AddChild(r); h.AddChild(l.Center()); }
        v.AddChild(h); v.AddChild(K.Spacer(0, 12)); v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }); v.AddChild(K.Spacer(0, 24)); var b = K.V(12); body(new U(b, this)); v.AddChild(b);
        var p = K.Panel(K.Box(Tokens.With(P.Card, 0.92f), 12, P.Line, 1, CardPad, 16), v); p.SizeFlagsHorizontal = SizeFlags.ExpandFill; return p;
    }
    /// <summary>A number with a small label under it, in a sunken box (.wf-home-stat, .hr-home-stat, …).</summary>
    Control Stat(string big, string small, string to, string tone = "", float size = 22, bool mono = true)
    {
        var c = U.Tone(tone); var h = new Hit { Normal = K.Box(c is Color t ? Tokens.Mix(P.Card, t, 0.08f) : P.Bg2, 8, c is Color x ? Tokens.Mix(P.Line, x, 0.5f) : P.Line), Hover = K.Box(P.CardSoft, 8, P.LineHi), Click = () => Go?.Invoke(to) };
        var v = K.V(4); var b = U.Wrap(big, size, P.Text, 700); if (mono) b.LabelSettings.Font = Fonts.MonoBold; b.LabelSettings.LineSpacing = -4; v.AddChild(b); v.AddChild(U.Wrap(small, 12, P.Muted)); h.AddChild(K.Pad(12, 9, 12, 9, v)); return h;
    }
    static Control Pair(params Control[] c) { var g = new AutoGrid(110, 8, 2); foreach (var x in c) g.AddChild(x); return g; }
    Hit Quick(string icon, string label, Action act, bool wide = true) { var h = new Hit { Normal = K.Box(P.Card, 8, P.Line), Hover = K.Box(P.CardSoft, 8, P.LineHi), Click = act, CustomMinimumSize = new Vector2(0, 36) }; var r = K.H(8); r.AddChild(Icons.Rect(icon, 15, P.Muted)); var l = K.Text(label, 13, P.Text, 600); r.AddChild(wide ? l.Ellipsis() : l); h.AddChild(K.Pad(10, 0, 10, 0, r)); return h; }
    /// <summary>.st-row: dot, bold line, small line, then a pill or a button.</summary>
    Control Row(string tone, string title, string sub, string to, Control? right = null, string icon = "")
    {
        var h = new Hit { Normal = K.Box(P.CardSoft, 12, P.Line), Hover = to == "" ? null : K.Box(P.CardSoft.Lightened(0.03f), 12, P.LineHi), Click = to == "" ? null : () => Go?.Invoke(to) }; if (to == "") h.MouseDefaultCursorShape = CursorShape.Arrow;
        var r = K.H(10); r.AddChild(U.Dot(tone == "" ? "accent" : tone)); if (icon != "") r.AddChild(Icons.Rect(icon, 14, P.Text)); var t = K.V(1); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.AddChild(K.Text(title, 13, P.Text, 600).Ellipsis()); if (sub != "") t.AddChild(K.Text(sub, 11.5f, P.Muted).Ellipsis()); r.AddChild(t.Center()); if (right != null) r.AddChild(right.Center()); h.AddChild(K.Pad(11, 8, 11, 8, r)); return h;
    }
    static Control Pill(string text, string tone) { var c = U.Tone(tone) ?? P.Accent; return K.Panel(K.Box(Tokens.Mix(P.Card, c, 0.12f), 11, Tokens.Mix(P.Line, c, 0.48f), 1, 8, 2), K.Text(text, 11, c, 700)).Center(); }
    static Control Rows(params Control[] rows) => Rows((IEnumerable<Control>)rows);
    static Control Rows(IEnumerable<Control> rows) { var v = K.V(7); foreach (var r in rows) v.AddChild(r); return v; }
    static Control Fine(string text) { var r = K.H(8); r.AddChild(Icons.Rect("check", 15, P.Ok)); r.AddChild(U.Wrap(text, 13, P.Ok, 600)); return K.Panel(K.Box(Tokens.With(Tokens.Hex("#059669"), 0.09f), 12, null, 0, 14, 12), r); }
    static Control Wait(float h) => K.Panel(K.Box(P.Bg2, 8), K.Spacer(0, h));
    void Links(U b, IEnumerable<(string icon, string label, string to)> l) { var v = K.V(0); int n = 0; foreach (var (icon, label, to) in l) { if (n++ > 0) v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }); var h = new Hit { Hover = K.Box(P.CardSoft, 8), Click = () => Go?.Invoke(to), CustomMinimumSize = new Vector2(0, 40) }; var r = K.H(10); r.AddChild(Icons.Rect(icon, 15, P.Muted)); r.AddChild(K.Text(label, 13.5f, P.Text, 500).Ellipsis()); h.AddChild(K.Pad(6, 0, 6, 0, r)); v.AddChild(h); } b.Add(v); }
    static string Ago(JsonNode? n, string key) { double t = n.Dbl(key); return t <= 0 ? "" : Fmt.Ago(DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime); }

    // ---------- people's own cards ----------
    Control? Requests() => Card("Requests & approvals", "clipboard-check", "/requests", "", b =>
    {
        int todo = Data("wf").Num("todo"); b.Add(Pair(Stat($"{todo}", "waiting for you", "/requests?box=todo", todo > 0 ? "warn" : ""), Stat($"{Data("wf").Num("mine_open")}", "of yours open", "/requests?box=mine"))); b.Gap(0);
        var g = new AutoGrid(110, 7, 2); foreach (var (k, l, i) in new[] { ("cash_advance", "Cash advance", "coins"), ("expense_claim", "Expense claim", "receipt"), ("vehicle_trip", "Vehicle trip", "car"), ("hr_letter", "HR letter", "file-text") }) g.AddChild(Quick(i, l, () => Go?.Invoke("/requests?new=" + k))); b.Add(g);
    });
    Control? MyHr() => Card("My HR", "user", "/my-hr", "", b =>
    {
        var d = Data("hr"); var left = d?["leave"]?["left"]; var day = d?["attendance"].Rows("days").FirstOrDefault(); bool term = d?["attendance"].IsOn("on_terminal") == true; if (day.Txt("date") != Fmt.Iso(DateTime.Today)) day = null;
        b.Add(Pair(Stat(left != null ? $"{d?["leave"].Dbl("left"):0.##} d" : "—", "Annual leave left", "/leave", "", 20), Stat(day != null ? day.Txt("first", day.Txt("status", "Punched")) : term ? "No punch" : "No terminal", day != null ? day.Txt("status", "Today's first punch") : term ? "Today's attendance" : "Attendance", "/my-hr", "", 20)));
        var slip = d.Rows("payslips").FirstOrDefault(s => !s.IsOn("viewed")); if (slip != null) { var m = DateTime.TryParseExact(slip.Txt("month"), "yyyy-MM", Fmt.C, System.Globalization.DateTimeStyles.None, out var md) ? md.ToString("MMMM yyyy", Fmt.C) : slip.Txt("month"); var row = (Hit)Row("accent", $"{slip.Txt("kind")} · {m}", slip.Txt("name", "Ready to view"), "/my-hr", Pill("NEW", "accent")); row.Click = () => _ = Download($"/api/hr/payslips/{slip.Num("id")}/file", $"{slip.Txt("kind", "Payslip")} {slip.Txt("month")}.pdf"); b.Add(row); }
        var l = new List<Control?> { Quick("user", "My HR", () => Go?.Invoke("/my-hr"), false), Quick("calendar", "Request leave", () => Go?.Invoke("/leave"), false) }; if (d.IsOn("has_team")) l.Add(Quick("users", "My team", () => Go?.Invoke("/team"), false)); if (d.IsOn("is_hr")) l.Add(Quick("badge", "HR desk", () => Go?.Invoke("/hr"), false)); b.Gap(-2); b.Row(l.ToArray());
    });
    static readonly Dictionary<string, string> Codes = new() { ["present"] = "Present", ["late"] = "Late", ["remote"] = "Worked remotely", ["trip"] = "Business trip", ["half_day"] = "Half day", ["absent"] = "Absent", ["leave"] = "On leave", ["off"] = "Day off", ["none"] = "No record" };
    Control? Attendance() => Card("Attendance", "clock", "/attendance", "", b =>
    {
        var d = Data("att"); var t = d?["today"]; var rec = t?["record"] as JsonObject; bool inn = t.IsOn("checked_in"); var rate = d?["summary"]?["rate"];
        var first = rec.Txt("first") != "" ? rec.Txt("first") : inn ? Fmt.Time(t?["last_punch"].Txt("at")) : "—"; var sum = rec != null ? rec.Txt("status", Codes.GetValueOrDefault(rec.Txt("code"), "Recorded")) : inn ? "Checked in" : "Not checked in"; if (rec.Txt("last") != "") sum += " · out " + rec.Txt("last");
        b.Add(Pair(Stat(first, sum, "/attendance", "", 18), Stat(rate != null ? $"{d?["summary"].Dbl("rate"):0.#}%" : "—", "This month's rate", "/attendance", "", 18))); if (_punchErr != "") b.Note(_punchErr, "crit");
        var go = inn ? P.Warn : P.Ok; var fg = inn ? Tokens.Hex("#111111") : P.Dark ? P.OnAccent : Colors.White; var h = new Hit { Normal = K.Box(go, 8), Hover = K.Box(go.Lightened(0.08f), 8), Down = K.Box(go.Darkened(0.08f), 8), CustomMinimumSize = new Vector2(0, 38), Click = _punching || d == null ? null : () => _ = Punch(inn ? "out" : "in") }; if (h.Click == null) h.Modulate = new Color(1, 1, 1, 0.6f);
        var r = K.H(7); r.AddChild(Icons.Rect("clock", 14, fg)); r.AddChild(K.Text(_punching ? "Sending…" : inn ? "Check out" : "Check in", 13, fg, 700)); h.AddChild(K.Pad(14, 0, 14, 0, r));
        b.Gap(-2); b.Bar(K.Text(rec.Dbl("hours") > 0 ? $"{rec.Dbl("hours"):0.##} h today" : d?["hours"] is JsonObject hh ? $"{hh.Txt("start")}–{hh.Txt("end")}" : "Today", 12, P.SubText), h);
    });
    async Task Punch(string kind)
    {
        if (_punching) return; _punching = true; _punchErr = ""; Redraw(); var (_, err, _) = await Api.Call("POST", "/api/att/punch", new JsonObject { ["kind"] = kind, ["lat"] = null, ["lon"] = null, ["acc"] = null }); _punching = false; _punchErr = err;
        Overlay.I.Toast(err != "" ? err : kind == "in" ? "Checked in" : "Checked out", err != ""); if (IsInstanceValid(this)) { if (err == "") _ = Reload(); else Redraw(); }
    }
    Control? Trips()
    {
        var d = Data("fleet"); if (d == null) return null;
        if (!d.IsOn("admin"))
        {
            var trips = d.Rows("my_trips"); if (!d.IsOn("is_driver") || trips.Count == 0) return null; var t = trips.Find(x => x.Txt("status") == "started") ?? trips[0]; bool on = t.Txt("status") == "started"; var route = string.Join(" → ", new[] { t.Txt("origin"), t.Txt("destination") }.Where(x => x != "")); if (route == "") route = t.Txt("purpose", "Assigned trip");
            return Card("My trips", "car", "/fleet", trips.Count > 1 ? $"All {trips.Count}" : "Open", b => b.Add(b.Card(c => { c.Bar(U.T(Fmt.When(t.Txt("start_at")), 14, 700), Pill(on ? "IN PROGRESS" : t.Txt("status").ToUpperInvariant(), "accent")); c.Add(U.Wrap(route, 14.5f, P.Text, 700)); c.Faint(Fmt.Join(t.Txt("vehicle", "Vehicle to be assigned"), t.Num("pax") > 0 ? $"{t.Num("pax")} pax" : "")); c.Row(on ? U.Btn("End trip", () => Go?.Invoke("/fleet"), "square", "danger") : U.Primary("Start trip", () => Go?.Invoke("/fleet"), "play")); })));
        }
        int un = d.Num("unassigned"), off = d["by_status"].Num("off_road"); var ex = d.Rows("expiring").FirstOrDefault();
        return Card("My trips", "car", "/fleet", "Transport desk", b =>
        {
            b.Add(Pair(Stat($"{un}", $"unassigned {(un == 1 ? "trip" : "trips")}", "/fleet", un > 0 ? "warn" : ""), Stat($"{off}", $"off-road {(off == 1 ? "vehicle" : "vehicles")}", "/fleet", off > 0 ? "crit" : ""))); if (ex == null) { b.Faint("No documents expiring in the next 30 days."); return; }
            bool has = ex["days"] != null; int n = ex.Num("days"); var tone = !has ? "warn" : n <= 7 ? "crit" : n <= 30 ? "warn" : ""; b.Add(Row(tone, ex.Txt("what"), "", "/fleet", Pill(has ? n < 0 ? $"{-n}D OVERDUE" : n == 0 ? "TODAY" : $"{n}D LEFT" : $"{ex.Num("km_left")} KM", tone)));
        });
    }
    Control? Stores()
    {
        var m = Data("stock"); var o = Data("stockov"); if (m == null || o == null) return null; int low = o.Num("low"), crit = o.Num("critical_low");
        return Card("Stores & inventory", "package", "/stores", "", b => { b.Add(Pair(Stat($"{low}", "low stock", "/stores?tab=reorder", low > 0 ? "warn" : ""), Stat($"{crit}", "critical low", "/stores?tab=reorder", crit > 0 ? "crit" : ""))); if (m.IsOn("keeper")) b.Row(U.Btn("Move stock", () => Go?.Invoke("/stores?tab=move"), "swap", "primary sm"), U.Small("Reorder", () => Go?.Invoke("/stores?tab=reorder"), "shopping-cart")); });
    }
    Control? Expiry()
    {
        var all = Data("expiry").Rows("items").Concat(Data("expiryall").Rows("items")).GroupBy(x => x.Num("id")).Select(g => g.First()).OrderBy(x => x.Dbl("days_left")).ToList(); if (all.Count == 0) return null;
        return Card("Expiring documents", "calendar-clock", "/expiry", all.Count > 3 ? $"All {all.Count}" : "Open", b => b.Add(Rows(all.Take(3).Select(i => { int n = i.Num("days_left"); var tone = i.Txt("state") == "expired" ? "crit" : i.Txt("state") is "due" or "soon" ? "warn" : "ok"; return Row(tone, i.Txt("title", i.Txt("kind")), Fmt.Join(i.Txt("kind"), i.Txt("owner_name"), i.Txt("team")), "/expiry", Pill(n < 0 ? $"expired {Fmt.S(-n, "day")} ago" : $"{Fmt.S(n, "day")} left", tone)); }))));
    }
    Control? YourDay()
    {
        var d = Data("today"); if (d == null) return Card("Your Day", "calendar", "", "", b => b.Add(Wait(110))); var l = new List<Control>();
        foreach (var x in d.Rows("bookings").Take(3)) l.Add(Row("info", x.Txt("title"), $"Meeting · {Fmt.Time(x.Txt("start"))}–{Fmt.Time(x.Txt("end"))}", "/bookings")); foreach (var x in d.Rows("visitors")) l.Add(Row("info", Fmt.Join(x.Txt("name"), x.Txt("company")), "Visitor " + (x.Txt("state") == "here" ? "checked in" : "expected"), "/visitors"));
        foreach (var x in d.Rows("birthdays")) { var who = x.Txt("username"); l.Add(Row("ok", x.Txt("first", x.Txt("name")) + "'s birthday", "Today", "", x.IsOn("wished") || _wished.Contains(who) ? null : U.Small("Wish", () => _ = Wish(who)), "cake")); }
        var o = d.Rows("team_out"); if (o.Count > 0) l.Add(Row("info", $"{o.Count} colleague(s) away today", string.Join(", ", o.Select(t => t.Txt("name").Split(' ')[0])), "/leave"));
        return Card("Your Day & Schedule", "calendar", "/today", "Full schedule", b => b.Add(l.Count > 0 ? Rows(l.Take(6)) : Fine("Clear schedule — no meetings or visitors today.")));
    }
    async Task Wish(string who) { if (await Do($"/api/birthdays/{Uri.EscapeDataString(who)}/wish", new JsonObject { ["message"] = "Happy birthday! 🎉" }, "Birthday wish sent!", "POST", false)) { _wished.Add(who); Redraw(); } }
    Control? MyTasks()
    {
        var d = Data("tasks"); var l = d.Rows("mine").Where(t => !(t["done"] is JsonValue v && (v.TryGetValue<bool>(out var x) ? x : v.ToString() is not ("" or "0")))).OrderByDescending(t => t.IsOn("overdue")).ToList();
        return Card("My Tasks", "tasks", "/tickets?v=tasks", l.Count > 5 ? $"All {l.Count}" : "Open", b => { if (d == null) b.Faint("Tasks service unavailable right now."); else if (l.Count == 0) b.Add(Fine("No pending tasks assigned to you.")); else b.Add(Rows(l.Take(5).Select(t => Row(t.IsOn("overdue") ? "crit" : "info", t.Txt("title"), Fmt.Join(t.Txt("by_name") != "" ? "from " + t.Txt("by_name") : "", t.Txt("due") != "" ? "due " + t.Txt("due") : ""), "/tickets?v=tasks", t.IsOn("overdue") ? Pill("LATE", "crit") : null)))); });
    }
    Control? Pulse() => Card("Company Pulse", "bell", "/announcements", "Announcements", b =>
    {
        var d = Data("today"); if (d == null) { b.Add(Wait(90)); return; } var g = new AutoGrid(64, 8, 3);
        foreach (var (n, l, to) in new[] { (d.Num("announcements_unread"), "Unread news", "/announcements"), (d.Num("polls_open"), "Open polls", "/polls"), (d.Num("kudos_month"), "Shout-outs", "/kudos") }) { var h = new Hit { Normal = K.Box(P.CardSoft, 12, P.Line), Hover = K.Box(P.CardSoft.Lightened(0.03f), 12, P.LineHi), Click = () => Go?.Invoke(to) }; var v = K.V(2); v.AddChild(K.Text($"{n}", 20, P.Text, 800)); v.AddChild(U.Wrap(l, 11.5f, P.Muted)); h.AddChild(K.Pad(11, 9, 6, 9, v)); g.AddChild(h); }
        b.Add(g); var a = d.Rows("announcements"); if (a.Count > 0) b.Add(Rows(a.Take(3).Select(x => Row(x.Txt("level") == "urgent" ? "crit" : "warn", x.Txt("title"), "Company announcement", "/announcements")))); else b.Add(U.Wrap("You're caught up on all announcements.", 12.5f, P.SubText));
    });

    // ---------- focus timer and notes ----------
    Control? FocusNotes() => Card("Focus & Quick Notes", "pencil", "/notes", "All notes", b =>
    {
        var v = K.V(10); var top = K.H(8); _clock = K.Text(Clock(), 28, P.Text, 800); top.AddChild(_clock.Grow()); top.AddChild(U.Seg($"{_focusMin}", x => { _focusMin = int.Parse(x); _focusLeft = _focusMin * 60; _focusOn = false; Redraw(); }, ("25", "25m"), ("15", "15m"), ("5", "5m"))); v.AddChild(top);
        v.AddChild(U.RowOf(U.Btn(_focusOn ? "Pause" : _focusLeft <= 0 ? "Restart" : "Start Focus", () => { if (_focusLeft <= 0) _focusLeft = _focusMin * 60; _focusOn = !_focusOn; Redraw(); }, "", "primary sm"), U.Small("Reset", () => { _focusOn = false; _focusLeft = _focusMin * 60; Redraw(); }))); b.Add(K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 14, 12), v));
        var list = Data("notes").Rows("notes"); var e = new TextEdit { Text = _note, PlaceholderText = "Jot down a quick note or reminder…", CustomMinimumSize = new Vector2(0, 56), WrapMode = TextEdit.LineWrappingMode.Boundary }; Form.Style(e); b.Add(e); Hit? save = null; save = U.Small("Save note", () => _ = SaveNote()); save.Modulate = new Color(1, 1, 1, _note.Trim() == "" ? 0.5f : 1); e.TextChanged += () => { _note = e.Text; save.Modulate = new Color(1, 1, 1, _note.Trim() == "" ? 0.5f : 1); };
        b.Bar(K.Text(list.Count > 0 ? Fmt.S(list.Count, "saved note") : "Syncs across devices", 12, P.SubText).Ellipsis(), save); if (list.Count > 0) b.Add(Rows(list.Take(3).Select(n => Row("info", n.Txt("title", "Untitled note"), n.Txt("body").Replace('\n', ' '), "/notes"))));
    });
    string Clock() { int s = (int)Math.Ceiling(_focusLeft); return $"{s / 60:00}:{s % 60:00}"; }
    async Task SaveNote() { var t = _note.Trim(); if (t == "") return; var first = t.Split('\n')[0]; if (await Do("/api/notes", new JsonObject { ["title"] = first.Length > 60 ? first[..60] : first, ["body"] = t, ["color"] = "", ["pinned"] = false, ["done"] = false }, "Note saved to Notes & Focus")) _note = ""; }
    public override void _Process(double d)
    {
        base._Process(d); if (!_focusOn) return; _focusLeft -= d; if (_focusLeft <= 0) { _focusLeft = 0; _focusOn = false; Overlay.I.Toast("Focus session complete!"); Redraw(); return; } if (_clock != null && IsInstanceValid(_clock)) { var t = Clock(); if (_clock.Text != t) _clock.Text = t; }
    }

    // ---------- IT ----------
    Control? AlertCard()
    {
        var all = Mute.Visible(Data("alerts")); int c = all.Count(a => a.Txt("sev") == "critical"), w = all.Count(a => a.Txt("sev") == "warning"); static int R(JsonNode a) => a.Txt("sev") switch { "critical" => 0, "warning" => 1, _ => 2 };
        var l = all.Where(a => _alertSev == "all" || a.Txt("sev") == _alertSev).OrderBy(R).ThenByDescending(a => a.Dbl("since")).Take(6).ToList();
        return Card("Priority Alerts", "bell", "/alerts", $"All {all.Count}", b => { if (Data("alerts") == null) b.Add(Wait(110)); else if (l.Count == 0) b.Add(Fine("No matching alerts right now.")); else b.Add(Rows(l.Select(a => { var s = a.Txt("sev"); var t = s == "critical" ? "crit" : s == "warning" ? "warn" : "info"; return Row(t, a.Txt("title"), Fmt.Join(a.Txt("cat"), Ago(a, "since")), "/alerts", Pill(t.ToUpperInvariant(), t)); }))); }, U.Seg(_alertSev, x => { _alertSev = x; Redraw(); }, ("all", "All"), ("critical", $"Crit ({c})"), ("warning", $"Warn ({w})")));
    }
    Control? Approvals()
    {
        var j = Data("joiners").Rows("items").Where(i => i.Txt("status") == "submitted").ToList(); var o = Data("leavers").Rows("requests").Where(r => r.Txt("status") is "new" or "requested").ToList(); if (j.Count + o.Count == 0) return null;
        return Card("Pending HR & IT Approvals", "user-plus", j.Count > 0 ? "/onboarding" : "/offboarding", "Review", b => b.Add(Rows(j.Take(3).Select(i => Row("warn", "New joiner: " + i["joiner"].Txt("name", i["invite"].Txt("name", i.Txt("id"))), Fmt.Join(i["joiner"].Txt("company", i["invite"].Txt("company")), Ago(i, "submitted")), "/onboarding", Pill("REVIEW", "warn")))
            .Concat(o.Take(3).Select(r => Row("crit", "Leaving: " + r.Txt("person"), $"last day {r.Txt("last_day")} · by {r.Txt("by_name")}", "/offboarding", Pill("REVIEW", "crit")))))));
    }
    Control? Desk()
    {
        var v = K.V(20); var d = Data("desk"); if (d != null)
        {
            var wait = d.Rows("purchases").Where(p => p.Txt("status") == "waiting").ToList(); int old = wait.Count(p => DateTimeOffset.UtcNow.ToUnixTimeSeconds() - p.Dbl("sent") > 3 * 86400), lines = d["worklog"].List("lines").Count; var next = d.Rows("renewals").Select(r => (name: r.Txt("name"), n: Fmt.D(r.Txt("due")) is DateTime t ? (int)Math.Round((t - DateTime.Now).TotalDays) : 9999)).OrderBy(r => r.n).FirstOrDefault();
            if (wait.Count > 0 || next.name != null || lines > 0)
            {
                var h = new Hit { Normal = Parts.GlassBox(12), Hover = K.Box(P.CardSoft, 12, P.LineHi), Click = () => Go?.Invoke("/automations"), CustomMinimumSize = new Vector2(0, 44) }; Control Chip(string t, string tone) => K.Panel(K.Box(U.Tone(tone) is Color c ? Tokens.Mix(P.Card, c, 0.14f) : P.CardSoft, 12, null, 0, 10, 4), K.Text(t, 12, U.Tone(tone) ?? P.Text2, 600)).Center();
                h.AddChild(K.Pad(14, 8, 14, 8, U.RowOf(K.Text("IT desk", 13.5f, P.Text, 700).Center(), Chip($"{wait.Count} waiting for approval" + (old > 0 ? $" · {old} over 3 days" : ""), old > 0 ? "warn" : ""), next.name == null ? null : Chip($"{next.name}: " + (next.n < 0 ? $"overdue {-next.n} d" : next.n == 0 ? "today" : $"in {next.n} d"), next.n < 0 ? "crit" : next.n <= 14 ? "warn" : ""), Chip($"Work log: {Fmt.S(lines, "item")} today", "")))); v.AddChild(h);
            }
        }
        var night = Data("night"); var ev = night.Rows("events"); if (ev.Count > 0)
        {
            var c = night?["counts"]; v.AddChild(new U(v, this).PanelOf("Since yesterday", $"last {night.Num("hours")} h · {c.Num("down")} down · {c.Num("up")} recovered · {Fmt.S(c.Num("push"), "phone message")} · {Fmt.S(c.Num("change"), "change")}", b =>
            {
                foreach (var e in _nightAll ? ev : ev.Take(5)) { var (i, t) = e.Txt("kind") switch { "down" => ("circle-alert", "crit"), "up" => ("circle-check", "ok"), "push" => ("smartphone", "info"), _ => ("wrench", "") }; var when = DateTimeOffset.FromUnixTimeSeconds((long)e.Dbl("t")).LocalDateTime; b.Item(e.Txt("text"), "", Icons.Rect(i, 14, U.Tone(t) ?? P.Muted), null, K.Text(when.ToString(when.Date == DateTime.Today ? "HH:mm" : "d MMM HH:mm", Fmt.C), 12, P.SubText)); }
                if (ev.Count > 5) b.Row(U.Btn(_nightAll ? "Show less" : $"Show all {ev.Count}", () => { _nightAll = !_nightAll; Redraw(); }));
            }));
        }
        return v.GetChildCount() == 0 ? null : v;
    }
    Control? Switches() => Card("Company switches", "shield", "", "", b => b.Add(Rows(Data("switches").Rows("switches").Select(s => { var r = K.H(8); r.AddChild(K.Text(s.Txt("label"), 13, P.Text).Ellipsis()); r.AddChild(new Toggle(s.IsOn("on"), on => _ = Do("/api/switches", new JsonObject { ["key"] = s.Txt("key"), ["on"] = on, ["text"] = s["text"]?.DeepClone() }, $"{s.Txt("label")} {(on ? "on" : "off")}")).Center()); return (Control)K.Panel(K.Box(P.CardSoft, 10, null, 0, 10, 6), r); }))));
    static List<(string key, string title, string icon)> Consoles() { var all = Nav.Model.Rows("consoles").ToDictionary(c => c.Txt("key"), c => (c.Txt("key"), c.Txt("title"), c.Txt("icon", "server"))); return Local.Get("recent-consoles").Split(',').Where(all.ContainsKey).Distinct().Take(8).Select(k => all[k]).ToList(); }
    static List<JsonNode> Departments() { var skip = new HashSet<string> { "home", "for-you", "control-center", "tickets", "taskmgr", "howto", "files", "remote-desktops", "help", "vault" }; return Api.Me?["layout"].Rows("tabs").Where(t => !skip.Contains(t.Txt("key")) && t.List("groups").Count > 0).ToList() ?? new(); }

    /// <summary>Personal action cards: titles, wording and addresses all come from the server, only for people allowed to see them.</summary>
    Control? Private(List<JsonNode> items) => items.Count == 0 ? null : Stack(items.Select(w => Card(w.Txt("title"), w.Txt("icon", "circle"), "", "", b =>
    {
        var s = Data("priv:" + w.Txt("id")); var a = w["action"] as JsonObject; var id = w.Txt("id"); bool cool = _cool.GetValueOrDefault(id) > Time.GetTicksMsec(); var v = K.V(2); v.AddChild(K.Text(s != null ? s.Txt("summary") : "Checking…", 14, P.Text, 700).Ellipsis()); v.AddChild(K.Text(s.IsOn("live") ? s.Txt("detail") : s.Txt("error"), 12, P.SubText).Ellipsis());
        b.Bar(v, a == null ? null : U.Btn(cool ? a.Txt("busy") : a.Txt("label"), () => Ask(a.Txt("confirm_title"), a.Txt("confirm_text"), a.Txt("label"), async () => { _cool[id] = Time.GetTicksMsec() + a.Dbl("cooldown_ms", 5000); Redraw(); await Do(a.Txt("post"), null, a.Txt("done")); }, false), "lucide:unlock", "primary", s.IsOn("live") && !cool));
    })));
    static Control Stack(IEnumerable<Control> c) { var v = K.V(20); foreach (var x in c) v.AddChild(x); return v; }
    Control? Tools() => Card("Workplace tools", "sparkles", "", "", b =>
    {
        var l = new List<(string, string, string, string)>(); if (Api.Can("feature:erp_web")) l.Add(("ERP in the browser", User.Txt("division_label") + " ERP", "/erp", "monitor")); if (Api.Can("tab:tickets")) l.Add(("My tasks", "from the ticket system", "/tickets?v=tasks", "tasks")); if (Api.Can("tab:files")) l.Add(("My files", "your folder on the company NAS", "/explorer", "folder")); if (Api.Can("tab:vault")) l.Add(("Vault", "your passwords", Env.App("vault") + "/", "shield")); l.Add(("How-to guides", "step by step", "/guides", "book-open"));
        b.Grid(200, l.Select(x => Tool(x.Item1, x.Item2, x.Item4, P.Accent2, P.Accent, () => Go?.Invoke(x.Item3))), 10);
    });
    static Control Tool(string t, string s, string icon, Color a, Color z, Action act) { var h = new Hit { Normal = K.Box(P.CardSoft, 14, P.Line), Hover = K.Box(P.CardSoft.Lightened(0.03f), 14, P.LineHi), Click = act }; var r = K.H(12); r.AddChild(U.IconTile(icon, a, z, 40, 13, 20)); var v = K.V(1); v.AddChild(K.Text(t, 14, P.Text, 700).Ellipsis()); v.AddChild(K.Text(s, 12, P.Muted).Ellipsis()); r.AddChild(v.Grow().Center()); h.AddChild(K.Pad(11, 10, 11, 10, r)); return h; }
    static List<string> NumberKeys() { var h = Api.Me?["layout"].Rows("tabs").Find(t => t.Txt("key") == "home"); return h.Rows("groups").SelectMany(g => g.List("cards").Select(x => x?.ToString() ?? "")).Where(k => Api.Me?["cards"]?[k] != null).ToList(); }
    Control? KeyNumbers() => Card("Key numbers", "activity", "", "", b =>
    {
        var keys = NumberKeys(); if (keys.Count == 0) { b.Empty("No cards pinned yet", "Choose cards for your Home layout to see live numbers here.", "activity"); return; }
        foreach (var k in keys) { var c = Api.Me!["cards"]![k]; b.Add(b.Card(x => { x.Add(K.Text(c.Txt("name"), 14, P.Text, 700).Ellipsis()); if (c.Txt("description") != "") x.Add(K.Text(c.Txt("description"), 12, P.Muted).Ellipsis()); var vals = (Data("live")?[k] as JsonArray)?.Where(v => v != null).ToList(); if (vals is { Count: > 0 }) x.Kv(vals.Select(v => (v.Txt("label"), v.Txt("value"))).ToArray()); }, () => Go?.Invoke(c.Txt("href")))); }
    });
}
