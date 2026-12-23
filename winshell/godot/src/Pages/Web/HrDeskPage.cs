// HR desk (web: pages/HrDesk.tsx): workforce analytics, employee HR records and monthly payslips.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/hr")]
public partial class HrDeskPage : Live
{
    protected override string Title => "HR desk";
    protected override string HeadIcon => "badge";

    static readonly HashSet<string> ValidTabs = new() { "analytics", "profiles", "payslips" };
    static readonly Dictionary<string, string> LeaveLabels = new()
    {
        ["annual"] = "Annual leave",
        ["sick"] = "Sick leave",
        ["unpaid"] = "Unpaid leave",
        ["other"] = "Other",
    };

    string _tab = "analytics";
    bool _tabInit;

    // Analytics state
    int _days = 30;
    JsonNode? _analytics;
    string _anErr = "";
    bool _anForbidden;

    static string CurrentYm()
    {
        var d = DateTime.Today;
        return $"{d.Year:0000}-{d.Month:00}";
    }

    static string FmtDateShort(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        var s = iso.Length >= 10 ? iso[..10] : iso;
        var dt = Fmt.D(s);
        return dt is DateTime d ? d.ToString("ddd, d MMM", System.Globalization.CultureInfo.InvariantCulture) : iso;
    }

    void SetTab(string next)
    {
        _tab = ValidTabs.Contains(next) ? next : "analytics";
        _ = Reload();
    }

    protected override async Task Load()
    {
        if (!_tabInit)
        {
            _tabInit = true;
            var raw = Q("tab");
            if (ValidTabs.Contains(raw)) _tab = raw;
        }

        if (_tab == "analytics")
        {
            var (d, err, st) = await Api.Call("GET", $"/api/hr/analytics?days={_days}");
            if (err == "") { _analytics = d; _anErr = ""; _anForbidden = false; }
            else if (st == 403) { _anForbidden = true; _anErr = ""; }
            else { _anErr = err; }
        }
        else if (_tab == "profiles")
        {
            await LoadProfiles();
        }
        else if (_tab == "payslips")
        {
            await LoadPayslips();
        }
    }

    protected override void View(U u)
    {
        if (_tab == "analytics" && _anForbidden)
        {
            u.Header("HR desk", "", "badge");
            HrOnlyBox(u);
            return;
        }

        u.Header("HR desk", "Workforce analytics, employee HR records and monthly payslips.", "badge",
            U.Small("My team", () => Go?.Invoke("/team"), "users"),
            U.Small("My HR", () => Go?.Invoke("/my-hr"), "user"));

        u.Tabs(_tab, SetTab,
            ("analytics", "Analytics", "chart"),
            ("profiles", "People records", "users"),
            ("payslips", "Payslips", "receipt"));

        if (_tab == "analytics") ViewAnalytics(u);
        else if (_tab == "profiles") ViewProfiles(u);
        else ViewPayslips(u);
    }

    void HrOnlyBox(U u) =>
        u.Empty("HR only", "This section is available only to HR team members.", "lucide:lock",
            U.Btn("Open My HR", () => Go?.Invoke("/my-hr")));

    void ViewAnalytics(U u)
    {
        if (_anErr != "" && _analytics == null)
        {
            u.Empty("Could not load analytics", _anErr, "lucide:circle-alert", U.Small("Retry", () => _ = Reload(), "refresh"));
            return;
        }
        if (_analytics == null) { u.Faint("Loading analytics…"); return; }

        u.Row(U.Chips(_days.ToString(), s => { _days = int.Parse(s); _ = Reload(); },
            new[] { ("30", "Last 30 days"), ("60", "Last 60 days"), ("90", "Last 90 days") }));

        var att = _analytics["attendance"];
        var hasRate = att?["rate"] is JsonValue;
        var slips = _analytics["payslips_last_month"];
        var missing = _analytics["records_missing"];
        var attDays = att.Num("days") > 0 ? att.Num("days") : _days;

        u.Tiles(new Control[]
        {
            U.Tile("Headcount", Fmt.N(_analytics.Num("headcount")), "", "active staff", null, 1),
            U.Tile("Attendance rate", hasRate ? $"{Fmt.N(att.Dbl("rate"), 1)}%" : "—", "ok",
                $"{att.Num("present")} present · {att.Num("late")} late · {att.Num("absent")} absent", null, 2),
            U.Tile("Open HR requests", Fmt.N(_analytics.Num("hr_requests_open")), "", "open or returned →",
                () => Go?.Invoke("/requests"), 3),
            U.Tile($"Payslips opened ({slips.Txt("month", "last month")})",
                $"{slips.Num("opened")} / {slips.Num("sent")}", "", "last month's batch", null, 4),
        });

        u.Panel("Records to complete", "Use the CSV import in People records to fill missing fields quickly", p =>
        {
            int mMgr = missing.Num("line_manager"), mJoin = missing.Num("join_date"), mEmerg = missing.Num("emergency_contact");
            p.Row(
                U.Badge($"Missing line manager {mMgr}", mMgr > 0 ? "warn" : "ok"),
                U.Badge($"Missing join date {mJoin}", mJoin > 0 ? "warn" : "ok"),
                U.Badge($"Missing emergency contact {mEmerg}", mEmerg > 0 ? "warn" : "ok"));
        }, U.Small("Open People records", () => SetTab("profiles"), "upload", "primary"));

        var byDiv = _analytics.Rows("by_division");
        var leaveObj = _analytics["leave_days_this_year"] as JsonObject ?? new JsonObject();
        var probation = _analytics.Rows("probation_ending");

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Headcount by division & department", $"{byDiv.Count} groups", p =>
            {
                if (byDiv.Count == 0) { p.Faint("No staff records found."); return; }
                p.Table("hr-div", byDiv, new[]
                {
                    new Col("Division", r => r.Txt("division"), Flex: 1.4f),
                    new Col("Department", r => r.Txt("department"), Flex: 1.4f),
                    new Col("Staff", r => r.Num("count"), W: 80, Right: true, Weight: 700),
                });
            });
        }, right =>
        {
            right.Panel("Leave days this year", $"Approved leave in {DateTime.Today.Year}", p =>
            {
                if (leaveObj.Count == 0) { p.Faint("No approved leave recorded this year."); return; }
                var rows = leaveObj.Select(kv => new JsonObject { ["label"] = LeaveLabels.GetValueOrDefault(kv.Key, kv.Key), ["val"] = kv.Value?.ToString() ?? "0" }).Cast<JsonNode>().ToList();
                p.Items(rows, (i, r) => i.Item(r.Txt("label"), "", null, null, U.Badge($"{r.Txt("val")} d", "info")));
            });

            right.Panel("Probation ending", "Within the next 45 days", p =>
            {
                if (probation.Count == 0) { p.Faint("No probation periods ending soon."); return; }
                p.Items(probation, (i, r) =>
                {
                    var uName = r.Txt("username");
                    i.Item(r.Txt("name", uName), uName, null, () => Go?.Invoke($"/people/{Uri.EscapeDataString(uName)}"),
                        U.Badge(FmtDateShort(r.Txt("ends")), "warn"));
                });
            });
        });

        var mostLate = att.Rows("most_late").Where(x => x.Num("late") > 0).ToList();
        var mostAbsent = att.Rows("most_absent").Where(x => x.Num("absent") > 0).ToList();

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel($"Most late ({attDays} days)", "Top 10 by late arrivals", p =>
            {
                if (mostLate.Count == 0) { p.Faint("No late arrivals recorded in this window."); return; }
                p.Items(mostLate, (i, r) =>
                {
                    var uName = r.Txt("username");
                    i.Item(r.Txt("name", uName), $"{r.Num("present")} present · {r.Num("absent")} absent", null,
                        () => Go?.Invoke($"/people/{Uri.EscapeDataString(uName)}"), U.Badge($"{r.Num("late")} late", "warn"));
                });
            });
        }, right =>
        {
            right.Panel($"Most absent ({attDays} days)", "Top 10 by absences", p =>
            {
                if (mostAbsent.Count == 0) { p.Faint("No absences recorded in this window."); return; }
                p.Items(mostAbsent, (i, r) =>
                {
                    var uName = r.Txt("username");
                    i.Item(r.Txt("name", uName), $"{r.Num("present")} present · {r.Num("late")} late", null,
                        () => Go?.Invoke($"/people/{Uri.EscapeDataString(uName)}"), U.Badge($"{r.Num("absent")} absent", "crit"));
                });
            });
        });
    }
}
