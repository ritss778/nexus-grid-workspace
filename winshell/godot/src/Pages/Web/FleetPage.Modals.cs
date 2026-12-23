// Fleet modals & drawers (web: pages/Fleet.tsx): start/end/cancel/edit trip, vehicle, driver and defect forms.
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
    void OpenStartTrip(JsonNode t)
    {
        var checklist = Checklist;
        var checks = new Dictionary<string, string>();
        foreach (var it in checklist) checks[it] = "ok";
        var formState = new JsonObject();
        string errText = "";
        bool busy = false;
        Action redraw = () => { };

        async Task Submit()
        {
            if (busy) return;
            var odoStr = formState.Txt("odometer").Trim();
            if (odoStr == "" || !double.TryParse(odoStr.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var odoVal) || odoVal < 0)
            { errText = "Enter the current odometer reading."; redraw(); return; }

            var checksObj = new JsonObject();
            foreach (var it in checklist) checksObj[it] = checks.TryGetValue(it, out var cv) ? cv : "ok";

            busy = true; errText = ""; redraw();
            var (_, err, _) = await Api.Call("POST", $"/api/fleet/trips/{t.Num("id")}/start", new JsonObject
            {
                ["odometer"] = (int)Math.Round(odoVal),
                ["checks"] = checksObj,
                ["notes"] = formState.Txt("notes").Trim(),
            });
            busy = false;
            if (err != "")
            {
                errText = err;
                Overlay.I.Toast(err, true);
                _ = Reload();
                redraw();
                return;
            }
            Overlay.I.Toast("Trip started");
            CloseDrawer();
            _ = Reload();
        }

        var vehName = t.Txt("vehicle") is { Length: > 0 } v ? v : "Vehicle";
        redraw = Drawer(
            $"Start trip · {TripRoute(t)}",
            $"{vehName} · If any safety item is marked Problem, the vehicle goes off road immediately.",
            du =>
            {
                if (errText != "") du.Note(errText, "crit");
                du.Fields(formState, F.Text("odometer", "Current odometer (km)", formState.Txt("odometer"), "Enter km reading").Req());
                du.H("Pre-trip check");
                RenderChecklistRows(du, checklist, checks, redraw);
                du.Fields(formState, F.Area("notes", "Notes", formState.Txt("notes"), "Optional note…"));
            },
            640,
            U.Btn("Cancel", CloseDrawer),
            U.Primary("Start trip", () => _ = Submit(), "lucide:play")
        );
    }

    void OpenEndTrip(JsonNode t)
    {
        var sub = t.Txt("vehicle") + (t?["odo_start"] != null ? $" · Started at {Fmt.N(t.Dbl("odo_start"), 0)} km" : "");
        Form.Open($"End trip · {TripRoute(t)}", new[]
        {
            F.Info(sub),
            F.Text("odometer", "Ending odometer (km)", "", "Enter km reading").Req(),
            F.Area("notes", "Notes", "", "Any issues or trip notes…"),
        }, "End trip", async v =>
        {
            var odoStr = v.Txt("odometer").Trim();
            if (odoStr == "" || !double.TryParse(odoStr.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var odoVal) || odoVal < 0)
                return "Enter the ending odometer reading.";
            return await Send($"/api/fleet/trips/{t.Num("id")}/end", new JsonObject
            {
                ["odometer"] = (int)Math.Round(odoVal),
                ["notes"] = v.Txt("notes").Trim(),
            }, "Trip ended");
        }, 520, "lucide:square", true);
    }

    void OpenTripModal(JsonNode? t = null)
    {
        int? id = t != null ? t.Num("id") : null;
        var vehOpts = new List<(string id, string label)> { ("", "— Unassigned —") };
        foreach (var v in Vehicles.Where(v => v.Txt("status") != "retired"))
            vehOpts.Add((v.Num("id").ToString(), $"{v.Txt("plate")}{(v.Txt("name") is { Length: > 0 } nm ? $" · {nm}" : "")} ({v.Num("seats")} seats · {StLabel(v.Txt("status"))})"));

        var drvOpts = new List<(string id, string label)> { ("", "— Unassigned —") };
        foreach (var d in Drivers.Where(d => d.IsOn("active")))
            drvOpts.Add((d.Txt("username"), d.Txt("name") is { Length: > 0 } nm ? nm : d.Txt("username")));

        var (sDate, sTime) = ToLocalParts(t.Txt("start_at"));
        var (eDate, eTime) = ToLocalParts(t.Txt("end_at"));
        var paxList = t != null ? string.Join(", ", PassengersOf(t)) : "";

        Form.Open(id != null ? $"Edit trip #{id}" : "New trip", new[]
        {
            F.Row(
                F.Select("vehicle_id", "Vehicle", vehOpts, t != null && t.Num("vehicle_id") > 0 ? t.Num("vehicle_id").ToString() : ""),
                F.Select("driver", "Driver", drvOpts, t.Txt("driver"))
            ),
            F.Text("purpose", "Purpose", t.Txt("purpose"), "e.g. Airport pickup / Plant visit"),
            F.Row(
                F.Text("origin", "Origin", t.Txt("origin"), "From"),
                F.Text("destination", "Destination", t.Txt("destination"), "To")
            ),
            F.Row(
                F.Date("start_date", "Start date", sDate),
                F.Time("start_time", "Start time", sTime)
            ),
            F.Row(
                F.Date("end_date", "End date", eDate),
                F.Time("end_time", "End time", eTime)
            ),
            F.Row(
                F.Num("pax", "Number of passengers", t != null ? t.Dbl("pax") : 1).Limits(0, 90),
                F.Text("recurring", "Recurring", t.Txt("recurring"), "e.g. staff bus Mon-Sat 06:30")
            ),
            F.Text("passengers", "Passengers", paxList, "Names separated by commas"),
            F.Area("notes", "Notes", t.Txt("notes")),
        }, "Save trip", async v =>
        {
            int pax = (int)Math.Round(v.Dbl("pax"));
            if (pax < 0 || pax > 90) return "Passengers count must be between 0 and 90.";

            var passengersArr = new JsonArray();
            foreach (var p in v.Txt("passengers").Split(new[] { '\n', ',' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var tr = p.Trim();
                if (tr != "") passengersArr.Add(tr);
            }

            var payload = new JsonObject
            {
                ["id"] = id.HasValue ? (JsonNode)id.Value : null,
                ["vehicle_id"] = int.TryParse(v.Txt("vehicle_id"), out var vid) && vid > 0 ? (JsonNode)vid : null,
                ["driver"] = v.Txt("driver").Trim(),
                ["purpose"] = v.Txt("purpose").Trim(),
                ["origin"] = v.Txt("origin").Trim(),
                ["destination"] = v.Txt("destination").Trim(),
                ["pax"] = pax,
                ["passengers"] = passengersArr,
                ["start_at"] = FromLocalParts(v.Txt("start_date"), v.Txt("start_time")),
                ["end_at"] = FromLocalParts(v.Txt("end_date"), v.Txt("end_time")),
                ["recurring"] = v.Txt("recurring").Trim(),
                ["notes"] = v.Txt("notes").Trim(),
                ["force"] = false,
            };

            var (_, err, st) = await Api.Call("PUT", "/api/fleet/trips", payload);
            if (st == 409)
            {
                var forced = (JsonObject)payload.DeepClone();
                forced["force"] = true;
                Ask("Trip clash", err + "\n\nSave this trip anyway?", "Save anyway",
                    () => Do("/api/fleet/trips", forced, id != null ? "Trip updated" : "Trip created", "PUT"), false);
                return "";
            }
            if (err != "") return err;
            Overlay.I.Toast(id != null ? "Trip updated" : "Trip created");
            _ = Reload();
            return "";
        }, 640);
    }

    void OpenCancelTrip(JsonNode t)
    {
        var label = TripRoute(t);
        Form.Open($"Cancel trip #{t.Num("id")}", new[]
        {
            F.Info($"Cancel {label}?"),
            F.Text("reason", "Reason", "", "Why is it cancelled?"),
        }, "Confirm cancel", v => Send($"/api/fleet/trips/{t.Num("id")}/cancel", new JsonObject
        {
            ["reason"] = v.Txt("reason").Trim(),
        }, "Trip cancelled"), 480, "", true);
    }

    void OpenVehModal(JsonNode? v = null)
    {
        int? id = v != null ? v.Num("id") : null;
        var drvOpts = new List<(string id, string label)> { ("", "— None —") };
        foreach (var d in Drivers)
            drvOpts.Add((d.Txt("username"), d.Txt("name") is { Length: > 0 } nm ? nm : d.Txt("username")));

        string DateVal(string key) => v.Txt(key) is { Length: >= 10 } s ? s[..10] : v.Txt(key);

        Form.Open(id != null ? $"Edit {v.Txt("plate")}" : "Add vehicle", new[]
        {
            F.Row(
                F.Text("plate", "Plate", v.Txt("plate")).Req(),
                F.Text("name", "Name / model", v.Txt("name"), "e.g. Toyota Hiace 2021")
            ),
            F.Row(
                F.Select("kind", "Type", VehicleKinds.Select(k => (k, k)), v.Txt("kind", "car")),
                F.Num("seats", "Seats", v != null ? v.Dbl("seats") : 4).Limits(1, 90),
                F.Select("status", "Status", VehicleStatuses.Select(s => (s, StLabel(s))), v.Txt("status", "available"))
            ),
            F.Row(
                F.Text("site", "Site", v.Txt("site"), "head office / warehouse"),
                F.Text("division", "Division", v.Txt("division"))
            ),
            F.Row(
                F.Num("odometer", "Odometer (km)", v != null ? v.Dbl("odometer") : 0).Limits(0),
                F.Select("fuel", "Fuel type", FuelTypes.Select(f => (f, f)), v.Txt("fuel", "diesel"))
            ),
            F.Row(
                F.Date("insurance_until", "Insurance until", DateVal("insurance_until")),
                F.Date("registration_until", "Registration until", DateVal("registration_until")),
                F.Date("permit_until", "Permit until", DateVal("permit_until"))
            ),
            F.Row(
                F.Num("service_every_km", "Service every (km)", v != null ? v.Dbl("service_every_km") : 10000).Limits(0),
                F.Num("last_service_km", "Last service (km)", v != null ? v.Dbl("last_service_km") : 0).Limits(0),
                F.Date("last_service_on", "Last service date", DateVal("last_service_on"))
            ),
            F.Row(
                F.Select("default_driver", "Default driver", drvOpts, v.Txt("default_driver")),
                F.Text("traccar_id", "Traccar GPS ID", v.Txt("traccar_id"))
            ),
            F.Area("notes", "Notes", v.Txt("notes")),
        }, "Save vehicle", f =>
        {
            if (f.Txt("plate").Trim() == "") return Task.FromResult("Plate is required.");
            static string? NullDate(string s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
            var payload = new JsonObject
            {
                ["id"] = id.HasValue ? (JsonNode)id.Value : null,
                ["plate"] = f.Txt("plate").Trim(),
                ["name"] = f.Txt("name").Trim(),
                ["kind"] = f.Txt("kind", "car"),
                ["seats"] = Math.Clamp((int)Math.Round(f.Dbl("seats")), 1, 90),
                ["site"] = f.Txt("site").Trim(),
                ["division"] = f.Txt("division").Trim(),
                ["status"] = f.Txt("status", "available"),
                ["odometer"] = Math.Max(0, (int)Math.Round(f.Dbl("odometer"))),
                ["fuel"] = f.Txt("fuel", "diesel"),
                ["insurance_until"] = NullDate(f.Txt("insurance_until")),
                ["registration_until"] = NullDate(f.Txt("registration_until")),
                ["permit_until"] = NullDate(f.Txt("permit_until")),
                ["service_every_km"] = Math.Max(0, (int)Math.Round(f.Dbl("service_every_km"))),
                ["last_service_km"] = Math.Max(0, (int)Math.Round(f.Dbl("last_service_km"))),
                ["last_service_on"] = NullDate(f.Txt("last_service_on")),
                ["default_driver"] = f.Txt("default_driver").Trim(),
                ["traccar_id"] = f.Txt("traccar_id").Trim(),
                ["notes"] = f.Txt("notes").Trim(),
            };
            return Send("/api/fleet/vehicles", payload, id != null ? "Vehicle updated" : "Vehicle added", "PUT");
        }, 680);
    }

    void OpenDrvModal(JsonNode? d = null)
    {
        bool isNew = d == null;
        string licUntil = d.Txt("licence_until") is { Length: >= 10 } s ? s[..10] : d.Txt("licence_until");
        Form.Open(isNew ? "Add driver" : $"Edit driver · {(d.Txt("name") is { Length: > 0 } nm ? nm : d.Txt("username"))}", new[]
        {
            F.Person("username", "Account (username)", d.Txt("username"), "Search AD account…").Req(),
            F.Row(
                F.Text("name", "Full name", d.Txt("name")),
                F.Text("phone", "Phone", d.Txt("phone"))
            ),
            F.Row(
                F.Text("licence_no", "Licence no", d.Txt("licence_no")),
                F.Text("licence_class", "Licence class", d.Txt("licence_class"), "e.g. Light / Heavy / Bus")
            ),
            F.Row(
                F.Date("licence_until", "Licence expiry", licUntil),
                F.Text("site", "Site", d.Txt("site"))
            ),
            F.Check("active", "Active driver", d == null || d.IsOn("active")),
            F.Area("notes", "Notes", d.Txt("notes")),
        }, "Save driver", v =>
        {
            var user = v.Txt("username").Trim();
            if (user == "") return Task.FromResult("Pick an employee account for this driver.");
            var exp = v.Txt("licence_until").Trim();
            var payload = new JsonObject
            {
                ["username"] = user,
                ["name"] = v.Txt("name").Trim(),
                ["phone"] = v.Txt("phone").Trim(),
                ["licence_no"] = v.Txt("licence_no").Trim(),
                ["licence_class"] = v.Txt("licence_class").Trim(),
                ["licence_until"] = exp != "" ? exp : null,
                ["site"] = v.Txt("site").Trim(),
                ["active"] = v.IsOn("active"),
                ["notes"] = v.Txt("notes").Trim(),
            };
            return Send("/api/fleet/drivers", payload, isNew ? "Driver saved" : "Driver updated", "PUT");
        }, 560);
    }

    void OpenDefModal(JsonNode d)
    {
        var vehLabel = d.Txt("vehicle") is { Length: > 0 } vh ? vh : $"#{d.Num("vehicle_id")}";
        Form.Open($"Update defect · {vehLabel}", new[]
        {
            F.Info(d.Txt("title")),
            F.Select("status", "Status", new[] { ("open", "Open"), ("in_repair", "In repair"), ("fixed", "Fixed") }, d.Txt("status", "open")),
            F.Text("cost", "Repair cost", d?["cost"] != null ? d.Dbl("cost").ToString(CultureInfo.InvariantCulture) : "", "Optional"),
            F.Check("service", "Repair included a full vehicle service (resets service km & date)", false).When(v => v.Txt("status") == "fixed"),
        }, "Save update", v =>
        {
            double? costVal = null;
            var cs = v.Txt("cost").Trim();
            if (cs != "")
            {
                if (!double.TryParse(cs.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var cv) || cv < 0)
                    return Task.FromResult("Enter a valid repair cost.");
                costVal = cv;
            }
            var st = v.Txt("status", "open");
            return Send($"/api/fleet/defects/{d.Num("id")}", new JsonObject
            {
                ["status"] = st,
                ["cost"] = costVal.HasValue ? (JsonNode)costVal.Value : null,
                ["service"] = st == "fixed" && v.IsOn("service"),
            }, "Defect updated", "PUT");
        }, 500);
    }
}
