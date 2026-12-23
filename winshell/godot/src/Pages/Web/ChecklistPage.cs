// IT checklist (web: pages/Checklist.tsx): recurring daily/weekly/monthly checks with done state, who and when.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/checklist", Area = "feature:estate")]
public partial class ChecklistPage : Live
{
    static readonly (string id, string label)[] Ev = { ("daily", "Every day"), ("weekly", "Every week"), ("monthly", "Every month") };
    readonly JsonObject _f = new();
    protected override string Title => "IT checklist"; protected override string HeadIcon => "lucide:gauge"; protected override double Every => 30;
    protected override Task Load() => Get("d", "/api/checklist");

    static string FmtWhen(double t) => t <= 0 ? "" : DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime.ToString("ddd HH:mm");

    protected override void View(U u)
    {
        var d = D["d"]; bool canEdit = d.IsOn("can_edit"); var tasks = d.Rows("tasks");
        int left = tasks.Count(t => !t.IsOn("done"));

        u.Header("IT checklist", left > 0 ? $"{left} check{(left == 1 ? "" : "s")} still to do this period." : "All checks done for this period.", "lucide:gauge");

        foreach (var (id, label) in Ev)
        {
            var list = tasks.Where(t => t.Txt("every") == id).ToList();
            if (list.Count == 0) continue;
            u.Panel(label, $"{list.Count(t => t.IsOn("done"))}/{list.Count} done", p => p.Items(list, (i, t) =>
            {
                var tid = t.Txt("id"); var title = t.Txt("title"); bool done = t.IsOn("done");
                var sub = done ? $"Done by {t.Txt("by")} · {FmtWhen(t.Dbl("at"))}" : t.Txt("note");
                i.Item(title, sub,
                    U.Switch(done, v => _ = Do($"/api/checklist/{tid}/done", new JsonObject { ["done"] = v })),
                    null,
                    canEdit ? U.Icon("lucide:x", $"Remove {title}", () => Ask("Remove check", $"Remove “{title}”?", "Remove", () => Do($"/api/checklist/{tid}", null, "Removed", "DELETE")), 30) : null);
            }));
        }

        if (canEdit)
        {
            var fields = new[]
            {
                F.Row(F.Text("title", "Title", "", "What should be checked?").Req(), F.Select("every", "How often", Ev, "weekly")),
                F.Text("note", "Hint (optional)"),
            };
            u.Panel("Add a check", "", p =>
            {
                p.Fields(_f, fields);
                p.Row(U.Primary("Add", async () =>
                {
                    var err = U.Check(_f, fields);
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    if (_f.Txt("title").Trim().Length < 2) { Overlay.I.Toast("Title must be at least 2 characters.", true); return; }
                    var body = new JsonObject
                    {
                        ["title"] = _f.Txt("title").Trim(),
                        ["every"] = _f.Txt("every", "weekly"),
                        ["note"] = _f.Txt("note"),
                    };
                    if (await Do("/api/checklist", body, "Added")) { _f.Clear(); Redraw(); }
                }, "lucide:plus"));
            });
        }
    }
}
