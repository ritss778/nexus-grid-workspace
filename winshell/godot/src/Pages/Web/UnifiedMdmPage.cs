// Unified MDM console (web: pages/UnifiedMdm.tsx): all devices across Windows, Linux, macOS, iOS, Android, live map & routes, Windows Shell.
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

[Route("/consoles/mdm")]
public partial class UnifiedMdmPage : Live
{
    protected override string Title => "Unified MDM";
    protected override string HeadIcon => "lucide:smartphone";
    protected override double Every => 60;

    static readonly Dictionary<string, (string label, string icon, string color)> OsMeta = new()
    {
        ["windows"] = ("Windows", "lucide:monitor", "#3b82f6"),
        ["linux"] = ("Linux", "lucide:terminal", "#f59e0b"),
        ["macos"] = ("macOS", "lucide:laptop", "#a855f7"),
        ["ios"] = ("iOS", "lucide:smartphone", "#64748b"),
        ["android"] = ("Android", "lucide:smartphone", "#22c55e"),
    };

    static readonly string[] OsOrder = { "windows", "linux", "macos", "ios", "android" };

    sealed class DevItem
    {
        public string Key = "", Name = "", Os = "windows", Src = "", User = "", Seen = "", State = "", Detail = "", Num = "";
        public bool Online;
        public double? Battery, Lat, Lon, Speed, Fix;
    }

    readonly WinShellView _winShell = new();
    string _tab = "overview", _androidSrc = "", _q = "", _mapSub = "live", _osF = "", _stF = "";
    JsonNode? _win, _hw;
    List<JsonNode> _winDevs = new(), _hwLoc = new(), _nexus = new(), _stale = new(), _fences = new();
    List<string> _locked = new();
    bool _staleLoaded;
    string _trackDev = "";
    int _trackHours = 24;
    JsonNode? _track;

    static string ConsoleLevel(string area) => Api.Me?["consoles"]?[area].Txt("level", "none") ?? "none";

    static string OsOf(string s)
    {
        var v = s.ToLowerInvariant();
        if (v.Contains("ipados") || v.Contains("ios") || v.Contains("iphone") || v.Contains("ipad")) return "ios";
        if (v.Contains("mac os") || v.Contains("macos") || v.Contains("darwin") || v.Contains("os x")) return "macos";
        if (v.Contains("android")) return "android";
        if (v.Contains("ubuntu") || v.Contains("debian") || v.Contains("linux") || v.Contains("centos") || v.Contains("fedora") || v.Contains("rhel") || v.Contains("red hat") || v.Contains("arch") || v.Contains("suse") || v.Contains("alpine") || v.Contains("mint")) return "linux";
        return "windows";
    }

    protected override async Task Load()
    {
        if (Q("os") != "") _tab = Q("os");
        if (Q("src") != "") _androidSrc = Q("src");
        if (_androidSrc == "") _androidSrc = ConsoleLevel("nexusmdm") != "none" ? "nexus" : "headwind";
        if (Q("m") != "") _mapSub = Q("m");
        if (Q("device") != "") _trackDev = Q("device");

        bool isAdmin = Api.User.IsOn("superadmin") || Api.User.Txt("role") == "admin";
        bool isIt = Api.User.IsOn("superadmin") || Api.User.Txt("role") is "admin" or "siteadmin";

        var locked = new List<string>();
        var unlocked = new Dictionary<string, bool>();

        async Task<JsonNode?> FetchConsole(string area, string url)
        {
            if (ConsoleLevel(area) == "none") return null;
            if (!unlocked.TryGetValue(area, out var ok))
            {
                var (st, stErr, _) = await Api.Call("GET", $"/api/console/{area}/state");
                ok = stErr == "" && st.IsOn("unlocked");
                unlocked[area] = ok;
            }
            if (!ok) { if (!locked.Contains(area)) locked.Add(area); return null; }
            var (d, err, _) = await Api.Call("GET", url);
            if (err != "") { if (!locked.Contains(area)) locked.Add(area); return null; }
            return d;
        }

        var tWin = FetchConsole("mdm", "/api/console/mdm/overview");
        var tWinDevs = FetchConsole("mdm", "/api/console/mdm/devices");
        var tHw = FetchConsole("android", "/api/console/android/overview");
        var tHwLoc = FetchConsole("android", "/api/console/android/locations");
        var tNexus = isIt ? Api.Call("GET", "/api/launcher/geo/locations") : Task.FromResult<(JsonNode?, string, int)>((null, "", 0));
        var tFences = isIt ? Api.Call("GET", "/api/launcher/geo/fences") : Task.FromResult<(JsonNode?, string, int)>((null, "", 0));
        var tStale = isAdmin ? Api.Call("GET", "/api/devices/stale") : Task.FromResult<(JsonNode?, string, int)>((null, "", 0));

        await Task.WhenAll(tWin, tWinDevs, tHw, tHwLoc, tNexus, tFences, tStale);

        _win = tWin.Result;
        _winDevs = tWinDevs.Result.Rows("devices");
        _hw = tHw.Result;
        _hwLoc = tHwLoc.Result.Rows("rows");
        _nexus = tNexus.Result.Item2 == "" ? tNexus.Result.Item1.Rows("rows") : new();
        _fences = tFences.Result.Item2 == "" ? (tFences.Result.Item1 as JsonArray)?.Where(x => x != null).Select(x => x!).ToList() ?? tFences.Result.Item1.Rows("fences") : new();
        if (isAdmin)
        {
            _stale = tStale.Result.Item2 == "" ? tStale.Result.Item1.Rows("items") : new();
            _staleLoaded = true;
        }
        _locked = locked;
    }

    List<DevItem> BuildDevices()
    {
        var outList = new List<DevItem>();
        foreach (var w in _winDevs)
        {
            var fleetOs = w["fleet"].Txt("os");
            var meshOs = w["mesh"].Txt("os");
            var users = w["mesh"].List("users");
            outList.Add(new DevItem
            {
                Key = "w:" + w.Txt("key"),
                Name = w.Txt("name"),
                Os = OsOf(fleetOs != "" ? fleetOs : meshOs),
                Src = w["fleet"] != null && w["mesh"] != null ? "Fleet + Mesh" : w["fleet"] != null ? "Fleet" : "MeshCentral",
                Online = w.IsOn("online"),
                User = users.Count > 0 ? users[0]?.ToString() ?? "" : "",
                Seen = w["fleet"].Txt("seen"),
                Detail = fleetOs != "" ? fleetOs : meshOs,
            });
        }
        foreach (var g in _nexus)
        {
            outList.Add(new DevItem
            {
                Key = "g:" + g.Txt("number"),
                Num = "g:" + g.Txt("number"),
                Name = g.Txt("name"),
                Os = "android",
                Src = "NEXUS-GRID-MDM",
                Online = g.IsOn("online"),
                Battery = g["battery"] != null ? g.Dbl("battery") : null,
                Lat = g["lat"] != null ? g.Dbl("lat") : null,
                Lon = g["lon"] != null ? g.Dbl("lon") : null,
                Speed = g["speed"] != null ? g.Dbl("speed") : null,
                Fix = g["fix"] != null ? g.Dbl("fix") : null,
                State = g.Txt("state"),
                Detail = g.Txt("model"),
            });
        }
        foreach (var h in _hwLoc)
        {
            if (h.Txt("state") == "unlinked" && h["lat"] == null) continue;
            outList.Add(new DevItem
            {
                Key = "t:" + h.Txt("number"),
                Num = "t:" + h.Txt("number"),
                Name = h.Txt("name") != "" ? h.Txt("name") : h.Txt("number"),
                Os = "android",
                Src = "Headwind + Traccar",
                Online = h.Txt("state") == "live",
                Battery = h["battery"] != null ? h.Dbl("battery") : null,
                Lat = h["lat"] != null ? h.Dbl("lat") : null,
                Lon = h["lon"] != null ? h.Dbl("lon") : null,
                Speed = h["speed"] != null ? h.Dbl("speed") : null,
                Fix = h["fix"] != null ? h.Dbl("fix") : null,
                State = h.Txt("state"),
                Detail = h.Txt("model"),
            });
        }
        return outList;
    }

    static string AgoVal(string seen, double? fix)
    {
        if (fix.HasValue && fix.Value > 0) return Fmt.Ago((fix.Value > 1e11 ? fix.Value / 1000.0 : fix.Value).ToString(System.Globalization.CultureInfo.InvariantCulture));
        return seen != "" ? Fmt.Ago(seen) : "—";
    }

    protected override void View(U u)
    {
        bool hasAny = ConsoleLevel("mdm") != "none" || ConsoleLevel("android") != "none" || ConsoleLevel("nexusmdm") != "none";
        bool hasAndroid = ConsoleLevel("android") != "none" || ConsoleLevel("nexusmdm") != "none";
        bool isAdmin = Api.User.IsOn("superadmin") || Api.User.Txt("role") == "admin";

        var devs = BuildDevices();
        var tabs = new List<(string id, string label, string? icon)>();
        if (hasAny) tabs.Add(("overview", "All devices", "lucide:layout-grid"));
        foreach (var k in OsOrder)
        {
            if (k == "android" ? !hasAndroid : ConsoleLevel("mdm") == "none") continue;
            var m = OsMeta[k];
            tabs.Add((k, $"{m.label} ({devs.Count(x => x.Os == k)})", m.icon));
        }
        if (hasAny) tabs.Add(("map", "Live map & routes", "lucide:map-pin"));
        if (ConsoleLevel("mdm") != "none") tabs.Add(("winshell", "Windows Shell", "lucide:layout-grid"));

        u.Header("Unified MDM",
            "Every managed device in one place: Windows, Linux, macOS, iOS and Android, with one live map and route history",
            "lucide:smartphone");

        if (tabs.Count > 0)
            u.Tabs(_tab, k => { _tab = k; Redraw(); }, tabs.ToArray());

        switch (_tab)
        {
            case "overview": ViewOverview(u, devs, isAdmin); break;
            case "windows": ViewWindowsConsole(u); break;
            case "linux":
            case "macos":
            case "ios": ViewOsList(u, _tab, devs); break;
            case "android": ViewAndroid(u); break;
            case "map": ViewMapTab(u, devs); break;
            case "winshell":
                if (ConsoleLevel("mdm") != "none") _winShell.Draw(u);
                break;
            default: ViewOverview(u, devs, isAdmin); break;
        }
    }

    void ViewOverview(U u, List<DevItem> devs, bool isAdmin)
    {
        int online = devs.Count(x => x.Online);
        int low = devs.Count(x => x.Battery.HasValue && x.Battery.Value < 20);
        int issues = (_win?["counts"].Num("issues") ?? 0) + (_hw?["counts"].Num("install_fail") ?? 0);
        var mdmOn = _win?["counts"]?["mdm_on"];
        var winTotal = _win?["counts"].Num("total") ?? 0;
        string compliant = mdmOn != null && winTotal > 0 ? $"{Math.Round(100.0 * (_win?["counts"].Dbl("mdm_on") ?? 0) / winTotal)}%" : "—";

        if (_locked.Count > 0)
        {
            var names = string.Join(", ", _locked.Select(a => a == "mdm" ? "Windows" : "Headwind"));
            u.Note($"Some sources are locked ({names}). Open their tab and unlock to include them.", "warn",
                U.Small("Refresh", () => _ = Reload(), "lucide:refresh-cw"));
        }

        var kpiItems = new (string label, string value, string tone, string hint)[]
        {
            ("Total devices", devs.Count.ToString(), "", ""),
            ("Online", online.ToString(), "ok", ""),
            ("Offline", (devs.Count - online).ToString(), devs.Count - online > 0 ? "warn" : "", ""),
            ("Alerts / issues", issues.ToString(), issues > 0 ? "warn" : "", ""),
            ("Low battery", low.ToString(), low > 0 ? "warn" : "", ""),
            ("Policy compliance", compliant, "", "Windows PCs with MDM on"),
        };
        var kGrid = new AutoGrid(170, 10);
        foreach (var (lbl, val, tone, hint) in kpiItems)
        {
            var tc = U.Tone(tone);
            var bg = tc is Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Glass;
            var bd = tc is Color b ? Tokens.With(b, 0.45f) : P.Line;
            var kv = K.V(3);
            kv.AddChild(K.Text(lbl.ToUpperInvariant(), 11, P.Muted, 700).Ellipsis());
            kv.AddChild(K.Text(val, 24, tc ?? P.Text, 800).Ellipsis());
            if (hint != "") kv.AddChild(K.Text(hint, 11.5f, P.Muted).Ellipsis());
            kGrid.AddChild(K.Panel(K.Box(bg, 12, bd, 1, 14, 12), kv));
        }
        u.Add(kGrid);

        if (isAdmin && _staleLoaded && _stale.Count > 0)
        {
            u.Note($"{_stale.Count} old entr{(_stale.Count == 1 ? "y" : "ies")} to review", "info",
                U.Small("Review", OpenStaleDrawer));
        }

        u.Grid(190, OsOrder.Select(os =>
        {
            var m = OsMeta[os];
            var l = devs.Where(x => x.Os == os).ToList();
            int on = l.Count(x => x.Online);
            return u.Card(c =>
            {
                c.Row(Icons.Rect(m.icon, 18, Tokens.Hex(m.color)), U.T(m.label, 14, 650));
                c.Text(l.Count.ToString(), 26, 700);
                c.Faint($"{on} online · {l.Count - on} offline");
            }, () => { _tab = os; Redraw(); });
        }));
    }

    void OpenStaleDrawer()
    {
        Drawer($"{_stale.Count} old entr{(_stale.Count == 1 ? "y" : "ies")} to review", "", u =>
        {
            u.Items(_stale, (i, it) =>
            {
                var nm = it.Txt("name", "—");
                var model = it.Txt("model", "—");
                var days = it["days"] != null ? $"{it.Num("days")}d ago" : "";
                var seen = it.Txt("seen");
                var seenText = seen != "" ? Fmt.Full(seen) + (days != "" ? $" ({days})" : "") : (days != "" ? days : "—");
                i.Item(nm, $"Model: {model} · Last seen: {seenText}\n{it.Txt("why", "—")}", null, null,
                    U.Small("Remove from Fleet…", () => OpenStaleRemoveForm(it)));
            }, "No stale entries.");
        }, 560);
    }

    void OpenStaleRemoveForm(JsonNode target)
    {
        var nm = target.Txt("name", "entry");
        var confirm = target.Txt("confirm");
        var fleetId = target.Num("fleet_id");
        var key = target.Txt("key");

        Form.Open($"Remove {nm} from Fleet", new[]
        {
            F.Info("This removes the record only. A PC that is still in use will add itself again."),
            F.Text("typed", $"Type {confirm} to confirm").Req(),
        }, "Remove from Fleet", async v =>
        {
            var typed = v.Txt("typed");
            if (typed != confirm) return $"Type {confirm} exactly to confirm.";
            var (_, err, st) = await Api.Call("POST", "/api/console/mdm/fleet/delete", new JsonObject { ["id"] = fleetId, ["confirm"] = typed });
            if (err != "") return st == 423 ? "Unlock Windows MDM first" : err;
            _stale.RemoveAll(x => x.Txt("key") == key);
            Overlay.I.Toast($"Removed {nm} from Fleet.");
            CloseDrawer();
            _ = Reload();
            return "";
        }, 480, "", true);
    }

    void ViewWindowsConsole(U u)
    {
        u.Panel("Windows MDM console", "Fleet + MeshCentral", p =>
        {
            p.Text("The full interactive Fleet + MeshCentral console is available in the browser with its unlock flow and remote terminal.", 13.5f);
            p.Add(U.Primary("Open in the browser", () => OpenWeb("/consoles/mdm?os=windows"), "lucide:external-link"));
        });
    }

    void ViewAndroid(U u)
    {
        var opts = new List<(string id, string label)>();
        if (ConsoleLevel("nexusmdm") != "none") opts.Add(("nexus", "NEXUS-GRID-MDM · phones & tablets"));
        if (ConsoleLevel("android") != "none") opts.Add(("headwind", "Headwind + Traccar · tablets & GPS"));
        if (opts.Count > 0)
            u.Row(U.Seg(_androidSrc, s => { _androidSrc = s; Redraw(); }, opts.ToArray()));

        if (_androidSrc == "nexus")
        {
            u.Panel("NEXUS-GRID-MDM", "Our own Android MDM", p =>
            {
                p.Row(
                    U.Primary("Devices", () => Go?.Invoke("/manage/launcher"), "lucide:smartphone"),
                    U.Small("World map & routes", () => Go?.Invoke("/manage/launcher-map"), "lucide:map-pin"),
                    U.Small("Enrol (QR)", () => Go?.Invoke("/manage/launcher-enrol"), "lucide:qr-code"),
                    U.Small("Open full console in browser", () => OpenWeb("/consoles/mdm?os=android&src=nexus"), "lucide:external-link"));
            });
        }
        else
        {
            u.Panel("Headwind + Traccar", "Tablets and GPS", p =>
            {
                p.Text("The full Headwind + Traccar console runs in the browser with its unlock flow.", 13.5f);
                p.Add(U.Primary("Open in the browser", () => OpenWeb("/consoles/mdm?os=android&src=headwind"), "lucide:external-link"));
            });
        }
    }

    void ViewOsList(U u, string os, List<DevItem> devs)
    {
        var m = OsMeta[os];
        var ql = _q.Trim().ToLowerInvariant();
        var list = devs.Where(x => x.Os == os && (ql == "" || $"{x.Name} {x.Detail} {x.User}".ToLowerInvariant().Contains(ql))).ToList();
        var uq = u.Search("umdm-q", $"Search {m.label} devices", _q, s => { _q = s; Redraw(); }, 220);
        uq.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var uMode = Parts.Seg(new (string, string, string?)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("list", "List", "lucide:list"),
        }, U.Mode("mdm-" + os), mode => { Local.Set("view-mdm-" + os, mode); Redraw(); });
        u.Bar(uq, uMode);

        if (list.Count == 0)
        {
            var sub = os == "ios"
                ? "iPhones and iPads need Apple MDM: an Apple Push (APNs) certificate, made free with a company Apple ID, then Apple MDM turned on in Fleet. Once that is done, enrolled devices appear here."
                : $"{m.label} computers are managed by the same Fleet agent as Windows. Build the {(os == "macos" ? ".pkg" : ".deb / .rpm")} installer in Windows → Enrol & agents and run it on the {m.label} machine; it shows up here within a few minutes. Remote shell and scripts then work from the same tools.";
            var ev = K.V(0);
            new U(ev, this).Empty($"No {m.label} devices enrolled yet.", sub, m.icon);
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        if (U.Mode("mdm-" + os) == "list")
        {
            var rows = list.Select(x => (JsonNode)new JsonObject
            {
                ["name"] = x.Name,
                ["detail"] = x.Detail,
                ["src"] = x.Src,
                ["online"] = x.Online,
                ["battery"] = x.Battery.HasValue ? $"{(int)x.Battery.Value}%" : "",
                ["seen"] = AgoVal(x.Seen, x.Fix),
            }).ToList();
            u.Table("umdm-" + os, rows, new[]
            {
                new Col("Device", r =>
                {
                    var h = K.H(8);
                    h.AddChild(U.Dot(r.IsOn("online") ? "ok" : ""));
                    h.AddChild(U.T(r.Txt("name"), 13, 600));
                    return h;
                }, Sort: r => r.Txt("name"), Flex: 2f),
                new Col("Detail", r => r.Txt("detail"), Flex: 1.8f, Muted: true),
                new Col("Source", r => U.Badge(r.Txt("src")), W: 140),
                new Col("Battery", r => r.Txt("battery"), W: 80, Right: true, Muted: true),
                new Col("Last seen", r => r.Txt("seen"), W: 110, Right: true, Muted: true),
            });
        }
        else
        {
            u.Grid(260, list.Select(x => u.Card(c =>
            {
                c.Bar(U.RowOf(Icons.Rect(OsMeta[x.Os].icon, 15, Tokens.Hex(OsMeta[x.Os].color)), U.T(x.Name, 13.5f, 650)), U.Dot(x.Online ? "ok" : ""));
                c.Faint(x.Detail != "" ? x.Detail : OsMeta[x.Os].label);
                c.Row(U.Badge(x.Src), x.Battery.HasValue ? U.M($"{(int)x.Battery.Value}%", 12) : null, U.M(AgoVal(x.Seen, x.Fix), 12));
            })));
        }
    }

    void ViewMapTab(U u, List<DevItem> devs)
    {
        u.Bar(
            U.Seg(_mapSub, s => { _mapSub = s; if (s == "history" && _trackDev != "") _ = LoadUnifiedTrack(); Redraw(); },
                ("live", "Live map"), ("history", "Location history & routes")),
            U.Primary("Open live map in browser", () => OpenWeb($"/consoles/mdm?os=map&m={_mapSub}"), "lucide:external-link"));

        if (_locked.Contains("android"))
            u.Note("Traccar devices are hidden until the Headwind console is unlocked (Android tab).", "warn");

        if (_mapSub == "live")
        {
            var osOpts = new List<(string id, string label)> { ("", "All") };
            osOpts.AddRange(OsOrder.Select(k => (k, OsMeta[k].label)));
            u.Row(
                U.Seg(_osF, s => { _osF = s; Redraw(); }, osOpts.ToArray()),
                U.Seg(_stF, s => { _stF = s; Redraw(); }, ("", "Any"), ("online", "Online"), ("moving", "Moving"), ("offline", "Offline")));

            var placed = devs.Where(x => x.Lat.HasValue && x.Lon.HasValue && x.Lat.Value != 0 &&
                (_osF == "" || x.Os == _osF) &&
                (_stF == "" || (_stF == "online" ? x.Online : _stF == "moving" ? (x.Speed ?? 0) > 3 : !x.Online))).ToList();
            var noGps = devs.Count(x => !x.Lat.HasValue || x.Lat.Value == 0);

            u.Panel("Map devices", $"{placed.Count} on the map · {noGps} without a location", p =>
            {
                p.Faint("Leaflet map tiles are shown in the browser. Click a device below for its route history.");
                p.Each(placed, (i, x) =>
                {
                    var info = Fmt.Join(OsMeta[x.Os].label, x.Src, x.Speed.HasValue ? $"{Math.Round(x.Speed.Value)} km/h" : "", x.Battery.HasValue ? $"{(int)x.Battery.Value}%" : "");
                    i.Item(x.Name, info, U.Dot(x.Online ? "ok" : ""), x.Num != "" ? () =>
                    {
                        _trackDev = x.Num;
                        _mapSub = "history";
                        _ = LoadUnifiedTrack();
                        Redraw();
                    } : null, U.Badge(x.Online ? "Online" : "Offline", x.Online ? "ok" : ""));
                }, "No located devices match this filter.");
            });
            if (_fences.Count > 0)
            {
                u.Panel("Geofences", $"{_fences.Count}", p =>
                {
                    p.Items(_fences, (i, f) => i.Item(f.Txt("name"), $"{f.Num("radius_m")} m radius"));
                });
            }
        }
        else
        {
            var trackDevs = devs.Where(x => x.Num != "").ToList();
            if (_trackDev == "" && trackDevs.Count > 0) _trackDev = trackDevs[0].Num;
            u.Panel("Location history & routes", "", p =>
            {
                if (trackDevs.Count == 0) { p.Empty("No GPS-capable devices available."); return; }
                p.Row(
                    U.Select(_trackDev, trackDevs.Select(d => (d.Num, $"{d.Name} · {(d.Src == "NEXUS-GRID-MDM" ? "NEXUS-GRID" : "Traccar")}")),
                        v => { _trackDev = v; _ = LoadUnifiedTrack(); Redraw(); }, 260),
                    U.Chips(_trackHours.ToString(), h => { _trackHours = int.Parse(h); _ = LoadUnifiedTrack(); Redraw(); },
                        new[] { ("1", "1 h"), ("6", "6 h"), ("24", "24 h"), ("72", "3 d"), ("168", "7 d"), ("744", "31 d") }));
                if (_track == null) { p.Faint("Select a device to load its route."); return; }
                var st = _track["stats"];
                p.Tiles(
                    ("Distance", $"{st.Dbl("distance_m") / 1000.0:0.0} km", "info", ""),
                    ("Moving", Fmt.Dur(st.Dbl("moving_s")), "", ""),
                    ("Top speed", $"{Math.Round(st.Dbl("max_kmh"))} km/h", "", ""),
                    ("Positions", st.Num("points").ToString(), "", ""));
                var trips = _track.Rows("trips");
                if (trips.Count > 0)
                {
                    p.H("Trips");
                    p.Items(trips, (i, t) => i.Item(
                        $"{Fmt.When(t.Dbl("start").ToString(System.Globalization.CultureInfo.InvariantCulture))} → {Fmt.Time(t.Dbl("end").ToString(System.Globalization.CultureInfo.InvariantCulture))}",
                        $"{t.Dbl("distance_m") / 1000.0:0.0} km · avg {Math.Round(t.Dbl("avg_kmh"))} km/h"));
                }
            });
        }
    }

    async Task LoadUnifiedTrack()
    {
        if (_trackDev == "" || _trackDev.Length < 3) return;
        bool isNexus = _trackDev.StartsWith("g:");
        var num = _trackDev[2..];
        var url = isNexus
            ? $"/api/launcher/geo/track?number={Uri.EscapeDataString(num)}&hours={_trackHours}"
            : $"/api/console/android/track?number={Uri.EscapeDataString(num)}&hours={_trackHours}";
        var (d, err, _) = await Api.Call("GET", url);
        if (err == "") _track = d;
        else Overlay.I.Toast(err, true);
        Redraw();
    }
}
