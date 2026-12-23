// Incidents timeline (web: pages/Incidents.tsx): outages recorded by Down watch with one-click follow-up task creation.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/incidents", Area = "feature:estate")]
public partial class IncidentsPage : Live
{
    readonly Dictionary<string, string> _made = new();
    protected override string Title => "Incidents"; protected override string HeadIcon => "lucide:triangle-alert"; protected override double Every => 30;
    protected override Task Load() => Get("d", "/api/automations/incidents");

    static string Dur(double s) => s < 90 ? $"{Math.Round(s):0} s" : s < 5400 ? $"{Math.Round(s / 60):0} min" : s < 172800 ? $"{s / 3600:0.0} h" : $"{Math.Round(s / 86400):0} days";
    static string When(double t) => t <= 0 ? "" : DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime.ToString("d MMM, HH:mm");

    async Task MakeTask(JsonNode x, string key)
    {
        if (_made.ContainsKey(key)) return;
        _made[key] = "Adding…"; Redraw();
        var start = x.Dbl("start"); var end = x["end"] is JsonValue ? x.Dbl("end") : 0; var ip = x.Txt("ip");
        var body = new JsonObject
        {
            ["title"] = $"Follow up: {x.Txt("name")} was down",
            ["desc"] = $"Down since {When(start)}{(end > 0 ? $", back {When(end)}" : " and still down")}.\nAddress: {(ip != "" ? ip : "—")}\nFrom the Incidents page."
        };
        var (_, err, _) = await Api.Call("POST", "/api/tasks/quick", body);
        _made[key] = err == "" ? "Task added ✓" : err; Redraw();
    }

    protected override void View(U u)
    {
        var d = D["d"]; var incidents = d.Rows("incidents");
        var worst = d.List("worst").OfType<JsonArray>().Where(a => a.Count >= 2).Select(a => (name: a[0]?.ToString() ?? "", count: a[1]?.ToString() ?? "0")).ToList();
        int open = d.Num("open"), month = d.Num("month");
        double? avgMin = d?["avg_min"] is JsonValue ? d.Dbl("avg_min") : null;
        double track = d.Dbl("tracking_since");
        double now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();

        u.Header("Incidents", "Everything that went down and came back — recorded automatically by Down watch.", "lucide:triangle-alert");
        u.Kpis(
            ("Down right now", $"{open}", "", open > 0 ? "crit" : "ok"),
            ("Incidents, last 30 days", $"{month}", "", ""),
            ("Average time to recover", avgMin == null ? "—" : avgMin.Value < 90 ? $"{avgMin.Value:0.#} min" : $"{avgMin.Value / 60:0.0} h", "", ""),
            (worst.Count > 0 ? worst[0].name : "No repeat offenders", worst.Count > 0 ? $"{worst[0].count}×" : "—", "", ""));

        if (worst.Count > 1)
            u.Panel("Most frequent", "last 30 days", p => p.Row(worst.Select(w => U.Badge($"{w.name} {w.count}×")).ToArray()));

        u.Panel("Timeline", track > 0 ? $"tracking since {When(track)}" : "", p =>
        {
            if (incidents.Count == 0) { p.Faint("No incidents recorded yet. Down watch checks every minute — make sure it is on under Automations."); return; }
            var v = K.V(6); var pu = new U(v, this);
            for (int i = 0; i < incidents.Count; i++)
            {
                var x = incidents[i]; var key = x.Txt("id") + i;
                double start = x.Dbl("start"); bool closed = x["end"] is JsonValue; double end = closed ? x.Dbl("end") : 0;
                var ip = x.Txt("ip"); var sub = $"{(ip != "" ? ip + " · " : "")}down {When(start)}{(closed ? $" → back {When(end)}" : " — still down")}";
                var lasted = closed ? $"lasted {Dur(end - start)}" : $"for {Dur(now - start)}";
                var btnLabel = _made.GetValueOrDefault(key, "Make a task");
                pu.Item(x.Txt("name"), sub, U.Dot(closed ? "ok" : "crit", 9), null, U.M(lasted, 12), U.Btn(btnLabel, () => _ = MakeTask(x, key), "", "sm", !_made.ContainsKey(key)));
            }
            p.Add(v);
        });
    }
}
