// API gateway overview (web: pages/Gateway.tsx): guarded services, rate limits, allow-lists and latest calls (superadmins only).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/gateway", Su = true)]
public partial class GatewayPage : Live
{
    static readonly Dictionary<string, string> Names = new()
    {
        ["wiki"] = "Wiki (BookStack)", ["sso"] = "Single sign-on (Authentik)", ["n8n"] = "Automation (n8n)",
        ["kasm"] = "Workspaces (Kasm)", ["hc"] = "Scheduled jobs (Healthchecks)", ["ollama"] = "AI models (Ollama)", ["tasks"] = "Tasks (Vikunja)"
    };
    readonly HashSet<string> _open = new();
    protected override string Title => "API gateway"; protected override string HeadIcon => "lucide:shield"; protected override double Every => 10;
    protected override Task Load() => Api.User.IsOn("superadmin") ? Get("d", "/api/gateway/overview") : Task.CompletedTask;

    static string Ago(double t)
    {
        if (t <= 0) return "never";
        var s = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - t;
        return s < 90 ? "just now" : s < 5400 ? $"{Math.Round(s / 60):0} min ago" : s < 172800 ? $"{Math.Round(s / 3600):0} h ago" : $"{Math.Round(s / 86400):0} days ago";
    }

    protected override void View(U u)
    {
        if (!Api.User.IsOn("superadmin"))
        {
            u.Header("API gateway", "", "lucide:shield");
            u.Empty("API gateway is not part of your access.");
            return;
        }
        var d = D["d"];
        var svcs = (d?["services"] as JsonObject ?? new()).Select(kv => (k: kv.Key, v: kv.Value)).ToList();
        var recent = d.Rows("recent");
        var consumers = (d?["consumers"] as JsonObject ?? new()).Select(kv => $"{kv.Key}: {kv.Value}").ToList();
        int tot = svcs.Sum(s => s.v.Num("calls_24h")), blocked = svcs.Sum(s => s.v.Num("blocked_24h")), errs = svcs.Sum(s => s.v.Num("errors_24h"));
        double max = Math.Max(1, svcs.Count == 0 ? 1 : svcs.Max(s => s.v.Dbl("calls_24h")));

        u.Header("API gateway", "The apps' API keys live only here. Every call is checked against an allow-list, rate-limited and recorded.", "lucide:shield");
        u.Kpis(
            ("Services guarded", $"{svcs.Count}", "", ""),
            ("Calls in 24 h", $"{tot}", "", ""),
            ("Refused in 24 h", $"{blocked}", "", blocked > 0 ? "crit" : "ok"),
            ("Errors in 24 h", $"{errs}", "", errs > 0 ? "crit" : "ok"));

        u.Panel("Services", "tap a row for its rules", p =>
        {
            if (svcs.Count == 0) { p.Faint("No services."); return; }
            var v = K.V(6); var pu = new U(v, this);
            foreach (var (k, val) in svcs)
            {
                var k1 = k; bool isOpen = _open.Contains(k1);
                int c24 = val.Num("calls_24h"), c1 = val.Num("calls_1h"), b24 = val.Num("blocked_24h"), e24 = val.Num("errors_24h");
                double pct = c24 > 0 ? Math.Max(4, c24 / max * 100) : 0;
                pu.Add(pu.Card(c =>
                {
                    c.Bar(U.T(Names.GetValueOrDefault(k1, k1), 14, 650), U.M($"{val.Txt("target")} · credentials: {val.Txt("secret")}", 12), U.Badge($"{c24}"));
                    c.Add(U.Meter(pct, b24 > 0 || e24 > 0 ? "warn" : "accent", 6));
                    if (isOpen)
                    {
                        c.Text($"{c1} in the last hour · {val.Num("avg_ms")} ms average · last call {Ago(val.Dbl("last"))} · limit {val.Num("rate_per_min")}/min per caller{(b24 > 0 ? $" · {b24} refused" : "")}{(e24 > 0 ? $" · {e24} errors" : "")}", 12.5f);
                        c.Faint("Allowed calls:");
                        var rules = val.List("rules").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                        if (rules.Count > 0) c.Mono(string.Join("\n", rules));
                    }
                }, () => { if (!isOpen) _open.Add(k1); else _open.Remove(k1); Redraw(); }));
            }
            p.Add(v);
        });

        u.Panel("Latest calls", string.Join(" · ", consumers), p =>
        {
            if (recent.Count == 0) { p.Faint("No calls yet."); return; }
            p.Table("gw-recent", recent, new[]
            {
                new Col("Time", r => DateTimeOffset.FromUnixTimeSeconds((long)r.Dbl("t")).LocalDateTime.ToString("HH:mm:ss"), W: 90, Muted: true),
                new Col("Caller", r => r.Txt("who"), Flex: 1, Weight: 600),
                new Col("Service", r => r.Txt("svc"), W: 90),
                new Col("Call", r => $"{r.Txt("m")} {r.Txt("p")}", Flex: 3),
                new Col("Result", r => { var o = r.Txt("o"); return U.Badge(o == "ok" ? r.Txt("s") : o, o == "ok" ? "ok" : o == "error" ? "warn" : "crit"); }, W: 90),
                new Col("Latency", r => r.Dbl("ms") > 0 ? $"{r.Num("ms")} ms" : "", W: 80, Right: true, Muted: true),
            });
        });
    }
}
