// Estate report (web: pages/EstateReport.tsx): printable summary of health, servers, incidents, backups, storage, domain and planned work.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/report", Area = "feature:estate")]
public partial class EstateReportPage : Live
{
    protected override string Title => "Estate report"; protected override string HeadIcon => "lucide:bar-chart-3"; protected override double Every => 60;
    protected override Task Load() => Get(("inf", "/api/infra"), ("inc", "/api/automations/incidents"), ("rel", "/api/reliability"), ("mt", "/api/maintenance"));

    static string DurMin(double? m) => m == null ? "—" : m.Value < 90 ? $"{Math.Round(m.Value):0} min" : $"{m.Value / 60:0.0} h";
    static string FmtTs(double t) => t <= 0 ? "" : DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime.ToString("g");

    protected override void View(U u)
    {
        var inf = D["inf"]; var inc = D["inc"]; var rel = D["rel"]; var mt = D["mt"];
        var nodes = inf.Rows("nodes"); var pools = inf.Rows("pools");
        var srv = nodes.Where(n => n.Txt("kind") is "ct" or "vm").ToList();
        var svcs = nodes.Where(n => n.Txt("kind") == "svc").ToList();
        var down = nodes.Where(n => n.Txt("status") == "down" && n.Txt("kind") != "pool").ToList();

        var dom = inf?["domain"];
        var joined = dom.List("joined").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var pending = dom.List("pending").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var windows = dom.List("windows").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

        double now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var planned = mt.Rows("windows").Where(w => w.Dbl("end") > now).ToList();
        var today = DateTime.Now.ToString("dddd, d MMMM yyyy");
        double? avgMin = inc?["avg_min"] is JsonValue ? inc.Dbl("avg_min") : null;
        var worst = inc.List("worst").OfType<JsonArray>().Where(a => a.Count >= 2).Select(a => (name: a[0]?.ToString() ?? "", count: a[1]?.ToString() ?? "0")).ToList();

        var lines = new List<string>
        {
            $"NEXUS-GRID estate report — {today}",
            "",
            $"Servers: {srv.Count(n => n.Txt("status") == "up")} of {srv.Count} up. Services: {svcs.Count(n => n.Txt("status") == "up")} of {svcs.Count} up.",
            down.Count > 0 ? "Down now: " + string.Join(", ", down.Select(n => n.Txt("label"))) : "Nothing is down.",
        };
        if (inc != null) lines.Add($"Incidents (30 days): {inc.Num("month")}; average recovery {DurMin(avgMin)}.");
        if (rel != null) lines.Add($"Safety score {rel.Num("score")}/100; {rel?["backups"].Num("covered") ?? 0}/{rel?["backups"].Num("total") ?? 0} machines backed up.");
        lines.Add("Storage: " + string.Join(", ", pools.Select(p => $"{p.Txt("name")} {(p["pct"] is JsonValue ? $"{p.Dbl("pct"):0.#}" : "?")}%")));
        lines.Add($"Linux joined to the domain: {joined.Count} of {joined.Count + pending.Count}{(pending.Count > 0 ? $" (waiting: {string.Join(", ", pending)})" : "")}. Windows servers (not joined by policy): {string.Join(", ", windows)}.");
        lines.Add(planned.Count > 0 ? "Planned work: " + string.Join("; ", planned.Select(w => w.Txt("title"))) : "No maintenance planned.");
        var reportText = string.Join("\n", lines);

        u.Header("Estate report", today, "lucide:bar-chart-3",
            U.Btn("Copy as text", () => Copy(reportText, "Copied ✓"), "lucide:copy"),
            U.Primary("Print / PDF", () => OpenWeb("/report"), "lucide:printer"));

        u.Kpis(
            (down.Count > 0 ? "Down right now" : "Nothing down", down.Count > 0 ? $"{down.Count}" : "All up", "", down.Count > 0 ? "crit" : "ok"),
            ("Servers up", $"{srv.Count(n => n.Txt("status") == "up")}/{srv.Count}", "", ""),
            ("Safety score", rel != null && rel["score"] is JsonValue ? $"{rel.Num("score")}" : "—", "", ""),
            ("Incidents, 30 days", inc != null ? $"{inc.Num("month")}" : "—", "", ""),
            ("Average recovery", inc != null ? DurMin(avgMin) : "—", "", ""));

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Needs attention", "", p => p.Items(down, (i, n) =>
            {
                var desc = n.Txt("desc"); var ip = n.Txt("ip");
                i.Item(n.Txt("label"), Fmt.Join(desc, ip), U.Dot("crit", 9));
            }, "Nothing is down."));

            left.Panel("Domain", dom.Txt("name"), p =>
            {
                p.Text($"{joined.Count} Linux machines joined{(pending.Count > 0 ? $", {pending.Count} waiting: {string.Join(", ", pending)}" : "")}.", 13.5f);
                p.Faint($"Windows servers are not joined by policy: {string.Join(", ", windows)}.");
            });

            left.Panel("Planned work", "", p => p.Items(planned, (i, w) =>
                i.Item(w.Txt("title"), $"{FmtTs(w.Dbl("start"))} → {FmtTs(w.Dbl("end"))}", null),
                "No maintenance planned."));
        }, right =>
        {
            right.Panel("Storage", "", p =>
            {
                if (pools.Count == 0) { p.Faint("No storage pools."); return; }
                foreach (var pl in pools)
                {
                    double pct = pl.Dbl("pct");
                    p.Progress(pl.Txt("name"), pct, pl["pct"] is JsonValue ? $"{pct:0.#}%" : "?%", pct > 90 ? "crit" : pct > 75 ? "warn" : "ok");
                }
            });

            right.Panel("Backups", "", p =>
            {
                if (rel == null) { p.Faint("Not available."); return; }
                p.Text($"{rel?["backups"].Num("covered") ?? 0}/{rel?["backups"].Num("total") ?? 0} machines covered. Average uptime (30 days): {rel?["summary"].Txt("avg30", "—")}%.", 13.5f);
            });

            right.Panel("Most frequent problems", "30 days", p =>
            {
                if (worst.Count == 0) p.Faint("No repeat problems.");
                else p.Row(worst.Select(w => U.Badge($"{w.name} {w.count}×")).ToArray());
            });
        });
    }
}
