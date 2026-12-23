// Travel & flights — tabs for requesting trips, searching flights, travel agents and live flight tracking.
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

public partial class TravelPage
{
    void ViewRequest(U u, bool desk, Dictionary<string, string> airports)
    {
        var airportCodes = airports.Keys.ToList();
        var orig = NormIata(_req.Txt("origin"));
        var dest = NormIata(_req.Txt("dest"));

        u.Panel("Request a trip", "Submit flight requirements for approval and booking", p =>
        {
            if (_reqErr != "") p.Note(_reqErr, "crit");
            var fields = new List<FormField>
            {
                F.Row(
                    F.Suggest("origin", "From (airport)", airportCodes, _req.Txt("origin"), "DXB").Req().Note(airports.GetValueOrDefault(orig, "3-letter IATA code")),
                    F.Suggest("dest", "To (airport)", airportCodes, _req.Txt("dest"), "CKY").Req().Note(airports.GetValueOrDefault(dest, "3-letter IATA code"))),
                F.Row(
                    F.Date("depart", "Departure date", _req.Txt("depart")).Req(),
                    F.Date("ret", "Return date (optional)", _req.Txt("ret"))),
                F.Row(
                    F.Num("travellers", "Travellers", _req.Dbl("travellers", 1)).Req().Limits(1, 20),
                    F.Select("cabin", "Cabin class", CabinOpts, _req.Txt("cabin", "economy"))),
            };
            if (desk) fields.Add(F.Text("username", "Employee username (desk only — leave blank for yourself)", _req.Txt("username"), "e.g. jsmith"));
            fields.Add(F.Text("purpose", "Purpose", _req.Txt("purpose"), "Site visit, client meeting, training…"));
            fields.Add(F.Area("notes", "Notes", _req.Txt("notes"), "Preferred departure times, baggage, hotel or visa notes…"));

            p.Fields(_req, fields.ToArray());
            p.Row(
                U.Small("Swap origin & destination", () =>
                {
                    var tmp = _req.Txt("origin");
                    _req["origin"] = _req.Txt("dest");
                    _req["dest"] = tmp;
                    Redraw();
                }, "lucide:arrow-left-right"),
                U.Primary(_reqBusy ? "Submitting…" : "Submit trip request", () => _ = SubmitRequest(), "lucide:send", !_reqBusy));
        });
    }

    async Task SubmitRequest()
    {
        if (_reqBusy) return;
        var o = NormIata(_req.Txt("origin"));
        var d = NormIata(_req.Txt("dest"));
        if (!IataRe.IsMatch(o) || !IataRe.IsMatch(d)) { _reqErr = "Origin and destination must be 3-letter airport codes, e.g. DXB and CKY."; Redraw(); return; }
        if (o == d) { _reqErr = "Origin and destination must be different."; Redraw(); return; }
        var dep = _req.Txt("depart").Trim();
        var ret = _req.Txt("ret").Trim();
        if (dep == "") { _reqErr = "Choose a departure date."; Redraw(); return; }
        if (ret != "" && string.CompareOrdinal(ret, dep) < 0) { _reqErr = "Return date cannot be before departure date."; Redraw(); return; }
        double trav = _req.Dbl("travellers", 1);
        if (double.IsNaN(trav) || trav < 1 || trav > 20) { _reqErr = "Travellers must be between 1 and 20."; Redraw(); return; }

        _reqBusy = true; _reqErr = ""; Redraw();
        var body = new JsonObject
        {
            ["username"] = IsDesk ? _req.Txt("username").Trim() : "",
            ["origin"] = o,
            ["dest"] = d,
            ["depart"] = dep,
            ["ret"] = ret == "" ? null : ret,
            ["travellers"] = (int)Math.Round(trav),
            ["cabin"] = _req.Txt("cabin", "economy"),
            ["purpose"] = _req.Txt("purpose").Trim(),
            ["notes"] = _req.Txt("notes").Trim(),
        };
        var (res, err, _) = await Api.Call("POST", "/api/travel/trips", body);
        _reqBusy = false;
        if (err != "") { _reqErr = err; Redraw(); return; }
        Overlay.I.Toast($"Trip {res.Txt("ref")} requested");
        _req["purpose"] = ""; _req["notes"] = ""; _req["ret"] = ""; _req["username"] = "";
        var createdUser = res.Txt("username").ToLowerInvariant();
        var myUser = Api.User.Txt("username").ToLowerInvariant();
        _tab = IsDesk && createdUser != "" && createdUser != myUser ? "desk" : "mine";
        _ = Reload();
    }

    void ViewSearch(U u, bool desk, Dictionary<string, string> airports)
    {
        var airportCodes = airports.Keys.ToList();
        var orig = NormIata(_sr.Txt("origin"));
        var dest = NormIata(_sr.Txt("dest"));

        u.Panel("Search flights", "Compare fares on public sites or go straight to an airline", p =>
        {
            if (_srErr != "") p.Note(_srErr, "crit");
            p.Fields(_sr,
                F.Row(
                    F.Suggest("origin", "From", airportCodes, _sr.Txt("origin"), "DXB").Req().Note(airports.GetValueOrDefault(orig, "3-letter code")),
                    F.Suggest("dest", "To", airportCodes, _sr.Txt("dest"), "CKY").Req().Note(airports.GetValueOrDefault(dest, "3-letter code"))),
                F.Row(
                    F.Date("depart", "Depart", _sr.Txt("depart")).Req(),
                    F.Date("ret", "Return (optional)", _sr.Txt("ret")),
                    F.Num("adults", "Adults", _sr.Dbl("adults", 1)).Req().Limits(1, 9)));
            p.Row(
                U.Small("Swap origin & destination", () =>
                {
                    var tmp = _sr.Txt("origin");
                    _sr["origin"] = _sr.Txt("dest");
                    _sr["dest"] = tmp;
                    Redraw();
                }, "lucide:arrow-left-right"),
                U.Btn("Request this trip", PrefillRequestFromSearch, "lucide:plus"),
                U.Primary(_srBusy ? "Searching…" : "Search flights", () => _ = RunSearch(), "lucide:search", !_srBusy));
        });

        if (_srRes != null)
        {
            var links = _srRes.Rows("links");
            var compareLinks = links.Where(l => l.Txt("kind") == "compare").ToList();
            var airlineLinks = links.Where(l => l.Txt("kind") == "airline").ToList();
            var dep = _sr.Txt("depart");
            var ret = _sr.Txt("ret");
            int adults = Math.Max(1, Math.Min(9, (int)Math.Round(_sr.Dbl("adults", 1))));

            u.Panel("Compare sites", $"{orig} → {dest} · {FmtTripDate(dep)}{(ret != "" ? $" – {FmtTripDate(ret)}" : "")}", p =>
            {
                p.Grid(220, compareLinks.Where(lk => lk.Txt("url").StartsWith("https://", StringComparison.OrdinalIgnoreCase) || lk.Txt("url").StartsWith("http://", StringComparison.OrdinalIgnoreCase)).Select(lk =>
                {
                    var url = lk.Txt("url");
                    return p.Card(c =>
                    {
                        c.Bar(U.T(lk.Txt("name"), 14, 650), U.Icon("lucide:external-link", "Open", () => Native.Launch.External(url), 26));
                        c.Faint($"{orig} → {dest} · {adults} {(adults == 1 ? "adult" : "adults")}");
                    }, () => Native.Launch.External(url));
                }));
            });

            u.Panel("Airlines", $"{airlineLinks.Count} carriers", p =>
            {
                p.Grid(220, airlineLinks.Where(lk => lk.Txt("url").StartsWith("https://", StringComparison.OrdinalIgnoreCase) || lk.Txt("url").StartsWith("http://", StringComparison.OrdinalIgnoreCase)).Select(lk =>
                {
                    var url = lk.Txt("url");
                    var code = lk.Txt("code");
                    return p.Card(c =>
                    {
                        c.Bar(U.T(code != "" ? $"{code} · {lk.Txt("name")}" : lk.Txt("name"), 13.5f, 600),
                            U.Icon("lucide:external-link", "Open", () => Native.Launch.External(url), 26));
                    }, () => Native.Launch.External(url));
                }));
            });
        }

        var agents = (_srRes ?? D.GetValueOrDefault("meta")).Rows("agents");
        u.Panel("Travel agents", $"{agents.Count} listed", p =>
        {
            if (agents.Count == 0)
            {
                p.Empty("No travel agents configured", desk ? "Add approved travel agents for staff to contact." : "The travel desk has not added any external agents yet.", "lucide:plane");
                return;
            }
            p.Grid(260, agents.Select(ag => p.Card(c =>
            {
                c.Text(ag.Txt("name"), 15, 700);
                var urlHref = SafeHttps(ag.Txt("url"));
                var telHref = SafeTel(ag.Txt("phone"));
                var mailHref = SafeMail(ag.Txt("email"));
                c.Row(
                    urlHref != "" ? U.Small(ag.Txt("url").Replace("https://", "", StringComparison.OrdinalIgnoreCase), () => Native.Launch.External(urlHref), "lucide:globe") : null,
                    telHref != "" ? U.Small(ag.Txt("phone"), () => Native.Launch.External(telHref), "lucide:phone") : null,
                    mailHref != "" ? U.Small(ag.Txt("email"), () => Native.Launch.External(mailHref), "lucide:mail") : null);
            })));
        }, desk ? U.Small("Edit agents", OpenAgentsDrawer, "lucide:pencil") : null);
    }

    void PrefillRequestFromSearch()
    {
        _req["origin"] = NormIata(_sr.Txt("origin"));
        _req["dest"] = NormIata(_sr.Txt("dest"));
        if (_sr.Txt("depart") != "") _req["depart"] = _sr.Txt("depart");
        _req["ret"] = _sr.Txt("ret");
        _req["travellers"] = (double)Math.Max(1, Math.Min(20, (int)Math.Round(_sr.Dbl("adults", 1))));
        _reqErr = "";
        SwitchTab("request");
    }

    async Task RunSearch()
    {
        if (_srBusy) return;
        var o = NormIata(_sr.Txt("origin"));
        var d = NormIata(_sr.Txt("dest"));
        if (!IataRe.IsMatch(o) || !IataRe.IsMatch(d)) { _srErr = "Enter 3-letter origin and destination codes, e.g. DXB and CKY."; Redraw(); return; }
        var dep = _sr.Txt("depart").Trim();
        var ret = _sr.Txt("ret").Trim();
        if (dep == "") { _srErr = "Choose a departure date."; Redraw(); return; }
        if (ret != "" && string.CompareOrdinal(ret, dep) < 0) { _srErr = "Return date cannot be before departure date."; Redraw(); return; }
        int adults = Math.Max(1, Math.Min(9, (int)Math.Round(_sr.Dbl("adults", 1))));

        _srBusy = true; _srErr = ""; Redraw();
        var qs = $"origin={Uri.EscapeDataString(o)}&dest={Uri.EscapeDataString(d)}&depart={Uri.EscapeDataString(dep)}&adults={adults}" + (ret != "" ? $"&ret={Uri.EscapeDataString(ret)}" : "");
        var (res, err, _) = await Api.Call("GET", $"/api/travel/search?{qs}");
        _srBusy = false;
        if (err != "") { _srErr = err; Redraw(); return; }
        _srRes = res;
        Redraw();
    }

    void OpenAgentsDrawer()
    {
        var current = (_srRes ?? D.GetValueOrDefault("meta")).Rows("agents");
        var list = current.Select(a => new JsonObject
        {
            ["name"] = a.Txt("name"),
            ["url"] = a.Txt("url"),
            ["phone"] = a.Txt("phone"),
            ["email"] = a.Txt("email"),
        }).ToList();
        var errText = "";
        bool saving = false;
        Action redraw = () => { };

        async Task Save()
        {
            if (saving) return;
            if (list.Count > 30) { errText = "Up to 30 travel agents are allowed."; redraw(); return; }
            var cleaned = new JsonArray();
            for (int i = 0; i < list.Count; i++)
            {
                var a = list[i];
                var name = a.Txt("name").Trim();
                var url = a.Txt("url").Trim();
                if (name == "") { errText = $"Agent {i + 1}: enter a name."; redraw(); return; }
                if (url != "" && (!HttpsRe.IsMatch(url) || url.Contains(' '))) { errText = $"Agent {i + 1}: website URL must start with https:// and contain no spaces."; redraw(); return; }
                cleaned.Add(new JsonObject
                {
                    ["name"] = name,
                    ["url"] = url,
                    ["phone"] = a.Txt("phone").Trim(),
                    ["email"] = a.Txt("email").Trim(),
                });
            }
            saving = true; errText = ""; redraw();
            var (res, err, _) = await Api.Call("PUT", "/api/travel/agents", cleaned);
            saving = false;
            if (err != "") { errText = err; redraw(); return; }
            var nextAgents = res?["agents"] as JsonArray ?? cleaned;
            if (D.GetValueOrDefault("meta") is JsonObject mObj) mObj["agents"] = nextAgents.DeepClone();
            if (_srRes is JsonObject sObj) sObj["agents"] = nextAgents.DeepClone();
            Overlay.I.Toast("Travel agents saved");
            CloseDrawer();
            Redraw();
        }

        redraw = Drawer(
            "Travel agents",
            $"{list.Count} / 30 configured",
            d =>
            {
                if (errText != "") d.Note(errText, "crit");
                for (int i = 0; i < list.Count; i++)
                {
                    int idx = i;
                    var ag = list[idx];
                    d.Add(d.Card(ac =>
                    {
                        ac.Bar(U.T($"Agent {idx + 1}", 13, 600), U.Icon("lucide:trash-2", $"Remove {ag.Txt("name", "agent")}", () => { list.RemoveAt(idx); redraw(); }, 28));
                        ac.Fields(ag,
                            F.Row(F.Text("name", "Name", ag.Txt("name"), "Agency name").Req(), F.Text("url", "Website (https://)", ag.Txt("url"), "https://example.com")),
                            F.Row(F.Text("phone", "Phone", ag.Txt("phone"), "+971 4 000 0000"), F.Text("email", "Email", ag.Txt("email"), "desk@example.com")));
                    }));
                }
                d.Add(U.Small("Add agent", () =>
                {
                    if (list.Count >= 30) return;
                    list.Add(new JsonObject { ["name"] = "", ["url"] = "", ["phone"] = "", ["email"] = "" });
                    redraw();
                }, "lucide:plus"));
            },
            680,
            U.Btn("Cancel", CloseDrawer),
            U.Primary("Save agents", () => _ = Save(), "lucide:check"));
    }

    async Task LookupFlight(string raw)
    {
        var cleaned = NormFlight(raw).Trim();
        if (cleaned == "" || _trackBusy) return;
        _trackBusy = true; _trackErr = ""; Redraw();
        var (res, err, _) = await Api.Call("GET", $"/api/travel/flight/{Uri.EscapeDataString(cleaned)}");
        _trackBusy = false;
        if (err != "") { _trackErr = err; Redraw(); return; }
        _tracked = res;
        Redraw();
    }

    void ViewMap(U u)
    {
        var nearby = D.GetValueOrDefault("nearby").Rows("items");
        var liveItems = D.GetValueOrDefault("live").Rows("items");
        int airborne = nearby.Count(a => !a.IsOn("on_ground"));
        int onGround = nearby.Count(a => a.IsOn("on_ground"));
        int staffLive = liveItems.Count(x => x["position"] != null);

        u.Panel("Live flight tracking", "adsb.lol (ODbL)", p =>
        {
            p.Bar(
                p.Search("track_fl", "Flight e.g. EK787", _flightInput, s => { _flightInput = NormFlight(s); Redraw(); }, 200),
                U.Primary(_trackBusy ? "Tracking…" : "Track a flight", () => _ = LookupFlight(_flightInput), "lucide:search", !_trackBusy && _flightInput.Trim() != ""),
                U.Select(_radius.ToString(), new[] { ("60", "60 nm"), ("120", "120 nm"), ("250", "250 nm") }, v => { _radius = int.TryParse(v, out var r) ? r : 120; _ = Reload(); }, 110),
                U.Btn("Refresh", () => _ = Reload(), "lucide:refresh-cw"));

            if (_trackErr != "") p.Note(_trackErr, "crit");

            if (_tracked != null)
            {
                var st = _tracked.Txt("state");
                var pos = _tracked["position"];
                var stTone = st == "airborne" ? "ok" : st == "on the ground" ? "warn" : "";
                p.Add(p.Card(c =>
                {
                    var head = Fmt.Join(_tracked.Txt("flight"), _tracked.Txt("airline"), _tracked.Txt("callsign") is { Length: > 0 } cs ? $"({cs})" : "");
                    c.Bar(U.T(head, 15, 700), U.Badge(st, stTone));
                    if (pos != null)
                    {
                        c.Kv(
                            ("Altitude", pos.IsOn("on_ground") ? "On ground" : $"{Fmt.N(pos.Dbl("alt_ft"), 0)} ft"),
                            ("Speed", pos["speed_kt"] != null ? $"{(int)Math.Round(pos.Dbl("speed_kt"))} kt" : "—"),
                            ("Type", pos.Txt("type", "—")),
                            ("Reg", pos.Txt("reg", "—")),
                            ("Last seen", FmtSeen(pos)));
                    }
                    else
                    {
                        c.Faint($"No live ADS-B position right now. Checked {FmtDateTimeShort(_tracked.Txt("checked_at"))}.");
                    }
                    var links = _tracked.Rows("links").Where(lk => lk.Txt("url").StartsWith("https://", StringComparison.OrdinalIgnoreCase) || lk.Txt("url").StartsWith("http://", StringComparison.OrdinalIgnoreCase)).ToList();
                    if (links.Count > 0)
                        c.Row(links.Select(lk => (Control?)U.Small(lk.Txt("name"), () => Native.Launch.External(lk.Txt("url")), "lucide:external-link")).ToArray());
                }));
            }

            if (_nearbyErr != "") p.Note(_nearbyErr, "warn");

            // Interactive Leaflet tile map cannot be rendered natively in Godot; offer browser view alongside live counts.
            var mapPath = _tracked != null && _tracked.Txt("flight") != ""
                ? $"/travel?tab=map&flight={Uri.EscapeDataString(_tracked.Txt("flight"))}"
                : "/travel?tab=map";
            p.Note(
                "The interactive tile map opens in the browser. Nearby counts and live flight lookup update right here.",
                "info",
                U.Small("Open in the browser", () => OpenWeb(mapPath), "lucide:external-link"));

            p.Kpis(
                ("Airborne", $"{airborne}", $"within {_radius} nm", "info"),
                ("On ground", $"{onGround}", "nearby", ""),
                ("Booked staff flights", $"{staffLive}", "with live position", staffLive > 0 ? "warn" : ""),
                ("Tracked", _tracked?["position"] != null ? _tracked.Txt("flight") : "—", _lastUpdated != "" ? $"Updated {FmtDateTimeShort(_lastUpdated)}" : "", _tracked?["position"] != null ? "crit" : ""));
        });

        if (liveItems.Count > 0)
        {
            u.Panel("Active booked flights", $"{liveItems.Count} today / yesterday", p =>
            {
                p.Items(liveItems, (i, it) =>
                {
                    var fl = it.Txt("flight");
                    var lg = it["leg"];
                    var st = it.Txt("state");
                    var route = lg != null && (lg.Txt("from") != "" || lg.Txt("to") != "") ? $"{lg.Txt("from")} → {lg.Txt("to")}" : "";
                    i.Item(
                        Fmt.Join(it.Txt("traveller"), it.Txt("trip")),
                        route,
                        U.Badge(fl, "info"),
                        null,
                        U.Badge(st, st == "airborne" ? "ok" : st == "on the ground" ? "warn" : ""),
                        U.Small("Track", () => { _flightInput = NormFlight(fl); _ = LookupFlight(fl); }, "lucide:map-pin"));
                });
            });
        }
    }
}
