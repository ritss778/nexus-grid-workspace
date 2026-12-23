// Live estate overview (web: components/EstatePanel.tsx, components/WeeklyUpdates.tsx, SpeedTest in components/HomeWidgets.tsx).
// Embedded by Home as its "Estate" tab: no [Route] and no u.Header.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class EstatePanelView : Live
{
    protected override double Every => 60;

    static readonly string[] Groups = { "Hypervisor", "Firewall", "Storage", "Containers", "Virtual machines" };
    static (string key, string label)[] Sites => Site.Divisions.Where(d => d.key != "").ToArray();
    const string ProbeUp = "sum(probe_success)";
    const string AlertsExpr = "sum(grafana_alerting_alerts{state=\"alerting\"}) or vector(0)";
    static string Wan(string d) => $"rate(opnsense_interface_{d}_bytes_total{{interface=\"pppoe0\"}}[5m]) * 8 / 1e6";

    record KpiDef(string Label, string Expr, string Kind, string Good, string Link);
    record KpiVal(KpiDef Def, double? Val, double[] Pts);
    record PipeRow(string Site, double? Sql, double? Files, double? Cloud, double? Unsynced, double? Running);
    record StoreRow(string Label, double Pct, string Note);

    static readonly KpiDef[] KpiDefs =
    {
        new("Services up", ProbeUp, "n", "high", "/status"),
        new("Firing alerts", AlertsExpr, "n", "low", "/alerts"),
        new("AD users", "samba_ad_users{state=\"enabled\"}", "n", "", "/consoles/ad"),
        new("PCs online", "app_fleet_online", "n", "", "/devices"),
        new("Tablets online", "app_mdm_online", "n", "", "/devices"),
        new("VPN online", "app_vpn_online", "n", "", "/devices"),
        new("Guests running", "count(pve_up == 1)", "n", "high", "/infrastructure"),
        new("Internet down", Wan("receive"), "mb", "", "/speed"),
        new("NAS used", "max(app_nas_pool_used_pct)", "p1", "low", "/capacity"),
        new("Newest SQL backup", "min(app_erp_backup_age_seconds) / 3600", "h", "low", "/reliability"),
        new("In OneDrive", "sum(app_nas_cloudsync_remote_bytes) / 1e9", "gb", "", "/reliability"),
        new("SSO sign-ins 24 h", "app_sso_logins_24h", "n", "", ""),
    };

    double _score;
    List<(string label, double pct)> _parts = new();
    List<KpiVal> _kpis = new();
    List<string> _trafficCats = new();
    double[] _trafficDown = Array.Empty<double>();
    List<StoreRow> _storage = new();
    List<PipeRow> _pipeline = new();
    DateTime _updatedAt;
    bool _refreshing, _exited;
    string _openGroup = "";

    // Speed test state
    CancellationTokenSource? _spdCts;
    string _spdMode = "both", _spdRun = "";
    double? _spdDown, _spdUp, _spdPing, _spdJit;
    List<JsonObject> _spdHist = new();

    public override void Build()
    {
        LoadSpeedHist();
        TreeExiting += () => { _exited = true; _spdCts?.Cancel(); };
        base.Build();
    }

    void LoadSpeedHist()
    {
        try
        {
            if (JsonNode.Parse(Local.Get("nexus-speed", "[]")) is JsonArray arr)
                _spdHist = arr.OfType<JsonObject>().Take(12).ToList();
        }
        catch { _spdHist = new(); }
    }

    void SaveSpeedHist()
    {
        try
        {
            var a = new JsonArray();
            foreach (var r in _spdHist.Take(12)) a.Add(r.DeepClone());
            Local.Set("nexus-speed", a.ToJsonString());
        }
        catch { }
    }

    static string FmtVal(double? v, string kind)
    {
        if (v is not double x || !double.IsFinite(x)) return "—";
        return kind switch
        {
            "mb" => $"{x:0.0} Mb/s",
            "p1" => $"{x:0.0}%",
            "gb" => $"{Math.Round(x):N0} GB",
            "h" => x < 1 ? $"{Math.Max(1, Math.Round(x * 60)):0} min" : $"{x:0.0} h",
            _ => $"{Math.Round(x):N0}",
        };
    }

    static double Threshold(string kind) => kind switch
    {
        "mb" => 0.1, "p1" => 0.1, "h" => 0.05, "gb" => 0.5, _ => 1,
    };

    static string AgeTone(double? h, double ok, double warn) => h is not double x ? "" : x <= ok ? "ok" : x <= warn ? "warn" : "crit";

    static async Task<double?> PromOne(string expr)
    {
        var (d, err, _) = await Api.Call("GET", "/api/prom/query?query=" + Uri.EscapeDataString(expr));
        if (err != "" || d == null) return null;
        var res = d?["data"].Rows("result");
        if (res == null || res.Count == 0) return null;
        var val = res[0]["value"] as JsonArray;
        if (val == null || val.Count < 2) return null;
        return double.TryParse(val[1]?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var x) && double.IsFinite(x) ? x : null;
    }

    static async Task<List<(long ts, double v)>> PromRange(string expr, long span, long step)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var (d, err, _) = await Api.Call("GET", $"/api/prom/query_range?query={Uri.EscapeDataString(expr)}&start={now - span}&end={now}&step={step}");
        var outList = new List<(long, double)>();
        if (err != "" || d == null) return outList;
        var res = d?["data"].Rows("result");
        if (res == null || res.Count == 0) return outList;
        var vals = res[0]["values"] as JsonArray;
        if (vals == null) return outList;
        foreach (var item in vals)
        {
            if (item is not JsonArray pair || pair.Count < 2) continue;
            if (!long.TryParse(pair[0]?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var ts)) continue;
            if (double.TryParse(pair[1]?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var x) && double.IsFinite(x))
                outList.Add((ts, x));
        }
        return outList;
    }

    protected override async Task Load()
    {
        _refreshing = true;
        try
        {
            var healthTask = Get("health", "/api/live/estate", true);
            var weeklyTask = Get("wu", "/api/updates/weekly", true);
            var kpiTasks = KpiDefs.Select(async def =>
            {
                var vt = PromOne(def.Expr);
                var pt = PromRange(def.Expr, 86400, 1800);
                await Task.WhenAll(vt, pt);
                return new KpiVal(def, vt.Result, pt.Result.Select(p => p.v).ToArray());
            }).ToArray();

            var downTask = PromRange(Wan("receive"), 86400, 3600);
            var storeItems = new List<(string label, string pctExpr, string sizeExpr)>
            {
                ("NAS pool", "max(app_nas_pool_used_pct)", "sum(app_nas_pool_size_bytes) / 1e9"),
            };

            var storeTasks = storeItems.Select(async it =>
            {
                var pt = PromOne(it.pctExpr);
                var st = PromOne(it.sizeExpr);
                await Task.WhenAll(pt, st);
                if (pt.Result is not double pct) return null;
                var note = st.Result is double gb && gb > 0 ? $"{Math.Round(gb):N0} GB" : "";
                return new StoreRow(it.label, pct, note);
            }).ToArray();

            var pipeTasks = Sites.Select(async s =>
            {
                var sqlT = PromOne($"app_erp_backup_age_seconds{{site=\"{s.key}\"}} / 3600");
                var filesT = PromOne($"app_erp_backup_files{{site=\"{s.key}\"}}");
                var cloudT = PromOne($"min(app_nas_cloudsync_last_success_age_seconds{{site=\"{s.key}\"}}) / 3600");
                var unsT = PromOne($"sum(app_nas_cloudsync_unsynced_files{{site=\"{s.key}\"}})");
                var runT = PromOne($"sum(app_nas_cloudsync_running{{site=\"{s.key}\"}})");
                await Task.WhenAll(sqlT, filesT, cloudT, unsT, runT);
                return new PipeRow(s.label, sqlT.Result, filesT.Result, cloudT.Result, unsT.Result, runT.Result);
            }).ToArray();

            await Task.WhenAll(healthTask, weeklyTask, Task.WhenAll(kpiTasks), downTask, Task.WhenAll(storeTasks), Task.WhenAll(pipeTasks));

            var h = D["health"];
            _score = h.Dbl("score");
            _parts = h.Rows("parts").Select(p => (p.Txt("label"), p.Dbl("pct") / 100.0)).ToList();
            _kpis = kpiTasks.Select(t => t.Result).ToList();

            var downPts = downTask.Result;
            _trafficCats = downPts.Select(p => DateTimeOffset.FromUnixTimeSeconds(p.ts).ToLocalTime().ToString("HH:mm")).ToList();
            _trafficDown = downPts.Select(p => p.v).ToArray();

            _storage = storeTasks.Select(t => t.Result).Where(r => r != null).Select(r => r!).OrderByDescending(r => r.Pct).ToList();
            _pipeline = pipeTasks.Select(t => t.Result).ToList();
            _updatedAt = DateTime.Now;
        }
        finally
        {
            _refreshing = false;
        }
    }

    protected override void View(U u)
    {
        // Health panel
        var ringTone = _score >= 85 ? "ok" : _score >= 65 ? "warn" : "crit";
        var ringLabel = _score >= 85 ? "Healthy" : _score >= 65 ? "Needs a look" : "Attention";
        u.Panel("", "", p =>
        {
            var h = K.H(18);
            h.AddChild(U.Ring(_score, ringLabel, ringTone, 108));
            var right = K.V(8);
            right.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var top = K.H(10);
            var tt = K.Text("Estate health", 15, P.Text, 700);
            tt.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            top.AddChild(tt);
            var updated = _refreshing ? "Updating…" : _updatedAt == default ? "Refresh" : $"Updated {_updatedAt:HH:mm}";
            top.AddChild(U.Small(updated, () => { _ = Reload(); }, "lucide:refresh-cw"));
            right.AddChild(top);
            right.AddChild(U.Wrap("Weighted score from services up, monitoring targets, firing alerts, SQL backups and the OneDrive copy.", 12.5f, P.Muted));
            if (_parts.Count > 0)
            {
                var chips = new List<Control?>();
                foreach (var (lbl, frac) in _parts)
                {
                    var tone = frac >= 0.99 ? "ok" : frac >= 0.5 ? "warn" : "crit";
                    chips.Add(U.Badge($"{lbl} {Math.Round(frac * 100):0}%", tone));
                }
                right.AddChild(U.RowOf(chips.ToArray()));
            }
            h.AddChild(right);
            p.Add(h);
        });

        // KPI grid
        u.Grid(195, _kpis.Select(k =>
        {
            double delta = k.Val is double v && k.Pts.Length > 1 ? v - k.Pts[0] : 0;
            bool isSmall = Math.Abs(delta) < Threshold(k.Def.Kind);
            bool? better = k.Def.Good == "high" ? delta > 0 : k.Def.Good == "low" ? delta < 0 : null;
            string tone = isSmall || better == null ? "" : better.Value ? "ok" : "crit";
            string sparkTone = tone != "" ? tone : "accent";
            string link = k.Def.Link;
            Action? click = link != "" ? () => Go?.Invoke(link) : null;
            return u.Card(c =>
            {
                var lbl = K.Text(k.Def.Label.ToUpperInvariant(), 11, P.Muted, 700);
                lbl.LabelSettings.Font = Fonts.Tight(700, 1);
                c.Add(lbl);
                c.Add(U.T(FmtVal(k.Val, k.Def.Kind), 22, 700));
                string dTxt = isSmall ? "steady · 24 h" : $"{(delta > 0 ? "▲" : "▼")} {FmtVal(Math.Abs(delta), k.Def.Kind)} vs 24 h";
                c.Add(U.T(dTxt, 11.5f, 500, U.Tone(tone) ?? P.Muted));
                if (k.Pts.Length >= 2) c.Add(U.Spark(k.Pts, sparkTone, 110, 26));
            }, click, tone);
        }), 10);

        // Traffic & Storage row
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Internet download · 24 h", "Office WAN, Mb/s, hourly average", p =>
            {
                if (_trafficDown.Length > 0)
                    p.Chart(ChartKind.Area, _trafficCats, new[] { ("Down", _trafficDown) }, 190, v => $"{v:0.0}");
                else
                    p.Faint("No traffic data.");
            }),
            right => right.Panel("Storage capacity", "How full each pool is", p =>
            {
                if (_storage.Count > 0)
                    p.Bars(_storage.Select(s => (s.Label, s.Pct, s.Note != "" ? $"{s.Pct:0}% · {s.Note}" : $"{s.Pct:0}%")).ToList());
                else
                    p.Faint("No storage data.");
            }));

        // Backup pipeline & Speed test row
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Backup pipeline", "ERP SQL Server → NAS → OneDrive, per company", p =>
            {
                foreach (var r in _pipeline)
                {
                    p.Add(p.Card(c =>
                    {
                        c.Add(U.T(r.Site, 13.5f, 700));
                        c.Row(
                            U.Badge($"SQL: {(r.Sql == null ? "—" : FmtVal(r.Sql, "h") + " ago")}", AgeTone(r.Sql, 3, 8)),
                            U.Badge($"NAS files: {(r.Files == null ? "—" : $"{Math.Round(r.Files.Value):N0}")}"),
                            U.Badge($"OneDrive: {(r.Running is > 0 ? "copying now" : r.Cloud == null ? "—" : FmtVal(r.Cloud, "h") + " ago")}", r.Running is > 0 ? "info" : AgeTone(r.Cloud, 3, 12)),
                            U.Badge($"Waiting: {(r.Unsynced == null ? "—" : $"{Math.Round(r.Unsynced.Value):0} file{(Math.Round(r.Unsynced.Value) == 1 ? "" : "s")}")}", r.Unsynced is > 0 ? "warn" : "ok"));
                    }));
                }
            }, U.Small("Details", () => Go?.Invoke("/reliability"), "lucide:arrow-right")),
            right => right.Panel("Speed test", "From this device to the office server (Office) and to the internet (Internet).", p => DrawSpeedTest(p),
                U.Small("History", () => Go?.Invoke("/speed"), "lucide:arrow-right")));

        DrawWeeklyUpdates(u);
        DrawDiskMaint(u);
    }

    // ---------- Speed test ----------
    void DrawSpeedTest(U u)
    {
        bool busy = _spdRun != "" && _spdRun != "Done" && !_spdRun.StartsWith("Test failed");
        u.Bar(
            U.Seg(_spdMode, m => { if (!busy) { _spdMode = m; Redraw(); } }, ("lan", "Office"), ("wan", "Internet"), ("both", "Both")),
            U.Primary(busy ? _spdRun : _spdRun == "Done" ? "Done" : "Run test", () => { if (!busy) _ = RunSpeedTest(); }, busy ? "lucide:loader" : "lucide:gauge", !busy));

        double max = _spdMode == "lan" ? 1000 : 500;
        u.Grid(130, new Control[]
        {
            SpeedCard("Download", _spdDown, max),
            SpeedCard("Upload", _spdUp, max),
            u.Card(c =>
            {
                c.Faint("Ping");
                c.Add(U.T(_spdPing is double p ? $"{p:0.0} ms" : "—", 22, 700));
                c.Faint("Jitter " + (_spdJit is double j ? $"{j:0.0} ms" : "—"));
            }),
        }, 10);

        if (_spdHist.Count > 0)
        {
            var rows = _spdHist.Take(6).Cast<JsonNode>().ToList();
            u.Table("speed-hist", rows, new[]
            {
                new Col("When", r => DateTimeOffset.FromUnixTimeSeconds((long)r.Dbl("at")).ToLocalTime().ToString("HH:mm:ss"), W: 90),
                new Col("To", r => r.Txt("where"), W: 80),
                new Col("Down", r => $"{r.Dbl("down"):0.0} Mb/s", Right: true, Flex: 1),
                new Col("Up", r => $"{r.Dbl("up"):0.0} Mb/s", Right: true, Flex: 1),
                new Col("Ping", r => $"{r.Dbl("ping"):0.0} ms", Right: true, W: 85),
            });
        }
    }

    Control SpeedCard(string label, double? v, double max)
    {
        double f = v is double x && x > 0 ? Math.Min(100, Math.Log10(1 + x) / Math.Log10(1 + max) * 100) : 0;
        string txt = v is not double y ? "—" : y < 10 ? $"{y:0.00}" : $"{y:0}";
        var vBox = K.V(6);
        vBox.AddChild(K.Text(txt, 24, P.Text, 700));
        vBox.AddChild(K.Text($"Mbps · {label}", 11.5f, P.Muted));
        vBox.AddChild(U.Meter(f, "accent", 7));
        var card = K.Panel(K.Box(P.CardSoft, 12, P.Line, 1, 14, 12), vBox);
        card.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        return card;
    }

    async Task RunSpeedTest()
    {
        _spdCts?.Cancel();
        _spdCts = new CancellationTokenSource();
        var ct = _spdCts.Token;
        var added = new List<JsonObject>();
        var modes = _spdMode == "both" ? new[] { "lan", "wan" } : new[] { _spdMode };
        try
        {
            foreach (var k in modes)
            {
                if (_exited || ct.IsCancellationRequested) return;
                _spdDown = null; _spdUp = null;
                var row = await MeasureOne(k, ct);
                if (row == null || _exited || ct.IsCancellationRequested) return;
                added.Add(row);
            }
        }
        catch
        {
            if (!_exited) { _spdRun = "Test failed — try again"; Redraw(); }
            return;
        }
        if (_exited) return;
        _spdHist.InsertRange(0, added);
        if (_spdHist.Count > 12) _spdHist = _spdHist.Take(12).ToList();
        SaveSpeedHist();
        _spdRun = "Done";
        Redraw();
    }

    async Task<JsonObject?> MeasureOne(string k, CancellationToken ct)
    {
        bool lan = k == "lan";
        string name = lan ? "Office" : "Internet";
        // Office endpoints sit at the site root (/files/speed/...), not under /app/api.
        string pingUrl() => lan ? $"{Api.Base}/files/speed/ping?t={Random.Shared.NextDouble()}" : $"https://speed.cloudflare.com/__down?bytes=0&t={Random.Shared.NextDouble()}";
        string downUrl(long bytes) => lan ? $"{Api.Base}/files/speed/down?bytes={bytes}&t={Random.Shared.NextDouble()}" : $"https://speed.cloudflare.com/__down?bytes={bytes}&t={Random.Shared.NextDouble()}";
        string upUrl() => (lan ? $"{Api.Base}/files/speed/up" : "https://speed.cloudflare.com/__up") + $"?t={Random.Shared.NextDouble()}";
        long downSize = lan ? 100_000_000L : 25_000_000L;
        int upSize = lan ? 40_000_000 : 8_000_000;

        _spdRun = $"{name}: ping"; Redraw();
        var ps = new List<double>();
        for (int i = 0; i < 6; i++)
        {
            var sw = Stopwatch.StartNew();
            try { using var r = await Api.Http.GetAsync(pingUrl(), ct); } catch { }
            sw.Stop();
            ps.Add(sw.Elapsed.TotalMilliseconds);
            if (_exited || ct.IsCancellationRequested) return null;
        }
        ps.Sort();
        double ping = ps[ps.Count / 2];
        double jit = ps.Count > 1 ? Enumerable.Range(1, ps.Count - 1).Average(i => Math.Abs(ps[i] - ps[i - 1])) : 0;
        _spdPing = ping; _spdJit = jit; _spdRun = $"{name}: download"; Redraw();

        var dsw = Stopwatch.StartNew();
        long got = 0;
        using (var res = await Api.Http.GetAsync(downUrl(downSize), HttpCompletionOption.ResponseHeadersRead, ct))
        {
            res.EnsureSuccessStatusCode();
            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            var buf = new byte[65536];
            double lastUi = 0;
            while (true)
            {
                int n = await stream.ReadAsync(buf, ct);
                if (n <= 0) break;
                got += n;
                double s = dsw.Elapsed.TotalSeconds;
                if (s > 0.2 && s - lastUi > 0.15) { _spdDown = (got * 8.0) / s / 1e6; lastUi = s; Redraw(); }
                if (s > 12) break;
                if (_exited || ct.IsCancellationRequested) return null;
            }
        }
        double dn = dsw.Elapsed.TotalSeconds > 0 ? (got * 8.0) / dsw.Elapsed.TotalSeconds / 1e6 : 0;
        _spdDown = dn; _spdRun = $"{name}: upload"; Redraw();

        var payload = new byte[upSize];
        var usw = Stopwatch.StartNew();
        try
        {
            using var content = new ByteArrayContent(payload);
            content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("text/plain");
            using var ures = await Api.Http.PostAsync(upUrl(), content, ct);
        }
        catch { }
        usw.Stop();
        if (_exited || ct.IsCancellationRequested) return null;
        double upv = usw.Elapsed.TotalSeconds > 0 ? (upSize * 8.0) / usw.Elapsed.TotalSeconds / 1e6 : 0;
        _spdUp = upv; Redraw();

        return new JsonObject
        {
            ["at"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
            ["where"] = name,
            ["down"] = dn,
            ["up"] = upv,
            ["ping"] = ping,
            ["jitter"] = jit,
        };
    }

    // ---------- Weekly updates ----------
    static string WuWhen(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "never";
        return DateTimeOffset.TryParse(s, out var dt) ? dt.ToLocalTime().ToString("ddd, MMM d, HH:mm", CultureInfo.InvariantCulture) : s;
    }

    static string WuTone(JsonNode s)
    {
        if (s["ok"] is not JsonValue) return "";
        if (!s.IsOn("ok")) return "crit";
        return s.Num("pending") > 0 ? "warn" : "ok";
    }

    void DrawWeeklyUpdates(U u)
    {
        var d = D["wu"];
        if (d == null)
        {
            u.Panel("Weekly updates", "", p => p.Faint("No status yet — it appears after the first check."));
            return;
        }
        if (!d.IsOn("available"))
        {
            u.Panel("Weekly updates", "", p => p.Faint("No status yet — it appears after the first check."));
            return;
        }
        var systems = d.Rows("systems");
        var last = d.Txt("last_update_run");
        var ls = d["last_update_summary"];
        var sum = d["summary"];
        string headTone = last == "" ? "warn" : ls.Num("failed") > 0 ? "crit" : "ok";
        string headMsg = last == "" ? "No weekly update has run yet"
            : ls.Num("failed") > 0 ? $"Last run: {ls.Num("failed")} problem{(ls.Num("failed") == 1 ? "" : "s")}"
            : "Last run completed";
        string headRight = last != "" ? WuWhen(last) : "first run: next Saturday 03:00";

        u.Panel("Weekly updates", $"{d.Txt("schedule")} · checked {WuWhen(d.Txt("finished"))}", p =>
        {
            p.Note($"{headMsg} · {headRight}", headTone);
            p.Tiles(
                ("updates waiting", $"{sum.Num("pending")}", "", ""),
                ("up to date", $"{systems.Count(s => WuTone(s) == "ok")}", "ok", ""),
                ("need attention", $"{systems.Count(s => s["ok"] is JsonValue && !s.IsOn("ok"))}", systems.Any(s => s["ok"] is JsonValue && !s.IsOn("ok")) ? "crit" : "", ""),
                ("not automatic", $"{systems.Count(s => s["ok"] is not JsonValue)}", "", ""));

            foreach (var g in Groups)
            {
                var rows = systems.Where(s => s.Txt("group") == g).ToList();
                if (rows.Count == 0) continue;
                int waiting = rows.Sum(s => s.Num("pending"));
                int bad = rows.Count(s => s["ok"] is JsonValue && !s.IsOn("ok"));
                bool isOpen = _openGroup == g || (g != "Containers" && g != "Virtual machines");
                var gg = g;
                var info = $"{rows.Count} · {(waiting > 0 ? $"{waiting} waiting" : "nothing waiting")}{(bad > 0 ? $" · {bad} problem{(bad == 1 ? "" : "s")}" : "")}";
                p.Bar(U.Btn(g, () => { _openGroup = _openGroup == gg ? "" : gg; Redraw(); }, isOpen ? "lucide:chevron-down" : "lucide:chevron-right", "sm"), U.M(info, 12));
                if (isOpen)
                {
                    p.Items(rows, (i, s) =>
                    {
                        var tone = WuTone(s);
                        var name = s.Txt("name") + (s.Txt("version") is { Length: > 0 } ver ? $" · {ver}" : "");
                        var detail = (s.Num("pending") > 0 ? $"{s.Num("pending")} waiting · " : "") + s.Txt("detail");
                        i.Item(name, detail, U.Dot(tone), null, U.Badge(tone == "" ? "manual" : tone == "ok" ? "ok" : tone == "warn" ? "waiting" : "problem", tone));
                    });
                }
            }

            var hist = d.Rows("history");
            if (hist.Count > 0)
            {
                var runs = hist.AsEnumerable().Reverse().Select(h => $"{WuWhen(h.Txt("at"))} ({(h.Num("failed") > 0 ? $"{h.Num("failed")} problems" : "ok")})");
                p.Faint("Recent runs: " + string.Join(" · ", runs));
            }
        });
    }

    // ---------- NAS disk maintenance ----------
    void DrawDiskMaint(U u)
    {
        var d = D["wu"]?["disk_maint"];
        if (d == null || d is not JsonObject)
        {
            u.Panel("NAS disk maintenance", "", p => p.Faint("No status yet — it appears after the next daily check (07:30)."));
            return;
        }
        var pools = d.Rows("pools");
        var pool = pools.Count > 0 ? pools[0] : null;
        string dur = "—";
        if (pool != null && DateTimeOffset.TryParse(pool.Txt("start"), out var st) && DateTimeOffset.TryParse(pool.Txt("end"), out var en))
        {
            int mins = (int)Math.Round((en - st).TotalMinutes);
            dur = $"{mins / 60} h {mins % 60} m";
        }
        bool hasErr = d.Txt("error") != "";
        bool cronOff = !d.IsOn("cron_enabled");
        bool bad = hasErr || cronOff || (pool != null && (!pool.IsOn("healthy") || pool.Num("errors") > 0));
        string head = hasErr ? "NAS not reachable"
            : cronOff ? "Sunday disk job is switched off"
            : pool != null && pool.Num("errors") > 0 ? $"Last scrub found {pool.Num("errors")} error(s)"
            : pool != null && !pool.IsOn("healthy") ? "Pool is not healthy"
            : "Working — last check clean";
        var next = d["next"];
        string nextTxt = next != null && DateTimeOffset.TryParse(next.Txt("date"), out var nd)
            ? $" · next: {nd.ToLocalTime().ToString("ddd, MMM d", CultureInfo.InvariantCulture)} 06:00 · {next.Txt("what")}" : "";

        u.Panel("NAS disk maintenance", d.Txt("schedule"), p =>
        {
            p.Note(head + nextTxt, bad ? "crit" : "ok");
            if (pool != null)
            {
                var scan = pool.Txt("scan", "scan").ToLowerInvariant();
                p.Tiles(
                    (pool.Txt("name"), pool.Txt("status"), "", ""),
                    ($"last {scan} finished", pool.Txt("end") != "" ? WuWhen(pool.Txt("end")) : pool.Txt("state", "—"), "", ""),
                    ("took", dur, "", ""),
                    ("errors found", pool["errors"] is JsonValue ? $"{pool.Num("errors")}" : "—", pool.Num("errors") > 0 ? "crit" : "", ""));
            }
            var logs = d.Rows("log");
            if (logs.Count > 0)
            {
                p.Items(logs, (i, l) =>
                {
                    var line = l.Txt("line");
                    bool fail = Regex.IsMatch(line, "FAILED");
                    var clean = Regex.Replace(line, @"^.*?(STARTED|RESULT|FAILED)", "$1");
                    i.Item(clean, WuWhen(l.Txt("at")), U.Dot(fail ? "crit" : "ok"));
                });
            }
            var builtin = d.IsOn("builtin_task_enabled") ? "ON (it may run twice!)" : "off on purpose so the scrub doesn't run twice";
            p.Faint($"ZFS has no defrag; the scrub reads every block and repairs from the mirror. The built-in TrueNAS scrub task is {builtin}.");
        });
    }
}
