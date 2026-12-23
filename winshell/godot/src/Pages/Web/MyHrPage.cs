// My HR (web: pages/MyHr.tsx): profile, attendance, payslips, leave balance, editable personal details, documents & holidays.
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

[Route("/my-hr")]
public partial class MyHrPage : Live
{
    protected override string Title => "My HR"; protected override string HeadIcon => "lucide:user"; protected override double Every => 120;
    static readonly HashSet<string> ValidTabs = new() { "attendance", "payslips", "leave", "details", "docs", "holidays" };
    static readonly string[] BloodGroups = { "", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-" };
    static readonly Dictionary<string, string> LeaveLabels = new() { ["annual"] = "Annual leave", ["sick"] = "Sick leave", ["unpaid"] = "Unpaid leave", ["other"] = "Other" };

    string _tab = "";
    string _attMonth = "";
    List<JsonNode>? _attRows;
    JsonNode? _attSum;
    bool _attLoading;
    string _attErr = "";
    readonly HashSet<int> _viewedIds = new();
    readonly JsonObject _form = new();
    bool _formSeeded, _saving;

    protected override async Task Load()
    {
        if (_tab == "") { var q = Q("tab"); _tab = ValidTabs.Contains(q) ? q : "attendance"; }
        var d = await Get("d", "/api/hr/me");
        if (d?["profile"] is JsonObject prof && !_formSeeded)
        {
            SeedForm(prof);
            _formSeeded = true;
        }
        var m = d?["attendance"].Txt("month") ?? "";
        if (_attMonth == "" && m != "") _attMonth = m;
    }

    void SeedForm(JsonNode p)
    {
        _form["phone"] = p.Txt("phone");
        _form["personal_email"] = p.Txt("personal_email");
        _form["emergency_name"] = p.Txt("emergency_name");
        _form["emergency_phone"] = p.Txt("emergency_phone");
        _form["emergency_relation"] = p.Txt("emergency_relation");
        _form["address"] = p.Txt("address");
        _form["blood_group"] = p.Txt("blood_group");
    }

    public static string AttStatusTone(string? status)
    {
        var s = (status ?? "").ToLowerInvariant();
        if (s == "") return "";
        if (s.StartsWith("absent")) return "crit";
        if (s.StartsWith("late") || s.Contains("left early")) return "warn";
        if (s.StartsWith("on leave")) return "info";
        if (s.StartsWith("present")) return "ok";
        return "";
    }

    public static string FmtDateShort(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        var s = iso.Length >= 10 ? iso[..10] : iso;
        if (!DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return iso;
        return d.ToString("ddd, MMM d", CultureInfo.InvariantCulture);
    }

    static string FmtMonth(string ym)
    {
        var parts = ym.Split('-');
        if (parts.Length < 2 || !int.TryParse(parts[0], out var y) || !int.TryParse(parts[1], out var m) || m < 1 || m > 12) return ym;
        return new DateTime(y, m, 1).ToString("MMMM yyyy", CultureInfo.InvariantCulture);
    }

    static string DocTone(int daysLeft) => daysLeft < 0 ? "crit" : daysLeft <= 30 ? "warn" : daysLeft <= 60 ? "info" : "ok";
    static string DocLabel(int daysLeft)
    {
        if (daysLeft < 0) { int a = -daysLeft; return $"Expired {a} day{(a == 1 ? "" : "s")} ago"; }
        return daysLeft == 0 ? "Expires today" : $"{daysLeft} day{(daysLeft == 1 ? "" : "s")} left";
    }

    static (string from, string to) MonthBounds(string ym)
    {
        var p = ym.Split('-');
        if (p.Length < 2 || !int.TryParse(p[0], out var y) || !int.TryParse(p[1], out var m) || m < 1 || m > 12) return (ym + "-01", ym + "-28");
        int last = DateTime.DaysInMonth(y, m);
        return ($"{ym}-01", $"{ym}-{last:00}");
    }

    static List<(string id, string label)> RecentMonths(int count = 24)
    {
        var list = new List<(string, string)>();
        var cur = new DateTime(DateTime.Today.Year, DateTime.Today.Month, 1);
        for (int i = 0; i < count; i++)
        {
            var dt = cur.AddMonths(-i);
            list.Add((dt.ToString("yyyy-MM", CultureInfo.InvariantCulture), dt.ToString("MMMM yyyy", CultureInfo.InvariantCulture)));
        }
        return list;
    }

    async Task LoadAttMonth(string ym, string username, string baseMonth)
    {
        if (string.IsNullOrEmpty(username) || ym == "" || ym == baseMonth)
        {
            _attRows = null; _attSum = null; _attErr = ""; _attLoading = false; Redraw(); return;
        }
        _attLoading = true; _attErr = ""; Redraw();
        var (from, to) = MonthBounds(ym);
        var (res, err, _) = await Api.Call("GET", $"/api/hr/attendance?from={Uri.EscapeDataString(from)}&to={Uri.EscapeDataString(to)}&user={Uri.EscapeDataString(username)}");
        if (ym != _attMonth) return;
        _attLoading = false;
        if (err != "") { _attRows = new(); _attSum = null; _attErr = err; Redraw(); return; }
        _attRows = res.Rows("rows").OrderByDescending(r => r.Txt("date")).ToList();
        _attSum = res?["summary"];
        Redraw();
    }

    async Task SaveDetails()
    {
        if (_saving) return;
        _saving = true; Redraw();
        var body = new JsonObject
        {
            ["phone"] = _form.Txt("phone"),
            ["personal_email"] = _form.Txt("personal_email"),
            ["emergency_name"] = _form.Txt("emergency_name"),
            ["emergency_phone"] = _form.Txt("emergency_phone"),
            ["emergency_relation"] = _form.Txt("emergency_relation"),
            ["address"] = _form.Txt("address"),
            ["blood_group"] = _form.Txt("blood_group"),
        };
        var ok = await Do("/api/hr/me", body, "Personal details updated", "PUT", false);
        _saving = false;
        if (ok) { _formSeeded = false; await Reload(); } else Redraw();
    }

    protected override void View(U u)
    {
        var d = D["d"]; var p = d?["profile"];
        if (p == null) { u.Header("My HR", "", "lucide:user"); u.Panel("", "", pn => pn.EmptyBox("Could not load your HR profile.")); return; }

        var username = p.Txt("username");
        var fullName = p.Txt("name", username);
        var empNo = p.Txt("emp_no");
        var deptDiv = Fmt.Join(p.Txt("department"), p.Txt("division"));
        var lm = p.Txt("line_manager");
        var lmName = p.Txt("line_manager_name", lm);
        var site = p.Txt("site");
        var email = p.Txt("email");
        var curMonth = d?["attendance"].Txt("month") is { Length: > 0 } am ? am : DateTime.Today.ToString("yyyy-MM", CultureInfo.InvariantCulture);
        if (_attMonth == "") _attMonth = curMonth;

        var leave = d?["leave"];
        var att = d?["attendance"];
        var attSum = att?["summary"];
        var payslips = d.Rows("payslips");
        var docs = d.Rows("documents");
        var letters = d.Rows("letters");
        var holidays = d.List("holidays").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        int unviewed = payslips.Count(s => !s.IsOn("viewed") && !_viewedIds.Contains(s.Num("id")));
        int expiringSoon = docs.Count(x => x.Num("days_left") <= 60);
        int openReqs = d.Num("open_requests");

        u.Header("My HR", "Your profile, attendance, leave, payslips and HR documents.", "lucide:user",
            d.IsOn("has_team") ? U.Small("My team", () => Go?.Invoke("/team"), "lucide:users") : null,
            d.IsOn("is_hr") ? U.Small("HR desk", () => Go?.Invoke("/hr"), "lucide:badge-check") : null);

        // Profile header card
        u.Add(u.Card(c =>
        {
            var top = K.H(14);
            top.AddChild(U.Face(fullName, username, 52).Center());
            var mid = K.V(4); mid.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var nameRow = K.H(8);
            nameRow.AddChild(U.T(fullName, 18, 700));
            if (empNo != "") nameRow.AddChild(U.Badge("#" + empNo));
            mid.AddChild(nameRow);
            mid.AddChild(U.M(Fmt.Join(p.Txt("title"), deptDiv) is { Length: > 0 } sub ? sub : username, 13.5f));
            var meta = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
            meta.AddThemeConstantOverride("h_separation", 12); meta.AddThemeConstantOverride("v_separation", 4);
            var lmRow = K.H(4);
            lmRow.AddChild(Icons.Rect("lucide:users", 13, Tokens.P.Muted));
            lmRow.AddChild(U.M("Line manager: ", 12.5f));
            lmRow.AddChild(lm != "" ? U.Small(lmName, () => Go?.Invoke("/people/" + Uri.EscapeDataString(lm))) : U.M("Not set", 12.5f));
            meta.AddChild(lmRow);
            if (site != "") { var r = K.H(4); r.AddChild(Icons.Rect("lucide:map-pin", 13, Tokens.P.Muted)); r.AddChild(U.M(site, 12.5f)); meta.AddChild(r); }
            if (email != "") { var r = K.H(4); r.AddChild(Icons.Rect("lucide:mail", 13, Tokens.P.Muted)); r.AddChild(U.M(email, 12.5f)); meta.AddChild(r); }
            mid.AddChild(meta);
            top.AddChild(mid);

            var facts = K.H(18); facts.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
            var f1 = K.V(2); f1.AddChild(U.M("Employee no", 11.5f)); f1.AddChild(U.T(empNo != "" ? empNo : "—", 15, 700)); facts.AddChild(f1);
            var yrs = p?["years"] == null ? "—" : $"{p.Dbl("years"):0.#} yr{(p.Dbl("years") == 1 ? "" : "s")}";
            var f2 = K.V(2); f2.AddChild(U.M("Service", 11.5f)); f2.AddChild(U.T(yrs, 15, 700)); facts.AddChild(f2);
            top.AddChild(facts);
            c.Add(top);
        }));

        // Top KPI tiles
        u.Grid(210, new Control[]
        {
            u.Card(c =>
            {
                c.Bar(U.M("Annual leave left", 12.5f), Icons.Rect("lucide:calendar", 15, Tokens.P.Ok));
                c.Add(U.T($"{leave.Dbl("left"):0.#} d", 24, 700, Tokens.P.Ok));
                c.Faint($"{leave.Dbl("entitled"):0.#} entitled · {leave.Dbl("used"):0.#} used · {leave.Dbl("pending"):0.#} pending");
                c.Add(U.Small("Request leave", () => Go?.Invoke("/leave"), "lucide:plus", "primary"));
            }, null, "ok"),
            u.Card(c =>
            {
                c.Bar(U.M("This month's attendance", 12.5f), Icons.Rect("lucide:clock", 15, Tokens.P.Muted));
                if (att.IsOn("on_terminal"))
                {
                    c.Add(U.T($"{attSum.Num("present")} present", 24, 700));
                    c.Faint($"{attSum.Num("late")} late · {attSum.Num("absent")} absent · {Fmt.N(attSum.Dbl("hours"), 1)} h");
                }
                else
                {
                    c.Add(U.T("—", 22, 650, Tokens.P.Muted));
                    c.Faint("Your site has no attendance terminal yet");
                }
            }),
            u.Card(c =>
            {
                c.Bar(U.M("Open requests", 12.5f), Icons.Rect("lucide:clipboard-check", 15, openReqs > 0 ? Tokens.P.Warn : Tokens.P.Muted));
                c.Add(U.T($"{openReqs}", 24, 700, openReqs > 0 ? Tokens.P.Warn : Tokens.P.Text));
                c.Faint("View your submitted requests →");
            }, () => Go?.Invoke("/requests?box=mine"), openReqs > 0 ? "warn" : ""),
            u.Card(c =>
            {
                c.Bar(U.M("Documents expiring", 12.5f), Icons.Rect("lucide:calendar-clock", 15, expiringSoon > 0 ? Tokens.P.Warn : Tokens.P.Muted));
                c.Add(U.T($"{expiringSoon}", 24, 700, expiringSoon > 0 ? Tokens.P.Warn : Tokens.P.Text));
                c.Faint($"{docs.Count} tracked document{(docs.Count == 1 ? "" : "s")} · open register →");
            }, () => Go?.Invoke("/expiry"), expiringSoon > 0 ? "warn" : ""),
        }, 10);

        u.Add(RequestsPage.FlatUnderlineTabs(_tab, t => { _tab = t; Redraw(); }, new (string id, string label, string? icon, int badge, bool zero)[]
        {
            ("attendance", "Attendance", "lucide:clock", -1, false),
            ("payslips", "Payslips", "lucide:receipt", unviewed > 0 ? unviewed : -1, false),
            ("leave", "Leave", "lucide:calendar", -1, false),
            ("details", "My details", "lucide:user", -1, false),
            ("docs", "Documents & letters", "lucide:file-text", -1, false),
            ("holidays", "Holidays", "lucide:sun", -1, false),
        }));

        switch (_tab)
        {
            case "attendance": AttendanceTab(u, att, username, curMonth); break;
            case "payslips": PayslipsTab(u, payslips); break;
            case "leave": LeaveTab(u, leave); break;
            case "details": DetailsTab(u, p); break;
            case "docs": DocsTab(u, docs, letters); break;
            case "holidays": HolidaysTab(u, holidays); break;
        }
    }

    void AttendanceTab(U u, JsonNode? att, string username, string curMonth)
    {
        var hrs = att?["hours"];
        var sub = hrs != null && hrs.Txt("start") != "" && hrs.Txt("end") != ""
            ? $"Shift {hrs.Txt("start")} – {hrs.Txt("end")}{(hrs?["grace_min"] != null ? $" ({hrs.Num("grace_min")} min grace)" : "")}"
            : "Daily clock-in and clock-out times";
        bool other = _attMonth != curMonth;
        var shownDays = other ? (_attRows ?? new()) : att.Rows("days");
        var shownSum = other ? _attSum : att?["summary"];
        var months = RecentMonths(24);
        if (!months.Any(x => x.id == _attMonth)) months.Insert(0, (_attMonth, FmtMonth(_attMonth)));

        u.Panel("Attendance", sub, p =>
        {
            if (shownSum != null)
            {
                p.Row(
                    U.Badge($"Present {shownSum.Num("present")}", "ok"),
                    U.Badge($"Late {shownSum.Num("late")}", "warn"),
                    U.Badge($"Absent {shownSum.Num("absent")}", "crit"),
                    U.Badge($"Hours {Fmt.N(shownSum.Dbl("hours"), 1)}"),
                    shownSum.Num("late_min") > 0 ? U.Badge($"Late total {shownSum.Num("late_min")} min", "warn") : null);
            }
            if (_attLoading) { p.Faint("Loading attendance…"); return; }
            if (_attErr != "") { p.Note(_attErr, "crit", U.Small("Retry", () => _ = LoadAttMonth(_attMonth, username, curMonth))); return; }
            if (shownDays.Count == 0)
            {
                p.Faint(att.IsOn("on_terminal") || other ? "No attendance records for this month." : "Your site has no attendance terminal yet.");
                return;
            }
            p.Table("myhr-att", shownDays, new[]
            {
                new Col("Date", r => FmtDateShort(r.Txt("date")), Flex: 1.5f, Weight: 600),
                new Col("First in", r => r.Txt("first", "—"), W: 90),
                new Col("Last out", r => r.Txt("last", r.Txt("last_out", "—")), W: 90),
                new Col("Hours", r => r?["hours"] == null ? "—" : $"{Fmt.N(r.Dbl("hours"), 1)} h", W: 90, Right: true),
                new Col("Status", r => U.Badge(r.Txt("status", "—"), AttStatusTone(r.Txt("status"))), W: 140),
            });
        }, U.M("Month", 12.5f), U.Select(_attMonth, months, ym => { _attMonth = ym; _ = LoadAttMonth(ym, username, curMonth); }, 170));
    }

    void PayslipsTab(U u, List<JsonNode> payslips)
    {
        u.Panel("Payslips", $"{payslips.Count} document{(payslips.Count == 1 ? "" : "s")}", p =>
        {
            if (payslips.Count == 0) { p.Faint("No payslips uploaded yet."); return; }
            var grouped = payslips.GroupBy(s => s.Txt("month")).ToList();
            foreach (var grp in grouped)
            {
                p.Add(RequestsPage.SectionHeading(FmtMonth(grp.Key)));
                p.Items(grp, (i, s) =>
                {
                    int id = s.Num("id");
                    var kind = s.Txt("kind", "Payslip");
                    var fname = s.Txt("name", $"{kind}_{s.Txt("month")}.pdf");
                    bool isNew = !s.IsOn("viewed") && !_viewedIds.Contains(id);
                    i.Item(kind, $"{fname} · Uploaded {FmtDateShort(s.Txt("at"))}", null, null,
                        isNew ? U.Badge("new", "accent") : null,
                        U.Small("Open", () => { _viewedIds.Add(id); Redraw(); _ = Download($"/api/hr/payslips/{id}/file", fname); }, "lucide:external-link", "primary"));
                });
            }
        });
    }

    void LeaveTab(U u, JsonNode? leave)
    {
        var byKind = (leave?["by_kind"] as JsonObject ?? new()).Select(kv => (key: kv.Key, val: kv.Value?.ToString() ?? "0")).ToList();
        var upcoming = leave.Rows("upcoming");
        u.Cols(new[] { 1f, 1f },
            left => left.Panel($"Leave balance ({DateTime.Now.Year})", "Entitlement and days taken this year", p =>
            {
                p.Row(
                    U.Badge($"Entitled {leave.Dbl("entitled"):0.#} d"),
                    U.Badge($"Used {leave.Dbl("used"):0.#} d"),
                    U.Badge($"Pending {leave.Dbl("pending"):0.#} d", "warn"),
                    U.Badge($"Left {leave.Dbl("left"):0.#} d", "ok"));
                p.H("Approved days by kind");
                if (byKind.Count == 0) p.Faint("No approved leave taken this year.");
                else foreach (var (k, v) in byKind) p.Item(LeaveLabels.GetValueOrDefault(k, k), "", null, null, U.Badge($"{v} d", "info"));
            }, U.Small("Request leave", () => Go?.Invoke("/leave"), "lucide:plus", "primary")),
            right => right.Panel("Upcoming leave", "Approved and pending", p =>
            {
                if (upcoming.Count == 0) { p.Faint("No upcoming leave scheduled."); return; }
                p.Items(upcoming, (i, r) =>
                {
                    var st = r.Txt("status"); var start = r.Txt("start"); var end = r.Txt("end");
                    double days = r.Dbl("days");
                    i.Item(LeaveLabels.GetValueOrDefault(r.Txt("kind"), r.Txt("kind")),
                        $"{(start == end ? FmtDateShort(start) : $"{FmtDateShort(start)} – {FmtDateShort(end)}")} · {days:0.#} day{(days == 1 ? "" : "s")}",
                        null, null, U.Badge(st, st == "approved" ? "ok" : "warn"));
                });
            }));
    }

    void DetailsTab(U u, JsonNode prof)
    {
        var bgOpts = BloodGroups.Select(b => (b, b == "" ? "Not specified" : b)).ToList();
        u.Cols(new[] { 1.3f, 1f },
            left => left.Panel("Contact & emergency details", "Keep your personal phone and emergency contact up to date", p =>
            {
                p.Fields(_form,
                    F.Row(F.Text("phone", "Mobile / phone", hint: prof.Txt("ad_mobile", "+971 50 …")), F.Text("personal_email", "Personal email", hint: "name@example.com")),
                    F.Row(F.Text("emergency_name", "Emergency contact name"), F.Text("emergency_phone", "Emergency contact phone")),
                    F.Row(F.Text("emergency_relation", "Emergency relation", hint: "Spouse, Parent, Sibling…"), F.Select("blood_group", "Blood group", bgOpts, _form.Txt("blood_group"))),
                    F.Area("address", "Address"));
                p.Add(U.Primary(_saving ? "Saving…" : "Save details", () => _ = SaveDetails(), "lucide:check", !_saving));
            }),
            right => right.Panel("Bank details", "Salary bank account on file", p =>
            {
                p.Kv(("Bank", prof.Txt("bank_name", "Not set")), ("IBAN / Account", prof.Txt("iban", "Not set")));
                p.Faint("For security, bank details are updated only through an approved request checked by HR and Accounts.");
                p.Add(U.Btn("Change bank details", () => Go?.Invoke("/requests?new=bank_change"), "lucide:landmark"));
            }));
    }

    void DocsTab(U u, List<JsonNode> docs, List<JsonNode> letters)
    {
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Documents", "From the expiry register", p =>
            {
                if (docs.Count == 0) { p.Faint("No documents tracked under your name."); return; }
                p.Items(docs, (i, r) =>
                {
                    int leftDays = r.Num("days_left");
                    i.Item(r.Txt("title", r.Txt("kind")), $"{r.Txt("kind")} · Expires {FmtDateShort(r.Txt("expires"))}",
                        null, () => Go?.Invoke("/expiry"), U.Badge(DocLabel(leftDays), DocTone(leftDays)));
                });
            }, U.Small("Open register", () => Go?.Invoke("/expiry"))),
            right => right.Panel("HR letters", "Salary certificates, NOCs and employment letters", p =>
            {
                if (letters.Count == 0) { p.Faint("No HR letters requested yet."); return; }
                p.Items(letters, (i, r) =>
                {
                    var st = r.Txt("status");
                    i.Item(r.Txt("title", r.Txt("ref")), r.Txt("ref"), null, () => Go?.Invoke($"/requests/{r.Txt("id")}"),
                        U.Badge(st, st is "approved" or "done" or "completed" ? "ok" : st is "rejected" or "declined" ? "crit" : "warn"));
                });
            }, U.Small("Request a letter", () => Go?.Invoke("/requests?new=hr_letter"), "lucide:plus", "primary")));
    }

    void HolidaysTab(U u, List<string> holidays)
    {
        u.Panel("Upcoming public holidays", $"{holidays.Count} upcoming", p =>
        {
            if (holidays.Count == 0) { p.Faint("No upcoming public holidays configured."); return; }
            p.Items(holidays.Select(h => (JsonNode)new JsonObject { ["d"] = h }), (i, row) =>
            {
                var h = row.Txt("d");
                if (!DateTime.TryParseExact(h, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt))
                {
                    i.Item(h, "", null, null);
                    return;
                }
                int diff = (dt.Date - DateTime.Today).Days;
                var lbl = diff == 0 ? "Today" : diff == 1 ? "Tomorrow" : $"In {diff} days";
                i.Item(dt.ToString("dddd, d MMMM yyyy", CultureInfo.InvariantCulture), h, null, null, U.Badge(lbl, diff == 0 ? "ok" : "info"));
            });
        });
    }
}
