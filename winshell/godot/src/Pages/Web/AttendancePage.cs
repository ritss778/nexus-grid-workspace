// Attendance (web: pages/Attendance.tsx): daily check-in/out, monthly calendar & log, team sheet, bulk corrections & editors.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/attendance")]
public partial class AttendancePage : Live
{
    protected override string Title => "Attendance"; protected override string HeadIcon => "lucide:clock";

    static readonly string[] WeekdaysMon = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };
    internal static readonly Dictionary<string, string> CodeLabel = new()
    {
        ["present"] = "Present", ["late"] = "Late", ["remote"] = "Worked remotely", ["trip"] = "Business trip",
        ["half_day"] = "Half day", ["absent"] = "Absent", ["leave"] = "On leave", ["off"] = "Day off", ["none"] = "No record",
    };
    internal static readonly Dictionary<string, string> CodeShort = new()
    {
        ["present"] = "P", ["late"] = "L", ["remote"] = "R", ["trip"] = "T",
        ["half_day"] = "½", ["absent"] = "A", ["leave"] = "Lv", ["off"] = "–", ["none"] = "",
    };
    internal static readonly (string id, string label)[] CorrOptions =
    {
        ("present", "Present"), ("late", "Late"), ("remote", "Worked remotely"), ("trip", "Business trip"),
        ("half_day", "Half day"), ("absent", "Absent"), ("leave", "On leave"), ("off", "Day off"),
    };

    string _tab = "";
    string _month = CurrentYm();
    JsonNode? _todaySnap;
    bool _punchBusy;
    string _punchErr = "";

    // Team sheet state
    string _teamMonth = CurrentYm(), _scope = "auto", _division = "", _teamQ = "";
    JsonNode? _sheetData;
    bool _sheetLoading;
    string _sheetErr = "";

    // Corrections state
    readonly JsonObject _corrForm = new();
    string _corrErr = "", _corrDoneMsg = "";
    List<JsonNode> _recentCorrs = new();
    bool _recentLoading;
    string _recentErr = "";
    List<JsonNode> _editors = new();
    string _savedEditorsKey = "", _editorsErr = "";
    bool _editorsLoading;

    static string CurrentYm() => DateTime.Today.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    internal static string CodeTone(string? code) => (code ?? "none") switch
    {
        "present" => "ok", "late" or "half_day" => "warn", "absent" => "crit",
        "remote" or "trip" or "leave" => "info", _ => "",
    };

    internal static Color CodeColor(string? code) => (code ?? "none") switch
    {
        "present" => Tokens.P.Ok, "late" => Tokens.P.Warn, "remote" or "trip" => Tokens.P.Info,
        "half_day" => Tokens.Hex("#f59e0b"), "absent" => Tokens.P.Crit, "leave" => Tokens.Hex("#a855f7"),
        "off" => Tokens.P.Muted, _ => Tokens.P.CardSoft,
    };

    internal static string ShiftMonth(string ym, int delta)
    {
        var p = ym.Split('-');
        if (p.Length < 2 || !int.TryParse(p[0], out var y) || !int.TryParse(p[1], out var m) || m < 1 || m > 12) return CurrentYm();
        return new DateTime(y, m, 1).AddMonths(delta).ToString("yyyy-MM", CultureInfo.InvariantCulture);
    }

    internal static string FmtMonthTitle(string ym)
    {
        var p = ym.Split('-');
        if (p.Length < 2 || !int.TryParse(p[0], out var y) || !int.TryParse(p[1], out var m) || m < 1 || m > 12) return ym;
        return new DateTime(y, m, 1).ToString("MMMM yyyy", CultureInfo.InvariantCulture);
    }

    internal static string FmtDateLong(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        var s = iso.Length >= 10 ? iso[..10] : iso;
        if (!DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return iso;
        return d.ToString("ddd, d MMM yyyy", CultureInfo.InvariantCulture);
    }

    internal static string FmtDateShort(string? iso) => MyHrPage.FmtDateShort(iso);

    internal static string FmtTimeIso(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        if (!DateTime.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var d)) return iso;
        return d.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture);
    }

    internal static int PyWeekdayOf(string iso)
    {
        if (!DateTime.TryParseExact(iso.Length >= 10 ? iso[..10] : iso, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return 0;
        return ((int)d.DayOfWeek + 6) % 7;
    }

    internal static string FormatWorkdays(JsonNode? node)
    {
        var list = (node as JsonArray)?.Select(x => { try { return x?.GetValue<int>() ?? -1; } catch { return -1; } }).Where(i => i >= 0 && i <= 6).Distinct().OrderBy(i => i).ToList() ?? new();
        if (list.Count == 0) list = new() { 0, 1, 2, 3, 4, 5 };
        bool contiguous = list.Count >= 2 && Enumerable.Range(1, list.Count - 1).All(i => list[i] == list[i - 1] + 1);
        return contiguous ? $"{WeekdaysMon[list[0]]}–{WeekdaysMon[list[^1]]}" : string.Join(", ", list.Select(i => WeekdaysMon[i]));
    }

    protected override async Task Load()
    {
        var me = await Get("me", $"/api/att/me?month={Uri.EscapeDataString(_month)}");
        if (me != null && (me.Txt("month") == CurrentYm() || _todaySnap == null))
            _todaySnap = me["today"]?.DeepClone();

        if (!_corrForm.ContainsKey("date_from"))
        {
            var t = Fmt.Iso(DateTime.Today);
            _corrForm["username"] = ""; _corrForm["date_from"] = t; _corrForm["date_to"] = t;
            _corrForm["code"] = "present"; _corrForm["first_in"] = ""; _corrForm["last_out"] = "";
            _corrForm["workdays_only"] = true; _corrForm["reason"] = "";
        }

        if (_tab == "")
        {
            var q = Q("tab");
            bool canTeam = me.IsOn("can_team"), isEditor = me.IsOn("is_editor");
            _tab = (q is "sheet" or "team") && canTeam ? "sheet" : q == "corrections" && isEditor ? "corrections" : "me";
        }
        if (_tab == "sheet" && me.IsOn("can_team")) _ = LoadSheet();
        if (_tab == "corrections" && me.IsOn("is_editor")) { _ = LoadCorrectionsList(); _ = LoadEditors(); }
    }

    async Task RefreshTodayAndMe()
    {
        var me = await Get("me", $"/api/att/me?month={Uri.EscapeDataString(_month)}", true);
        if (me != null && (me.Txt("month") == CurrentYm() || _todaySnap == null))
            _todaySnap = me["today"]?.DeepClone();
        if (_month != CurrentYm())
        {
            var cur = await Api.Get($"/api/att/me");
            if (cur?["today"] != null) _todaySnap = cur["today"]?.DeepClone();
        }
        Redraw();
    }

    async Task HandlePunch()
    {
        if (_punchBusy) return;
        _punchBusy = true; _punchErr = ""; Redraw();
        var active = _todaySnap ?? D["me"]?["today"];
        var kind = active.IsOn("checked_in") ? "out" : "in";
        var (_, err, _) = await Api.Call("POST", "/api/att/punch", new JsonObject { ["kind"] = kind, ["lat"] = null, ["lon"] = null, ["acc"] = null });
        _punchBusy = false;
        if (err != "") { _punchErr = err; Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast(kind == "in" ? "Checked in" : "Checked out");
        await RefreshTodayAndMe();
    }

    void OnDayChanged()
    {
        _ = RefreshTodayAndMe();
        if (_tab == "sheet" || _sheetData != null) _ = LoadSheet();
        if (_tab == "corrections" || D["me"].IsOn("is_editor")) _ = LoadCorrectionsList();
    }

    protected override void View(U u)
    {
        var meData = D["me"];
        bool canTeam = meData.IsOn("can_team"), isEditor = meData.IsOn("is_editor");
        var activeTab = _tab == "sheet" && canTeam ? "sheet" : _tab == "corrections" && isEditor ? "corrections" : "me";

        u.Header("Attendance", "Daily check-ins, monthly records and team attendance.", "lucide:clock",
            U.Small("Ask for a correction", () => Go?.Invoke("/requests?new=attendance_fix"), "lucide:clipboard-check"));

        var tabs = new List<(string id, string label, string? icon)> { ("me", "Me", "lucide:user") };
        if (canTeam) tabs.Add(("sheet", "Team", "lucide:clipboard-list"));
        if (isEditor) tabs.Add(("corrections", "Corrections", "lucide:sliders-horizontal"));
        if (tabs.Count > 1)
        {
            u.Tabs(activeTab, t =>
            {
                _tab = t;
                if (t == "sheet" && _sheetData == null) _ = LoadSheet();
                if (t == "corrections" && _recentCorrs.Count == 0 && !_recentLoading) { _ = LoadCorrectionsList(); _ = LoadEditors(); }
                Redraw();
            }, tabs.ToArray());
        }

        switch (activeTab)
        {
            case "sheet": SheetTab(u, meData, isEditor); break;
            case "corrections": CorrectionsTab(u, isEditor); break;
            default: MeTab(u, meData, isEditor); break;
        }
    }

    void MeTab(U u, JsonNode? meData, bool isEditor)
    {
        var active = _todaySnap ?? meData?["today"];
        var todayRec = active?["record"];
        bool checkedIn = active.IsOn("checked_in");
        var lastPunch = active?["last_punch"];
        var sum = meData?["summary"];
        var hrs = meData?["hours"];
        var days = meData.Rows("days");
        var holidays = meData.List("holidays").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var dayMap = new Dictionary<string, JsonNode>();
        foreach (var r in days) dayMap[r.Txt("date")] = r;
        var meUser = Api.User.Txt("username");
        var meName = Api.User.Txt("name", meUser);

        // Today check-in/out card
        u.Add(u.Card(c =>
        {
            var top = K.H(14);
            var info = K.V(8); info.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var hd = K.H(10);
            hd.AddChild(U.T("Today", 17, 700));
            hd.AddChild(todayRec != null
                ? U.Badge(todayRec.Txt("status", CodeLabel.GetValueOrDefault(todayRec.Txt("code"), todayRec.Txt("code"))), CodeTone(todayRec.Txt("code")))
                : U.Badge(checkedIn ? "Checked in" : "Not checked in yet"));
            info.AddChild(hd);
            var fi = todayRec.Txt("first") is { Length: > 0 } f1 ? f1 : checkedIn && lastPunch != null ? FmtTimeIso(lastPunch.Txt("at")) : "—";
            var kv = K.H(24);
            void Stat(string lbl, string val) { var b = K.V(2); b.AddChild(U.M(lbl, 12)); b.AddChild(U.T(val, 16, 700)); kv.AddChild(b); }
            Stat("First in", fi);
            Stat("Last out", todayRec.Txt("last", "—"));
            Stat("Hours", todayRec?["hours"] != null && todayRec.Dbl("hours") > 0 ? $"{Fmt.N(todayRec.Dbl("hours"), 1)} h" : "—");
            info.AddChild(kv);
            if (lastPunch != null)
                info.AddChild(U.M($"Last punch: {(lastPunch.Txt("kind") == "out" ? "Check out" : "Check in")} at {FmtTimeIso(lastPunch.Txt("at"))} ({FmtDateShort(lastPunch.Txt("at"))})", 12));
            if (_punchErr != "") info.AddChild(U.Wrap(_punchErr, 12.5f, Tokens.P.Crit));
            top.AddChild(info);

            var acts = K.V(8); acts.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
            acts.AddChild(U.Btn(_punchBusy ? "Sending…" : checkedIn ? "Check out" : "Check in", () => _ = HandlePunch(), "lucide:clock", checkedIn ? "danger" : "primary", !_punchBusy));
            acts.AddChild(U.Small("Ask for a correction", () => Go?.Invoke("/requests?new=attendance_fix"), "lucide:clipboard-check"));
            top.AddChild(acts);
            c.Add(top);
        }));

        // Month picker + summary + calendar
        var shownMonth = meData.Txt("month", _month);
        var parts = shownMonth.Split('-');
        var calDate = parts.Length >= 2 && int.TryParse(parts[0], out var cy) && int.TryParse(parts[1], out var cm) && cm is >= 1 and <= 12
            ? new DateTime(cy, cm, 1) : new DateTime(DateTime.Today.Year, DateTime.Today.Month, 1);

        u.Panel(FmtMonthTitle(shownMonth), "", p =>
        {
            if (sum != null)
            {
                p.Row(
                    U.Badge($"Rate {(sum?["rate"] == null ? "—" : $"{sum.Dbl("rate"):0.#}%")}", "ok"),
                    U.Badge($"Worked {sum.Dbl("worked"):0.#}"),
                    U.Badge($"Late {sum.Num("late")}", "warn"),
                    U.Badge($"Absent {sum.Num("absent")}", "crit"),
                    U.Badge($"Leave {sum.Num("leave")}", "info"),
                    U.Badge($"Hours {Fmt.N(sum.Dbl("hours"), 1)} h"),
                    sum.Num("corrected") > 0 ? U.Badge($"Corrected {sum.Num("corrected")}", "info") : null);
            }
            p.Month(calDate, (cell, dt) =>
            {
                if (dt.Month != calDate.Month) return;
                var iso = Fmt.Iso(dt);
                dayMap.TryGetValue(iso, out var rec);
                var code = rec?.Txt("code", "none") ?? "none";
                var sh = CodeShort.GetValueOrDefault(code, "");
                var txt = sh + (rec?["hours"] != null && rec.Dbl("hours") > 0 ? $" {rec.Dbl("hours"):0.#}h" : "") + (rec.IsOn("corrected") ? " •" : "");
                if (txt.Trim() != "") cell.Add(U.Pill(txt.Trim(), CodeColor(code), null, $"{FmtDateShort(iso)} · {rec?.Txt("status", CodeLabel.GetValueOrDefault(code, "No record"))}"));
            }, dt =>
            {
                if (dt.Month != calDate.Month) return;
                var iso = Fmt.Iso(dt);
                dayMap.TryGetValue(iso, out var rec);
                OpenDaySheet(meUser, meName, iso, rec, isEditor);
            }, 68);

            p.Row(
                LegendItem("present", "Present"), LegendItem("late", "Late"), LegendItem("remote", "Remote / Trip"),
                LegendItem("half_day", "Half day"), LegendItem("absent", "Absent"), LegendItem("leave", "Leave"), LegendItem("off", "Off"));
        },
            U.Icon("lucide:chevron-left", "Previous month", () => { _month = ShiftMonth(_month, -1); _ = Reload(); }, 30),
            U.Icon("lucide:chevron-right", "Next month", () => { _month = ShiftMonth(_month, 1); _ = Reload(); }, 30));

        // Daily log
        u.Panel("Daily log", "Tap any day for check-in locations, times and correction details", p =>
        {
            if (days.Count == 0) { p.Empty($"No attendance days for {FmtMonthTitle(shownMonth)}", "Check-ins and status entries for this month will appear here.", "lucide:users"); return; }
            p.Items(days, (i, r) =>
            {
                var code = r.Txt("code", "none");
                var status = r.Txt("status", CodeLabel.GetValueOrDefault(code, code));
                i.Item(FmtDateShort(r.Txt("date")),
                    Fmt.Join(r.Txt("first", "—"), r.Txt("last", "—"), r?["hours"] != null && r.Dbl("hours") > 0 ? $"{Fmt.N(r.Dbl("hours"), 1)} h" : "—"),
                    null, () => OpenDaySheet(r.Txt("username", meUser), r.Txt("name", meName), r.Txt("date"), r, isEditor),
                    U.Badge(status, CodeTone(code)),
                    r.IsOn("corrected") ? U.Badge("Corrected", "info") : null);
            });
        });

        // Working hours & upcoming holidays
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Schedule", "", p =>
            {
                p.Text($"Working hours {hrs.Txt("start", "10:30")}–{hrs.Txt("end", "19:30")}, grace {(hrs?["grace_min"] != null ? hrs.Num("grace_min") : 10)} min, {FormatWorkdays(hrs?["workdays"])}", 13.5f);
            }),
            right => right.Panel("Upcoming holidays", "", p =>
            {
                if (holidays.Count == 0) { p.Faint("No upcoming holidays listed."); return; }
                p.Row(holidays.Select(h => (Control)U.Badge(FmtDateShort(h))).ToArray());
            }));
    }

    static Control LegendItem(string code, string label)
    {
        var r = K.H(5);
        var b = new Panel { CustomMinimumSize = new Vector2(10, 10), MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter };
        b.AddThemeStyleboxOverride("panel", K.Box(CodeColor(code), 3));
        r.AddChild(b); r.AddChild(U.M(label, 12));
        return r;
    }
}
