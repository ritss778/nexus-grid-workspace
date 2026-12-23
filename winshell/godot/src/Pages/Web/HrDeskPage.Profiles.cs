// HR desk — People records tab, profile editor drawer and CSV import (web: pages/HrDesk.tsx).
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

public partial class HrDeskPage
{
    List<JsonNode> _profiles = new();
    string _profErr = "", _profQ = "", _csvText = "";
    bool _profForbidden, _importing;
    JsonNode? _importRes;

    async Task LoadProfiles()
    {
        var (d, err, st) = await Api.Call("GET", "/api/hr/profiles");
        if (err == "") { _profiles = d.Rows("items"); _profErr = ""; _profForbidden = false; }
        else if (st == 403) { _profForbidden = true; _profErr = ""; }
        else { _profErr = err; }
    }

    List<JsonNode> FilteredProfiles()
    {
        var q = _profQ.Trim().ToLowerInvariant();
        if (q == "") return _profiles;
        return _profiles.Where(p =>
            $"{p.Txt("name")} {p.Txt("username")} {p.Txt("emp_no")} {p.Txt("division")} {p.Txt("department")} {p.Txt("site")} {p.Txt("line_manager_name")} {p.Txt("line_manager")}"
                .ToLowerInvariant().Contains(q)).ToList();
    }

    void ViewProfiles(U u)
    {
        if (_profForbidden) { HrOnlyBox(u); return; }
        if (_profErr != "" && _profiles.Count == 0)
        {
            u.Empty("Could not load profiles", _profErr, "lucide:circle-alert", U.Small("Retry", () => _ = Reload(), "refresh"));
            return;
        }

        var list = FilteredProfiles();
        u.Panel("People records", $"{list.Count} of {_profiles.Count} employees · click a row to edit", p =>
        {
            p.Row(p.Search("hr-prof-q", "Search by name, username, emp no, division, site, manager…", _profQ, s => { _profQ = s; Redraw(); }, 360));
            if (list.Count == 0) { p.Faint("No matching employee records."); return; }
            p.Table("hr-profiles", list, new[]
            {
                new Col("Employee", r =>
                {
                    var name = r.Txt("name", r.Txt("username"));
                    var un = r.Txt("username");
                    var sub = un + (r.Txt("title") is { Length: > 0 } t ? $" · {t}" : "");
                    var h = K.H(8);
                    h.AddChild(U.Face(name, un, 28));
                    var v = K.V(0);
                    v.AddChild(K.Text(name, 13, P.Text, 650).Ellipsis());
                    v.AddChild(K.Text(sub, 11.5f, P.Muted).Ellipsis());
                    h.AddChild(v.Grow());
                    return h;
                }, Flex: 2.2f, Sort: r => r.Txt("name", r.Txt("username"))),
                new Col("Emp no", r => r.Txt("emp_no") is { Length: > 0 } en ? en : "—", W: 90),
                new Col("Division / Dept", r => Fmt.Join(r.Txt("division"), r.Txt("department")) is { Length: > 0 } dd ? dd : "—", Flex: 1.5f),
                new Col("Line manager", r => r.Txt("line_manager_name") is { Length: > 0 } lm ? lm : r.Txt("line_manager") is { Length: > 0 } lmu ? lmu : "—", Flex: 1.3f),
                new Col("Join date", r => r.Txt("join_date") is { Length: > 0 } jd ? jd : "—", W: 105),
                new Col("Site", r => r.Txt("site") is { Length: > 0 } st ? st : "—", W: 100),
                new Col("Leave", r =>
                {
                    double ann = r["annual_days"] is JsonValue ? r.Dbl("annual_days") : 30;
                    double carry = r.Dbl("carry_over");
                    return Fmt.N(ann, 1) + (carry != 0 ? $" ({(carry > 0 ? "+" : "")}{Fmt.N(carry, 1)})" : "");
                }, W: 95, Sort: r => r["annual_days"] is JsonValue ? r.Dbl("annual_days") : 30),
            }, OpenEditProfile, "No matching employee records.");
        },
        U.Small("Download template", DownloadTemplate, "download"),
        U.Small("Import CSV", OpenImportCsv, "upload", "primary"));
    }

    void OpenEditProfile(JsonNode p)
    {
        var un = p.Txt("username");
        var name = p.Txt("name", un);
        var state = new JsonObject
        {
            ["emp_no"] = p.Txt("emp_no"),
            ["join_date"] = p.Txt("join_date"),
            ["line_manager"] = p.Txt("line_manager"),
            ["nationality"] = p.Txt("nationality"),
            ["site"] = p.Txt("site"),
            ["annual_days"] = p["annual_days"] is JsonValue ? p.Dbl("annual_days") : 30,
            ["carry_over"] = p.Dbl("carry_over"),
            ["probation_months"] = p["probation_months"] is JsonValue ? p.Dbl("probation_months") : 6,
            ["bank_name"] = p.Txt("bank_name"),
            ["iban"] = p.Txt("iban"),
            ["notes"] = p.Txt("notes"),
        };

        FormField[] fields =
        {
            F.Row(F.Text("emp_no", "Employee number", state.Txt("emp_no")), F.Date("join_date", "Join date", state.Txt("join_date"))),
            F.Person("line_manager", "Line manager", state.Txt("line_manager"), "Search manager…"),
            F.Row(F.Text("nationality", "Nationality", state.Txt("nationality")), F.Text("site", "Site", state.Txt("site"), "Head office, Warehouse…")),
            F.Row(
                F.Num("annual_days", "Annual leave days", state.Dbl("annual_days")).Limits(0, 60),
                F.Num("carry_over", "Carry over days", state.Dbl("carry_over")).Limits(-30, 60)),
            F.Row(
                F.Num("probation_months", "Probation (months)", state.Dbl("probation_months")).Limits(0, 12),
                F.Text("bank_name", "Bank name", state.Txt("bank_name"))),
            F.Text("iban", "IBAN / account number", state.Txt("iban")),
            F.Area("notes", "HR notes", state.Txt("notes")),
        };

        bool saving = false;
        async Task Save()
        {
            if (saving) return;
            saving = true;
            static double NonNeg(double n) => double.IsFinite(n) && n >= 0 ? n : 0;
            var body = new JsonObject
            {
                ["username"] = un,
                ["emp_no"] = state.Txt("emp_no"),
                ["line_manager"] = state.Txt("line_manager"),
                ["join_date"] = state.Txt("join_date") is { Length: > 0 } jd ? jd : null,
                ["nationality"] = state.Txt("nationality"),
                ["site"] = state.Txt("site"),
                ["annual_days"] = NonNeg(state.Dbl("annual_days")),
                ["carry_over"] = NonNeg(state.Dbl("carry_over")),
                ["probation_months"] = (int)Math.Round(NonNeg(state.Dbl("probation_months"))),
                ["bank_name"] = state.Txt("bank_name"),
                ["iban"] = state.Txt("iban"),
                ["notes"] = state.Txt("notes"),
            };
            var (_, err, _) = await Api.Call("PUT", "/api/hr/profiles", body);
            saving = false;
            if (err != "") { Overlay.I.Toast(err, true); return; }
            Overlay.I.Toast($"Saved {name}");
            CloseDrawer();
            _ = Reload();
        }

        Drawer(name, Fmt.Join(un, p.Txt("title"), p.Txt("division"), p.Txt("department")),
            du => du.Fields(state, fields),
            580,
            U.Small("Directory profile", () => { CloseDrawer(); Go?.Invoke($"/people/{Uri.EscapeDataString(un)}"); }, "user"),
            U.Btn("Cancel", CloseDrawer),
            U.Primary("Save record", () => _ = Save(), "check"));
    }

    void DownloadTemplate()
    {
        var rows = new List<IEnumerable<object?>>
        {
            new object?[] { "username", "emp_no", "line_manager", "join_date", "nationality", "site", "annual_days", "carry_over", "probation_months" }
        };
        foreach (var p in _profiles)
        {
            rows.Add(new object?[]
            {
                p.Txt("username"),
                p.Txt("emp_no"),
                p.Txt("line_manager"),
                p.Txt("join_date"),
                p.Txt("nationality"),
                p.Txt("site"),
                p["annual_days"] is JsonValue ? p.Dbl("annual_days") : 30,
                p.Dbl("carry_over"),
                p["probation_months"] is JsonValue ? p.Num("probation_months") : 6,
            });
        }
        SaveCsv("hr-profiles-template.csv", rows);
    }

    void OpenImportCsv()
    {
        _importRes = null;
        Action redraw = null!;
        async Task RunImport()
        {
            if (_csvText.Trim() == "" || _importing) return;
            _importing = true;
            _importRes = null;
            redraw();
            var (res, err, _) = await Api.Call("POST", "/api/hr/profiles/import", new JsonObject { ["csv"] = _csvText });
            _importing = false;
            if (err != "") { Overlay.I.Toast(err, true); redraw(); return; }
            _importRes = res;
            int ok = res.Num("ok");
            if (ok > 0)
            {
                Overlay.I.Toast($"Updated {ok} profile{(ok == 1 ? "" : "s")}");
                _ = Reload();
            }
            redraw();
        }

        void PickCsv() => FilePicker.Open("Choose .csv file", new[] { ".csv" }, "Documents", path =>
        {
            try
            {
                var info = new System.IO.FileInfo(path);
                if (info.Length > 10L * 1024 * 1024) { Overlay.I.Toast("CSV file is too large (max 10 MB).", true); return; }
                _csvText = System.IO.File.ReadAllText(path);
                _importRes = null;
                redraw();
            }
            catch (Exception e) { Overlay.I.Toast(e.Message, true); }
        });

        redraw = Drawer("Import people records (CSV)", "", du =>
        {
            du.Faint("Columns: username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months. Blank cells keep existing values.");
            du.Row(U.Btn("Choose .csv file", PickCsv, "file-text"));
            var te = new TextEdit
            {
                Text = _csvText,
                PlaceholderText = "username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months\njdoe,1042,asmith,2024-03-01,Indian,Head office,30,2,6",
                CustomMinimumSize = new Vector2(0, 220),
                WrapMode = TextEdit.LineWrappingMode.None,
            };
            Form.Style(te);
            te.AddThemeFontOverride("font", Fonts.MonoFont);
            te.AddThemeFontSizeOverride("font_size", 12);
            te.TextChanged += () => _csvText = te.Text;
            du.Add(te);

            if (_importRes != null)
            {
                int ok = _importRes.Num("ok");
                var errs = _importRes.List("errors").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                du.Row(U.Badge($"Imported {ok} row{(ok == 1 ? "" : "s")} · {errs.Count} error{(errs.Count == 1 ? "" : "s")}", errs.Count == 0 ? "ok" : "warn"));
                if (errs.Count > 0)
                {
                    foreach (var er in errs)
                        du.Add(U.Wrap("• " + er, 12.5f, P.Crit));
                }
            }
        }, 620,
        U.Small("Download template", DownloadTemplate, "download"),
        U.Btn("Close", CloseDrawer),
        U.Primary(_importing ? "Importing…" : "Import CSV", () => _ = RunImport(), "upload"));
    }
}
