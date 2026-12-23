// Sites & plants (web: pages/Sites.tsx): head office, plants, mines and trading offices with local time, weather, forecasts, tablets and manager editing.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/sites")]
public partial class SitesPage : Live
{
    protected override string Title => "Sites & plants";
    protected override string HeadIcon => "lucide:building-2";
    protected override double Every => 600;

    static readonly Dictionary<string, (string icon, string label, string c1, string c2)> Kinds = new()
    {
        ["office"] = ("building", "Office", "#64d2ff", "#5e5ce6"),
        ["plant"] = ("zap", "Factory / plant", "#ff9f0a", "#ff6a3d"),
        ["mine"] = ("pickaxe", "Mine / quarry", "#a2845e", "#ff9f0a"),
        ["trading"] = ("truck", "Trading office", "#30d158", "#0a84ff"),
    };
    static readonly Dictionary<int, (string icon, string label)> WxMap = new()
    {
        [0] = ("☀️", "Clear"), [1] = ("🌤️", "Mostly clear"), [2] = ("⛅", "Partly cloudy"), [3] = ("☁️", "Cloudy"),
        [45] = ("🌫️", "Fog"), [48] = ("🌫️", "Fog"),
        [51] = ("🌦️", "Drizzle"), [53] = ("🌦️", "Drizzle"), [55] = ("🌦️", "Drizzle"),
        [61] = ("🌧️", "Rain"), [63] = ("🌧️", "Rain"), [65] = ("🌧️", "Heavy rain"),
        [80] = ("🌦️", "Showers"), [81] = ("🌧️", "Showers"), [82] = ("⛈️", "Violent showers"),
        [95] = ("⛈️", "Thunderstorm"), [96] = ("⛈️", "Thunderstorm, hail"), [99] = ("⛈️", "Thunderstorm, hail"),
    };
    static readonly string[] Days = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" };

    string _country = "", _coQ = "", _sel = "";
    readonly HashSet<string> _openProf = new();

    protected override Task Load() => Task.WhenAll(
        Get("d", "/api/live/sites"),
        Get("tabs", "/api/console/android/locations", true));

    static (string icon, string label, string c1, string c2) KindOf(string k) => Kinds.TryGetValue(k, out var v) ? v : Kinds["office"];
    static (string icon, string label) Wx(int code) => WxMap.TryGetValue(code, out var v) ? v : ("🌡️", "—");

    static double Km(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6371.0;
        const double rad = Math.PI / 180.0;
        double dl = (lat2 - lat1) * rad, dn = (lon2 - lon1) * rad;
        double x = Math.Pow(Math.Sin(dl / 2), 2) + Math.Cos(lat1 * rad) * Math.Cos(lat2 * rad) * Math.Pow(Math.Sin(dn / 2), 2);
        return 2 * R * Math.Asin(Math.Sqrt(x));
    }

    static DateTime LocalTimeIn(string tz)
    {
        try { return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById(tz)); }
        catch { return DateTime.UtcNow; }
    }

    static bool OpenNow(JsonNode s)
    {
        var now = LocalTimeIn(s.Txt("tz", "UTC"));
        var wd = Days[(int)now.DayOfWeek];
        var dParts = s.Txt("days", "Mon-Fri").Split('-');
        int i = Array.IndexOf(Days, wd);
        int a = Array.IndexOf(Days, dParts[0]);
        int b = Array.IndexOf(Days, dParts.Length > 1 ? dParts[1] : dParts[0]);
        bool day = a <= b ? i >= a && i <= b : i >= a || i <= b;

        int ParseMin(string hm)
        {
            var p = hm.Split(':');
            int h = p.Length > 0 && int.TryParse(p[0], out var hv) ? hv : 0;
            int m = p.Length > 1 && int.TryParse(p[1], out var mv) ? mv : 0;
            return h * 60 + m;
        }
        var hParts = s.Txt("hours", "08:00-17:00").Split('-');
        int h0 = ParseMin(hParts[0]);
        int h1 = ParseMin(hParts.Length > 1 ? hParts[1] : "17:00");
        int t = now.Hour * 60 + now.Minute;
        return day && t >= h0 && t < h1;
    }

    protected override void View(U u)
    {
        var d = D["d"];
        var allSites = d.Rows("sites");
        var tabs = D.GetValueOrDefault("tabs").Rows("rows");
        bool canEdit = d.IsOn("can_edit");

        u.Header("Sites & plants",
            "Every office and site: local time, hours, weather and devices",
            "building",
            canEdit ? U.Btn("Edit sites", () => OpenEditor(allSites), "lucide:pencil") : null);

        var grp = d?["group"];
        if (grp != null && (grp.Txt("name") != "" || grp.Txt("holding") != "" || grp.Txt("web") != "" || grp.Txt("note") != ""))
        {
            var web = grp.Txt("web");
            var label = grp.Txt("name") + (grp.Txt("holding") is { Length: > 0 } hld ? $" · holding {hld}" : "");
            u.Row(
                label != "" ? U.M(label) : null,
                web.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                    ? U.Small(web.Replace("https://", "").TrimEnd('/'), () => Native.Launch.External(web), "lucide:external-link")
                    : null,
                grp.Txt("note") is { Length: > 0 } gn ? U.M(gn) : null);
        }

        // Countries & clocks
        var countryCounts = new Dictionary<string, int>();
        var tzGroups = new Dictionary<string, List<JsonNode>>();
        foreach (var s in allSites)
        {
            var c = s.Txt("country");
            if (c != "") countryCounts[c] = countryCounts.GetValueOrDefault(c) + 1;
            var tz = s.Txt("tz", "UTC");
            if (!tzGroups.TryGetValue(tz, out var list)) tzGroups[tz] = list = new();
            list.Add(s);
        }
        var activeCountry = _country != "" && countryCounts.ContainsKey(_country) ? _country : "";
        var shown = activeCountry != "" ? allSites.Where(s => s.Txt("country") == activeCountry).ToList() : allSites;

        u.Cols(new[] { 1.3f, 1f }, left =>
        {
            // Interactive Leaflet map tiles cannot be rendered natively
            left.Panel("Map", "Head office, plants, mines & tablets", p =>
                p.Empty("Interactive map view", "Site pins and tablet locations are rendered with map tiles in the browser.", "lucide:map-pin",
                    U.Btn("Open in the browser", () => OpenWeb("/sites"), "lucide:external-link")));
        }, right =>
        {
            right.Panel("Local time", "click a zone to filter", p =>
            {
                var clockTiles = tzGroups.Select(kv =>
                {
                    var tz = kv.Key;
                    var list = kv.Value;
                    var cs = list.Select(x => x.Txt("country")).Where(x => x != "").Distinct().ToList();
                    var firstC = cs.FirstOrDefault() ?? "";
                    var lbl = cs.Count > 0 ? string.Join(" / ", cs) : tz;
                    var now = LocalTimeIn(tz);
                    bool isOpen = list.Any(OpenNow);
                    return U.Tile(
                        $"{lbl}{(list.Count > 1 ? $" · {list.Count} sites" : "")} · {(isOpen ? "open" : "closed")}",
                        now.ToString("HH:mm"),
                        activeCountry != "" && activeCountry == firstC ? "accent" : isOpen ? "ok" : "",
                        now.ToString("ddd d MMM"),
                        () => { _country = firstC; Redraw(); });
                }).ToList();
                p.Tiles(clockTiles, 150);
            });
        });

        var chips = new List<(string id, string label)> { ("", $"All ({allSites.Count})") };
        chips.AddRange(countryCounts.Select(kv => (kv.Key, $"{kv.Key} ({kv.Value})")));
        u.Add(U.Chips(activeCountry, c => { _country = c; Redraw(); }, chips));

        u.Grid(340, shown.Select(s => u.Card(c =>
        {
            var key = s.Txt("key");
            var kd = KindOf(s.Txt("kind"));
            var w = s["weather"];
            var cur = w?["current"];
            var dl = w?["daily"];
            int code = cur?["weather_code"] != null ? cur.Num("weather_code") : -1;
            var (wic, wtxt) = Wx(code);
            bool isOpen = OpenNow(s);
            double lat = s.Dbl("lat"), lon = s.Dbl("lon");
            int nearby = tabs.Count(t => t.Dbl("lat") != 0 && t.Dbl("lon") != 0 && Km(lat, lon, t.Dbl("lat"), t.Dbl("lon")) < 60);
            var localNow = LocalTimeIn(s.Txt("tz", "UTC"));
            bool hot = cur?["temperature_2m"] != null && cur.Dbl("temperature_2m") >= 38;
            bool storm = code is 95 or 96 or 99 or 82;

            var sHead = K.H(10);
            sHead.AddChild(U.IconTile(kd.icon, Tokens.Hex(kd.c1), Tokens.Hex(kd.c2), 38, 10, 18));
            var sTitle = K.V(1);
            sTitle.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            sTitle.AddChild(U.T(s.Txt("name"), 15, 650).Ellipsis());
            sTitle.AddChild(U.M(Fmt.Join(s.Txt("country"), kd.label), 12).Ellipsis());
            sHead.AddChild(sTitle);
            sHead.AddChild(U.Badge(isOpen ? "Open" : "Closed", isOpen ? "ok" : "").Center());
            c.Add(sHead);

            if (s.Txt("company") != "" || s.Txt("business") != "" || s.Txt("products") != "" || s.IsOn("approx"))
            {
                if (s.Txt("company") != "") c.Text(s.Txt("company"), 13, 600);
                if (s.Txt("business") != "") c.Text(s.Txt("business"), 12.5f);
                if (s.Txt("products") != "") c.Faint($"Products: {s.Txt("products")}");
                if (s.IsOn("approx")) c.Add(U.Badge("Approx. location"));
            }

            var tempStr = cur?["temperature_2m"] != null ? $"{Math.Round(cur.Dbl("temperature_2m"))}°" : "—";
            var feelsStr = cur?["apparent_temperature"] != null ? $"{Math.Round(cur.Dbl("apparent_temperature"))}°" : "—";
            c.Text($"{wic} {tempStr} · {wtxt} · feels {feelsStr}", 14, 600);
            var uvs = dl.List("uv_index_max");
            c.Kv(
                ("Humidity", cur?["relative_humidity_2m"] != null ? $"{cur.Num("relative_humidity_2m")}%" : "—"),
                ("Wind km/h", cur?["wind_speed_10m"] != null ? $"{Math.Round(cur.Dbl("wind_speed_10m"))}" : "—"),
                ("Rain now", $"{cur.Dbl("precipitation")} mm"),
                ("UV today", uvs.Count > 0 && uvs[0] != null ? uvs[0]!.ToString() : "—"));

            if (hot || storm)
                c.Row(
                    hot ? U.Badge("Heat — check staff breaks & cooling", "warn") : null,
                    storm ? U.Badge("Storm — power and network may drop", "crit") : null);

            var fcTime = dl.List("time");
            var fcCode = dl.List("weather_code");
            var fcMax = dl.List("temperature_2m_max");
            var fcMin = dl.List("temperature_2m_min");
            var fcProb = dl.List("precipitation_probability_max");
            if (fcTime.Count > 0)
            {
                var fcRows = new List<Control>();
                for (int i = 0; i < Math.Min(4, fcTime.Count); i++)
                {
                    var dtStr = fcTime[i]?.ToString() ?? "";
                    var lbl = i == 0 ? "Today" : Fmt.D(dtStr) is DateTime dt ? Days[(int)dt.DayOfWeek] : dtStr;
                    var fcIc = Wx(i < fcCode.Count && int.TryParse(fcCode[i]?.ToString(), out var cv) ? cv : -1).icon;
                    var mx = i < fcMax.Count && double.TryParse(fcMax[i]?.ToString(), System.Globalization.CultureInfo.InvariantCulture, out var mxv) ? $"{Math.Round(mxv)}°" : "—";
                    var mn = i < fcMin.Count && double.TryParse(fcMin[i]?.ToString(), System.Globalization.CultureInfo.InvariantCulture, out var mnv) ? $"{Math.Round(mnv)}°" : "—";
                    var pr = i < fcProb.Count ? fcProb[i]?.ToString() ?? "0" : "0";
                    fcRows.Add(U.Tile(lbl, $"{fcIc} {mx}", "", $"{mn} · {pr}%"));
                }
                c.Tiles(fcRows, 84);
            }

            var sunR = dl.List("sunrise");
            var sunS = dl.List("sunset");
            var rise = sunR.Count > 0 && sunR[0]?.ToString() is { Length: >= 16 } sr ? sr[11..] : "—";
            var set = sunS.Count > 0 && sunS[0]?.ToString() is { Length: >= 16 } ss ? ss[11..] : "—";
            var tzPart = s.Txt("tz").Split('/');
            var tzLabel = tzPart.Length > 1 ? tzPart[1].Replace('_', ' ') : s.Txt("tz");
            c.Kv(
                ("Local time", $"{localNow:HH:mm} ({tzLabel})"),
                ("Hours", $"{s.Txt("days")} · {s.Txt("hours")}"),
                ("Sunrise / sunset", $"{rise} / {set}"),
                ("Tablets nearby", tabs.Count > 0 ? nearby.ToString() : "—"));

            if (s.Txt("note") is { Length: > 0 } nt) c.Faint(nt);

            var prof = s["profile"];
            bool profOpen = _openProf.Contains(key);
            if (prof != null && profOpen)
            {
                if (prof.Txt("image") is { Length: > 0 } img) c.Add(U.Photo(img, 280, 140, true, true));
                if (prof.Txt("summary") is { Length: > 0 } sum) c.Text(sum, 13);
                var facts = new List<(string, string)>
                {
                    ("Company", prof.Txt("company")),
                    ("Sector", prof.Txt("sector")),
                    ("Country / city", prof.Txt("country")),
                };
                if (prof["facts"] is JsonObject fo)
                    foreach (var kv in fo) facts.Add((kv.Key, kv.Value?.ToString() ?? ""));
                c.Kv(facts.ToArray());
                foreach (var det in prof.List("details"))
                    if (det != null) c.Text(det.ToString(), 12.5f);
                var srcUrl = prof.Txt("url");
                if (srcUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                    c.Add(U.Small($"Source: {srcUrl.Replace("https://", "").Split('/')[0]}", () => Native.Launch.External(srcUrl), "lucide:external-link"));
            }

            c.Row(
                U.Small("On the map", () => { _sel = key; OpenWeb("/sites"); }, "lucide:map-pin"),
                prof != null ? U.Small(profOpen ? "Hide details" : "Description", () => { if (!profOpen) _openProf.Add(key); else _openProf.Remove(key); Redraw(); }, "lucide:info", profOpen ? "primary" : "") : null,
                nearby > 0 ? U.Small($"{nearby} tablets", () => Go?.Invoke("/consoles/mdm?os=map"), "lucide:smartphone") : null,
                U.Small("Report an issue", () => Go?.Invoke("/tickets?new=ticket"), "lucide:help-circle"));
        }, null, _sel == s.Txt("key") ? "accent" : "")));

        var companies = d.Rows("companies");
        if (companies.Count > 0)
        {
            var cql = _coQ.Trim().ToLowerInvariant();
            var filtered = companies.Where(co => cql == "" || $"{co.Txt("name")} {co.Txt("sector")} {co.Txt("country")}".ToLowerInvariant().Contains(cql)).ToList();
            u.Panel($"Group companies ({companies.Count})", "", p =>
            {
                var coSearch = p.Search("coq", "Search companies", _coQ, s => { _coQ = s; Redraw(); }, 180);
                coSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                var coMode = Parts.Seg(new (string id, string label, string? icon)[]
                {
                    ("cards", "Cards", "lucide:layout-grid"),
                    ("list", "List", "lucide:list"),
                }, U.Mode("companies"), m => { Nexus.Shell.Data.Local.Set("view-companies", m); Redraw(); });
                p.Bar(coSearch, coMode);
                if (U.Mode("companies") == "cards")
                {
                    p.Grid(260, filtered.Select(co => p.Card(cc =>
                    {
                        if (co.Txt("image") is { Length: > 0 } ci) cc.Add(U.Photo(ci, 220, 110, true, true));
                        cc.Text(co.Txt("name"), 14, 650);
                        cc.Faint(Fmt.Join(co.Txt("sector"), co.Txt("country")));
                        if (co.Txt("summary") is { Length: > 0 } cs) cc.Text(cs, 12.5f);
                    })));
                }
                else
                {
                    p.Items(filtered, (i, co) => i.Item(co.Txt("name"), Fmt.Join(co.Txt("sector"), co.Txt("country"))));
                }
            });
        }
    }

    void OpenEditor(List<JsonNode> initial)
    {
        var edit = initial.Select(s => s.DeepClone() as JsonObject ?? new JsonObject()).ToList();
        bool saving = false;
        Action redraw = () => { };

        async Task Save()
        {
            if (saving) return;
            saving = true;
            var arr = new JsonArray();
            foreach (var s in edit) arr.Add(s.DeepClone());
            var ok = await Do("/api/live/sites", new JsonObject { ["sites"] = arr }, "Sites saved", "PUT");
            saving = false;
            if (ok) CloseDrawer();
        }

        redraw = Drawer("Sites & plants", "Edit locations, hours and descriptions", u =>
        {
            for (int i = 0; i < edit.Count; i++)
            {
                int idx = i;
                var s = edit[idx];
                u.Add(u.Card(c =>
                {
                    c.Bar(U.T(s.Txt("name", "New site"), 14, 650),
                        U.Small("Remove", () => Ask("Remove site", $"Remove {s.Txt("name", "this site")} from the list?", "Remove", () =>
                        {
                            edit.RemoveAt(idx);
                            redraw();
                            return Task.CompletedTask;
                        }), "lucide:trash-2", "danger"));
                    c.Fields(s,
                        F.Row(
                            F.Text("name", "Name", s.Txt("name")),
                            F.Text("country", "Country", s.Txt("country")),
                            F.Select("kind", "Type", Kinds.Select(kv => (kv.Key, kv.Value.label)), s.Txt("kind", "plant"))),
                        F.Row(
                            F.Text("lat", "Latitude", s.Txt("lat")),
                            F.Text("lon", "Longitude", s.Txt("lon")),
                            F.Text("tz", "Time zone", s.Txt("tz"))),
                        F.Row(
                            F.Text("hours", "Hours", s.Txt("hours")),
                            F.Text("days", "Days", s.Txt("days"))),
                        F.Row(
                            F.Text("company", "Company", s.Txt("company")),
                            F.Text("business", "Business", s.Txt("business")),
                            F.Text("products", "Products", s.Txt("products"))),
                        F.Area("note", "Note", s.Txt("note")),
                        F.Check("approx", "Approximate location", s.IsOn("approx")));
                }));
            }
            u.Row(U.Small("Add a site", () =>
            {
                edit.Add(new JsonObject
                {
                    ["key"] = $"site{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}",
                    ["name"] = "", ["company"] = "", ["country"] = "", ["kind"] = "plant",
                    ["business"] = "", ["products"] = "", ["note"] = "", ["approx"] = false,
                    ["lat"] = 0.0, ["lon"] = 0.0, ["tz"] = TimeZoneInfo.TryConvertWindowsIdToIanaId(TimeZoneInfo.Local.Id, out var iana) ? iana : TimeZoneInfo.Local.Id,
                    ["hours"] = "07:00-17:00", ["days"] = "Mon-Sat",
                });
                redraw();
            }, "lucide:plus"));
            u.Faint("Tip: right-click a place in Google Maps to copy its latitude and longitude.");
        }, 720,
            U.Btn("Cancel", CloseDrawer),
            U.Primary("Save", () => _ = Save(), "lucide:check"));
    }
}
