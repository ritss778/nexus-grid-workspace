// Training admin views and forms (web: pages/Training.tsx): courses, records, matrix, assign and waive.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class TrainingPage
{
    static List<string> ParseComma(string raw) =>
        raw.Split(',').Select(s => s.Trim()).Where(s => s != "").ToList();

    void ViewAdmin(U u)
    {
        u.Add(U.Seg(_adminView, v => { _adminView = v; _ = Reload(); },
            ("courses", "Courses"),
            ("records", "Records"),
            ("matrix", "Matrix")));

        if (_adminView == "courses") ViewCourses(u);
        else if (_adminView == "records") ViewRecords(u);
        else if (_adminView == "matrix") ViewMatrix(u);
    }

    void ViewCourses(U u)
    {
        var courses = D["courses"].Rows("items");
        u.Panel("Courses", $"{courses.Count} configured", p =>
        {
            if (courses.Count == 0)
            {
                p.Empty("No courses yet", "Create your first course with \"New course\" to start assigning training.", "lucide:graduation-cap");
                return;
            }
            p.Table("training-courses", courses, new[]
            {
                new Col("Course", r =>
                {
                    var meta = Fmt.Join(
                        r.Txt("provider"),
                        r.Dbl("hours") > 0 ? $"{Fmt.N(r.Dbl("hours"), r.Dbl("hours") % 1 == 0 ? 0 : 1)} h" : "",
                        r.IsOn("mandatory") ? "Mandatory" : "",
                        r.IsOn("self_enrol") ? "Self-enrol" : "",
                        !r.IsOn("active") ? "Inactive" : "");
                    var b = K.V(2);
                    b.AddChild(U.T(r.Txt("title"), 13, 600).Ellipsis());
                    if (meta != "") b.AddChild(U.M(meta, 11.5f).Ellipsis());
                    return b;
                }, Flex: 2, Sort: r => r.Txt("title")),
                new Col("Category", r => r.Txt("category", "—"), Flex: 1),
                new Col("Audience", r => r.Txt("audience_text", "Manual"), Flex: 1),
                new Col("Valid", r => r.Num("valid_months") > 0 ? $"{r.Num("valid_months")} mo" : "Never", W: 85, Sort: r => r.Dbl("valid_months")),
                new Col("Assigned", r => r.Num("assigned"), W: 80, Right: true),
                new Col("Done", r => r.Num("done"), W: 70, Right: true),
                new Col("Overdue", r => r.Num("overdue"), W: 80, Right: true),
                new Col("Actions", r =>
                {
                    var course = r;
                    return U.RowOf(
                        U.Small("Assign", () => OpenAssign(course), "lucide:user-plus", "primary"),
                        U.Small("Edit", () => OpenCourse(course, D["courses"].List("categories").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList()), "lucide:pencil"));
                }, W: 165, Right: true),
            });
        }, U.Icon("lucide:refresh-cw", "Refresh courses", () => _ = Reload(), 30));
    }

    void ViewRecords(U u)
    {
        var courses = D["courses"].Rows("items");
        var recs = D["records"].Rows("items");

        var courseOpts = new List<(string id, string label)> { ("", "All courses") };
        courseOpts.AddRange(courses.Select(c => (c.Txt("id"), c.Txt("title"))));

        var stateOpts = new List<(string id, string label)> { ("", "All states") };
        stateOpts.AddRange(AllStates.Select(s => (s, StateText(s))));

        u.Row(
            U.Select(_recCourse, courseOpts, v => { _recCourse = v; _ = Reload(); }, 190),
            U.Select(_recState, stateOpts, v => { _recState = v; _ = Reload(); }, 165),
            u.Search("tr-rec-q", "Search person or course…", _recQ, s => { _recQ = s; _ = Reload(); }, 250),
            U.Icon("lucide:refresh-cw", "Refresh training records", () => _ = Reload(), 34));

        if (recs.Count == 0)
        {
            u.Empty("No training records match", "Adjust the course, state, or search filter to see more records.", "lucide:search");
            return;
        }

        foreach (var r in recs)
        {
            var rec = r;
            var id = rec.Num("id");
            var st = rec.Txt("state");
            var status = rec.Txt("status");
            var verifiedBy = rec.Txt("verified_by");
            var cert = rec.Txt("certificate");
            var personName = rec.Txt("name") is { Length: > 0 } nm ? nm : rec.Txt("username");
            var courseTitle = rec.Txt("course");
            var canVerify = st == "unverified" || (status == "completed" && verifiedBy == "");

            u.Add(u.Card(c =>
            {
                c.Row(
                    U.Badge(StateText(st), StateTone(st)),
                    rec.Txt("category") is { Length: > 0 } cat ? U.Badge(cat) : null,
                    rec.IsOn("mandatory") ? U.Badge("Mandatory", "info") : null);
                c.Text($"{personName} · {courseTitle}", 15, 650);
                var div = rec.Txt("division");
                c.Faint(Fmt.Join(
                    $"@{rec.Txt("username")}{(div != "" ? $" ({div})" : "")}",
                    rec.Txt("due") is { Length: > 0 } due ? $"Due: {due}" : "",
                    rec.Txt("completed_on") is { Length: > 0 } comp ? $"Completed: {comp}" : "",
                    rec.Txt("expires") is { Length: > 0 } exp ? $"Expires: {exp}" : "",
                    rec.Txt("score") is { Length: > 0 } sc ? $"Score: {sc}" : "",
                    verifiedBy != "" ? $"Verified by {verifiedBy}" : ""));
                if (rec.Txt("notes") is { Length: > 0 } notes) c.Text(notes, 12.5f);
                c.Row(
                    cert != "" ? U.Small("Certificate", () => _ = Download($"/api/training/records/{id}/certificate", $"certificate-{id}"), "lucide:file-text") : null,
                    canVerify ? U.Small("Verify", () => _ = Do($"/api/training/records/{id}/verify", new JsonObject(), "Record verified"), "lucide:check", "primary") : null,
                    status != "waived" ? U.Small("Waive", () => OpenWaive(rec)) : null,
                    U.Small("Remove", () => Ask("Remove record", $"Remove {courseTitle} for {personName}? This cannot be undone.", "Remove",
                        () => Do($"/api/training/records/{id}", null, "Record removed", "DELETE")), "lucide:trash-2", "danger"));
            }, tone: StateTone(st)));
        }
    }

    void ViewMatrix(U u)
    {
        var matrix = D["matrix"];
        var courses = matrix.Rows("courses");
        var people = matrix.Rows("people");
        var compliance = matrix.Dbl("compliance");

        var divisions = people.Select(p => p.Txt("division")).Where(d => d != "").Distinct(StringComparer.CurrentCultureIgnoreCase).OrderBy(d => d, StringComparer.CurrentCultureIgnoreCase).ToList();
        var divOpts = new List<(string id, string label)> { ("", "All divisions") };
        divOpts.AddRange(divisions.Select(d => (d, d)));

        u.Row(
            U.Select(_matDiv, divOpts, v => { _matDiv = v; _ = Reload(); }, 200),
            U.Icon("lucide:refresh-cw", "Refresh compliance matrix", () => _ = Reload(), 34));

        if (matrix == null) return;

        int compliantCount = people.Count(p => p.IsOn("compliant"));
        u.Kpis(
            ("Compliance", $"{Math.Round(compliance)}%", "mandatory courses", compliance >= 85 ? "ok" : compliance >= 65 ? "warn" : "crit"),
            ("People", people.Count.ToString(), $"{compliantCount} compliant", ""),
            ("Mandatory courses", courses.Count.ToString(), "tracked", ""));

        if (people.Count == 0 || courses.Count == 0)
        {
            u.Empty("No mandatory courses in this view", "Choose another division or mark courses as mandatory to track compliance.", "lucide:users");
            return;
        }

        var cols = new List<Col>
        {
            new Col("Person", p => p.Txt("name") is { Length: > 0 } nm ? nm : p.Txt("username"), Flex: 2, Weight: 600),
            new Col("Division", p => p.Txt("division", "—"), Flex: 1),
            new Col("Score", p => $"{Math.Round(p.Dbl("score"))}%", W: 80, Right: true, Sort: p => p.Dbl("score")),
        };
        foreach (var c in courses)
        {
            var cid = c.Txt("id");
            var cTitle = c.Txt("title");
            cols.Add(new Col(cTitle, p =>
            {
                var st = p?["states"].Txt(cid) ?? "";
                return st != "" ? U.Badge(StateText(st), StateTone(st)) : U.M("—");
            }, W: 120));
        }

        u.Panel("Compliance matrix", $"{people.Count} people · {courses.Count} courses", p =>
            p.Table("training-matrix", people, cols.ToArray()));
    }

    void OpenCourse(JsonNode? c, List<string> categories)
    {
        bool edit = c != null;
        int editId = edit ? c.Num("id") : 0;
        var aud = c?["audience"];
        var usersField = F.People("aud_users", "Specific people", "Search person to add to audience…").When(v => !v.IsOn("aud_all"));
        if (edit && aud != null)
        {
            var existingUsers = new JsonArray();
            foreach (var x in aud.List("users"))
            {
                var s = x?.ToString() ?? "";
                if (s != "") existingUsers.Add(s);
            }
            usersField.Value = existingUsers;
        }

        var defCat = edit ? c.Txt("category", "General") : (categories.FirstOrDefault() ?? "General");
        var grps = edit && aud != null ? string.Join(", ", aud.List("groups").Select(x => x?.ToString() ?? "").Where(x => x != "")) : "";
        var titles = edit && aud != null ? string.Join(", ", aud.List("titles").Select(x => x?.ToString() ?? "").Where(x => x != "")) : "";

        Form.Open(edit ? "Edit course" : "New course", new[]
        {
            F.Info("Set course details, validity and target audience."),
            F.Text("title", "Title", edit ? c.Txt("title") : "", "e.g. Fire Safety & Evacuation").Req(),
            F.Row(
                F.Suggest("category", "Category", categories, defCat, "e.g. Safety, HR, IT"),
                F.Text("provider", "Provider", edit ? c.Txt("provider") : "", "Internal / external trainer")),
            F.Area("description", "Description", edit ? c.Txt("description") : "", "What staff learn and what certificate is needed…"),
            F.Text("material_url", "Material URL", edit ? c.Txt("material_url") : "", "https://…"),
            F.Row(
                F.Num("hours", "Hours", edit ? c.Dbl("hours") : 1).Limits(0),
                F.Num("valid_months", "Valid months (0 = never)", edit ? c.Num("valid_months") : 0).Limits(0),
                F.Num("due_days", "Due days after assign", edit ? c.Num("due_days") : 30).Limits(0)),
            F.Row(
                F.Check("mandatory", "Mandatory", edit && c.IsOn("mandatory")),
                F.Check("self_enrol", "Allow self-enrol", !edit || c.IsOn("self_enrol")),
                F.Check("active", "Active", !edit || c.IsOn("active"))),
            F.Info("Audience"),
            F.Check("aud_all", "Everyone", edit && aud.IsOn("all")),
            F.Text("aud_groups", "Groups (comma-separated)", grps, "e.g. Drivers, Plant Operators, HR").When(v => !v.IsOn("aud_all")),
            F.Text("aud_titles", "Job titles (comma-separated)", titles, "e.g. Driver, Supervisor").When(v => !v.IsOn("aud_all")),
            usersField,
        }, "Save course", v =>
        {
            var title = v.Txt("title").Trim();
            if (title == "") return Task.FromResult("Course title is required.");
            var hrs = v.Dbl("hours");
            var valMo = v.Dbl("valid_months");
            var dueDays = v.Dbl("due_days");
            var audience = v.IsOn("aud_all")
                ? new JsonObject { ["all"] = true }
                : new JsonObject
                {
                    ["all"] = false,
                    ["groups"] = new JsonArray(ParseComma(v.Txt("aud_groups")).Select(s => (JsonNode)s).ToArray()),
                    ["titles"] = new JsonArray(ParseComma(v.Txt("aud_titles")).Select(s => (JsonNode)s).ToArray()),
                    ["users"] = new JsonArray(v.List("aud_users").Select(x => x?.ToString() ?? "").Where(s => s != "").Select(s => (JsonNode)s).ToArray()),
                };

            var payload = new JsonObject
            {
                ["title"] = title,
                ["category"] = v.Txt("category").Trim() is { Length: > 0 } cat ? cat : "General",
                ["description"] = v.Txt("description").Trim(),
                ["provider"] = v.Txt("provider").Trim(),
                ["hours"] = double.IsFinite(hrs) && hrs >= 0 ? hrs : 0,
                ["mandatory"] = v.IsOn("mandatory"),
                ["self_enrol"] = v.IsOn("self_enrol"),
                ["valid_months"] = double.IsFinite(valMo) && valMo >= 0 ? (int)Math.Round(valMo) : 0,
                ["due_days"] = double.IsFinite(dueDays) && dueDays >= 0 ? (int)Math.Round(dueDays) : 0,
                ["audience"] = audience,
                ["material_url"] = v.Txt("material_url").Trim(),
                ["active"] = v.IsOn("active"),
            };
            if (edit) payload["id"] = editId;
            return Send("/api/training/courses", payload, edit ? "Course updated" : "Course created", "PUT");
        }, 600);
    }

    void OpenAssign(JsonNode course)
    {
        var cid = course.Num("id");
        var audText = course.Txt("audience_text") is { Length: > 0 } at ? at : "configured audience";
        Form.Open("Assign course", new[]
        {
            F.Info(course.Txt("title")),
            F.Check("audience", $"Everyone in the audience ({audText})", false),
            F.People("users", "People", "Search person to assign…"),
            F.Date("due", "Due date (optional)", ""),
        }, "Assign", async v =>
        {
            var users = v.List("users").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
            bool incAud = v.IsOn("audience");
            if (!incAud && users.Count == 0)
                return "Pick at least one person or check Everyone in the audience.";

            var body = new JsonObject
            {
                ["users"] = new JsonArray(users.Select(s => (JsonNode)s).ToArray()),
                ["audience"] = incAud,
            };
            var due = v.Txt("due").Trim();
            if (due != "") body["due"] = due;

            var (d, err, _) = await Api.Call("POST", $"/api/training/courses/{cid}/assign", body);
            if (err != "") return err;
            var added = d.Num("added");
            Overlay.I.Toast($"Assigned to {added} {(added == 1 ? "person" : "people")}");
            _ = Reload();
            return "";
        }, 500);
    }

    void OpenWaive(JsonNode rec)
    {
        var id = rec.Num("id");
        var personName = rec.Txt("name") is { Length: > 0 } nm ? nm : rec.Txt("username");
        Form.Open("Waive training", new[]
        {
            F.Info($"Waive {rec.Txt("course")} for {personName}."),
            F.Area("reason", "Reason", "", "e.g. Equivalent external certificate provided").Req(),
        }, "Waive", v =>
        {
            var reason = v.Txt("reason").Trim();
            if (reason == "") return Task.FromResult("Enter a reason for waiving.");
            return Send($"/api/training/records/{id}/waive", new JsonObject { ["reason"] = reason }, "Requirement waived");
        }, 460);
    }
}
