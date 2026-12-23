// Fleet driver tools view (web: pages/Fleet.tsx DriverView + ChecklistRows): my trips, fuel log, defect report and daily check.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class FleetPage
{
    readonly JsonObject _fuelForm = new() { ["currency"] = "AED", ["full_tank"] = true };
    string _fuelErr = "";
    bool _fuelBusy;

    readonly JsonObject _defForm = new() { ["severity"] = "minor" };
    string _defErr = "";
    bool _defBusy;

    readonly JsonObject _chkForm = new();
    readonly Dictionary<string, string> _chkItems = new();
    string _chkErr = "";
    string _chkMsg = "";
    bool _chkBusy;

    void RenderChecklistRows(U u, List<string> items, Dictionary<string, string> values, Action changed)
    {
        foreach (var item in items)
        {
            var key = item;
            var cur = values.TryGetValue(key, out var v) ? v : "ok";
            u.Bar(
                U.T(key, 13.5f, cur == "fail" ? 650 : 400, cur == "fail" ? P.Crit : P.Text),
                U.Seg(cur, val => { values[key] = val; changed(); }, ("ok", "OK"), ("fail", "Problem"), ("na", "N/A"))
            );
        }
    }

    void RenderDriverView(U u, List<JsonNode> vehicles, List<string> checklist, List<JsonNode> myTrips)
    {
        var usable = vehicles.Where(v => v.Txt("status") != "retired").ToList();
        var vehOpts = new List<(string id, string label)> { ("", "— Choose vehicle —") };
        foreach (var v in usable)
            vehOpts.Add((v.Num("id").ToString(), v.Txt("plate") + (v.Txt("name") is { Length: > 0 } nm ? $" · {nm}" : "")));

        foreach (var it in checklist)
            if (!_chkItems.ContainsKey(it)) _chkItems[it] = "ok";

        // My trips
        u.Panel("My trips", $"{myTrips.Count} {(myTrips.Count == 1 ? "trip" : "trips")}", p =>
        {
            if (myTrips.Count == 0)
            {
                p.Empty(
                    "No active or recent trips assigned to you",
                    "Need transport? Raise a vehicle request and dispatch will assign one.",
                    "lucide:car",
                    U.Btn("Request a vehicle", () => Go?.Invoke("/requests?new=vehicle_trip"), "lucide:car")
                );
                return;
            }
            foreach (var t in myTrips)
            {
                var tr = t;
                var st = tr.Txt("status");
                var endTime = FmtTimeOnly(tr.Txt("end_at"));
                var paxNames = PassengersOf(tr);
                var odoLine = tr?["odo_start"] != null
                    ? $"{Fmt.N(tr.Dbl("odo_start"), 0)} km" + (tr?["odo_end"] != null ? $" → {Fmt.N(tr.Dbl("odo_end"), 0)} km ({Fmt.N(tr.Dbl("km"), 0)} km)" : "")
                    : "";

                p.Add(p.Card(c =>
                {
                    c.Bar(
                        U.M($"{FmtDt(tr.Txt("start_at"))}{(endTime != "" ? $" – {endTime}" : "")}", 12.5f),
                        st == "started" && tr.Txt("started_at") is { Length: > 0 } sa ? U.Badge(FmtElapsed(sa), "info") : null,
                        U.Badge(StLabel(st), StTone(st))
                    );
                    c.Text(TripRoute(tr), 16, 650);
                    if (tr.Txt("purpose") is { Length: > 0 } pur && (tr.Txt("origin") != "" || tr.Txt("destination") != ""))
                        c.Text(pur, 13.5f);
                    c.Faint(Fmt.Join(
                        tr.Txt("vehicle") is { Length: > 0 } vh ? vh : "Vehicle pending",
                        $"{tr.Num("pax")} pax" + (paxNames.Count > 0 ? $": {string.Join(", ", paxNames)}" : ""),
                        odoLine
                    ));
                    if (tr.Txt("notes") is { Length: > 0 } nt) c.Faint(nt);
                    if (st is "scheduled" or "started")
                    {
                        c.Row(
                            st == "scheduled" ? U.Primary("Start trip", () => OpenStartTrip(tr), "lucide:play") : null,
                            st == "started" ? U.Btn("End trip", () => OpenEndTrip(tr), "lucide:square", "danger") : null
                        );
                    }
                }, null, StTone(st)));
            }
        }, U.Primary("Request a vehicle", () => Go?.Invoke("/requests?new=vehicle_trip"), "lucide:plus"));

        // Log fuel & Report a defect side by side
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Log fuel", "Refill & odometer", p =>
            {
                if (_fuelErr != "") p.Note(_fuelErr, "crit");
                p.Fields(_fuelForm,
                    F.Select("vehicle_id", "Vehicle", vehOpts, _fuelForm.Txt("vehicle_id")),
                    F.Row(
                        F.Text("litres", "Litres", _fuelForm.Txt("litres"), "e.g. 45.5"),
                        F.Text("cost", "Cost", _fuelForm.Txt("cost"), "0.00"),
                        F.Select("currency", "Currency", Currencies.Select(c => (c, c)), _fuelForm.Txt("currency", "AED"))
                    ),
                    F.Row(
                        F.Text("odometer", "Odometer (km)", _fuelForm.Txt("odometer"), "Optional"),
                        F.Text("station", "Station", _fuelForm.Txt("station"), "e.g. ADNOC / Total")
                    ),
                    F.Check("full_tank", "Full tank", !_fuelForm.ContainsKey("full_tank") || _fuelForm.IsOn("full_tank"))
                );
                p.Add(U.Primary(_fuelBusy ? "Saving…" : "Save fuel", () => _ = SubmitFuel(), "lucide:fuel", !_fuelBusy));
            }),
            right => right.Panel("Report a defect", "Critical defects take the vehicle off road", p =>
            {
                if (_defErr != "") p.Note(_defErr, "crit");
                p.Fields(_defForm,
                    F.Select("vehicle_id", "Vehicle", vehOpts, _defForm.Txt("vehicle_id")),
                    F.Text("title", "What is wrong?", _defForm.Txt("title"), "e.g. Left brake squealing"),
                    F.Select("severity", "Severity", new[] { ("minor", "Minor"), ("major", "Major"), ("critical", "Critical") }, _defForm.Txt("severity", "minor")),
                    F.Area("detail", "Details", _defForm.Txt("detail"), "Describe what happened or where the damage is…")
                );
                p.Add(U.Primary(_defBusy ? "Sending…" : "Submit defect", () => _ = SubmitDefect(), "lucide:triangle-alert", !_defBusy));
            })
        );

        // Daily vehicle check
        u.Panel("Daily vehicle check", "All items default to OK — tap Problem if something is wrong", p =>
        {
            if (_chkErr != "") p.Note(_chkErr, "crit");
            if (_chkMsg != "") p.Note(_chkMsg, "warn");
            p.Fields(_chkForm,
                F.Row(
                    F.Select("vehicle_id", "Vehicle", vehOpts, _chkForm.Txt("vehicle_id")),
                    F.Text("odometer", "Odometer (km)", _chkForm.Txt("odometer"), "Optional")
                )
            );
            RenderChecklistRows(p, checklist, _chkItems, Redraw);
            p.Fields(_chkForm, F.Area("notes", "Notes", _chkForm.Txt("notes"), "Any observations…"));
            p.Add(U.Primary(_chkBusy ? "Saving…" : "Save daily check", () => _ = SubmitDailyCheck(), "lucide:check", !_chkBusy));
        });
    }

    async Task SubmitFuel()
    {
        if (_fuelBusy) return;
        if (!int.TryParse(_fuelForm.Txt("vehicle_id"), out var vid) || vid <= 0) { _fuelErr = "Choose a vehicle."; Redraw(); return; }
        if (!double.TryParse(_fuelForm.Txt("litres").Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var litres) || litres <= 0)
        { _fuelErr = "Enter litres greater than 0."; Redraw(); return; }

        double cost = 0;
        var costStr = _fuelForm.Txt("cost").Trim();
        if (costStr != "" && (!double.TryParse(costStr.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out cost) || cost < 0))
        { _fuelErr = "Enter a valid cost."; Redraw(); return; }

        int? odo = null;
        var odoStr = _fuelForm.Txt("odometer").Trim();
        if (odoStr != "")
        {
            if (!double.TryParse(odoStr.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var odoVal) || odoVal < 0)
            { _fuelErr = "Enter a valid odometer reading."; Redraw(); return; }
            odo = (int)Math.Round(odoVal);
        }

        _fuelBusy = true; _fuelErr = ""; Redraw();
        var (_, err, _) = await Api.Call("POST", "/api/fleet/fuel", new JsonObject
        {
            ["vehicle_id"] = vid,
            ["litres"] = litres,
            ["cost"] = cost,
            ["currency"] = _fuelForm.Txt("currency", "AED"),
            ["odometer"] = odo.HasValue ? (JsonNode)odo.Value : null,
            ["station"] = _fuelForm.Txt("station").Trim(),
            ["full_tank"] = !_fuelForm.ContainsKey("full_tank") || _fuelForm.IsOn("full_tank"),
        });
        _fuelBusy = false;
        if (err != "") { _fuelErr = err; Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast("Fuel logged");
        _fuelForm["litres"] = "";
        _fuelForm["cost"] = "";
        _fuelForm["odometer"] = "";
        _fuelForm["station"] = "";
        _fuelForm["full_tank"] = true;
        _ = Reload();
    }

    async Task SubmitDefect()
    {
        if (_defBusy) return;
        if (!int.TryParse(_defForm.Txt("vehicle_id"), out var vid) || vid <= 0) { _defErr = "Choose a vehicle."; Redraw(); return; }
        var title = _defForm.Txt("title").Trim();
        if (title.Length < 2) { _defErr = "Enter a short defect title."; Redraw(); return; }
        var sev = _defForm.Txt("severity", "minor");

        _defBusy = true; _defErr = ""; Redraw();
        var (_, err, _) = await Api.Call("POST", "/api/fleet/defects", new JsonObject
        {
            ["vehicle_id"] = vid,
            ["title"] = title,
            ["severity"] = sev,
            ["detail"] = _defForm.Txt("detail").Trim(),
        });
        _defBusy = false;
        if (err != "") { _defErr = err; Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast(sev == "critical" ? "Defect reported — vehicle marked off road" : "Defect reported");
        _defForm["title"] = "";
        _defForm["detail"] = "";
        _defForm["severity"] = "minor";
        _ = Reload();
    }

    async Task SubmitDailyCheck()
    {
        if (_chkBusy) return;
        if (!int.TryParse(_chkForm.Txt("vehicle_id"), out var vid) || vid <= 0) { _chkErr = "Choose a vehicle."; Redraw(); return; }

        int? odo = null;
        var odoStr = _chkForm.Txt("odometer").Trim();
        if (odoStr != "")
        {
            if (!double.TryParse(odoStr.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var odoVal) || odoVal < 0)
            { _chkErr = "Enter a valid odometer reading."; Redraw(); return; }
            odo = (int)Math.Round(odoVal);
        }

        var itemsObj = new JsonObject();
        foreach (var it in Checklist)
            itemsObj[it] = _chkItems.TryGetValue(it, out var val) ? val : "ok";

        _chkBusy = true; _chkErr = ""; _chkMsg = ""; Redraw();
        var (res, err, _) = await Api.Call("POST", "/api/fleet/checks", new JsonObject
        {
            ["vehicle_id"] = vid,
            ["items"] = itemsObj,
            ["odometer"] = odo.HasValue ? (JsonNode)odo.Value : null,
            ["notes"] = _chkForm.Txt("notes").Trim(),
        });
        _chkBusy = false;
        if (err != "") { _chkErr = err; Overlay.I.Toast(err, true); Redraw(); return; }

        var failed = res.List("failed").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (res.IsOn("off_road"))
            _chkMsg = $"Saved. Safety problem ({string.Join(", ", failed)}) — vehicle is now off road and the desk was notified.";
        else if (failed.Count > 0)
            _chkMsg = $"Saved with {failed.Count} issue(s): {string.Join(", ", failed)}.";
        else
            Overlay.I.Toast("Daily check saved — all OK");

        _chkForm["odometer"] = "";
        _chkForm["notes"] = "";
        foreach (var it in Checklist) _chkItems[it] = "ok";
        _ = Reload();
    }
}
