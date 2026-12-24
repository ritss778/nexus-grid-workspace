// Fleet & drivers (web: pages/Fleet.tsx): transport desk and driver tools for vehicles, drivers, trips, fuel, checks and defects.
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

[Route("/fleet")]
public partial class FleetPage : Live
{
    protected override string Title => "Fleet & drivers";
    protected override string HeadIcon => "lucide:car";

    static readonly string[] Currencies = { "AED", "USD", "EUR", "GNF", "XOF", "INR" };
    static readonly string[] VehicleKinds = { "car", "bus", "van", "truck", "pickup", "motorbike", "other" };
    static readonly string[] VehicleStatuses = { "available", "on_trip", "off_road", "retired" };
    static readonly string[] FuelTypes = { "diesel", "petrol", "hybrid", "electric", "other" };

    static readonly Dictionary<string, string> StatusLabel = new()
    {
        ["available"] = "Available",
        ["on_trip"] = "On trip",
        ["off_road"] = "Off road",
        ["retired"] = "Retired",
        ["scheduled"] = "Scheduled",
        ["started"] = "In progress",
        ["done"] = "Done",
        ["cancelled"] = "Cancelled",
        ["open"] = "Open",
        ["in_repair"] = "In repair",
        ["fixed"] = "Fixed",
        ["minor"] = "Minor",
        ["major"] = "Major",
        ["critical"] = "Critical",
    };

    string _deskTab = "today";
    string _tripScope = "upcoming";
    string _vehFilter = "all";
    string _fuelFilterVeh = "";
    int _fuelDays = 90;
    string _defectStatus = "open,in_repair";

    // Vehicle detail drawer state
    JsonNode? _selectedVeh;
    string _vehSubTab = "trips";
    List<JsonNode> _vehTrips = new();
    List<JsonNode> _vehFuel = new();
    List<JsonNode> _vehChecks = new();
    bool _vehDetailLoading;
    Action? _vehDrawerRedraw;

    static string StLabel(string s) => StatusLabel.TryGetValue(s, out var l) ? l : s;
    static string StTone(string s) => s switch
    {
        "available" or "done" or "fixed" or "ok" or "minor" => "ok",
        "on_trip" or "started" or "scheduled" => "info",
        "off_road" or "critical" or "open" => "crit",
        "major" or "in_repair" or "warn" => "warn",
        _ => "",
    };

    static string FmtDt(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        var d = Fmt.D(iso);
        return d is DateTime dt ? dt.ToLocalTime().ToString("ddd d MMM, HH:mm", CultureInfo.InvariantCulture) : iso;
    }

    static string FmtTimeOnly(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "";
        var d = Fmt.D(iso);
        return d is DateTime dt ? dt.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture) : "";
    }

    static string FmtDateOnly(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        var d = Fmt.D(iso);
        return d is DateTime dt ? dt.ToString("d MMM yyyy", CultureInfo.InvariantCulture) : (iso.Length >= 10 ? iso[..10] : iso);
    }

    static string FmtElapsed(string? startedAt)
    {
        if (string.IsNullOrWhiteSpace(startedAt)) return "";
        if (!DateTimeOffset.TryParse(startedAt, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dto)) return "";
        var mins = Math.Max(0, (int)Math.Floor((DateTimeOffset.UtcNow - dto).TotalMinutes));
        int h = mins / 60, m = mins % 60;
        return h > 0 ? $"{h} h {m} min" : $"{m} min";
    }

    static int? DaysUntil(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return null;
        var s = iso.Length >= 10 ? iso[..10] : iso;
        if (!DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var target)) return null;
        return (target.Date - DateTime.Today).Days;
    }

    static string ExpiryTone(int? days)
    {
        if (days == null) return "";
        if (days <= 7) return "crit";
        if (days <= 30) return "warn";
        return "";
    }

    static string TripRoute(JsonNode t)
    {
        var route = string.Join(" → ", new[] { t.Txt("origin"), t.Txt("destination") }.Where(x => x != ""));
        if (route != "") return route;
        var p = t.Txt("purpose");
        return p != "" ? p : $"Trip #{t.Num("id")}";
    }

    static List<string> PassengersOf(JsonNode t) =>
        t.List("passengers").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

    static (string date, string time) ToLocalParts(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return ("", "");
        var d = Fmt.D(iso);
        if (d is not DateTime dt) return ("", "");
        var local = dt.ToLocalTime();
        return (local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), local.ToString("HH:mm", CultureInfo.InvariantCulture));
    }

    static string? FromLocalParts(string date, string time)
    {
        date = date.Trim();
        time = time.Trim();
        if (date == "") return null;
        if (time == "") time = "00:00";
        if (!DateTime.TryParseExact($"{date}T{time}", new[] { "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd'T'H:mm" }, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var dt))
            return null;
        return dt.ToUniversalTime().ToString("o");
    }

    List<JsonNode> Vehicles => D["veh"].Rows("items");
    List<JsonNode> Drivers => D["drv"].Rows("items");
    List<string> Checklist => D["chk"].List("items").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
    List<JsonNode> MyTrips => D["mine"].Rows("items");

    protected override async Task Load()
    {
        await Task.WhenAll(
            Get("ov", "/api/fleet/overview"),
            Get("veh", "/api/fleet/vehicles", true),
            Get("drv", "/api/fleet/drivers", true),
            Get("chk", "/api/fleet/checklist", true),
            Get("mine", "/api/fleet/trips?scope=mine", true)
        );
        if (D["ov"].IsOn("admin"))
        {
            if (_deskTab == "trips")
                await Get("deskTrips", $"/api/fleet/trips?scope={Uri.EscapeDataString(_tripScope)}", true);
            else if (_deskTab == "fuel")
            {
                var q = $"days={_fuelDays}" + (_fuelFilterVeh != "" ? $"&vehicle_id={Uri.EscapeDataString(_fuelFilterVeh)}" : "");
                await Get("fuel", $"/api/fleet/fuel?{q}", true);
            }
            else if (_deskTab == "defects")
                await Get("defects", $"/api/fleet/defects?status={Uri.EscapeDataString(_defectStatus)}", true);
        }
        if (_selectedVeh != null)
            _ = ReloadVehicleDetail(_selectedVeh);
    }

    protected override void View(U u)
    {
        var ov = D["ov"];
        bool isAdmin = ov.IsOn("admin");
        var vehicles = Vehicles;
        var drivers = Drivers;
        var checklist = Checklist;
        var myTrips = MyTrips;

        u.Header(
            "Fleet & drivers",
            isAdmin ? "Transport desk — vehicles, drivers, trips, fuel and defects" : "My trips, pre-trip checks, fuel logs and defects",
            "lucide:car",
            U.Btn("Refresh", () => _ = Reload(), "lucide:refresh-cw")
        );

        if (!isAdmin)
        {
            RenderDriverView(u, vehicles, checklist, myTrips);
            return;
        }

        int unassigned = ov.Num("unassigned");
        int openDefects = ov.Num("open_defects");
        int activeMine = myTrips.Count(t => t.Txt("status") is "scheduled" or "started");

        u.Tabs(_deskTab, t => { _deskTab = t; _ = Reload(); },
            ("today", "Today", "lucide:gauge"),
            ("trips", unassigned > 0 ? $"Trips ({unassigned})" : "Trips", "lucide:route"),
            ("vehicles", $"Vehicles ({vehicles.Count})", "lucide:car"),
            ("drivers", $"Drivers ({ov.Num("drivers")})", "lucide:users"),
            ("fuel", "Fuel", "lucide:fuel"),
            ("defects", openDefects > 0 ? $"Defects ({openDefects})" : "Defects", "lucide:triangle-alert"),
            ("driver", activeMine > 0 ? $"Driver tools ({activeMine})" : "Driver tools", "lucide:play")
        );

        switch (_deskTab)
        {
            case "today": RenderTodayTab(u, ov); break;
            case "trips": RenderTripsTab(u); break;
            case "vehicles": RenderVehiclesTab(u, vehicles); break;
            case "drivers": RenderDriversTab(u, drivers); break;
            case "fuel": RenderFuelTab(u, vehicles); break;
            case "defects": RenderDefectsTab(u); break;
            case "driver": RenderDriverView(u, vehicles, checklist, myTrips); break;
        }
    }

    void RenderTodayTab(U u, JsonNode? ov)
    {
        var bySt = ov?["by_status"];
        int avail = bySt.Num("available");
        int onTrip = bySt.Num("on_trip");
        int offRoad = bySt.Num("off_road");
        int totalVeh = ov.Num("vehicles");
        int drvCount = ov.Num("drivers");
        int unassigned = ov.Num("unassigned");
        int openDefects = ov.Num("open_defects");

        u.Kpis(
            ("Available", avail.ToString(), $"of {totalVeh} vehicles", "ok"),
            ("On trip", onTrip.ToString(), "active now", ""),
            ("Off road", offRoad.ToString(), "needs repair", offRoad > 0 ? "crit" : ""),
            ("Drivers", drvCount.ToString(), "active", ""),
            ("Unassigned trips", unassigned.ToString(), "need vehicle/driver", unassigned > 0 ? "warn" : ""),
            ("Open defects", openDefects.ToString(), "open / in repair", openDefects > 0 ? "crit" : "")
        );

        var todayTrips = ov.Rows("trips_today");
        var expiring = ov.Rows("expiring");

        u.Cols(new[] { 1.4f, 1f },
            left => left.Panel("Today's trips", $"{todayTrips.Count}", p =>
            {
                if (todayTrips.Count == 0)
                {
                    p.Empty("No trips scheduled for today", "Trips created by dispatch or approved requests will show up here.", "lucide:truck");
                    return;
                }
                foreach (var t in todayTrips)
                {
                    var tr = t;
                    var st = tr.Txt("status");
                    p.Add(p.Card(c =>
                    {
                        c.Bar(U.M(FmtDt(tr.Txt("start_at")), 12.5f), U.Badge(StLabel(st), StTone(st)));
                        c.Text(TripRoute(tr), 15.5f, 650);
                        c.Faint(Fmt.Join(
                            tr.Txt("vehicle") is { Length: > 0 } v ? v : "Unassigned",
                            tr.Txt("driver") is { Length: > 0 } d ? d : "No driver",
                            $"{tr.Num("pax")} pax"
                        ));
                        if (st is "scheduled" or "started")
                        {
                            c.Row(
                                U.Small("Edit", () => OpenTripModal(tr), "lucide:pencil"),
                                st == "scheduled" && tr.Num("vehicle_id") > 0 ? U.Small("Start", () => OpenStartTrip(tr), "lucide:play", "primary") : null,
                                st == "started" ? U.Small("End", () => OpenEndTrip(tr), "lucide:square", "danger") : null
                            );
                        }
                    }, null, StTone(st)));
                }
            }, U.Primary("New trip", () => OpenTripModal(), "lucide:plus")),
            right => right.Panel("Expiring soon", "Next 30 days & services due", p =>
            {
                if (expiring.Count == 0)
                {
                    p.Empty("Nothing expiring soon", "Vehicle documents and service intervals are clear for the next 30 days.", "lucide:calendar");
                    return;
                }
                p.Items(expiring, (i, ex) =>
                {
                    bool hasDays = ex?["days"] != null;
                    int days = ex.Num("days");
                    int kmLeft = ex.Num("km_left");
                    string tone = hasDays ? ExpiryTone(days) : "warn";
                    string pill = hasDays
                        ? (days < 0 ? $"{Math.Abs(days)}d expired" : days == 0 ? "Expires today" : $"{days}d left")
                        : (kmLeft <= 0 ? $"{Math.Abs(kmLeft)} km overdue" : $"{kmLeft} km left");
                    var until = ex.Txt("until");
                    i.Item(ex.Txt("what"), until != "" ? $"Until {FmtDateOnly(until)}" : "", null, null, U.Badge(pill, tone != "" ? tone : "warn"));
                });
            })
        );

        var fuelMonth = ov.Rows("fuel_month");
        u.Panel("Fuel this month", $"{fuelMonth.Count} vehicles", p =>
        {
            if (fuelMonth.Count == 0)
            {
                p.Empty("No fuel logged this month", "Fuel entries recorded by drivers or fleet staff will appear here.", "lucide:truck");
                return;
            }
            p.Table("fl-fuel-month", fuelMonth, new[]
            {
                new Col("Vehicle", r => r.Txt("vehicle", "—"), Flex: 2, Weight: 650),
                new Col("Litres", r => $"{Fmt.N(r.Dbl("litres"), 1)} L", W: 110, Right: true),
                new Col("Cost", r => Fmt.N(r.Dbl("cost"), 2), W: 110, Right: true),
                new Col("Distance", r => r.Dbl("km") > 0 ? $"{Fmt.N(r.Dbl("km"), 0)} km" : "—", W: 120, Right: true),
                new Col("Efficiency", r => r?["km_per_litre"] != null ? $"{Fmt.N(r.Dbl("km_per_litre"), 1)} km/L" : "—", W: 120, Right: true),
            });
        });
    }

    void RenderTripsTab(U u)
    {
        var trips = D["deskTrips"].Rows("items");
        u.Bar(
            U.Chips(_tripScope, s => { _tripScope = s; _ = Reload(); }, new[]
            {
                ("upcoming", "Upcoming & active"),
                ("all", "All (last 30 days)"),
            }),
            U.Primary("New trip", () => OpenTripModal(), "lucide:plus")
        );

        if (trips.Count == 0)
        {
            u.Empty("No trips in this view", "Switch between upcoming and past trips, or schedule a new one.", "lucide:truck");
            return;
        }

        foreach (var t in trips)
        {
            var tr = t;
            var st = tr.Txt("status");
            var endTime = FmtTimeOnly(tr.Txt("end_at"));
            var paxNames = PassengersOf(tr);
            var odoLine = tr?["odo_start"] != null
                ? $"{Fmt.N(tr.Dbl("odo_start"), 0)} km" + (tr?["odo_end"] != null ? $" → {Fmt.N(tr.Dbl("odo_end"), 0)} km ({Fmt.N(tr.Dbl("km"), 0)} km)" : "")
                : "";

            u.Add(u.Card(c =>
            {
                c.Bar(
                    U.M($"#{tr.Num("id")} · {FmtDt(tr.Txt("start_at"))}{(endTime != "" ? $" – {endTime}" : "")}", 12.5f),
                    tr.Txt("recurring") is { Length: > 0 } rec ? U.Badge(rec) : null,
                    U.Badge(StLabel(st), StTone(st))
                );
                c.Text(TripRoute(tr), 16, 650);
                if (tr.Txt("purpose") is { Length: > 0 } pur && (tr.Txt("origin") != "" || tr.Txt("destination") != ""))
                    c.Text(pur, 13.5f);
                c.Faint(Fmt.Join(
                    tr.Txt("vehicle") is { Length: > 0 } v ? v : "Unassigned",
                    tr.Txt("driver") is { Length: > 0 } d ? d : "No driver",
                    $"{tr.Num("pax")} pax" + (paxNames.Count > 0 ? $": {string.Join(", ", paxNames)}" : ""),
                    tr.Txt("requested_by") is { Length: > 0 } rb ? $"Req by {rb}" : "",
                    odoLine
                ));
                if (tr.Txt("notes") is { Length: > 0 } nt) c.Faint(nt);
                if (st is "scheduled" or "started")
                {
                    c.Row(
                        U.Small("Edit", () => OpenTripModal(tr), "lucide:pencil"),
                        st == "scheduled" && tr.Num("vehicle_id") > 0 ? U.Small("Start", () => OpenStartTrip(tr), "lucide:play", "primary") : null,
                        st == "started" ? U.Small("End", () => OpenEndTrip(tr), "lucide:square") : null,
                        U.Small("Cancel trip", () => OpenCancelTrip(tr), "lucide:x", "danger")
                    );
                }
            }, null, StTone(st)));
        }
    }

    void RenderVehiclesTab(U u, List<JsonNode> vehicles)
    {
        var counts = new Dictionary<string, int> { ["all"] = vehicles.Count };
        foreach (var s in VehicleStatuses) counts[s] = 0;
        foreach (var v in vehicles)
        {
            var s = v.Txt("status");
            counts[s] = counts.GetValueOrDefault(s) + 1;
        }

        var chips = new List<(string id, string label)> { ("all", $"All ({counts["all"]})") };
        foreach (var s in VehicleStatuses) chips.Add((s, $"{StLabel(s)} ({counts.GetValueOrDefault(s)})"));

        var filtered = _vehFilter == "all" ? vehicles : vehicles.Where(v => v.Txt("status") == _vehFilter).ToList();

        u.Bar(U.Chips(_vehFilter, s => { _vehFilter = s; Redraw(); }, chips), U.Primary("Add vehicle", () => OpenVehModal(), "lucide:plus"));

        u.Panel("", "", p =>
        {
            if (filtered.Count == 0)
            {
                p.Empty("No vehicles match this filter", "Adjust your search or site filter, or register a new vehicle.", "lucide:car");
                return;
            }
            p.Table("fl-vehicles", filtered, new[]
            {
                new Col("Plate", r => r.Txt("plate"), Flex: 1, Weight: 700),
                new Col("Vehicle", r => r.Txt("name", "—"), Flex: 1.5f),
                new Col("Type", r => $"{r.Txt("kind")} · {r.Num("seats")} seats", Flex: 1.2f),
                new Col("Site", r => r.Txt("site", "—"), W: 110),
                new Col("Odometer", r => $"{Fmt.N(r.Dbl("odometer"), 0)} km", W: 110, Right: true),
                new Col("Service", r =>
                {
                    if (r?["service_due_km"] == null || r.Dbl("service_due_km") == 0) return (object)"—";
                    var txt = $"{(r.IsOn("service_overdue") ? "Overdue · " : "")}{Fmt.N(r.Dbl("service_due_km"), 0)} km";
                    return r.IsOn("service_overdue") ? U.Badge(txt, "crit") : (object)txt;
                }, W: 140, Right: true),
                new Col("Status", r => U.Badge(StLabel(r.Txt("status")), StTone(r.Txt("status"))), W: 105),
                new Col("", r => U.Small("Edit", () => OpenVehModal(r), "lucide:pencil"), W: 76, Right: true),
            }, r => OpenVehicleDetail(r));
        });
    }

    void RenderDriversTab(U u, List<JsonNode> drivers)
    {
        u.Bar(U.M($"{drivers.Count} registered drivers", 13), U.Primary("Add driver", () => OpenDrvModal(), "lucide:plus"));

        u.Panel("", "", p =>
        {
            if (drivers.Count == 0)
            {
                p.Empty("No drivers registered yet", "Add a driver above so they can be assigned to scheduled trips.", "lucide:users");
                return;
            }
            p.Table("fl-drivers", drivers, new[]
            {
                new Col("Name", r =>
                {
                    var name = r.Txt("name");
                    var user = r.Txt("username");
                    return name != "" ? $"{name} ({user})" : user;
                }, Flex: 1.8f, Weight: 650),
                new Col("Phone", r => r.Txt("phone", "—"), W: 130),
                new Col("Site", r => r.Txt("site", "—"), W: 110),
                new Col("Licence", r =>
                {
                    var no = r.Txt("licence_no", "—");
                    var cls = r.Txt("licence_class");
                    return cls != "" ? $"{no} ({cls})" : no;
                }, Flex: 1.3f),
                new Col("Licence expiry", r =>
                {
                    var exp = r.Txt("licence_until");
                    if (exp == "") return (object)"—";
                    var dLeft = DaysUntil(exp);
                    var tone = ExpiryTone(dLeft);
                    var label = FmtDateOnly(exp) + (dLeft is <= 30 ? $" ({(dLeft < 0 ? $"{Math.Abs(dLeft.Value)}d ago" : $"{dLeft}d")})" : "");
                    return U.Badge(label, tone != "" ? tone : "ok");
                }, W: 165),
                new Col("Status", r => U.Badge(r.IsOn("active") ? "Active" : "Inactive", r.IsOn("active") ? "ok" : ""), W: 95),
                new Col("", r => U.Small("Edit", () => OpenDrvModal(r), "lucide:pencil"), W: 76, Right: true),
            });
        });
    }

    void RenderFuelTab(U u, List<JsonNode> vehicles)
    {
        var fuelList = D["fuel"].Rows("items");
        var vehOpts = new List<(string id, string label)> { ("", "All vehicles") };
        foreach (var v in vehicles)
            vehOpts.Add((v.Num("id").ToString(), v.Txt("plate") + (v.Txt("name") is { Length: > 0 } nm ? $" · {nm}" : "")));

        u.Row(
            U.Select(_fuelFilterVeh, vehOpts, id => { _fuelFilterVeh = id; _ = Reload(); }, 260),
            U.Select(_fuelDays.ToString(), new[] { ("30", "Last 30 days"), ("90", "Last 90 days"), ("365", "Last 12 months") },
                s => { _fuelDays = int.Parse(s); _ = Reload(); }, 160)
        );

        double totalLitres = 0;
        var byCur = new Dictionary<string, double>();
        foreach (var f in fuelList)
        {
            totalLitres += f.Dbl("litres");
            var cur = (f.Txt("currency") is { Length: > 0 } c ? c : "—").ToUpperInvariant();
            byCur[cur] = byCur.GetValueOrDefault(cur) + f.Dbl("cost");
        }

        var kpis = new List<(string label, string value, string small, string tone)>
        {
            ("Entries", fuelList.Count.ToString(), $"last {_fuelDays} days", ""),
            ("Total litres", $"{Fmt.N(totalLitres, 1)} L", "all vehicles", ""),
        };
        foreach (var kv in byCur)
            kpis.Add(($"Spend ({kv.Key})", Fmt.N(kv.Value, 2), kv.Key, ""));
        u.Kpis(kpis.ToArray());

        u.Panel("", "", p =>
        {
            if (fuelList.Count == 0)
            {
                p.Empty("No fuel entries in this period", "Try widening the date range or selecting another vehicle.", "lucide:truck");
                return;
            }
            p.Table("fl-fuel", fuelList, new[]
            {
                new Col("Date", r => FmtDt(r.Txt("at")), W: 150),
                new Col("Vehicle", r => r.Txt("vehicle") is { Length: > 0 } v ? v : $"#{r.Num("vehicle_id")}", Flex: 1.2f, Weight: 650),
                new Col("By", r => r.Txt("by"), Flex: 1),
                new Col("Litres", r => $"{Fmt.N(r.Dbl("litres"), 1)} L", W: 95, Right: true),
                new Col("Cost", r => $"{Fmt.N(r.Dbl("cost"), 2)} {r.Txt("currency")}", W: 120, Right: true),
                new Col("Odometer", r => r?["odometer"] != null ? $"{Fmt.N(r.Dbl("odometer"), 0)} km" : "—", W: 110, Right: true),
                new Col("Station", r => r.Txt("station", "—"), Flex: 1),
                new Col("Tank", r => r.IsOn("full_tank") ? "Full" : "Partial", W: 75),
            });
        });
    }

    void RenderDefectsTab(U u)
    {
        var defects = D["defects"].Rows("items");
        u.Row(U.Chips(_defectStatus, s => { _defectStatus = s; _ = Reload(); }, new[]
        {
            ("open,in_repair", "Open & in repair"),
            ("fixed", "Fixed"),
        }));

        if (defects.Count == 0)
        {
            u.Empty("No defects in this list", "Reported vehicle issues will appear here for repair tracking.", "lucide:clipboard-check");
            return;
        }

        foreach (var d in defects)
        {
            var df = d;
            var sev = df.Txt("severity");
            var st = df.Txt("status");
            u.Add(u.Card(c =>
            {
                c.Bar(
                    U.RowOf(
                        U.T(df.Txt("vehicle") is { Length: > 0 } v ? v : $"Vehicle #{df.Num("vehicle_id")}", 13.5f, 700),
                        U.Badge(StLabel(sev), StTone(sev)),
                        U.Badge(StLabel(st), StTone(st))
                    ),
                    U.M(FmtDt(df.Txt("at")), 12)
                );
                c.Text(df.Txt("title"), 15.5f, 700);
                if (df.Txt("detail") is { Length: > 0 } det) c.Text(det, 13.5f);
                c.Faint(Fmt.Join(
                    $"Reported by {df.Txt("by")}",
                    df?["cost"] != null ? $"Cost: {Fmt.N(df.Dbl("cost"), 2)}" : "",
                    df.Txt("fixed_at") is { Length: > 0 } fa ? $"Fixed: {FmtDt(fa)}" : ""
                ));
                c.Row(U.Small("Update status / cost", () => OpenDefModal(df), "lucide:pencil"));
            }, null, StTone(sev)));
        }
    }

    void OpenVehicleDetail(JsonNode v)
    {
        _selectedVeh = v;
        _vehSubTab = "trips";
        _vehTrips = new();
        _vehFuel = new();
        _vehChecks = new();
        _vehDetailLoading = true;

        var title = v.Txt("plate") + (v.Txt("name") is { Length: > 0 } nm ? $" · {nm}" : "");
        var sub = $"{v.Txt("kind")} · {v.Num("seats")} seats · {Fmt.N(v.Dbl("odometer"), 0)} km";

        _vehDrawerRedraw = Drawer(title, sub, du =>
        {
            var cur = _selectedVeh ?? v;
            du.Row(
                U.Badge(StLabel(cur.Txt("status")), StTone(cur.Txt("status"))),
                cur.Txt("site") is { Length: > 0 } site ? U.Badge(site) : null,
                cur.Txt("fuel") is { Length: > 0 } fuel ? U.Badge(fuel) : null,
                cur.Txt("default_driver") is { Length: > 0 } dd ? U.Badge($"Driver: {dd}") : null
            );

            du.Tabs(_vehSubTab, t => { _vehSubTab = t; _vehDrawerRedraw?.Invoke(); },
                ("trips", $"Trips ({_vehTrips.Count})", "lucide:route"),
                ("fuel", $"Fuel ({_vehFuel.Count})", "lucide:fuel"),
                ("checks", $"Checks ({_vehChecks.Count})", "lucide:clipboard-check")
            );

            if (_vehDetailLoading) { du.Faint("Loading…"); return; }

            if (_vehSubTab == "trips")
            {
                if (_vehTrips.Count == 0) { du.Empty("No trips for this vehicle yet."); return; }
                foreach (var t in _vehTrips)
                {
                    du.Add(du.Card(c =>
                    {
                        c.Bar(U.M(FmtDt(t.Txt("start_at")), 12), U.Badge(StLabel(t.Txt("status")), StTone(t.Txt("status"))));
                        c.Text(TripRoute(t), 14.5f, 650);
                        c.Faint(Fmt.Join(
                            $"Driver: {(t.Txt("driver") is { Length: > 0 } dr ? dr : "—")}",
                            $"{t.Num("pax")} pax",
                            t?["km"] != null ? $"{Fmt.N(t.Dbl("km"), 0)} km" : ""
                        ));
                    }));
                }
            }
            else if (_vehSubTab == "fuel")
            {
                if (_vehFuel.Count == 0) { du.Empty("No fuel entries for this vehicle."); return; }
                du.Table("fl-veh-fuel", _vehFuel, new[]
                {
                    new Col("Date", r => FmtDt(r.Txt("at")), W: 140),
                    new Col("Litres", r => $"{Fmt.N(r.Dbl("litres"), 1)} L", W: 80, Right: true),
                    new Col("Cost", r => $"{Fmt.N(r.Dbl("cost"), 2)} {r.Txt("currency")}", W: 105, Right: true),
                    new Col("Odometer", r => r?["odometer"] != null ? $"{Fmt.N(r.Dbl("odometer"), 0)} km" : "—", W: 95, Right: true),
                    new Col("By", r => r.Txt("by"), Flex: 1),
                });
            }
            else
            {
                if (_vehChecks.Count == 0) { du.Empty("No checks recorded for this vehicle."); return; }
                foreach (var ch in _vehChecks)
                {
                    var fails = (ch?["items"] as JsonObject ?? new JsonObject())
                        .Where(kv => kv.Value?.ToString() == "fail")
                        .Select(kv => kv.Key).ToList();
                    du.Add(du.Card(c =>
                    {
                        c.Bar(U.M(FmtDt(ch.Txt("at")), 12), U.Badge(ch.IsOn("ok") ? "All OK" : $"{fails.Count} failed", ch.IsOn("ok") ? "ok" : "crit"));
                        c.Faint(Fmt.Join($"By {ch.Txt("by")}", ch?["odometer"] != null ? $"{Fmt.N(ch.Dbl("odometer"), 0)} km" : ""));
                        if (fails.Count > 0) c.Text($"Failed: {string.Join(", ", fails)}", 13, 600);
                        if (ch.Txt("notes") is { Length: > 0 } nt) c.Faint(nt);
                    }));
                }
            }
        }, 640, U.Primary("Edit vehicle", () => OpenVehModal(_selectedVeh ?? v), "lucide:pencil"));

        _ = ReloadVehicleDetail(v);
    }

    async Task ReloadVehicleDetail(JsonNode v)
    {
        int vid = v.Num("id");
        _vehDetailLoading = true;
        var t1 = Api.Call("GET", $"/api/fleet/trips?scope=vehicle&vehicle_id={vid}");
        var t2 = Api.Call("GET", $"/api/fleet/fuel?vehicle_id={vid}");
        var t3 = Api.Call("GET", $"/api/fleet/checks?vehicle_id={vid}");
        await Task.WhenAll(t1, t2, t3);
        if (!IsInstanceValid(this) || _selectedVeh?.Num("id") != vid) return;
        _vehTrips = t1.Result.data.Rows("items");
        _vehFuel = t2.Result.data.Rows("items");
        _vehChecks = t3.Result.data.Rows("items");
        _vehDetailLoading = false;
        _vehDrawerRedraw?.Invoke();
    }
}
