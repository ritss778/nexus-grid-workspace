// Maintenance windows (web: pages/Maintenance.tsx): schedule planned work so Down watch stays quiet and the map shows maintenance.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/maintenance", Area = "feature:estate")]
public partial class MaintenancePage : Live
{
    static readonly HashSet<string> TargetKinds = new() { "host", "ct", "vm", "svc", "net" };
    readonly JsonObject _f = new();
    protected override string Title => "Maintenance"; protected override string HeadIcon => "lucide:wrench"; protected override double Every => 30;
    protected override Task Load() => Get(("d", "/api/maintenance"), ("inf", "/api/infra"));

    static string FmtDt(double t) => t <= 0 ? "" : DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime.ToString("ddd d MMM, HH:mm");

    static (string label, string tone) Status(JsonNode w, double now) =>
        w.Dbl("end") <= now ? ("Finished", "") : w.Dbl("start") <= now ? ("Running now", "ok") : ("Planned", "info");

    static DateTime? ParseDateTime(string date, string time) =>
        DateTime.TryParse($"{date} {time}", out var dt) ? dt : null;

    protected override void View(U u)
    {
        var d = D["d"]; bool canEdit = d.IsOn("can_edit"); double now = d.Dbl("now");
        var windows = d.Rows("windows");
        var opts = D["inf"].Rows("nodes").Where(n => TargetKinds.Contains(n.Txt("kind"))).Select(n => (n.Txt("id"), n.Txt("label"))).ToList();

        u.Header("Maintenance windows", "Planned work. During a window the chosen systems are marked 'in maintenance' and Down watch stays quiet about them.", "lucide:wrench");

        if (canEdit)
        {
            var start0 = DateTime.Now.AddMinutes(30 - DateTime.Now.Minute % 30);
            var end0 = start0.AddHours(2);
            var fields = new[]
            {
                F.Text("title", "Title", "", "What is being done? e.g. Proxmox update").Req(),
                F.Row(F.Date("start_date", "From date", Fmt.Iso(start0)).Req(), F.Time("start_time", "From time", start0.ToString("HH:mm")).Req()),
                F.Row(F.Date("end_date", "Until date", Fmt.Iso(end0)).Req(), F.Time("end_time", "Until time", end0.ToString("HH:mm")).Req()),
                F.Text("note", "Note (optional)"),
                opts.Count > 0 ? F.Many("targets", "Affects (leave empty for the whole estate)", opts) : F.Info("No systems loaded yet — leave empty for the whole estate."),
            };
            u.Panel("Schedule maintenance", "", p =>
            {
                p.Fields(_f, fields);
                p.Row(U.Primary("Schedule", async () =>
                {
                    var err = U.Check(_f, fields);
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    if (_f.Txt("title").Trim().Length < 2) { Overlay.I.Toast("Title must be at least 2 characters.", true); return; }
                    var sDt = ParseDateTime(_f.Txt("start_date"), _f.Txt("start_time"));
                    var eDt = ParseDateTime(_f.Txt("end_date"), _f.Txt("end_time"));
                    if (sDt == null || eDt == null) { Overlay.I.Toast("Check the start and end dates/times.", true); return; }
                    var body = new JsonObject
                    {
                        ["title"] = _f.Txt("title").Trim(),
                        ["note"] = _f.Txt("note"),
                        ["start"] = new DateTimeOffset(sDt.Value).ToUnixTimeSeconds(),
                        ["end"] = new DateTimeOffset(eDt.Value).ToUnixTimeSeconds(),
                        ["targets"] = _f["targets"]?.DeepClone() ?? new JsonArray(),
                    };
                    if (await Do("/api/maintenance", body, "Scheduled")) { _f.Clear(); Redraw(); }
                }, "lucide:plus"));
            });
        }

        u.Panel("Windows", "this week and later", p => p.Items(windows, (i, w) =>
        {
            var (label, tone) = Status(w, now);
            int tc = w.List("targets").Count;
            var note = w.Txt("note");
            var sub = $"{FmtDt(w.Dbl("start"))} → {FmtDt(w.Dbl("end"))} · {(tc > 0 ? $"{tc} system(s)" : "whole estate")}{(note != "" ? " · " + note : "")}";
            var id = w.Txt("id"); var title = w.Txt("title");
            i.Item(title, sub, null, null, U.Badge(label, tone),
                canEdit ? U.Icon("lucide:x", $"Remove {title}", () => Ask("Remove maintenance window", "Remove this maintenance window?", "Remove", () => Do($"/api/maintenance/{id}", null, "Removed", "DELETE")), 30) : null);
        }, "No maintenance planned."));
    }
}
