// Map view & route playback (web: consoles/MapView.tsx, Playback.tsx): Leaflet tiles open in the browser; lists, stats, stops, trips and CSV/GPX exports are native.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    // ---- MapView ----
    JsonNode? _mapSel, _mapTrack;
    int _mapHours = 24;
    bool _mapBusy;
    static readonly (string label, int h)[] MapRanges = { ("1 h", 1), ("6 h", 6), ("24 h", 24), ("3 d", 72), ("7 d", 168), ("31 d", 744) };

    void DrawMapView(U u, CView view, List<JsonNode> items)
    {
        var geo = view.Map!;
        var placed = items.Where(it => geo.Lat(it) is double la && geo.Lon(it) is double lo && la != 0 && !double.IsNaN(la) && !double.IsNaN(lo)).ToList();

        // Leaflet tile maps are opened in the browser
        u.Note($"Interactive map tiles open in the browser. {placed.Count} of {items.Count} have a position.", "info",
            U.Small("Open in the browser", () => OpenWeb($"/consoles/{_area}?v={view.Key}"), "lucide:external-link"));

        u.Cols(new[] { 1.3f, 1.7f }, left =>
        {
            left.Panel("Locations", $"{placed.Count} of {items.Count} with GPS", p =>
            {
                p.Scroller(480, s => s.Items(items, (i, it) =>
                {
                    var st = view.Status?.Invoke(it);
                    var has = placed.Contains(it);
                    var la = geo.Lat(it);
                    var lo = geo.Lon(it);
                    i.Item(view.Title(it), Fmt.Join(view.Subtitle?.Invoke(it) ?? "", has ? $"{la:0.0000}, {lo:0.0000}" : "no GPS"), null,
                        () => { _mapSel = it; _mapTrack = null; Redraw(); },
                        st != null ? U.Badge(st.Value.text, st.Value.tone) : null);
                }, "No locations."));
            });
        }, right =>
        {
            if (_mapSel == null) { right.Empty("Select a device", "Pick a device on the left to inspect its details or route history.", "lucide:map-pin"); return; }
            var sel = _mapSel;
            right.Panel(view.Title(sel), view.Subtitle?.Invoke(sel) ?? "", p =>
            {
                p.Row(
                    U.Small("Details", () => OpenDetail(_spec!, view, sel, items), "lucide:eye"),
                    view.TrackRoute != null ? U.Primary(_mapBusy ? "Loading…" : "Route & history", () => _ = LoadMapTrack(view, sel, _mapHours), "lucide:activity", !_mapBusy) : null);
                if (view.Fields != null) p.Kv(view.Fields.Select(f => (f.Label, FmtVal(f.Get(sel), f.Fmt))).ToArray());
            });

            if (_mapTrack != null)
            {
                var st = _mapTrack["stats"];
                var trips = _mapTrack.Rows("trips");
                var stops = _mapTrack.Rows("stops");
                right.Panel($"Route · last {MapRanges.FirstOrDefault(r => r.h == _mapHours).label}", "", p =>
                {
                    p.Add(U.Seg(_mapHours.ToString(), v => { if (int.TryParse(v, out var nh)) { _mapHours = nh; _ = LoadMapTrack(view, sel, nh); } }, MapRanges.Select(r => (r.h.ToString(), r.label)).ToArray()));
                    p.Kv(
                        ("Distance", $"{st.Dbl("distance_m") / 1000:0.0} km"),
                        ("Moving", $"{Math.Round(st.Dbl("moving_s") / 60)} min"),
                        ("Max speed", $"{st.Dbl("max_kmh")} km/h"),
                        ("Stops", stops.Count.ToString()));
                    if (trips.Count > 0)
                    {
                        p.H($"{trips.Count} trips");
                        foreach (var x in trips.Take(20))
                            p.Faint($"{FmtVal(x.Dbl("start"), "epoch")} → {FmtVal(x.Dbl("end"), "epoch")} · {x.Dbl("distance_m") / 1000:0.0} km · max {x.Dbl("max_kmh")} km/h");
                    }
                    if (stops.Count > 0)
                    {
                        p.H($"{stops.Count} stops");
                        foreach (var x in stops.Take(30))
                            p.Faint($"{FmtVal(x.Dbl("start"), "epoch")} · {Math.Round(x.Dbl("duration_s") / 60)} min{(x.Txt("address") != "" ? $" · {x.Txt("address")}" : "")}");
                    }
                    p.Row(U.Small("Clear route", () => { _mapTrack = null; Redraw(); }));
                });
            }
        });
    }

    async Task LoadMapTrack(CView view, JsonNode it, int hours)
    {
        if (view.TrackRoute == null) return;
        _mapBusy = true; Redraw();
        var (t, err) = await ConsoleCall("GET", view.TrackRoute(it, hours));
        _mapBusy = false;
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        _mapTrack = t;
        Redraw();
    }

    // ---- Playback ----
    bool _pbLoaded, _pbBusy;
    string _pbErr = "", _pbNum = "", _pbFrom = "", _pbTo = "";
    int _pbRange = 24, _pbIdx;
    List<JsonNode>? _pbDevs;
    JsonNode? _pbTrack;

    static readonly (string label, int h)[] PbRanges = { ("1 h", 1), ("6 h", 6), ("Today", -1), ("24 h", 24), ("3 days", 72), ("7 days", 168), ("31 days", 744) };
    static string PbDur(double s) => s >= 3600 ? $"{Math.Floor(s / 3600)} h {Math.Round((s % 3600) / 60)} min" : $"{Math.Round(s / 60)} min";
    static string XmlEsc(string v) => v.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;").Replace("'", "&#39;");

    async Task LoadPlaybackDevs()
    {
        _pbErr = "";
        var qDev = Q("device");
        var (r, err) = await ConsoleCall("GET", "locations");
        if (err != "") { _pbErr = err; _pbLoaded = true; Redraw(); return; }
        var rows = r.Rows("rows").Where(x => x.Txt("state") != "unlinked").OrderByDescending(x => x.Dbl("fix")).ToList();
        _pbDevs = rows;
        if (qDev != "") _pbNum = qDev;
        else if (_pbNum == "" && rows.Count > 0) _pbNum = (rows.FirstOrDefault(x => x.Dbl("lat") != 0 && x.Txt("state") != "nogps") ?? rows[0]).Txt("number");
        _pbLoaded = true;
        if (_pbNum != "") await LoadPlaybackTrack();
        else Redraw();
    }

    async Task LoadPlaybackTrack()
    {
        if (_pbNum == "") return;
        _pbBusy = true; _pbErr = ""; Redraw();
        var qs = $"number={Uri.EscapeDataString(_pbNum)}";
        if (_pbFrom != "" && _pbTo != "") qs += $"&from={Uri.EscapeDataString(_pbFrom)}&to={Uri.EscapeDataString(_pbTo)}";
        else if (_pbRange == -1)
        {
            var start = DateTime.Today.ToUniversalTime().ToString("o");
            var end = DateTime.UtcNow.ToString("o");
            qs += $"&from={Uri.EscapeDataString(start)}&to={Uri.EscapeDataString(end)}";
        }
        else qs += $"&hours={_pbRange}";

        var (t, err) = await ConsoleCall("GET", $"track?{qs}");
        _pbBusy = false;
        if (err != "") { _pbErr = err; _pbTrack = null; Redraw(); return; }
        _pbTrack = t;
        _pbIdx = 0;
        Redraw();
    }

    void DrawPlayback(U u)
    {
        if (!_pbLoaded) { _pbLoaded = true; _ = LoadPlaybackDevs(); u.Faint("Loading devices…"); return; }
        if (_pbErr != "" && _pbDevs == null) { u.Empty("Could not load devices", _pbErr, "lucide:triangle-alert", U.Small("Retry", () => _ = LoadPlaybackDevs())); return; }
        var devs = _pbDevs ?? new();
        var dev = devs.FirstOrDefault(d => d.Txt("number") == _pbNum);

        // Leaflet map playback opens in the browser
        u.Note("Interactive map replay opens in the browser. Stops, trips, timeline readout and CSV/GPX export are available here.", "info",
            U.Small("Open in the browser", () => OpenWeb($"/consoles/{_area}?v=history&device={Uri.EscapeDataString(_pbNum)}"), "lucide:external-link"));

        u.Row(
            U.Select(_pbNum, devs.Select(d =>
            {
                var stLbl = d.Txt("state") switch { "live" => "live", "today" => "today", "stale" => "old fix", "nogps" => "no GPS", _ => d.Txt("state") };
                return (d.Txt("number"), $"{(d.Txt("name") != "" ? d.Txt("name") : d.Txt("number"))} · {stLbl}");
            }), v => { _pbNum = v; _ = LoadPlaybackTrack(); }, 280),
            U.Seg(_pbRange.ToString(), v => { if (int.TryParse(v, out var nh)) { _pbFrom = ""; _pbTo = ""; _pbRange = nh; _ = LoadPlaybackTrack(); } }, PbRanges.Select(r => (r.h.ToString(), r.label)).ToArray()),
            U.Small("Custom range", () => Form.Open("Custom range", new[]
            {
                F.Info("At most 31 days. Use ISO format, e.g. 2026-12-20T08:00."),
                F.Text("from", "From", _pbFrom).Req(),
                F.Text("to", "To", _pbTo).Req(),
            }, "Show", v => { _pbFrom = v.Txt("from"); _pbTo = v.Txt("to"); _ = LoadPlaybackTrack(); return Task.FromResult(""); }, 460), "lucide:calendar"));

        if (_pbBusy) { u.Faint("Loading route…"); return; }
        if (_pbErr != "") { u.Note(_pbErr, "crit", U.Small("Retry", () => _ = LoadPlaybackTrack())); return; }
        if (_pbTrack == null) { u.Faint("Pick a device and range."); return; }

        var pts = _pbTrack.List("points");
        var stops = _pbTrack.Rows("stops");
        var trips = _pbTrack.Rows("trips");
        var stats = _pbTrack["stats"];
        if (pts.Count == 0) { u.Empty($"No positions for {(dev.Txt("name") != "" ? dev.Txt("name") : _pbNum)}", "Try a longer range.", "lucide:map-pin"); return; }

        double PtT(int idx) => pts[Math.Clamp(idx, 0, pts.Count - 1)] is JsonArray a && a.Count > 2 ? a[2]?.GetValue<double>() ?? 0 : 0;
        double curT = PtT(_pbIdx);
        var curArr = pts[Math.Clamp(_pbIdx, 0, pts.Count - 1)] as JsonArray;
        var nearStop = stops.FirstOrDefault(s => curT >= s.Dbl("start") && curT <= (s["end"] != null ? s.Dbl("end") : s.Dbl("start") + s.Dbl("duration_s") * 1000));

        void JumpTo(double t)
        {
            int k = 0;
            while (k < pts.Count - 1 && PtT(k + 1) <= t) k++;
            _pbIdx = k; Redraw();
        }

        u.Panel(dev.Txt("name") != "" ? dev.Txt("name") : _pbNum, Fmt.Join(dev.Txt("number"), dev.Txt("model"), dev.Txt("address")), p =>
        {
            var idleS = stops.Sum(x => x.Dbl("duration_s"));
            var avg = stats?["avg_kmh"] != null ? stats.Dbl("avg_kmh") : (stats.Dbl("moving_s") > 0 ? Math.Round(stats.Dbl("distance_m") / 1000.0 / (stats.Dbl("moving_s") / 3600.0)) : 0);
            p.Kpis(
                ("Distance", $"{stats.Dbl("distance_m") / 1000:0.0} km", "", ""),
                ("Moving", PbDur(stats.Dbl("moving_s")), "", ""),
                ("Top speed", $"{stats.Dbl("max_kmh")} km/h", "", ""),
                ("Avg speed", $"{avg} km/h", "", ""),
                ("Idle", PbDur(idleS), "", ""),
                ("Stops / Trips / Fixes", $"{stops.Count} / {trips.Count} / {pts.Count}", "", ""));
            p.Row(
                U.Small("CSV", () => ExportTrackCsv(_pbTrack, dev.Txt("name") != "" ? dev.Txt("name") : _pbNum), "lucide:download"),
                U.Small("GPX", () => ExportTrackGpx(_pbTrack, dev.Txt("name") != "" ? dev.Txt("name") : _pbNum), "lucide:download"));
        });

        // Timeline step controls
        var stopTimes = stops.Select(s => s.Dbl("start")).OrderBy(x => x).ToList();
        u.Panel("Timeline", $"Point {_pbIdx + 1} of {pts.Count} · {FmtVal(curT, "epoch")}", p =>
        {
            var speed = curArr != null && curArr.Count > 3 && curArr[3] != null ? $"{curArr[3]} km/h" : "";
            var batt = curArr != null && curArr.Count > 4 && curArr[4] != null ? $"battery {curArr[4]}%" : "";
            p.Row(
                U.T(FmtVal(curT, "epoch"), 13.5f, 650),
                speed != "" ? U.Badge(speed, "info") : null,
                batt != "" ? U.Badge(batt) : null,
                nearStop != null ? U.Badge($"Stopped {PbDur(nearStop.Dbl("duration_s"))}", "warn") : null);
            p.Row(
                U.Small("Prev stop", () => { var t = stopTimes.LastOrDefault(s => s < curT - 1000); JumpTo(t > 0 ? t : PtT(0)); }, "lucide:skip-back"),
                U.Small("-5 min", () => JumpTo(Math.Max(PtT(0), curT - 300000)), "lucide:rewind"),
                U.Small("+5 min", () => JumpTo(Math.Min(PtT(pts.Count - 1), curT + 300000)), "lucide:fast-forward"),
                U.Small("Next stop", () => { var t = stopTimes.FirstOrDefault(s => s > curT + 1000); JumpTo(t > 0 ? t : PtT(pts.Count - 1)); }, "lucide:skip-forward"),
                U.Small("Start", () => JumpTo(PtT(0)), "lucide:square"));
        });

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Trips", $"{trips.Count}", p => p.Items(trips, (i, x) =>
                i.Item($"{FmtVal(x.Dbl("start"), "epoch")} → {FmtVal(x.Dbl("end"), "epoch")}",
                    $"{x.Dbl("distance_m") / 1000:0.0} km · avg {x.Txt("avg_kmh")} · max {x.Txt("max_kmh")} km/h",
                    null, () => JumpTo(x.Dbl("start"))), "No trips."));
        }, right =>
        {
            right.Panel("Stops", $"{stops.Count}", p =>
            {
                for (int k = 0; k < stops.Count; k++)
                {
                    var s = stops[k];
                    p.Item($"{k + 1}. {PbDur(s.Dbl("duration_s"))} · {FmtVal(s.Dbl("start"), "epoch")}",
                        s.Txt("address") != "" ? s.Txt("address") : $"{s.Dbl("lat"):0.00000}, {s.Dbl("lon"):0.00000}",
                        null, () => JumpTo(s.Dbl("start")),
                        nearStop == s ? U.Badge("Current", "warn") : null);
                }
                if (stops.Count == 0) p.Faint("No stops.");
            });
        });
    }

    static void ExportTrackCsv(JsonNode t, string name)
    {
        var pts = t.List("points");
        var rows = new List<List<object?>> { new() { "time", "lat", "lon", "speed_kmh", "battery" } };
        foreach (var p in pts)
        {
            if (p is not JsonArray a || a.Count < 3) continue;
            var dt = DateTimeOffset.FromUnixTimeMilliseconds((long)(a[2]?.GetValue<double>() ?? 0)).ToString("o");
            rows.Add(new() { dt, a[0]?.ToString(), a[1]?.ToString(), a.Count > 3 ? a[3]?.ToString() : "", a.Count > 4 ? a[4]?.ToString() : "" });
        }
        var date = pts.Count > 0 && pts[0] is JsonArray a0 && a0.Count > 2 ? DateTimeOffset.FromUnixTimeMilliseconds((long)(a0[2]?.GetValue<double>() ?? 0)).ToString("yyyy-MM-dd") : Fmt.Iso(DateTime.Today);
        SaveCsv($"{Regex.Replace(name, @"[^\w.-]+", "_")}-{date}.csv", rows);
    }

    static void ExportTrackGpx(JsonNode t, string name)
    {
        var pts = t.List("points");
        var stops = t.Rows("stops");
        var sb = new StringBuilder();
        sb.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sb.AppendLine("<gpx version=\"1.1\" creator=\"NEXUS-GRID dashboard\" xmlns=\"http://www.topografix.com/GPX/1/1\">");
        foreach (var s in stops)
        {
            var iso = DateTimeOffset.FromUnixTimeMilliseconds((long)s.Dbl("start")).ToString("o");
            var desc = s.Txt("address") != "" ? $"<desc>{XmlEsc(s.Txt("address"))}</desc>" : "";
            sb.AppendLine($"<wpt lat=\"{s.Dbl("lat").ToString(CultureInfo.InvariantCulture)}\" lon=\"{s.Dbl("lon").ToString(CultureInfo.InvariantCulture)}\"><time>{iso}</time><name>Stop {Math.Round(s.Dbl("duration_s") / 60)} min</name>{desc}</wpt>");
        }
        sb.AppendLine($"<trk><name>{XmlEsc(name)}</name><trkseg>");
        foreach (var p in pts)
        {
            if (p is not JsonArray a || a.Count < 3) continue;
            var iso = DateTimeOffset.FromUnixTimeMilliseconds((long)(a[2]?.GetValue<double>() ?? 0)).ToString("o");
            sb.AppendLine($"<trkpt lat=\"{a[0]}\" lon=\"{a[1]}\"><time>{iso}</time></trkpt>");
        }
        sb.AppendLine("</trkseg></trk></gpx>");
        var date = pts.Count > 0 && pts[0] is JsonArray a0 && a0.Count > 2 ? DateTimeOffset.FromUnixTimeMilliseconds((long)(a0[2]?.GetValue<double>() ?? 0)).ToString("yyyy-MM-dd") : Fmt.Iso(DateTime.Today);
        try
        {
            var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads");
            System.IO.Directory.CreateDirectory(dir);
            var file = System.IO.Path.Combine(dir, $"{Regex.Replace(name, @"[^\w.-]+", "_")}-{date}.gpx");
            System.IO.File.WriteAllText(file, sb.ToString(), new UTF8Encoding(false));
            Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(file)}", false, "Open", () => Godot.OS.ShellOpen(file));
        }
        catch { Overlay.I.Toast("The file could not be saved.", true); }
    }
}
