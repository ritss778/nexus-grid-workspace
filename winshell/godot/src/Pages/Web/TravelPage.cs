// Travel & flights (web: pages/Travel.tsx): my trips, upcoming, travel desk, trip requests, flight search, travel agents and live flight tracking.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/travel")]
public partial class TravelPage : Live
{
    protected override string Title => "Travel & flights";
    protected override string HeadIcon => "lucide:plane";
    protected override double Every => _tab == "map" ? 30 : 0;

    static readonly string[] Currencies = { "AED", "INR", "USD", "EUR", "GNF", "SLE", "XOF" };
    static readonly string[] DefaultStatuses = { "requested", "approved", "booked", "completed", "cancelled", "rejected" };
    static readonly Regex IataRe = new("^[A-Z]{3}$");
    static readonly Regex FlightRe = new("^([A-Z0-9]{2})\\s?(\\d{1,4}[A-Z]?)$");
    static readonly Regex HttpsRe = new("^https://\\S+$", RegexOptions.IgnoreCase);
    static readonly Regex TelRe = new("^[+\\d().\\-\\s]{3,40}$");
    static readonly Regex MailRe = new("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

    static readonly (string id, string label)[] CabinOpts =
    {
        ("economy", "Economy"),
        ("premium", "Premium economy"),
        ("business", "Business"),
        ("first", "First"),
    };

    string _tab = "mine";
    bool _tabInit;
    string _deskStatus = "all";
    string _deskQuery = "";
    int _busyId;
    readonly HashSet<int> _openHistory = new();

    // Request form state
    readonly JsonObject _req = new();
    string _reqErr = "";
    bool _reqBusy;

    // Search form state
    readonly JsonObject _sr = new();
    JsonNode? _srRes;
    string _srErr = "";
    bool _srBusy;

    // Live map / tracking state
    int _radius = 120;
    string _flightInput = "";
    JsonNode? _tracked;
    string _trackErr = "";
    bool _trackBusy;
    string _nearbyErr = "";
    string _lastUpdated = "";

    bool IsDesk => D.GetValueOrDefault("meta").IsOn("desk");
    bool IsManagerOrDesk => IsDesk || Api.User.IsOn("manager") || Api.User.IsOn("superadmin");

    static string CabinLabel(string c) => c switch
    {
        "economy" => "Economy",
        "premium" => "Premium economy",
        "business" => "Business",
        "first" => "First",
        _ => c,
    };

    static (string label, string tone) StatusMeta(string s) => s switch
    {
        "requested" => ("Requested", "warn"),
        "approved" => ("Approved", "info"),
        "booked" => ("Booked", "ok"),
        "completed" => ("Completed", ""),
        "cancelled" => ("Cancelled", ""),
        "rejected" => ("Rejected", "crit"),
        _ => (s, ""),
    };

    static string NormIata(string v) => new string(v.ToUpperInvariant().Where(c => c is >= 'A' and <= 'Z').Take(3).ToArray());
    static string NormFlight(string v) => new string(v.ToUpperInvariant().Where(c => (c is >= 'A' and <= 'Z') || (c is >= '0' and <= '9') || c == ' ').Take(10).ToArray());

    static string FmtTripDate(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        var d = Fmt.D(iso.Length >= 10 ? iso[..10] : iso);
        return d == null ? iso : d.Value.ToString("ddd, d MMM yyyy", CultureInfo.InvariantCulture);
    }

    static string FmtDateTimeShort(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        return DateTime.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var dt)
            ? dt.ToLocalTime().ToString("d MMM, HH:mm", CultureInfo.InvariantCulture)
            : iso;
    }

    static string FmtSeen(JsonNode? pos)
    {
        if (pos?["seen_s"] == null) return "—";
        var sec = pos.Dbl("seen_s", double.NaN);
        if (double.IsNaN(sec) || double.IsInfinity(sec)) return "—";
        int s = Math.Max(0, (int)Math.Round(sec));
        return s < 5 ? "Just now" : s < 60 ? $"{s}s ago" : $"{(int)Math.Round(s / 60.0)}m ago";
    }

    static string SafeHttps(string u) => HttpsRe.IsMatch(u.Trim()) ? u.Trim() : "";
    static string SafeTel(string p)
    {
        var s = p.Trim();
        if (s == "" || !s.Any(char.IsDigit) || !TelRe.IsMatch(s)) return "";
        return "tel:" + new string(s.Where(c => char.IsDigit(c) || c == '+').ToArray());
    }
    static string SafeMail(string e)
    {
        var s = e.Trim();
        return s != "" && MailRe.IsMatch(s) ? "mailto:" + s : "";
    }

    Dictionary<string, string> AirportMap()
    {
        var m = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var a in D.GetValueOrDefault("meta").Rows("airports"))
        {
            var code = a.Txt("code").ToUpperInvariant();
            if (code != "") m[code] = a.Txt("city");
        }
        return m;
    }

    Dictionary<string, double> RatesMap()
    {
        var m = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        foreach (var c in D.GetValueOrDefault("rates").Rows("currencies"))
        {
            var code = c.Txt("code").ToUpperInvariant();
            var rate = c.Dbl("rate", double.NaN);
            if (code != "" && !double.IsNaN(rate) && !double.IsInfinity(rate) && rate > 0) m[code] = rate;
        }
        return m;
    }

    (double lat, double lon) HomeCoords()
    {
        var h = D.GetValueOrDefault("meta")?["home"];
        if (h == null) return (25.25, 55.36);
        return (h.Dbl("lat", 25.25), h.Dbl("lon", 55.36));
    }

    void InitDefaults()
    {
        if (!_tabInit)
        {
            _tabInit = true;
            var t = Q("tab");
            if (t is "mine" or "upcoming" or "desk" or "request" or "search" or "map") _tab = t;
            var fl = NormFlight(Q("flight")).Trim();
            if (fl != "")
            {
                _flightInput = fl;
                _tab = "map";
            }
        }
        if (!_req.ContainsKey("origin")) _req["origin"] = "DXB";
        if (!_req.ContainsKey("dest")) _req["dest"] = "";
        if (!_req.ContainsKey("depart")) _req["depart"] = Fmt.Iso(DateTime.Today.AddDays(7));
        if (!_req.ContainsKey("ret")) _req["ret"] = "";
        if (!_req.ContainsKey("travellers")) _req["travellers"] = 1.0;
        if (!_req.ContainsKey("cabin")) _req["cabin"] = "economy";
        if (!_req.ContainsKey("purpose")) _req["purpose"] = "";
        if (!_req.ContainsKey("notes")) _req["notes"] = "";
        if (!_req.ContainsKey("username")) _req["username"] = "";

        if (!_sr.ContainsKey("origin")) _sr["origin"] = "DXB";
        if (!_sr.ContainsKey("dest")) _sr["dest"] = "CKY";
        if (!_sr.ContainsKey("depart")) _sr["depart"] = Fmt.Iso(DateTime.Today.AddDays(7));
        if (!_sr.ContainsKey("ret")) _sr["ret"] = "";
        if (!_sr.ContainsKey("adults")) _sr["adults"] = 1.0;
    }

    protected override async Task Load()
    {
        InitDefaults();
        var meta = await Get("meta", "/api/travel/meta");
        await Task.WhenAll(
            Get("rates", "/api/daily/rates", true),
            Get("mine", "/api/travel/trips?scope=mine", true)
        );
        if (meta == null) return;

        bool desk = meta.IsOn("desk");
        bool mgr = desk || Api.User.IsOn("manager") || Api.User.IsOn("superadmin");
        if (_tab == "desk" && !desk) _tab = "mine";
        if (_tab == "upcoming" && !mgr) _tab = "mine";

        var extra = new List<Task>();
        if (desk) extra.Add(Get("desk", "/api/travel/trips?scope=all", true));
        if (_tab == "upcoming" && mgr) extra.Add(Get("upcoming", "/api/travel/trips?scope=upcoming", true));
        if (_tab == "map") extra.Add(LoadTraffic());
        if (extra.Count > 0) await Task.WhenAll(extra);

        if (_tab == "map" && _flightInput != "" && _tracked == null && !_trackBusy)
            _ = LookupFlight(_flightInput);
    }

    async Task LoadTraffic()
    {
        var (lat, lon) = HomeCoords();
        var qs = $"lat={Uri.EscapeDataString(lat.ToString(CultureInfo.InvariantCulture))}&lon={Uri.EscapeDataString(lon.ToString(CultureInfo.InvariantCulture))}&radius={_radius}";
        var (nb, err, _) = await Api.Call("GET", $"/api/travel/nearby?{qs}");
        if (err == "") { D["nearby"] = nb; _nearbyErr = ""; _lastUpdated = DateTime.UtcNow.ToString("o"); }
        else _nearbyErr = err;
        await Get("live", "/api/travel/live", true);
    }

    void SwitchTab(string next)
    {
        _tab = next;
        if (next == "upcoming" && IsManagerOrDesk) { _ = Reload(); return; }
        if (next == "desk" && IsDesk) { _ = Reload(); return; }
        if (next == "map") { _ = Reload(); return; }
        Redraw();
    }

    protected override void View(U u)
    {
        InitDefaults();
        bool desk = IsDesk;
        bool mgr = IsManagerOrDesk;
        if (_tab == "desk" && !desk) _tab = "mine";
        if (_tab == "upcoming" && !mgr) _tab = "mine";

        var airports = AirportMap();
        var rates = RatesMap();
        var myTrips = D.GetValueOrDefault("mine").Rows("items");
        var deskCounts = D.GetValueOrDefault("desk")?["counts"] as JsonObject;
        int activeMyCount = myTrips.Count(t => t.Txt("status") is "requested" or "approved" or "booked");
        int requestedCount = deskCounts?.Num("requested") ?? 0;

        u.Header(
            "Travel & flights",
            desk ? "Trip requests, bookings, flight search and live flight tracking" : "My trips, flight requests, flight search and live flight tracking",
            "lucide:plane",
            _tab != "request" ? U.Primary("Request trip", () => SwitchTab("request"), "lucide:plus") : null,
            U.Btn("Refresh", () => _ = Reload(), "lucide:refresh-cw"));

        var tabs = new List<(string id, string label, string? icon)>
        {
            ("mine", activeMyCount > 0 ? $"My trips ({activeMyCount})" : "My trips", "lucide:plane"),
        };
        if (mgr) tabs.Add(("upcoming", "Upcoming", "lucide:calendar-clock"));
        if (desk) tabs.Add(("desk", requestedCount > 0 ? $"Desk ({requestedCount})" : "Desk", "lucide:clipboard-list"));
        tabs.Add(("request", "Request a trip", "lucide:plus"));
        tabs.Add(("search", "Search flights", "lucide:search"));
        tabs.Add(("map", "Live map", "lucide:globe"));
        u.Tabs(_tab, SwitchTab, tabs.ToArray());

        switch (_tab)
        {
            case "mine": ViewTrips(u, myTrips, desk, airports, rates, "No trips yet", "Request a trip when you need flights, or check flight options first.", U.Primary("Request a trip", () => SwitchTab("request"), "lucide:plus")); break;
            case "upcoming": if (mgr) ViewTrips(u, D.GetValueOrDefault("upcoming").Rows("items"), desk, airports, rates, "No upcoming approved or booked trips", "Approved and booked flights departing soon will appear here.", null); break;
            case "desk": if (desk) ViewDesk(u, airports, rates); break;
            case "request": ViewRequest(u, desk, airports); break;
            case "search": ViewSearch(u, desk, airports); break;
            case "map": ViewMap(u); break;
        }
    }

    void ViewTrips(U u, List<JsonNode> trips, bool desk, Dictionary<string, string> airports, Dictionary<string, double> rates, string emptyTitle, string emptySub, Control? action)
    {
        if (trips.Count == 0) { u.Empty(emptyTitle, emptySub, "lucide:plane", action); return; }
        foreach (var t in trips) TripCard(u, t, desk, airports, rates);
    }

    void ViewDesk(U u, Dictionary<string, string> airports, Dictionary<string, double> rates)
    {
        var deskNode = D.GetValueOrDefault("desk");
        var all = deskNode.Rows("items");
        var counts = deskNode?["counts"] as JsonObject;
        int requested = counts?.Num("requested") ?? 0;
        int approved = counts?.Num("approved") ?? 0;
        int booked = counts?.Num("booked") ?? 0;

        u.Kpis(
            ("Total trips", $"{all.Count}", "all records", ""),
            ("Requested", $"{requested}", "awaiting action", requested > 0 ? "warn" : ""),
            ("Approved", $"{approved}", "ready to book", ""),
            ("Booked", $"{booked}", "ticketed", "ok"));

        var statuses = D.GetValueOrDefault("meta").List("statuses").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (statuses.Count == 0) statuses = DefaultStatuses.ToList();
        var chips = new List<(string id, string label)> { ("all", $"All ({all.Count})") };
        foreach (var st in statuses) chips.Add((st, $"{StatusMeta(st).label} ({counts?.Num(st) ?? 0})"));

        u.Bar(
            U.Chips(_deskStatus, id => { _deskStatus = id; Redraw(); }, chips),
            u.Search("desk_q", "Filter ref, name, airport, PNR…", _deskQuery, s => { _deskQuery = s; Redraw(); }, 260));

        var q = _deskQuery.Trim().ToLowerInvariant();
        var filtered = all.Where(t =>
        {
            if (_deskStatus != "all" && t.Txt("status") != _deskStatus) return false;
            if (q == "") return true;
            return t.Txt("ref").ToLowerInvariant().Contains(q)
                || t.Txt("name").ToLowerInvariant().Contains(q)
                || t.Txt("username").ToLowerInvariant().Contains(q)
                || t.Txt("origin").ToLowerInvariant().Contains(q)
                || t.Txt("dest").ToLowerInvariant().Contains(q)
                || t.Txt("pnr").ToLowerInvariant().Contains(q)
                || t.Txt("purpose").ToLowerInvariant().Contains(q);
        }).ToList();

        ViewTrips(u, filtered, true, airports, rates, "No trips match this filter", "Try clearing the status filter or search query.", null);
    }

    void TripCard(U u, JsonNode t, bool desk, Dictionary<string, string> airports, Dictionary<string, double> rates)
    {
        int id = t.Num("id");
        var status = t.Txt("status");
        var (stLabel, stTone) = StatusMeta(status);
        var origin = t.Txt("origin");
        var dest = t.Txt("dest");
        airports.TryGetValue(origin, out var originCity);
        airports.TryGetValue(dest, out var destCity);
        var refCode = t.Txt("ref") is { Length: > 0 } rf ? rf : $"#{id}";
        var depart = t.Txt("depart");
        var ret = t.Txt("ret");
        var dateLine = FmtTripDate(depart) + (ret != "" ? $" → {FmtTripDate(ret)}" : " · One way");
        bool busy = _busyId == id;
        var legs = t.Rows("legs");
        var history = t.Rows("history");

        u.Add(u.Card(c =>
        {
            c.Bar(U.T($"{refCode} · {dateLine}", 13, 600), U.Badge(stLabel, stTone));
            var cityNote = !string.IsNullOrEmpty(originCity) || !string.IsNullOrEmpty(destCity)
                ? $"  ({(string.IsNullOrEmpty(originCity) ? origin : originCity)} → {(string.IsNullOrEmpty(destCity) ? dest : destCity)})"
                : "";
            c.Text($"{origin} → {dest}{cityNote}", 17, 700);
            if (t.Txt("purpose") is { Length: > 0 } purpose) c.Text(purpose, 14);

            var metaParts = new List<string>();
            var traveller = t.Txt("name") is { Length: > 0 } nm ? nm : t.Txt("username");
            var div = t.Txt("division");
            metaParts.Add(div != "" ? $"{traveller} ({div})" : traveller);
            int pax = t.Num("travellers");
            metaParts.Add($"{pax} {(pax == 1 ? "traveller" : "travellers")}");
            metaParts.Add(CabinLabel(t.Txt("cabin")));
            if (t.Txt("pnr") is { Length: > 0 } pnr) metaParts.Add($"PNR: {pnr}");
            if (desk && t["cost"] != null)
            {
                var cost = t.Dbl("cost");
                var cur = t.Txt("currency").ToUpperInvariant();
                var costStr = $"{Fmt.N(cost, 2)} {cur}".Trim();
                if (cur != "" && cur != "AED" && rates.TryGetValue(cur, out var r) && r > 0)
                    costStr += $" (about {(long)Math.Round(cost * r):N0} AED)";
                metaParts.Add(costStr);
            }
            if (t.Txt("booked_via") is { Length: > 0 } via) metaParts.Add($"Via {via}");
            c.Faint(string.Join(" · ", metaParts));

            if (legs.Count > 0)
            {
                c.Gap(4);
                foreach (var lg in legs)
                {
                    var fl = lg.Txt("flight");
                    var lgRoute = (lg.Txt("from") != "" || lg.Txt("to") != "") ? $"{(lg.Txt("from") != "" ? lg.Txt("from") : "—")} → {(lg.Txt("to") != "" ? lg.Txt("to") : "—")}" : "";
                    var lgTime = (lg.Txt("dep") != "" || lg.Txt("arr") != "") ? $"{(lg.Txt("dep") != "" ? lg.Txt("dep") : "—")} – {(lg.Txt("arr") != "" ? lg.Txt("arr") : "—")}" : "";
                    c.Item(
                        Fmt.Join(fl, FmtTripDate(lg.Txt("date"))),
                        Fmt.Join(lgRoute, lgTime),
                        U.Badge(fl, "info"),
                        null,
                        U.Small("Live", () => { _flightInput = NormFlight(fl); SwitchTab("map"); }, "lucide:radio"));
                }
            }

            if (status is "rejected" or "cancelled")
            {
                var hit = history.AsEnumerable().Reverse().FirstOrDefault(h => h.Txt("action") == status && h.Txt("note") != "");
                if (hit != null) c.Note(hit.Txt("note"), "info");
            }
            if (t.Txt("notes") is { Length: > 0 } notes) c.Faint(notes);

            bool hasActs = t.IsOn("can_cancel") || desk || history.Count > 0;
            if (hasActs)
            {
                bool showHist = _openHistory.Contains(id);
                c.Row(
                    desk && status == "requested" ? U.Btn("Approve", () => _ = SetStatus(id, "approved", "", $"{refCode} approved"), "lucide:check", "sm primary", !busy) : null,
                    desk && status is "requested" or "approved" ? U.Btn("Reject", () => OpenReject(t), "lucide:x", "sm", !busy) : null,
                    desk && status != "cancelled" ? U.Btn(legs.Count > 0 || t.Txt("pnr") != "" ? "Edit booking" : "Book", () => OpenBookDrawer(t), "lucide:pencil", "sm", !busy) : null,
                    desk && status is "booked" or "approved" ? U.Btn("Mark completed", () => _ = SetStatus(id, "completed", "", $"{refCode} marked completed"), "lucide:check-square", "sm", !busy) : null,
                    t.IsOn("can_cancel") ? U.Btn("Cancel", () => Ask($"Cancel {refCode}", $"Cancel trip {origin} → {dest} on {FmtTripDate(depart)}?", "Cancel trip", () => SetStatus(id, "cancelled", "", "Trip cancelled")), "lucide:x", "sm danger", !busy) : null,
                    history.Count > 0 ? U.Small(showHist ? "Hide history" : $"History ({history.Count})", () => { if (!showHist) _openHistory.Add(id); else _openHistory.Remove(id); Redraw(); }, "lucide:history") : null);

                if (showHist && history.Count > 0)
                    c.Timeline(history.Select(h => (
                        $"{h.Txt("action")} by {h.Txt("by")}",
                        h.Txt("note") is { Length: > 0 } hn ? $"“{hn}”" : "",
                        FmtDateTimeShort(h.Txt("at")),
                        h.Txt("action") == "rejected" ? "crit" : h.Txt("action") == "booked" ? "ok" : h.Txt("action") == "approved" ? "info" : "")));
            }
        }));
    }

    async Task SetStatus(int id, string status, string note, string okText)
    {
        _busyId = id;
        Redraw();
        await Do($"/api/travel/trips/{id}/status", new JsonObject { ["status"] = status, ["note"] = note }, okText);
        _busyId = 0;
        Redraw();
    }

    void OpenReject(JsonNode t)
    {
        int id = t.Num("id");
        var refCode = t.Txt("ref") is { Length: > 0 } rf ? rf : $"#{id}";
        var who = t.Txt("name") is { Length: > 0 } nm ? nm : t.Txt("username");
        Form.Open($"Reject {refCode}", new[]
        {
            F.Info($"Reject trip {t.Txt("origin")} → {t.Txt("dest")} for {who}?"),
            F.Area("note", "Reason / note", "", "Explain why the request is rejected…"),
        }, "Reject trip", v => Send($"/api/travel/trips/{id}/status", new JsonObject { ["status"] = "rejected", ["note"] = v.Txt("note").Trim() }, $"{refCode} rejected"), 480, "", true);
    }

    void OpenBookDrawer(JsonNode t)
    {
        int id = t.Num("id");
        var refCode = t.Txt("ref") is { Length: > 0 } rf ? rf : $"#{id}";
        var origin = t.Txt("origin");
        var dest = t.Txt("dest");
        var depart = t.Txt("depart");
        var ret = t.Txt("ret");
        var who = t.Txt("name") is { Length: > 0 } nm ? nm : t.Txt("username");

        var legs = new List<JsonObject>();
        foreach (var lg in t.Rows("legs"))
            legs.Add(new JsonObject
            {
                ["flight"] = lg.Txt("flight"),
                ["date"] = lg.Txt("date"),
                ["from"] = lg.Txt("from"),
                ["to"] = lg.Txt("to"),
                ["dep"] = lg.Txt("dep"),
                ["arr"] = lg.Txt("arr"),
            });
        if (legs.Count == 0)
            legs.Add(new JsonObject { ["flight"] = "", ["date"] = depart, ["from"] = origin, ["to"] = dest, ["dep"] = "", ["arr"] = "" });

        var state = new JsonObject
        {
            ["pnr"] = t.Txt("pnr"),
            ["cost"] = t["cost"] != null ? t.Dbl("cost").ToString(CultureInfo.InvariantCulture) : "",
            ["currency"] = t.Txt("currency", "AED") is { Length: > 0 } c0 ? c0 : "AED",
            ["booked_via"] = t.Txt("booked_via"),
            ["notes"] = t.Txt("notes"),
        };
        var errText = "";
        bool saving = false;
        Action redraw = () => { };

        var curOpts = Currencies.Select(c => (c, c)).ToList();
        var curVal = state.Txt("currency").ToUpperInvariant();
        if (curVal != "" && !Currencies.Contains(curVal)) curOpts.Add((curVal, curVal));
        var airportCodes = D.GetValueOrDefault("meta").Rows("airports").Select(a => a.Txt("code")).Where(x => x != "").Take(12).ToList();

        async Task Save()
        {
            if (saving) return;
            for (int i = 0; i < legs.Count; i++)
            {
                var lg = legs[i];
                var fl = lg.Txt("flight").Trim().ToUpperInvariant().Replace(" ", "");
                if (!FlightRe.IsMatch(fl)) { errText = $"Leg {i + 1}: enter a flight number like EK787 or FZ1234."; redraw(); return; }
                if (lg.Txt("date").Trim() == "") { errText = $"Leg {i + 1}: choose a flight date."; redraw(); return; }
                var fr = lg.Txt("from").Trim().ToUpperInvariant();
                if (fr != "" && !IataRe.IsMatch(fr)) { errText = $"Leg {i + 1}: origin code must be 3 letters."; redraw(); return; }
                var to = lg.Txt("to").Trim().ToUpperInvariant();
                if (to != "" && !IataRe.IsMatch(to)) { errText = $"Leg {i + 1}: destination code must be 3 letters."; redraw(); return; }
            }
            var costRaw = state.Txt("cost").Trim();
            JsonNode? costNode = null;
            if (costRaw != "")
            {
                if (!double.TryParse(costRaw.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var cv) || double.IsNaN(cv) || double.IsInfinity(cv) || cv < 0 || cv > 10_000_000)
                {
                    errText = "Enter a valid ticket cost."; redraw(); return;
                }
                costNode = cv;
            }
            var arr = new JsonArray();
            foreach (var lg in legs)
                arr.Add(new JsonObject
                {
                    ["flight"] = NormFlight(lg.Txt("flight")).Trim(),
                    ["date"] = lg.Txt("date").Trim(),
                    ["from"] = NormIata(lg.Txt("from")),
                    ["to"] = NormIata(lg.Txt("to")),
                    ["dep"] = lg.Txt("dep").Trim(),
                    ["arr"] = lg.Txt("arr").Trim(),
                });
            var body = new JsonObject
            {
                ["legs"] = arr,
                ["pnr"] = state.Txt("pnr").Trim().ToUpperInvariant(),
                ["cost"] = costNode,
                ["currency"] = state.Txt("currency").Trim().ToUpperInvariant(),
                ["booked_via"] = state.Txt("booked_via").Trim(),
                ["notes"] = state.Txt("notes").Trim(),
            };
            saving = true; errText = ""; redraw();
            var e = await Send($"/api/travel/trips/{id}", body, "Booking saved", "PUT");
            saving = false;
            if (e == "") CloseDrawer();
            else { errText = e; redraw(); }
        }

        redraw = Drawer(
            $"Book · {refCode} ({origin} → {dest})",
            $"Traveller: {who} · {FmtTripDate(depart)}{(ret != "" ? $" → {FmtTripDate(ret)}" : "")}",
            d =>
            {
                if (errText != "") d.Note(errText, "crit");
                d.Bar(U.T("Flight legs", 14, 650), U.Small("Add leg", () =>
                {
                    var prev = legs.LastOrDefault();
                    var next = legs.Count == 0
                        ? new JsonObject { ["flight"] = "", ["date"] = depart, ["from"] = origin, ["to"] = dest, ["dep"] = "", ["arr"] = "" }
                        : legs.Count == 1 && ret != ""
                            ? new JsonObject { ["flight"] = "", ["date"] = ret, ["from"] = dest, ["to"] = origin, ["dep"] = "", ["arr"] = "" }
                            : new JsonObject { ["flight"] = "", ["date"] = prev?.Txt("date") is { Length: > 0 } pd ? pd : depart, ["from"] = prev?.Txt("to") ?? "", ["to"] = "", ["dep"] = "", ["arr"] = "" };
                    legs.Add(next);
                    redraw();
                }, "lucide:plus"));

                if (legs.Count == 0)
                    d.Faint("No flight legs added yet. Click “Add leg” to enter flight details.");
                else
                {
                    for (int i = 0; i < legs.Count; i++)
                    {
                        int idx = i;
                        var lg = legs[idx];
                        d.Add(d.Card(lc =>
                        {
                            lc.Bar(U.T($"Leg {idx + 1}", 13, 600), U.Icon("lucide:trash-2", $"Remove leg {idx + 1}", () => { legs.RemoveAt(idx); redraw(); }, 28));
                            lc.Fields(lg,
                                F.Row(F.Text("flight", "Flight", lg.Txt("flight"), "EK787").Req(), F.Date("date", "Date", lg.Txt("date")).Req()),
                                F.Row(F.Suggest("from", "From", airportCodes, lg.Txt("from"), "DXB"), F.Suggest("to", "To", airportCodes, lg.Txt("to"), "CKY")),
                                F.Row(F.Time("dep", "Dep", lg.Txt("dep")), F.Time("arr", "Arr", lg.Txt("arr"))));
                        }));
                    }
                }

                d.Fields(state,
                    F.Row(F.Text("pnr", "PNR / Booking reference", state.Txt("pnr"), "ABC123"), F.Text("booked_via", "Booked via", state.Txt("booked_via"), "Airline website or travel agent")),
                    F.Row(F.Text("cost", "Total cost", state.Txt("cost"), "0.00"), F.Select("currency", "Currency", curOpts, state.Txt("currency", "AED"))),
                    F.Area("notes", "Notes", state.Txt("notes")));
            },
            720,
            U.Btn("Cancel", CloseDrawer),
            U.Primary("Save booking", () => _ = Save(), "lucide:check"));
    }
}
