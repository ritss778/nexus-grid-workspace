// AdminPage: LauncherMdm (DeviceRemote, ScreenPage, EnrolPage, MapPage) and NexusMdm Profiles / SetupLog.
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

public partial class AdminPage
{
    // Enrol state
    List<JsonNode> _enrolCodes = new();
    JsonNode? _enrolShow;
    bool _enrolLoaded;
    readonly JsonObject _enrolF = new()
    {
        ["name"] = "", ["wifi_ssid"] = "", ["wifi_password"] = "",
        ["days"] = "30", ["max_uses"] = "0", ["username"] = "", ["division"] = "",
        ["kiosk_mode"] = false, ["track_location"] = true, ["hide_status_bar"] = true, ["remote_control"] = false,
    };

    // Map state
    string _mapTab = "live", _mapDev = "";
    int _mapHours = 24;
    List<JsonNode> _mapRows = new(), _mapFences = new(), _mapEvents = new();
    JsonNode? _mapTrack;
    bool _mapLoaded;

    // ---------------------------------------------------------------- DeviceRemote
    void DrawDeviceRemote(U p, string id, string name, bool control)
    {
        async Task Cmd(string op, string text = "")
        {
            var (r, err, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/command", new JsonObject { ["op"] = op, ["text"] = text });
            if (err != "") Overlay.I.Toast(err, true);
            else Overlay.I.Toast(r.Txt("message", "Sent"));
        }

        p.Row(
            U.Primary("View screen", () => Go?.Invoke($"/manage/launcher-screen?device={Uri.EscapeDataString(id)}&name={Uri.EscapeDataString(name)}"), "lucide:monitor"),
            control ? U.Small("View & control", () => Go?.Invoke($"/manage/launcher-screen?device={Uri.EscapeDataString(id)}&name={Uri.EscapeDataString(name)}&control=1")) : null,
            U.Small("Ring", () => _ = Cmd("ring")),
            U.Small("Stop ringing", () => _ = Cmd("ring_stop")),
            U.Small("Locate now", () => _ = Cmd("locate")),
            U.Small("Lock", () => _ = Cmd("lock")),
            U.Small("Refresh policy", () => _ = Cmd("sync")),
            U.Small("Message", () => Form.Open($"Message to {name}", new[]
            {
                F.Text("text", "Shown as a notification on the phone").Req(),
            }, "Send", async v =>
            {
                var t = v.Txt("text").Trim();
                if (t.Length > 300) t = t[..300];
                await Cmd("message", t);
                return "";
            }, 420)));
    }

    // ---------------------------------------------------------------- ScreenPage (/manage/launcher-screen)
    void ViewLauncherScreen(U u)
    {
        var id = Q("device");
        var name = Q("name") != "" ? Q("name") : id;
        bool control = Q("control") == "1";
        u.Header($"Screen · {name}",
            control ? "Live screen view and remote control session" : "Live screen view session",
            "lucide:monitor");
        u.Panel("Remote screen", "", p =>
        {
            p.Text("Live WebSocket remote screen streaming and touch injection run in the browser. Open this session in the browser to view or control the phone.", 13.5f);
            p.Faint("The phone shows a notification with a Stop button for the whole session. Every session is written to the audit log.");
            p.Add(U.Primary("Open in the browser", () => OpenWeb($"/manage/launcher-screen?device={Uri.EscapeDataString(id)}&name={Uri.EscapeDataString(name)}{(control ? "&control=1" : "")}"), "lucide:external-link"));
        });
    }

    // ---------------------------------------------------------------- EnrolPage (/manage/launcher-enrol)
    async Task LoadLauncherEnrol()
    {
        var (d, err, _) = await Api.Call("GET", "/api/launcher/enrol-codes");
        if (err != "") Overlay.I.Toast(err, true);
        else _enrolCodes = d.Rows("items");
        _enrolLoaded = true;
    }

    void ViewLauncherEnrol(U u)
    {
        u.Header("Enrolment QR",
            "One scan turns a factory-reset phone into a managed NEXUS-GRID device — no typing, no Google account",
            "lucide:qr-code");

        if (!_enrolLoaded) { _ = LoadLauncherEnrol().ContinueWith(_ => Redraw()); }

        if (_enrolShow != null)
        {
            var c = _enrolShow;
            u.Panel(c.Txt("name"), "Enrolment QR", p =>
            {
                p.Add(U.Photo($"/api/launcher/enrol-codes/{c.Num("id")}/qr", 280, 280, false, true));
                p.Text("1. Factory reset the phone.\n2. On the first welcome screen, tap 6 times in the same spot.\n3. Connect to Wi-Fi if asked, then scan this QR.\n4. Wait — NEXUS-GRID installs itself, becomes the device owner and sets everything up.", 13);
                p.Row(
                    U.Small("Open in browser to print", () => OpenWeb("/manage/launcher-enrol"), "lucide:printer"),
                    U.Small("Close", () => { _enrolShow = null; Redraw(); }));
            });
        }

        u.Panel("New QR", "Settings every phone enrolled with it gets (change them per device later)", p =>
        {
            var divOpts = new List<(string id, string label)> { ("", "No division") };
            divOpts.AddRange(Divisions.Select(d => (d.key, d.label)));

            p.Fields(_enrolF,
                F.Row(
                    F.Text("name", "Name (site or batch, e.g. Warehouse drivers)", _enrolF.Txt("name")),
                    F.Text("wifi_ssid", "Wi-Fi name (recommended: the phone connects by itself)", _enrolF.Txt("wifi_ssid"))),
                F.Text("wifi_password", "Wi-Fi password (exact, case-sensitive)", _enrolF.Txt("wifi_password")).When(v => v.Txt("wifi_ssid") != ""),
                F.Row(
                    F.Select("days", "Expiry", new[] { ("7", "Valid 7 days"), ("30", "Valid 30 days"), ("365", "Valid 1 year"), ("0", "Never expires") }, _enrolF.Txt("days", "30")),
                    F.Select("max_uses", "Limit", new[] { ("0", "Any number of phones"), ("1", "1 phone"), ("10", "10 phones"), ("50", "50 phones") }, _enrolF.Txt("max_uses", "0"))),
                F.Row(
                    F.Person("username", "Who is it for? (optional)", _enrolF.Txt("username"), "Search person…"),
                    F.Select("division", "Division", divOpts, _enrolF.Txt("division"))),
                F.Row(
                    F.Check("kiosk_mode", "Kiosk mode", _enrolF.IsOn("kiosk_mode")),
                    F.Check("track_location", "Location sharing", _enrolF.IsOn("track_location"))),
                F.Row(
                    F.Check("hide_status_bar", "Hide Android's status bar, panel & quick settings", _enrolF.IsOn("hide_status_bar")),
                    F.Check("remote_control", "IT may tap/type during screen share", _enrolF.IsOn("remote_control"))));

            p.Faint("A phone with a division is only visible to that division's IT.");
            p.Add(U.Primary("Create QR", () => _ = CreateEnrolCode(), "lucide:qr-code"));
            p.Faint("Phones download NEXUS-GRID from this server during setup, so the phone needs internet (Wi-Fi in the QR, or mobile data).");
        });

        u.Panel("QR codes", $"{_enrolCodes.Count}", p =>
        {
            p.Items(_enrolCodes, (i, c) =>
            {
                var cid = c.Num("id");
                var cname = c.Txt("name");
                var maxU = c.Num("max_uses");
                var exp = c.Txt("expires");
                var meta = $"used {c.Num("uses")}{(maxU > 0 ? $" of {maxU}" : "")} · {(exp != "" ? (c.IsOn("expired") ? "expired" : $"until {Fmt.Full(exp)}") : "no expiry")}{(c.Txt("wifi_ssid") != "" ? $" · Wi-Fi {c.Txt("wifi_ssid")}" : "")} · by {c.Txt("created_by")}";
                var right = new List<Control?>();
                if (c.Txt("username") != "") right.Add(U.Badge(c.Txt("username")));
                if (c.Txt("division") != "") right.Add(U.Badge(DivisionLabel(c.Txt("division")), "info"));
                right.Add(U.Small("Show QR", () => { _enrolShow = c; Redraw(); }));
                right.Add(U.Small("Delete", () => Ask($"Delete {cname}?", "Phones already enrolled stay managed. The QR stops working.", "Delete", async () =>
                {
                    await Do($"/api/launcher/enrol-codes/{cid}", null, "Deleted", "DELETE", false);
                    await LoadLauncherEnrol();
                    Redraw();
                }), "", "danger"));
                i.Item(cname, meta, null, null, right.ToArray());
            }, "None yet.");
        });
    }

    async Task CreateEnrolCode()
    {
        var nm = _enrolF.Txt("name").Trim();
        if (nm == "") { Overlay.I.Toast("Give it a name", true); return; }
        var body = new JsonObject
        {
            ["name"] = nm,
            ["wifi_ssid"] = _enrolF.Txt("wifi_ssid").Trim(),
            ["wifi_password"] = _enrolF.Txt("wifi_password"),
            ["max_uses"] = int.TryParse(_enrolF.Txt("max_uses", "0"), out var mu) ? mu : 0,
            ["days"] = int.TryParse(_enrolF.Txt("days", "30"), out var dy) ? dy : 30,
            ["profile"] = new JsonObject
            {
                ["kiosk_mode"] = _enrolF.IsOn("kiosk_mode"),
                ["track_location"] = _enrolF.IsOn("track_location"),
                ["hide_status_bar"] = _enrolF.IsOn("hide_status_bar"),
                ["remote_control"] = _enrolF.IsOn("remote_control"),
            },
        };
        if (_enrolF.Txt("username").Trim() != "") body["username"] = _enrolF.Txt("username").Trim();
        if (_enrolF.Txt("division") != "") body["division"] = _enrolF.Txt("division");

        var (c, err, _) = await Api.Call("POST", "/api/launcher/enrol-codes", body);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _enrolShow = c;
        _enrolF["name"] = "";
        _enrolF["wifi_password"] = "";
        _enrolF["username"] = "";
        _enrolF["division"] = "";
        await LoadLauncherEnrol();
        Redraw();
    }

    // ---------------------------------------------------------------- MapPage (/manage/launcher-map)
    async Task LoadLauncherMap()
    {
        if (Q("tab") != "") _mapTab = Q("tab");
        if (Q("device") != "") _mapDev = Q("device");

        var t1 = Api.Call("GET", "/api/launcher/geo/locations");
        var t2 = Api.Call("GET", "/api/launcher/geo/fences");
        var t3 = Api.Call("GET", "/api/launcher/geo/events?hours=168");
        await Task.WhenAll(t1, t2, t3);

        var (r1, e1, _) = t1.Result;
        if (e1 == "") _mapRows = r1.Rows("rows");
        var (r2, e2, _) = t2.Result;
        if (e2 == "") _mapFences = r2.Rows("items");
        var (r3, e3, _) = t3.Result;
        if (e3 == "") _mapEvents = r3.Rows("items");
        if (_mapDev == "" && _mapRows.Count > 0)
            _mapDev = (_mapRows.FirstOrDefault(r => r["lat"] != null) ?? _mapRows[0]).Txt("number");
        _mapLoaded = true;
        if (_mapTab == "history" && _mapDev != "") await LoadMapTrack();
    }

    async Task LoadMapTrack()
    {
        if (_mapDev == "") return;
        _mapTrack = null;
        var (d, err, _) = await Api.Call("GET", $"/api/launcher/geo/track?number={Uri.EscapeDataString(_mapDev)}&hours={_mapHours}");
        if (err == "") _mapTrack = d;
        else Overlay.I.Toast(err, true);
        Redraw();
    }

    void ViewLauncherMap(U u)
    {
        u.Header("Map, routes & geofences",
            "NEXUS-GRID phones with location sharing on — our own tracking, no extra servers",
            "lucide:map-pin",
            U.Small("Devices", () => Go?.Invoke("/manage/launcher"), "lucide:smartphone"),
            U.Primary("Open interactive map in browser", () => OpenWeb($"/manage/launcher-map?tab={_mapTab}{(_mapDev != "" ? "&device=" + Uri.EscapeDataString(_mapDev) : "")}"), "lucide:external-link"));

        if (!_mapLoaded) { _ = LoadLauncherMap().ContinueWith(_ => Redraw()); u.Faint("Loading locations…"); return; }

        u.Row(U.Chips(_mapTab, k =>
        {
            _mapTab = k;
            if (k == "history" && _mapDev != "") _ = LoadMapTrack();
            Redraw();
        }, new[] { ("live", "Live"), ("history", "History & routes"), ("fences", "Geofences"), ("alerts", "Alerts") }));

        if (_mapTab == "live")
        {
            int located = _mapRows.Count(r => r["lat"] != null);
            u.Panel("Live devices", $"{located} of {_mapRows.Count} have a position", p =>
            {
                p.Faint("Map tiles are shown in the browser. Click a device to open its route history.");
                p.Items(_mapRows, (i, r) =>
                {
                    var st = r.Txt("state");
                    var num = r.Txt("number");
                    var fix = r.Dbl("fix") > 0 ? Fmt.Ago((r.Dbl("fix") / 1000.0).ToString(System.Globalization.CultureInfo.InvariantCulture)) : "—";
                    var stLabel = st switch { "live" => "live", "today" => "today", "stale" => "old", "nogps" => "no fix yet", "off" => "sharing off", _ => st };
                    var tone = st == "live" ? "ok" : st == "today" ? "warn" : "";
                    i.Item(r.Txt("name"), Fmt.Join(fix, r["battery"] != null ? $"{r.Num("battery")}%" : ""), null, () =>
                    {
                        _mapDev = num;
                        _mapTab = "history";
                        _ = LoadMapTrack();
                        Redraw();
                    }, U.Badge(stLabel, tone), r.IsOn("online") ? U.Badge("connected", "info") : null);
                }, "No devices found.");
            });
        }
        else if (_mapTab == "history")
        {
            u.Panel("History & routes", "", p =>
            {
                p.Row(
                    U.Select(_mapDev, _mapRows.Select(r => (r.Txt("number"), r.Txt("name"))), v => { _mapDev = v; _ = LoadMapTrack(); Redraw(); }, 220),
                    U.Chips(_mapHours.ToString(), h => { _mapHours = int.Parse(h); _ = LoadMapTrack(); Redraw(); },
                        new[] { ("1", "1 h"), ("6", "6 h"), ("24", "24 h"), ("72", "3 d"), ("168", "7 d"), ("744", "31 d") }));
                if (_mapTrack == null) { p.Faint("Loading route…"); return; }
                var pts = _mapTrack.List("points");
                if (pts.Count == 0) { p.Faint("No positions in this period."); return; }
                var st = _mapTrack["stats"];
                p.Tiles(
                    ("Distance", $"{st.Dbl("distance_m") / 1000.0:0.0} km", "info", ""),
                    ("Moving", Fmt.Dur(st.Dbl("moving_s")), "", ""),
                    ("Top speed", $"{Math.Round(st.Dbl("max_kmh"))} km/h", "", ""),
                    ("Positions", st.Num("points").ToString(), "", ""));
                var trips = _mapTrack.Rows("trips");
                if (trips.Count > 0)
                {
                    p.H("Trips");
                    p.Items(trips, (i, t) => i.Item(
                        $"{Fmt.When(t.Dbl("start").ToString(System.Globalization.CultureInfo.InvariantCulture))} → {Fmt.Time(t.Dbl("end").ToString(System.Globalization.CultureInfo.InvariantCulture))}",
                        $"{t.Dbl("distance_m") / 1000.0:0.0} km · avg {Math.Round(t.Dbl("avg_kmh"))} km/h"));
                }
                var stops = _mapTrack.Rows("stops");
                if (stops.Count > 0)
                {
                    p.H("Stops");
                    p.Items(stops, (i, s) => i.Item(Fmt.When(s.Dbl("start").ToString(System.Globalization.CultureInfo.InvariantCulture)), $"stopped {Fmt.Dur(s.Dbl("duration_s"))}"));
                }
                var evs = _mapTrack.Rows("events");
                if (evs.Count > 0)
                {
                    p.H("Geofence");
                    p.Items(evs, (i, e) => i.Item($"{(e.Txt("kind") == "enter" ? "Arrived at" : "Left")} {e.Txt("fence")}", Fmt.When(e.Dbl("t").ToString(System.Globalization.CultureInfo.InvariantCulture))));
                }
            });
        }
        else if (_mapTab == "fences")
        {
            u.Panel($"Places ({_mapFences.Count})", "", p =>
            {
                p.Faint("To pick a spot on the map, open the interactive map in the browser.");
                p.Items(_mapFences, (i, f) =>
                {
                    var fid = f.Num("id");
                    var fn = f.Txt("name");
                    var inside = f.Rows("inside");
                    var notify = string.Join(", ", f.List("notify").Select(x => x?.ToString() ?? ""));
                    i.Item($"{fn} · {f.Num("radius_m")} m",
                        $"Inside now: {(inside.Count > 0 ? string.Join(", ", inside.Select(x => x.Txt("name"))) : "nobody")} · alerts to {notify}",
                        null, null,
                        U.Small("Delete", () => Ask($"Delete {fn}?", "Alerts for this place stop.", "Delete", async () =>
                        {
                            await Do($"/api/launcher/geo/fences/{fid}", null, "Deleted", "DELETE", false);
                            await LoadLauncherMap();
                            Redraw();
                        }), "", "danger"));
                }, "No geofences yet.");
            });
        }
        else if (_mapTab == "alerts")
        {
            u.Panel("Alerts", "last 7 days", p =>
            {
                p.Items(_mapEvents, (i, e) =>
                {
                    var devId = e.Txt("device_id");
                    i.Item($"{e.Txt("device")} {(e.Txt("kind") == "enter" ? "arrived at" : "left")} {e.Txt("fence")}",
                        Fmt.Ago(e.Dbl("t").ToString(System.Globalization.CultureInfo.InvariantCulture)),
                        null, () => { _mapDev = devId; _mapTab = "history"; _ = LoadMapTrack(); Redraw(); });
                }, "No arrivals or departures in the last 7 days.");
            });
        }
    }
}
