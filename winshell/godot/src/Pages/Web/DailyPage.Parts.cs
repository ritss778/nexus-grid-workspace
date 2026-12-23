// Daily operations parts (web: pages/daily-parts.tsx): safety tab, costs tab, exchange rates modal, phone lines admin.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class DailyPage
{
    static readonly HashSet<string> InvertCodes = new() { "GNF", "XOF", "INR" };

    static string ShortMonth(string m)
    {
        var p = m.Split('-');
        if (p.Length != 2 || !int.TryParse(p[0], out var y) || !int.TryParse(p[1], out var mo)) return m;
        try { return new DateTime(y, mo, 1).ToString("MMM", CultureInfo.InvariantCulture); }
        catch { return m; }
    }

    static string FmtMoney(JsonNode? n, string key) => n?[key] == null ? "—" : Fmt.N(n.Dbl(key), 2);

    // ------------------------------------------------------------------ Safety tab
    void ViewSafety(U u)
    {
        var d = D.GetValueOrDefault("safety");
        if (d == null)
        {
            u.Panel("", "", p => p.Empty("Could not load safety", "", "lucide:triangle-alert",
                U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }

        int days = d.Num("days") is > 0 and var dv ? dv : 180;
        bool hasReports = d.IsOn("has_reports");
        var incCount = d["counts"].Num("incident");
        var nearCount = d["counts"].Num("near_miss");
        var items = d.Rows("items");

        string headline, sub;
        if (!hasReports)
        {
            headline = "—";
            sub = "No shift reports yet, so nothing can be said.";
        }
        else if (d["days_without_incident"] == null)
        {
            headline = $"No incident in the last {days} days";
            sub = $"{nearCount} near miss{(nearCount == 1 ? "" : "es")} recorded.";
        }
        else
        {
            int dwi = d.Num("days_without_incident");
            headline = $"{dwi} day{(dwi == 1 ? "" : "s")} without an incident";
            sub = $"{incCount} incident{(incCount == 1 ? "" : "s")} · {nearCount} near miss{(nearCount == 1 ? "" : "es")} in the last {days} days.";
        }

        u.Panel("", "", p =>
        {
            p.Bar(U.T(headline, 20, 700),
                U.RowOf(
                    U.Small("Report an incident", () => Go?.Invoke("/requests?new=safety_incident"), "lucide:triangle-alert", "danger"),
                    U.Small("Shift reports", () => Go?.Invoke("/shift"), "lucide:clipboard-list")));
            p.Faint(sub);
        });

        var months = d.Rows("months");
        if (months.Count > 0)
        {
            var labels = months.Select(m => ShortMonth(m.Txt("month"))).ToList();
            var incVals = months.Select(m => m.Dbl("incident")).ToArray();
            var nearVals = months.Select(m => m.Dbl("near_miss")).ToArray();
            u.Panel("By month", $"Incidents ({incCount}) · Near misses ({nearCount})", p =>
            {
                p.Chart(ChartKind.Stacked, labels, new[]
                {
                    ("Incidents", incVals),
                    ("Near misses", nearVals),
                }, 180, v => Fmt.N(v, 0));
            });
        }

        var filtered = items.Where(it => _safetyFilter == "all" || it.Txt("kind") == _safetyFilter).ToList();
        u.Panel("Reports", "", p =>
        {
            if (filtered.Count == 0) { p.Empty("Nothing to show here.", "", "lucide:circle-check"); return; }
            p.Items(filtered, (i, it) =>
            {
                bool isInc = it.Txt("kind") == "incident";
                var to = it.Txt("to");
                var status = it.Txt("status");
                var meta = Fmt.Join(it.Txt("day", "—"), it.Txt("source") == "shift" ? "Shift report" : "Form", it.Txt("place", "—"), $"By {it.Txt("by", "—")}");
                i.Item(it.Txt("text", "—"), meta,
                    U.Badge(isInc ? "Incident" : "Near miss", isInc ? "crit" : "warn"),
                    to != "" ? () => Go?.Invoke(to) : null,
                    status != "" ? U.Badge(status) : null,
                    to != "" ? U.Small("Open", () => Go?.Invoke(to)) : null);
            });
        }, U.Chips(_safetyFilter, f => { _safetyFilter = f; Redraw(); }, new[]
        {
            ("all", $"All ({items.Count})"),
            ("incident", $"Incidents ({incCount})"),
            ("near_miss", $"Near misses ({nearCount})"),
        }));
    }

    // ------------------------------------------------------------------ Costs tab
    void ViewCosts(U u)
    {
        var d = D.GetValueOrDefault("costs");
        if (d == null)
        {
            u.Panel("", "", p => p.Empty("Could not load costs", "", "lucide:triangle-alert",
                U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }

        var baseCur = d.Txt("base", "AED");
        var missing = d.Rows("missing_rates");
        var missingText = string.Join(", ", missing.Select(mr => $"{Fmt.N(mr.Dbl("amount"), 2)} {mr.Txt("currency")}"));

        if (missingText != "")
        {
            u.Note($"Not included, because no exchange rate is set: {missingText}.", "warn",
                U.Btn("Set rates", () => _ = OpenRates(), "", "sm primary"));
        }

        var months = d.Rows("months");
        u.Panel($"Monthly costs ({baseCur})", "Fuel · Repairs · Travel", p =>
        {
            if (months.Count == 0) { p.Empty("No cost records yet.", "", "lucide:bar-chart-3"); return; }
            var labels = months.Select(m => ShortMonth(m.Txt("month"))).ToList();
            p.Chart(ChartKind.Stacked, labels, new[]
            {
                ("Fuel", months.Select(m => m.Dbl("fuel")).ToArray()),
                ("Repairs", months.Select(m => m.Dbl("repairs")).ToArray()),
                ("Travel", months.Select(m => m.Dbl("travel")).ToArray()),
            }, 200, v => Fmt.N(v, 0));

            p.Table("do-costs-m", months, new[]
            {
                new Col("Month", r => r.Txt("month"), Flex: 1.2f, Weight: 600),
                new Col($"Fuel ({baseCur})", r => Fmt.N(r.Dbl("fuel"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("fuel")),
                new Col($"Repairs ({baseCur})", r => Fmt.N(r.Dbl("repairs"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("repairs")),
                new Col($"Travel ({baseCur})", r => Fmt.N(r.Dbl("travel"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("travel")),
                new Col($"Total ({baseCur})", r => Fmt.N(r.Dbl("fuel") + r.Dbl("repairs") + r.Dbl("travel"), 2), Flex: 1f, Right: true, Weight: 650, Sort: r => r.Dbl("fuel") + r.Dbl("repairs") + r.Dbl("travel")),
            });
        }, missingText == "" ? U.Small("Exchange rates", () => _ = OpenRates()) : null);

        var vehicles = d.Rows("vehicles");
        if (vehicles.Count > 0)
        {
            u.Panel("Vehicles", "", p =>
            {
                p.Table("do-veh", vehicles, new[]
                {
                    new Col("Vehicle", r => Fmt.Join(r.Txt("plate"), r.Txt("name")), Flex: 1.8f, Weight: 600),
                    new Col($"Cost ({baseCur})", r => Fmt.N(r.Dbl("cost"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("cost")),
                    new Col("Distance (km)", r => Fmt.N(r.Dbl("km"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("km")),
                    new Col("Fuel (L)", r => Fmt.N(r.Dbl("litres"), 2), Flex: 1f, Right: true, Sort: r => r.Dbl("litres")),
                    new Col($"Per km ({baseCur})", r => FmtMoney(r, "per_km"), Flex: 1f, Right: true, Sort: r => r.Dbl("per_km")),
                    new Col("L / 100 km", r => FmtMoney(r, "per_100km"), Flex: 1f, Right: true, Sort: r => r.Dbl("per_100km")),
                });
            });
        }
    }

    async Task OpenRates()
    {
        var (info, err, _) = await Api.Call("GET", "/api/daily/rates");
        if (err != "" || info == null)
        {
            Shell.Overlay.I.Toast(err != "" ? err : "Could not load exchange rates.", true);
            return;
        }

        var baseCur = info.Txt("base", "AED");
        bool canEdit = info.IsOn("can_edit");
        var liveAt = info.Txt("live_at");
        var currencies = info.Rows("currencies").Where(c => c.Txt("code") != baseCur).ToList();

        var fields = new List<FormField>();
        if (!canEdit) fields.Add(F.Info("Read-only. Ask an administrator to update exchange rates."));
        if (liveAt != "")
            fields.Add(F.Info($"Live rates, checked twice a day. Last update {Fmt.When(liveAt)}." +
                              (canEdit ? " Type your own value to fix a rate; clear the field to follow the market again." : "")));

        foreach (var c in currencies)
        {
            var code = c.Txt("code");
            var name = c.Txt("name", code);
            bool inv = InvertCodes.Contains(code);
            double? rate = c["rate"] != null ? c.Dbl("rate") : null;
            string init = rate == null || rate <= 0 ? "" :
                inv ? Math.Round(1.0 / rate.Value, 4).ToString(CultureInfo.InvariantCulture)
                    : Math.Round(rate.Value, 6).ToString(CultureInfo.InvariantCulture);
            var label = inv ? $"1 {baseCur} = ({code})" : $"1 {code} = ({baseCur})";
            var help = name + (liveAt != "" ? (c.IsOn("fixed") ? " · fixed by an administrator" : " · live") : "");
            fields.Add(F.Text($"r_{code}", label, init, "—").Note(help));
        }

        if (!canEdit)
        {
            Form.Open("Exchange rates", fields.ToArray(), "Close", _ => Task.FromResult(""), 520);
            return;
        }

        Form.Open("Exchange rates", fields.ToArray(), "Save rates", v =>
        {
            var rates = new JsonObject();
            foreach (var c in currencies)
            {
                var code = c.Txt("code");
                var raw = v.Txt($"r_{code}").Trim();
                if (raw == "") { rates[code] = null; continue; }
                if (!double.TryParse(raw.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) || !double.IsFinite(n) || n <= 0)
                    return Task.FromResult($"Enter a valid rate for {code}.");
                rates[code] = InvertCodes.Contains(code) ? 1.0 / n : n;
            }
            return Send("/api/daily/rates", new JsonObject { ["rates"] = rates }, "Exchange rates saved.", "PUT");
        }, 560);
    }

    // ------------------------------------------------------------------ Admin: Phone lines
    void ViewPhoneLinesAdmin(U u)
    {
        var d = D.GetValueOrDefault("lines");
        var all = d.Rows("items");
        int given = d.Num("given");
        var term = _lineQ.Trim().ToLowerInvariant();
        var filtered = all.Where(it =>
            term == "" || $"{it.Txt("ext")} {it.Txt("label")} {it.Txt("name")} {it.Txt("username")} {it.Txt("division")}".ToLowerInvariant().Contains(term)).ToList();

        u.Panel("Phone lines", d != null ? $"{all.Count} line{(all.Count == 1 ? "" : "s")} · {given} assigned" : "", p =>
        {
            if (_adLocked)
            {
                p.Note("Unlock the consoles first, then try again.", "warn",
                    U.Small("Open consoles", () => Go?.Invoke("/consoles"), "lucide:lock"));
            }

            if (_lineFailures.Count > 0)
            {
                var lines = string.Join("; ", _lineFailures.Select(f => $"{f.Txt("ext", "—")}: {f.Txt("error", "Unknown error")}"));
                p.Note($"Some items failed: {lines}", "warn");
            }

            var lSearch = p.Search("do-lq", "Search line, person, division…", _lineQ, s => { _lineQ = s; Redraw(); }, 180, 0.1);
            lSearch.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Bar(lSearch);

            if (d == null) { p.Empty("Could not load phone lines."); return; }
            if (filtered.Count == 0) { p.Empty("No phone lines match your search.", "", "lucide:phone"); return; }

            p.Table("do-lines", filtered, new[]
            {
                new Col("Number", r => r.Txt("ext"), W: 90, Weight: 650),
                new Col("Person", r =>
                {
                    var name = r.Txt("name");
                    var un = r.Txt("username");
                    return name != "" && un != "" ? $"{name} ({un})" : name != "" ? name : un != "" ? un : "—";
                }, Flex: 1.6f),
                new Col("Division", r => r.Txt("division", "—"), Flex: 1.2f, Muted: true),
                new Col("Status", r => U.Badge(r.IsOn("online") ? "Signed in" : "Not signed in", r.IsOn("online") ? "ok" : ""), W: 130),
                new Col("Action", r => U.Small("Change", () => EditLine(r)), W: 100, Right: true),
            });
        },
        U.Small("Create missing lines", () => _ = CreateMissingLines(), "lucide:plus"),
        U.Btn("Write numbers to Active Directory", () =>
            Ask("Write numbers to Active Directory",
                "This writes each person's number into the IP phone field in Active Directory. Nothing else is changed.",
                "Write numbers", WriteAd), "lucide:upload", "sm primary"));
    }

    async Task CreateMissingLines()
    {
        _lineFailures.Clear();
        var (res, err, _) = await Api.Call("POST", "/api/phone/lines/create", new JsonObject());
        if (err != "") { Shell.Overlay.I.Toast(err, true); return; }
        if (res.IsOn("running")) Shell.Overlay.I.Toast("Creating lines is already running.");
        else
        {
            int made = res.Num("made");
            var failed = res.Rows("failed");
            Shell.Overlay.I.Toast($"Created {made} line{(made == 1 ? "" : "s")}" + (failed.Count > 0 ? $", {failed.Count} failed." : "."));
            _lineFailures = failed;
        }
        _ = Reload();
    }

    async Task WriteAd()
    {
        _adLocked = false;
        _lineFailures.Clear();
        var (res, err, st) = await Api.Call("POST", "/api/phone/lines/ad", new JsonObject());
        if (st == 423)
        {
            _adLocked = true;
            Shell.Overlay.I.Toast("Unlock the consoles first, then try again.", true);
            Redraw();
            return;
        }
        if (err != "") { Shell.Overlay.I.Toast(err, true); return; }
        int done = res.Num("done");
        var failed = res.Rows("failed");
        Shell.Overlay.I.Toast($"Updated {done} account{(done == 1 ? "" : "s")}" + (failed.Count > 0 ? $", {failed.Count} failed." : "."));
        _lineFailures = failed;
        _ = Reload();
    }

    void EditLine(JsonNode it)
    {
        var ext = it.Txt("ext");
        Form.Open($"Line {ext}", new[]
        {
            F.Text("username", "Username (leave empty to remove)", it.Txt("username"), "e.g. jsmith"),
        }, "Save", v =>
        {
            var username = v.Txt("username").Trim();
            var ok = username != "" ? $"Line {ext} assigned to {username}." : $"Line {ext} unassigned.";
            return Send("/api/phone/lines", new JsonObject { ["ext"] = ext, ["username"] = username }, ok, "PUT");
        }, 440);
    }
}
