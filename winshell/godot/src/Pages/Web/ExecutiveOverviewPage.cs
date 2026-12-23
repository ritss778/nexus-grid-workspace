// Executive Overview (web: pages/Enterprise.tsx): SLA score, services, active risks, backup/DR posture and estate sites.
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

[Route("/executive", Area = "feature:estate")]
public partial class ExecutiveOverviewPage : Live
{
    protected override string Title => "Executive Overview";
    protected override string HeadIcon => "lucide:gauge";
    protected override double Every => 20;

    static readonly string BkupQuery = "/api/prom/query?query=" + Uri.EscapeDataString("time() - nexus_backup_last_success_timestamp_seconds");
    static readonly string RtestQuery = "/api/prom/query?query=" + Uri.EscapeDataString("time() - nexus_restore_test_last_success_timestamp_seconds");

    protected override Task Load()
    {
        var calls = new List<(string, string)>
        {
            ("infra", "/api/infra"),
            ("relia", "/api/reliability"),
            ("bkup", BkupQuery),
            ("rtest", RtestQuery),
        };
        if (Api.Can("feature:alerts")) calls.Add(("alerts", "/api/live/alerts"));
        return Get(calls.ToArray());
    }

    internal static double? PromScalar(JsonNode? res)
    {
        var arr = res?["data"]?["result"] as JsonArray;
        var val = (arr?[0]?["value"] as JsonArray)?[1]?.ToString();
        return val != null && double.TryParse(val, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && double.IsFinite(d) ? d : null;
    }

    internal static string FmtAge(double? sec)
    {
        if (sec == null || !double.IsFinite(sec.Value)) return "—";
        var h = sec.Value / 3600.0;
        return h < 1 ? $"{Math.Round(sec.Value / 60.0):0}m ago" : $"{h:0.0}h ago";
    }

    static string SafeInternal(string? link, string fallback)
    {
        if (string.IsNullOrWhiteSpace(link)) return fallback;
        var s = link.Trim();
        return s.StartsWith('/') && !s.StartsWith("//") ? s : fallback;
    }

    protected override void View(U u)
    {
        var d = D.GetValueOrDefault("infra");
        var relia = D.GetValueOrDefault("relia");
        var al = D.GetValueOrDefault("alerts");
        var bkupAge = PromScalar(D.GetValueOrDefault("bkup"));
        var rtestAge = PromScalar(D.GetValueOrDefault("rtest"));

        u.Header("Executive Overview", "Enterprise SLA, multi-site estate health, backup posture, and active operational risks", "lucide:gauge",
            U.Small("Compliance", () => Go?.Invoke("/compliance"), "lucide:shield-check"),
            U.Small("Estate Report", () => Go?.Invoke("/report"), "lucide:file-text"),
            U.Btn("3D stack", () => Go?.Invoke("/infra3d"), "lucide:network", "sm primary"));

        if (d == null && al == null)
        {
            u.Empty("No telemetry available", "Could not load infrastructure or alerts data.", "lucide:gauge",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }

        var (visibleItems, crit, warn, _) = AlertsCenterPage.VisibleAlerts(al);
        var nodes = d.Rows("nodes");
        var svcNodes = nodes.Where(n => n.Txt("kind") == "svc").ToList();
        int svcUp = svcNodes.Count(n => n.Txt("status") != "down");
        double? score = relia?["score"] != null ? relia.Dbl("score") : d?["score"] != null ? d.Dbl("score") : null;

        var topAlerts = visibleItems
            .OrderBy(a => a.Txt("sev") switch { "critical" => 0, "warning" => 1, "info" => 2, _ => 9 })
            .Take(8).ToList();

        var topRisks = relia.Rows("risks")
            .OrderBy(r => r.Txt("sev") switch { "crit" => 0, "warn" => 1, "info" => 2, _ => 9 })
            .Take(5).ToList();

        var sites = d.Rows("sites").Select(s => (
            key: s.Txt("key"),
            label: s.Txt("label"),
            up: s.Num("up"),
            total: s.Num("total")
        )).ToList();

        if (sites.Count == 0 && nodes.Count > 0)
        {
            var map = new Dictionary<string, (string key, string label, int up, int total)>();
            foreach (var n in nodes)
            {
                var k = n.Txt("site");
                if (k == "") k = n.Txt("group");
                if (k == "") k = n.Txt("kind", "core");
                (string key, string label, int up, int total) cur = map.TryGetValue(k, out var existing) ? existing : (k, k.ToUpperInvariant(), 0, 0);
                cur.total += 1;
                if ((n?["up"] == null || n.IsOn("up")) && n.Txt("status") != "down") cur.up += 1;
                map[k] = cur;
            }
            sites = map.Values.ToList();
        }

        // SLA ring tile + 3 metric tiles
        var scoreLabel = score == null ? "—" : score >= 85 ? "Healthy" : score >= 65 ? "Degraded" : "At Risk";
        var ringTile = u.Card(c =>
        {
            var h = K.H(12);
            h.AddChild(U.Ring(score ?? 0, "", "", 64));
            var v = K.V(2);
            v.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            v.AddChild(U.M("Estate SLA Score", 12));
            v.AddChild(U.T(scoreLabel, 18, 700));
            v.AddChild(U.M("Real-time infrastructure index", 11.5f));
            h.AddChild(v);
            c.Add(h);
        }, () => Go?.Invoke("/reliability"));

        u.Tiles(new Control[]
        {
            ringTile,
            TintedExecTile("Monitored Services", d != null ? $"{svcUp}" : "—", d != null ? $"/{svcNodes.Count}" : "", "Probed endpoints online", svcUp == svcNodes.Count ? "ok" : "warn", () => Go?.Invoke("/infrastructure")),
            TintedExecTile("Active Risks", $"{crit + warn}", "", $"{crit} critical · {warn} warnings", crit > 0 ? "crit" : warn > 0 ? "warn" : "ok", () => Go?.Invoke("/alerts")),
            TintedExecTile("Backup & DR Test", FmtAge(bkupAge), "", $"Restore verified {FmtAge(rtestAge)}", bkupAge != null && bkupAge < 93600 ? "ok" : "warn", () => Go?.Invoke("/compliance")),
        }, 200);

        u.Panel("Needs attention", "", p =>
        {
            if (topRisks.Count == 0) { p.EmptyBox("Nothing needs attention right now."); return; }
            p.Items(topRisks, (i, r) =>
            {
                var sev = r.Txt("sev");
                var sec = r.Txt("section");
                i.Item(r.Txt("title", "—"), r.Txt("detail", "—"),
                    Icons.Rect(sev == "crit" ? "lucide:circle-alert" : "lucide:info", 15, U.Tone(sev) ?? P.Info),
                    () => Go?.Invoke($"/reliability#{sec}"),
                    U.Badge(sev, sev));
            });
        }, U.Small("See all", () => Go?.Invoke("/reliability"), "lucide:chevron-right"));

        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Priority Risk Queue", "", p =>
            {
                if (topAlerts.Count == 0) { p.EmptyBox("No active critical or warning alerts.", "lucide:circle-check"); return; }
                p.Items(topAlerts, (i, a) =>
                {
                    var sev = a.Txt("sev");
                    var tone = sev == "critical" ? "crit" : sev == "warning" ? "warn" : "info";
                    var target = SafeInternal(a.Txt("link"), "/alerts");
                    i.Item(a.Txt("title"), a.Txt("cat"), null, () => Go?.Invoke(target), U.Badge(sev, tone));
                });
            }, U.Small("All alerts", () => Go?.Invoke("/alerts"), "lucide:chevron-right")),
            right => right.Panel("Estate Segments & Sites", "", p =>
            {
                if (sites.Count == 0) { p.EmptyBox("No site telemetry available."); return; }
                p.Grid(150, sites.Select(s =>
                {
                    bool ok = s.up == s.total;
                    return p.Card(c =>
                    {
                        c.Bar(U.T(s.label, 13, 650), U.Badge($"{s.up}/{s.total}", ok ? "ok" : "warn"));
                        c.Faint(ok ? "All nodes online" : "Attention needed");
                    }, null, ok ? "" : "warn");
                }), 10);
            }, U.Small("Sites", () => Go?.Invoke("/sites"), "lucide:chevron-right")));
    }

    static Control TintedExecTile(string label, string value, string suffix, string small, string tone, Action click)
    {
        var tc = U.Tone(tone);
        var v = K.V(3);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        var vr = K.H(2);
        vr.AddChild(K.Text(value, value.Length > 8 ? 18 : 26, tc ?? P.Text, 800).Ellipsis());
        if (suffix != "") vr.AddChild(K.Text(suffix, 15, P.Muted, 600));
        v.AddChild(vr);
        v.AddChild(K.Text(small, 11.5f, P.Muted).Ellipsis());
        var bg = tc is Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.4f) : P.Line;
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 16, 13),
            Hover = K.Box(bg.Lightened(0.04f), 12, tc ?? P.LineHi, 1, 16, 13),
            Click = click,
        };
        h.AddChild(v);
        return h;
    }
}
