// Alerts Center (web: pages/Enterprise.tsx): live operational alerts with severity filter and dismiss.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/alerts", Area = "feature:alerts")]
public partial class AlertsCenterPage : Live
{
    protected override string Title => "Alerts Center";
    protected override string HeadIcon => "lucide:bell";
    protected override double Every => 20;

    string _sev = "all";

    internal static JsonObject ReadNotifyState()
    {
        try
        {
            if (JsonNode.Parse(Local.Get("ga-notify", "{}")) is JsonObject o) return o;
        }
        catch { }
        return new JsonObject();
    }

    internal static void SaveNotifyState(JsonObject st) => Local.Set("ga-notify", st.ToJsonString());

    internal static (List<JsonNode> items, int crit, int warn, int info) VisibleAlerts(JsonNode? alerts)
    {
        var st = ReadNotifyState();
        var snooze = st["snooze"] as JsonObject;
        var dismiss = st["dismiss"] as JsonObject;
        var muteRule = st["muteRule"] as JsonObject;
        var muteCat = st["muteCat"] as JsonObject;
        long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        var items = new List<JsonNode>();
        int crit = 0, warn = 0, info = 0;
        foreach (var a in alerts.Rows("items"))
        {
            var key = a.Txt("key");
            var rule = a.Txt("rule");
            var cat = a.Txt("cat");
            if (snooze != null && snooze.Dbl(key) > nowMs) continue;
            if (dismiss != null && dismiss.Dbl(key) != 0) continue;
            if (rule != "" && muteRule?[rule] != null && muteRule.Txt(rule) != "") continue;
            if (cat != "" && muteCat.IsOn(cat)) continue;

            items.Add(a);
            var sev = a.Txt("sev");
            if (sev == "critical") crit++;
            else if (sev == "warning") warn++;
            else info++;
        }
        return (items, crit, warn, info);
    }

    void DismissOne(string key)
    {
        var st = ReadNotifyState();
        if (st["dismiss"] is not JsonObject d) st["dismiss"] = d = new JsonObject();
        d[key] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        SaveNotifyState(st);
        Redraw();
    }

    protected override Task Load() => Api.Can("feature:alerts") ? Get("d", "/api/live/alerts") : Task.CompletedTask;

    protected override void View(U u)
    {
        if (!Api.Can("feature:alerts"))
        {
            u.Header("Alerts Center", "", "lucide:bell");
            u.Empty("Alerts Center is not part of your access.", "", "lucide:lock");
            return;
        }

        u.Header("Alerts Center", "Live operational alerts across servers, backups, security, and network probes", "lucide:bell",
            U.Small("Maintenance", () => Go?.Invoke("/maintenance"), "lucide:wrench"),
            U.Small("Incidents", () => Go?.Invoke("/incidents"), "lucide:triangle-alert"),
            U.Btn("Phone Alerts", () => Go?.Invoke("/push"), "lucide:send", "sm primary"));

        var d = D.GetValueOrDefault("d");
        if (d == null)
        {
            u.Empty("No alerts data", "Could not load alerts.", "lucide:bell",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }

        var (visible, crit, warn, info) = VisibleAlerts(d);
        var rows = visible
            .Where(a => _sev == "all" || a.Txt("sev") == _sev)
            .OrderBy(a => a.Txt("sev") switch { "critical" => 0, "warning" => 1, "info" => 2, _ => 9 })
            .ToList();

        u.Kpis(
            ("Critical", $"{crit}", "Immediate action", crit > 0 ? "crit" : "ok"),
            ("Warnings", $"{warn}", "Attention advised", warn > 0 ? "warn" : "ok"),
            ("Informational", $"{info}", "Status notices", "")
        );

        u.Panel("Active Alert Feed", "", p =>
        {
            if (rows.Count == 0) { p.Note("All monitored systems are healthy — no active alerts.", "ok"); return; }
            var list = K.V(8); p.Add(list); var cards = p.In(list, false);      // each alert is its own small card, as on the web
            cards.Items(rows, (i, a) =>
            {
                var key = a.Txt("key");
                var sev = a.Txt("sev");
                var tone = sev == "critical" ? "crit" : sev == "warning" ? "warn" : "info";
                i.Item(a.Txt("title"), $"Category: {a.Txt("cat")}", U.Dot(tone, 9), null,
                    U.Badge(sev, tone),
                    U.Icon("lucide:x", "Dismiss alert", () => DismissOne(key), 28));
            });
        }, U.Seg(_sev, s => { _sev = s; Redraw(); }, ("all", "All"), ("critical", "Critical"), ("warning", "Warning"), ("info", "Info")));
    }
}
