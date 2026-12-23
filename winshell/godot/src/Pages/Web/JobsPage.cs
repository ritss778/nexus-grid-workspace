// Internal jobs (web: pages/Jobs.tsx): open positions inside the group, apply or refer, HR posts/closes and sees applicants.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/jobs")]
public partial class JobsPage : Live
{
    protected override string Title => "Internal jobs"; protected override string HeadIcon => "lucide:briefcase"; protected override double Every => 120;
    readonly HashSet<int> _open = new(), _apps = new();
    static (string id, string label)[] Divs => Site.Divisions;
    static readonly string[] Kinds = { "Full time", "Part time", "Contract", "Internship" };
    static string DivName(string d) => Divs.FirstOrDefault(x => x.id == d).label ?? d;
    protected override Task Load() => Get("d", "/api/jobs");

    protected override void View(U u)
    {
        var d = D["d"]; var items = d.Rows("items");
        u.Header("Internal jobs", "Open positions inside the group. Apply, or refer someone you know.", "lucide:briefcase",
            d.IsOn("can_post") ? U.Primary("Post a vacancy", PostVacancy, "lucide:plus") : null);

        if (items.Count == 0) { u.Empty("No open positions right now", "New vacancies appear here first, before they are advertised outside.", "lucide:briefcase"); return; }

        u.Grid(300, items.Select(v => u.Card(c =>
        {
            int id = v.Num("id"); bool isOpen = v.IsOn("open"), canManage = v.IsOn("can_manage");
            var body = v.Txt("body"); bool longBody = body.Length > 220, expanded = _open.Contains(id);
            c.Row(U.Badge(DivName(v.Txt("division"))), !isOpen ? U.Badge("Closed") : null);
            c.Text(v.Txt("title"), 15.5f, 650);
            c.Faint(Fmt.Join(v.Txt("site"), v.Txt("kind"), $"posted {Fmt.Day(v.Txt("at"))}"));
            if (body != "")
            {
                c.Text(longBody && !expanded ? body[..220] + "…" : body, 13);
                if (longBody) c.Row(U.Small(expanded ? "Less" : "More", () => { if (!expanded) _open.Add(id); else _open.Remove(id); Redraw(); }));
            }
            if (isOpen) c.Row(
                v.IsOn("applied") ? U.Badge("Applied ✓", "ok") : U.Small("Apply", () => ApplyForm(v, false), "", "primary"),
                U.Small("Refer someone", () => ApplyForm(v, true)),
                canManage ? U.Small("Close", () => Ask("Close vacancy", $"Close “{v.Txt("title")}”? Nobody can apply after this.", "Close", () => Do($"/api/jobs/{id}/close", new JsonObject(), "Closed."))) : null);
            if (canManage && v["applicants"] is JsonArray)
            {
                var apps = v.Rows("applicants"); bool showApps = _apps.Contains(id);
                c.Row(U.Small($"Applicants ({apps.Count})", () => { if (!showApps) _apps.Add(id); else _apps.Remove(id); Redraw(); }, showApps ? "lucide:chevron-down" : "lucide:chevron-right"));
                if (showApps)
                {
                    if (apps.Count == 0) c.Faint("Nobody yet.");
                    else foreach (var a in apps)
                    {
                        var isRef = a.Txt("refer") != "";
                        var title = isRef ? a.Txt("refer") : a.Txt("name");
                        var sub = Fmt.Join(isRef ? $"referred by {a.Txt("name")}" : "", Fmt.Full(a.Txt("at")), a.Txt("note"));
                        c.Item(title, sub);
                    }
                }
            }
        })));
    }

    void ApplyForm(JsonNode v, bool refer)
    {
        int id = v.Num("id"); var title = v.Txt("title");
        var fields = new List<FormField>();
        if (refer) fields.Add(F.Text("refer_name", "Their name").Req());
        fields.Add(F.Area("note", refer ? "Why they'd be good (optional)" : "A short note for HR (optional)"));
        Form.Open(refer ? $"Refer someone · {title}" : $"Apply · {title}", fields.ToArray(), refer ? "Send referral" : "Apply", f =>
        {
            if (refer && f.Txt("refer_name").Trim().Length < 2) return Task.FromResult("Please enter their name.");
            var body = refer ? new JsonObject { ["refer_name"] = f.Txt("refer_name").Trim(), ["note"] = f.Txt("note") } : new JsonObject { ["note"] = f.Txt("note") };
            return Send($"/api/jobs/{id}/apply", body, refer ? "Thanks for the referral." : "Applied. HR will be in touch.");
        }, 480);
    }

    void PostVacancy() => Form.Open("Post a vacancy", new[]
    {
        F.Text("title", "Job title").Req(),
        F.Row(F.Select("division", "Division", Divs, ""), F.Select("kind", "Type", Kinds.Select(k => (k, k)), "Full time")),
        F.Text("site", "Site", "", "e.g. North plant"),
        F.Area("body", "Description"),
    }, "Post", v =>
    {
        if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Title must be at least 3 characters.");
        return Send("/api/jobs", new JsonObject
        {
            ["title"] = v.Txt("title").Trim(),
            ["division"] = v.Txt("division"),
            ["site"] = v.Txt("site").Trim(),
            ["kind"] = v.Txt("kind"),
            ["body"] = v.Txt("body"),
        }, "Vacancy posted.");
    }, 520);
}
