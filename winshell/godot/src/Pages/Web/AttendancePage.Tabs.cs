// Attendance (web: pages/Attendance.tsx): Team sheet tab, Corrections tab and Day detail drawer.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class AttendancePage
{
    async Task LoadSheet()
    {
        if (!D["me"].IsOn("can_team")) return;
        _sheetLoading = true; _sheetErr = ""; Redraw();
        var (res, err, _) = await Api.Call("GET", $"/api/att/sheet?month={Uri.EscapeDataString(_teamMonth)}&scope={Uri.EscapeDataString(_scope)}&division={Uri.EscapeDataString(_division)}");
        _sheetLoading = false;
        if (err != "") _sheetErr = err; else _sheetData = res;
        Redraw();
    }

    async Task LoadCorrectionsList()
    {
        if (!D["me"].IsOn("is_editor")) return;
        _recentLoading = true; _recentErr = ""; Redraw();
        var (res, err, _) = await Api.Call("GET", "/api/att/corrections?days=31");
        _recentLoading = false;
        if (err != "") _recentErr = err; else _recentCorrs = res.Rows("items");
        Redraw();
    }

    async Task LoadEditors()
    {
        if (!D["me"].IsOn("is_editor")) return;
        _editorsLoading = true; _editorsErr = ""; Redraw();
        var (res, err, _) = await Api.Call("GET", "/api/att/editors");
        _editorsLoading = false;
        if (err != "") _editorsErr = err;
        else
        {
            _editors = res.Rows("editors");
            _savedEditorsKey = string.Join(",", _editors.Select(x => x.Txt("username")).OrderBy(x => x));
        }
        Redraw();
    }

    void SheetTab(U u, JsonNode? meData, bool isEditor)
    {
        var list = _sheetData.Rows("people");
        var q = _teamQ.Trim().ToLowerInvariant();
        var filtered = q == "" ? list : list.Where(p => $"{p.Txt("name")} {p.Txt("username")} {p.Txt("division")} {p.Txt("title")}".ToLowerInvariant().Contains(q)).ToList();
        var days = _sheetData.Rows("days");
        var hols = new HashSet<string>(_sheetData.List("holidays").Select(x => x?.ToString() ?? ""));
        var workdays = new HashSet<int>((_sheetData?["workdays"] as JsonArray)?.Select(x => { try { return x?.GetValue<int>() ?? -1; } catch { return -1; } }).Where(i => i >= 0) ?? new[] { 0, 1, 2, 3, 4, 5 });
        var divs = new List<(string id, string label)> { ("", "All divisions") };
        divs.AddRange(_sheetData.List("divisions").Select(x => x?.ToString() ?? "").Where(x => x != "").Select(x => (x, x)));
        var effectiveScope = _scope == "auto" ? (isEditor || Api.User.Txt("role") == "viewer" || Api.User.IsOn("hr") ? "all" : "reports") : _scope;

        u.Panel("Team attendance sheet", $"{FmtMonthTitle(_sheetData.Txt("month", _teamMonth))} · {filtered.Count} {(filtered.Count == 1 ? "person" : "people")}", p =>
        {
            p.Row(
                U.Icon("lucide:chevron-left", "Previous month", () => { _teamMonth = ShiftMonth(_teamMonth, -1); _ = LoadSheet(); }, 30),
                U.T(FmtMonthTitle(_teamMonth), 13.5f, 650).Center(),
                U.Icon("lucide:chevron-right", "Next month", () => { _teamMonth = ShiftMonth(_teamMonth, 1); _ = LoadSheet(); }, 30),
                U.Chips(effectiveScope, s => { _scope = s; _ = LoadSheet(); }, new[] { ("reports", "Direct reports"), ("all", "Everyone I can see") }),
                U.Select(_division, divs, dv => { _division = dv; _ = LoadSheet(); }, 160),
                p.Search("team-q", "Search person…", _teamQ, s => { _teamQ = s; Redraw(); }, 220, 0));

            if (_sheetErr != "") p.Note(_sheetErr, "crit", U.Small("Retry", () => _ = LoadSheet()));
            if (_sheetLoading && _sheetData == null) { p.Faint("Loading team attendance sheet…"); return; }
            if (filtered.Count == 0) { p.Empty("No attendance rows match", "Try clearing the search box or switching division or scope.", "lucide:users"); return; }

            var grid = new AttSheetView(filtered, days, hols, workdays, (person, dt) => OpenDaySheet(person.Txt("username"), person.Txt("name"), dt, null, isEditor));
            var sc = new ScrollContainer { VerticalScrollMode = ScrollContainer.ScrollMode.Disabled, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            sc.AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
            Scroll.Style(sc.GetHScrollBar());
            sc.AddChild(grid);
            p.Add(sc);

            p.Row(
                U.Badge("P Present", "ok"), U.Badge("L Late", "warn"), U.Badge("R Remote", "info"),
                U.Badge("T Trip", "info"), U.Badge("½ Half day", "warn"), U.Badge("A Absent", "crit"),
                U.Badge("Lv Leave", "info"), U.Badge("– Off"));
        }, U.Small("Export CSV", () => _ = Download($"/api/att/export.csv?month={Uri.EscapeDataString(_teamMonth)}&scope={Uri.EscapeDataString(_scope)}", $"attendance-{_teamMonth}.csv"), "lucide:download"));
    }

    void CorrectionsTab(U u, bool isEditor)
    {
        // Bulk correction form
        u.Panel("Bulk attendance correction", "Apply a correction to one day or a date range (up to 3 months)", p =>
        {
            p.Fields(_corrForm,
                F.Row(F.Person("username", "Person").Req(), F.Date("date_from", "From date").Req(), F.Date("date_to", "To date")),
                F.Row(F.Select("code", "Status", CorrOptions, _corrForm.Txt("code", "present")), F.Time("first_in", "First in"), F.Time("last_out", "Last out")),
                F.Check("workdays_only", "Working days only (skip weekly days off and holidays)", _corrForm.IsOn("workdays_only")),
                F.Area("reason", "Reason", hint: "Reason for this correction…").Req());
            if (_corrErr != "") p.Note(_corrErr, "crit");
            if (_corrDoneMsg != "") p.Note(_corrDoneMsg, "ok");
            p.Add(U.Primary("Apply correction", SubmitBulkCheck, "lucide:check"));
        });

        // Recent corrections
        u.Panel("Recent corrections (last 31 days)", $"{_recentCorrs.Count} item{(_recentCorrs.Count == 1 ? "" : "s")}", p =>
        {
            if (_recentErr != "") p.Note(_recentErr, "crit", U.Small("Retry", () => _ = LoadCorrectionsList()));
            if (_recentLoading && _recentCorrs.Count == 0) { p.Faint("Loading recent corrections…"); return; }
            if (_recentCorrs.Count == 0) { p.Faint("No corrections recorded in the last 31 days."); return; }
            p.Table("att-corrs", _recentCorrs, new[]
            {
                new Col("Person", r =>
                {
                    var v = K.V(0);
                    v.AddChild(U.T(r.Txt("name", r.Txt("username")), 13, 650));
                    v.AddChild(U.M(r.Txt("username"), 11.5f));
                    return v;
                }, Flex: 1.5f, Sort: r => r.Txt("name", r.Txt("username"))),
                new Col("Date", r => r.Txt("date"), W: 100),
                new Col("New status", r =>
                {
                    var v = K.V(2);
                    v.AddChild(U.Badge(r.Txt("label", CodeLabel.GetValueOrDefault(r.Txt("code"), r.Txt("code"))), CodeTone(r.Txt("code"))));
                    if (r.Txt("first_in") != "" || r.Txt("last_out") != "") v.AddChild(U.M($"{r.Txt("first_in", "—")} – {r.Txt("last_out", "—")}", 11.5f));
                    return v;
                }, W: 140),
                new Col("Was", r => r.Txt("was", "—"), Flex: 1f),
                new Col("By", r => r.Txt("by"), W: 110),
                new Col("Reason", r => r.Txt("reason"), Flex: 2f),
                new Col("Ref", r => r.Txt("ref", "—"), W: 100),
            }, r => OpenDaySheet(r.Txt("username"), r.Txt("name"), r.Txt("date"), null, isEditor));
        }, U.Small("Refresh", () => _ = LoadCorrectionsList(), "lucide:refresh-cw"));

        // Attendance editors
        var curKey = string.Join(",", _editors.Select(x => x.Txt("username")).OrderBy(x => x));
        bool dirty = curKey != _savedEditorsKey;
        u.Panel("Attendance editors", "Only these people can change or remove attendance records", p =>
        {
            if (_editorsErr != "") p.Note(_editorsErr, "crit", U.Small("Retry", () => _ = LoadEditors()));
            if (_editorsLoading && _editors.Count == 0) { p.Faint("Loading attendance editors…"); return; }
            var chips = _editors.Select(ed =>
            {
                var uKey = ed.Txt("username");
                var uName = ed.Txt("name", uKey);
                var row = K.H(6);
                row.AddChild(U.T(uName, 12.5f, 600));
                row.AddChild(U.M($"({uKey})", 11.5f));
                var rm = U.Icon("lucide:x", _editors.Count <= 1 ? "Keep at least one editor" : "Remove editor", () =>
                {
                    if (_editors.Count <= 1) return;
                    _editors = _editors.Where(x => x.Txt("username") != uKey).ToList();
                    Redraw();
                }, 22);
                if (_editors.Count <= 1) rm.Modulate = new Color(1, 1, 1, 0.4f);
                row.AddChild(rm);
                return (Control)K.Panel(K.Box(Tokens.P.Bg2, 8, Tokens.P.Line, 1, 8, 4), row);
            }).ToArray();
            p.Row(chips);
            p.Row(
                U.Btn("Add editor", AddEditorDialog, "lucide:user-plus"),
                U.Primary("Save editors", () =>
                {
                    var names = string.Join(", ", _editors.Select(e => $"{e.Txt("name", e.Txt("username"))} ({e.Txt("username")})"));
                    Ask("Update attendance editors", $"Set the attendance editors to:\n{names}", "Save", SaveEditors, false);
                }, "lucide:check", dirty && _editors.Count > 0));
        });
    }

    void AddEditorDialog() => Form.Open("Add attendance editor", new[] { F.Person("user", "Person").Req() }, "Add", v =>
    {
        var key = v.Txt("user").Trim().ToLowerInvariant();
        if (key == "") return Task.FromResult("Please select a person.");
        if (!_editors.Any(x => x.Txt("username").ToLowerInvariant() == key))
            _editors.Add(new JsonObject { ["username"] = key, ["name"] = key });
        Redraw();
        return Task.FromResult("");
    }, 440);

    async Task SaveEditors()
    {
        var arr = new JsonArray(_editors.Select(e => (JsonNode)e.Txt("username")).ToArray());
        var ok = await Do("/api/att/editors", new JsonObject { ["users"] = arr }, "Attendance editors updated", "PUT", false);
        if (ok) { await LoadEditors(); await RefreshTodayAndMe(); }
    }

    void SubmitBulkCheck()
    {
        _corrErr = ""; _corrDoneMsg = "";
        var user = _corrForm.Txt("username").Trim();
        var from = _corrForm.Txt("date_from");
        var to = _corrForm.Txt("date_to") is { Length: > 0 } t ? t : from;
        var fi = _corrForm.Txt("first_in") is { Length: >= 5 } a ? a[..5] : _corrForm.Txt("first_in");
        var lo = _corrForm.Txt("last_out") is { Length: >= 5 } b ? b[..5] : _corrForm.Txt("last_out");
        var code = _corrForm.Txt("code", "present");
        var reason = _corrForm.Txt("reason").Trim();
        bool workdays = _corrForm.IsOn("workdays_only");

        if (user == "") { _corrErr = "Please select a person."; Redraw(); return; }
        if (from == "") { _corrErr = "Please choose a start date."; Redraw(); return; }
        if (string.CompareOrdinal(to, from) < 0) { _corrErr = "End date cannot be before start date."; Redraw(); return; }
        if (fi != "" && lo != "" && string.CompareOrdinal(lo, fi) <= 0) { _corrErr = "Last out must be after first in."; Redraw(); return; }
        if (reason.Length < 3) { _corrErr = "Please enter a reason (at least 3 characters)."; Redraw(); return; }

        var msg = $"Apply {CodeLabel.GetValueOrDefault(code, code)} for {user}?\nRange: {from}{(to != from ? $" to {to}" : "")} {(workdays ? "(working days only)" : "(all days)")}" +
                  (fi != "" || lo != "" ? $"\nTimes: {(fi != "" ? fi : "—")} – {(lo != "" ? lo : "—")}" : "");
        Ask("Save attendance correction", msg, "Apply", async () =>
        {
            var body = new JsonObject
            {
                ["username"] = user, ["date_from"] = from, ["date_to"] = to,
                ["code"] = code, ["first_in"] = fi, ["last_out"] = lo,
                ["workdays_only"] = workdays, ["reason"] = reason,
            };
            var ok = await Do("/api/att/corrections", body, "", "PUT", false);
            if (ok)
            {
                int count = LastReply.Num("days");
                _corrDoneMsg = $"Corrected {count} day{(count == 1 ? "" : "s")}.";
                Overlay.I.Toast(_corrDoneMsg);
                _corrForm["reason"] = "";
                _ = LoadCorrectionsList();
                _ = RefreshTodayAndMe();
                if (_sheetData != null) _ = LoadSheet();
                Redraw();
            }
        }, false);
    }

    void OpenDaySheet(string user, string personName, string date, JsonNode? initialRecord, bool isEditor)
    {
        JsonNode? detail = null;
        bool loading = true, removingOpen = false, saving = false;
        string err = "", formErr = "";
        var edit = new JsonObject { ["code"] = initialRecord?.Txt("code", "present") is { Length: > 0 } ic && ic != "none" ? ic : "present", ["first_in"] = initialRecord?.Txt("first") is { Length: >= 5 } fi0 ? fi0[..5] : "", ["last_out"] = initialRecord?.Txt("last") is { Length: >= 5 } lo0 ? lo0[..5] : "", ["reason"] = "", ["remove_reason"] = "" };
        Action redraw = () => { };

        async Task LoadDay()
        {
            loading = true; err = ""; redraw();
            var (res, e, _) = await Api.Call("GET", $"/api/att/day?user={Uri.EscapeDataString(user)}&date={Uri.EscapeDataString(date)}");
            loading = false;
            if (e != "") err = e;
            else
            {
                detail = res;
                var rec = res?["record"];
                if (rec != null)
                {
                    var rc = rec.Txt("code");
                    if (rc != "" && rc != "none") edit["code"] = rc;
                    edit["first_in"] = rec.Txt("first") is { Length: >= 5 } f1 ? f1[..5] : "";
                    edit["last_out"] = rec.Txt("last") is { Length: >= 5 } l1 ? l1[..5] : "";
                }
            }
            redraw();
        }

        redraw = Drawer(FmtDateLong(date), personName != "" && personName != user ? $"{personName} ({user})" : user, u =>
        {
            var rec = detail?["record"] ?? initialRecord;
            var history = detail.Rows("correction_history");
            bool hasCorr = rec.IsOn("corrected") || history.Count > 0;

            if (loading && rec == null) { u.Faint("Loading day details…"); return; }
            if (err != "" && rec == null) { u.Note(err, "crit", U.Small("Retry", () => _ = LoadDay())); return; }
            if (rec != null)
            {
                var status = rec.Txt("status", CodeLabel.GetValueOrDefault(rec.Txt("code"), rec.Txt("code")));
                u.Row(U.Badge(status, CodeTone(rec.Txt("code"))));
                u.Kv(("First in", rec.Txt("first", "—")), ("Last out", rec.Txt("last", "—")),
                    ("Hours", rec?["hours"] != null && rec.Dbl("hours") > 0 ? $"{Fmt.N(rec.Dbl("hours"), 1)} h" : "—"),
                    ("Source", rec.Txt("source", "—")),
                    ("Status", status + (rec.Num("late_min") > 0 ? $" ({rec.Num("late_min")} min late)" : "")));

                var punches = rec.Rows("app");
                if (punches.Count > 0)
                {
                    u.H($"App check-ins ({punches.Count})");
                    u.Items(punches, (i, ap) =>
                    {
                        bool hasLoc = ap?["lat"] != null && ap?["lon"] != null;
                        var lat = ap.Dbl("lat"); var lon = ap.Dbl("lon");
                        var kind = ap.Txt("kind") == "out" ? "Check out" : "Check in";
                        i.Item(FmtTimeIso(ap.Txt("at")), ap?["acc"] != null ? $"±{Math.Round(ap.Dbl("acc"))} m" : "", null, null,
                            U.Badge(kind, ap.Txt("kind") == "out" ? "warn" : "ok"),
                            hasLoc ? U.Small("map", () => Native.Launch.External($"https://www.openstreetmap.org/?mlat={lat}&mlon={lon}"), "lucide:map-pin") : null);
                    });
                }

                var corr = rec?["correction"];
                if (rec.IsOn("corrected") && corr != null)
                {
                    u.H("Correction");
                    var was = corr?["was"];
                    var wasTxt = was == null ? "" : $"{CodeLabel.GetValueOrDefault(was.Txt("code"), was.Txt("code", "—"))}" +
                        (was.Txt("first") != "" || was.Txt("last") != "" ? $" ({was.Txt("first", "—")} – {was.Txt("last", "—")})" : "") +
                        (was?["hours"] != null && was.Dbl("hours") > 0 ? $" · {Fmt.N(was.Dbl("hours"), 1)} h" : "");
                    u.Kv(("By", corr.Txt("by", "—") + (corr.Txt("at") != "" ? $" · {FmtTimeIso(corr.Txt("at"))} ({FmtDateShort(corr.Txt("at"))})" : "")),
                        ("Reason", corr.Txt("reason", "—")), ("Request ref", corr.Txt("ref")), ("Before", wasTxt));
                }

                if (history.Count > 1)
                {
                    u.H($"Correction history ({history.Count})");
                    u.Items(history, (i, h) => i.Item(
                        CodeLabel.GetValueOrDefault(h.Txt("code"), h.Txt("code")) + (h.Txt("first_in") != "" || h.Txt("last_out") != "" ? $" ({h.Txt("first_in", "—")} – {h.Txt("last_out", "—")})" : ""),
                        Fmt.Join(h.Txt("by", "—"), h.Txt("reason", "—"), h.Txt("ref")), null, null,
                        h.IsOn("current") ? U.Badge("Current", "info") : null));
                }
            }
            else u.Faint("No attendance record for this day.");

            if (isEditor)
            {
                u.H("Correct this day");
                u.Fields(edit,
                    F.Row(F.Select("code", "Status", CorrOptions, edit.Txt("code", "present")), F.Time("first_in", "First in"), F.Time("last_out", "Last out")),
                    F.Text("reason", "Reason", hint: "Why is this day being corrected?").Req());
                if (formErr != "") u.Note(formErr, "crit");
                u.Row(
                    U.Primary(saving ? "Saving…" : "Save correction", async () =>
                    {
                        if (saving) return;
                        var r = edit.Txt("reason").Trim();
                        var fi = edit.Txt("first_in") is { Length: >= 5 } a ? a[..5] : edit.Txt("first_in");
                        var lo = edit.Txt("last_out") is { Length: >= 5 } b ? b[..5] : edit.Txt("last_out");
                        if (r.Length < 3) { formErr = "Please enter a reason (at least 3 characters)."; redraw(); return; }
                        if (fi != "" && lo != "" && string.CompareOrdinal(lo, fi) <= 0) { formErr = "Last out must be after first in."; redraw(); return; }
                        saving = true; formErr = ""; redraw();
                        var (_, e, _) = await Api.Call("PUT", "/api/att/corrections", new JsonObject
                        {
                            ["username"] = user, ["date_from"] = date, ["code"] = edit.Txt("code", "present"),
                            ["first_in"] = fi, ["last_out"] = lo, ["reason"] = r,
                        });
                        saving = false;
                        if (e != "") { formErr = e; redraw(); return; }
                        Overlay.I.Toast("Attendance corrected");
                        edit["reason"] = "";
                        OnDayChanged();
                        await LoadDay();
                    }, "lucide:check", !saving),
                    hasCorr && !removingOpen ? U.Btn("Remove correction", () => { formErr = ""; removingOpen = true; redraw(); }, "lucide:trash-2", "danger") : null);

                if (hasCorr && removingOpen)
                {
                    u.Fields(edit, F.Text("remove_reason", "Reason for removing correction", hint: "Enter reason (min 3 characters)…").Req());
                    u.Row(
                        U.Small("Cancel", () => { removingOpen = false; edit["remove_reason"] = ""; redraw(); }),
                        U.Small("Confirm remove", async () =>
                        {
                            var r = edit.Txt("remove_reason").Trim();
                            if (r.Length < 3) { formErr = "Please enter a reason to remove the correction (at least 3 characters)."; redraw(); return; }
                            formErr = "";
                            var (_, e, _) = await Api.Call("DELETE", $"/api/att/corrections?user={Uri.EscapeDataString(user)}&date={Uri.EscapeDataString(date)}&reason={Uri.EscapeDataString(r)}");
                            if (e != "") { formErr = e; redraw(); return; }
                            Overlay.I.Toast("Correction removed");
                            removingOpen = false; edit["remove_reason"] = "";
                            OnDayChanged();
                            await LoadDay();
                        }, "", "danger"));
                }
            }
        }, 560, U.Primary("Close", CloseDrawer));

        _ = LoadDay();
    }
}

/// <summary>Monthly team attendance matrix with clickable day cells and totals column/footer.</summary>
public partial class AttSheetView : Control
{
    readonly List<JsonNode> _people, _days;
    readonly HashSet<string> _hols; readonly HashSet<int> _workdays;
    readonly Action<JsonNode, string> _pick;
    const float Left = 175, Top = 38, RowH = 28, CellW = 28, TotW = 42;
    const int TotCols = 5;

    public AttSheetView(List<JsonNode> people, List<JsonNode> days, HashSet<string> hols, HashSet<int> workdays, Action<JsonNode, string> pick)
    {
        _people = people; _days = days; _hols = hols; _workdays = workdays; _pick = pick;
        CustomMinimumSize = new Vector2(Left + days.Count * CellW + TotCols * TotW + 8, Top + (people.Count + 1) * RowH + 6);
        MouseFilter = MouseFilterEnum.Stop;
        TooltipText = " ";
        MouseDefaultCursorShape = CursorShape.PointingHand;
    }

    public override void _GuiInput(InputEvent e)
    {
        if (e is not InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left } mb) return;
        int r = (int)((mb.Position.Y - Top) / RowH);
        int i = (int)((mb.Position.X - Left) / CellW);
        if (mb.Position.Y >= Top && r >= 0 && r < _people.Count && i >= 0 && i < _days.Count)
            _pick(_people[r], _days[i].Txt("date"));
    }

    public override string _GetTooltip(Vector2 at)
    {
        int r = (int)((at.Y - Top) / RowH);
        int i = (int)((at.X - Left) / CellW);
        if (r < 0 || r >= _people.Count || i < 0 || i >= _days.Count) return "";
        var p = _people[r]; var dt = _days[i].Txt("date");
        var cell = p?["cells"]?[dt];
        var c = cell?.Txt("code", "none") ?? "none";
        var hrs = cell?.Txt("first") is { Length: > 0 } fi ? $" ({fi}–{cell.Txt("last")})" : "";
        return $"{p.Txt("name")} · {dt} · {AttendancePage.CodeLabel.GetValueOrDefault(c, c)}{hrs}";
    }

    public override void _Draw()
    {
        var P = Tokens.P; var f = Fonts.Get(650); var g = Fonts.Get(400);
        var totX = Left + _days.Count * CellW;

        DrawString(f, new Vector2(6, 23), "Person", HorizontalAlignment.Left, Left - 12, 12, P.Muted);
        for (int i = 0; i < _days.Count; i++)
        {
            var d = _days[i]; var iso = d.Txt("date"); float x = Left + i * CellW;
            bool isHol = _hols.Contains(iso), isWknd = !_workdays.Contains(AttendancePage.PyWeekdayOf(iso));
            if (isHol) DrawRect(new Rect2(x, 0, CellW - 1, Top + _people.Count * RowH), Tokens.With(P.Accent, 0.09f));
            else if (isWknd) DrawRect(new Rect2(x, 0, CellW - 1, Top + _people.Count * RowH), Tokens.With(P.Text2, 0.05f));
            var dn = d.Num("day").ToString();
            DrawString(f, new Vector2(x + CellW / 2 - f.GetStringSize(dn, HorizontalAlignment.Left, -1, 11).X / 2, 16), dn, HorizontalAlignment.Left, -1, 11, P.Text2);
            var dow = d.Txt("dow"); if (dow.Length > 2) dow = dow[..2];
            DrawString(g, new Vector2(x + CellW / 2 - g.GetStringSize(dow, HorizontalAlignment.Left, -1, 10).X / 2, 30), dow, HorizontalAlignment.Left, -1, 10, P.Muted);
        }
        string[] th = { "Work", "Late", "Abs", "Lv", "Hrs" };
        for (int t = 0; t < TotCols; t++)
            DrawString(f, new Vector2(totX + t * TotW + 6, 23), th[t], HorizontalAlignment.Left, TotW - 4, 11, P.Muted);

        double sumWork = 0, sumHrs = 0; int sumLate = 0, sumAbs = 0, sumLv = 0;
        for (int r = 0; r < _people.Count; r++)
        {
            var p = _people[r]; float y = Top + r * RowH;
            var s = p?["summary"];
            sumWork += s.Dbl("worked"); sumLate += s.Num("late"); sumAbs += s.Num("absent"); sumLv += s.Num("leave"); sumHrs += s.Dbl("hours");
            DrawString(g, new Vector2(4, y + 18), p.Txt("name"), HorizontalAlignment.Left, Left - 48, 12, P.Text);
            var rate = s?["rate"] == null ? "—" : $"{s.Dbl("rate"):0}%";
            DrawString(g, new Vector2(Left - 42, y + 18), rate, HorizontalAlignment.Left, 40, 11, P.Muted);
            for (int i = 0; i < _days.Count; i++)
            {
                var iso = _days[i].Txt("date"); var cell = p?["cells"]?[iso];
                var code = cell?.Txt("code", "none") ?? "none"; float x = Left + i * CellW;
                if (code != "none")
                {
                    var col = AttendancePage.CodeColor(code);
                    DrawStyleBox(K.Box(Tokens.With(col, code == "off" ? 0.16f : 0.28f), 4), new Rect2(x + 2, y + 4, CellW - 5, RowH - 8));
                    var sh = AttendancePage.CodeShort.GetValueOrDefault(code, "");
                    DrawString(f, new Vector2(x + CellW / 2 - f.GetStringSize(sh, HorizontalAlignment.Left, -1, 11).X / 2, y + 18), sh, HorizontalAlignment.Left, -1, 11, P.Text);
                    if (cell.IsOn("corrected")) DrawCircle(new Vector2(x + CellW - 6, y + 7), 2.5f, P.Info);
                }
            }
            string[] vals = { $"{s.Dbl("worked"):0.#}", $"{s.Num("late")}", $"{s.Num("absent")}", $"{s.Num("leave")}", $"{s.Dbl("hours"):0.#}" };
            for (int t = 0; t < TotCols; t++)
                DrawString(f, new Vector2(totX + t * TotW + 6, y + 18), vals[t], HorizontalAlignment.Left, TotW - 4, 12, P.Text2);
            DrawLine(new Vector2(0, y + RowH), new Vector2(totX + TotCols * TotW, y + RowH), Tokens.With(P.Line, 0.5f), 1);
        }

        float fy = Top + _people.Count * RowH;
        DrawRect(new Rect2(0, fy, totX + TotCols * TotW, RowH), Tokens.With(P.Bg2, 0.8f));
        DrawString(f, new Vector2(4, fy + 18), $"Totals ({_people.Count})", HorizontalAlignment.Left, Left - 8, 12, P.Text);
        string[] tvals = { $"{Math.Round(sumWork, 1):0.#}", $"{sumLate}", $"{sumAbs}", $"{sumLv}", $"{Math.Round(sumHrs, 1):0.#}" };
        for (int t = 0; t < TotCols; t++)
            DrawString(f, new Vector2(totX + t * TotW + 6, fy + 18), tvals[t], HorizontalAlignment.Left, TotW - 4, 12, P.Text);
    }
}
