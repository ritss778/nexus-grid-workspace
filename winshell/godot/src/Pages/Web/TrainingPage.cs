// Training (web: pages/Training.tsx): assigned courses, certificates, renewals and compliance tracking.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/training")]
public partial class TrainingPage : Live
{
    protected override string Title => "Training";
    protected override string HeadIcon => "lucide:book-open";

    static readonly string[] AllStates = { "due", "overdue", "unverified", "done", "expiring", "expired", "waived" };
    static readonly Dictionary<string, string> StateLabel = new()
    {
        ["due"] = "Due",
        ["overdue"] = "Overdue",
        ["unverified"] = "Awaiting HR check",
        ["done"] = "Done",
        ["expiring"] = "Expiring",
        ["expired"] = "Expired",
        ["waived"] = "Waived",
    };

    string _tab = "";
    string _adminView = "courses";
    string _recCourse = "", _recState = "", _recQ = "", _matDiv = "";

    bool IsAdmin => D["my"].IsOn("admin");
    string ActiveTab => (_tab == "" ? Q("tab") : _tab) == "admin" && IsAdmin ? "admin" : "my";

    protected override async Task Load()
    {
        await Get("my", "/api/training/my");
        if (!IsAdmin || ActiveTab != "admin") return;
        if (_adminView == "courses")
            await Get("courses", "/api/training/courses", true);
        else if (_adminView == "records")
        {
            var tasks = new List<Task> { Get("records", RecordsUrl(), true) };
            if (D["courses"] == null) tasks.Add(Get("courses", "/api/training/courses", true));
            await Task.WhenAll(tasks);
        }
        else if (_adminView == "matrix")
            await Get("matrix", MatrixUrl(), true);
    }

    string RecordsUrl()
    {
        var qs = new List<string>();
        if (_recCourse != "") qs.Add("course=" + Uri.EscapeDataString(_recCourse));
        if (_recState != "") qs.Add("state=" + Uri.EscapeDataString(_recState));
        if (_recQ.Trim() != "") qs.Add("q=" + Uri.EscapeDataString(_recQ.Trim()));
        return qs.Count == 0 ? "/api/training/records" : "/api/training/records?" + string.Join("&", qs);
    }

    string MatrixUrl() => _matDiv == "" ? "/api/training/matrix" : "/api/training/matrix?division=" + Uri.EscapeDataString(_matDiv);

    static string StateText(string st) => StateLabel.TryGetValue(st, out var l) ? l : st;
    static string StateTone(string st) => st switch { "overdue" or "expired" => "crit", "due" or "expiring" => "warn", "done" => "ok", _ => "" };

    static string SafeHref(string raw)
    {
        var s = raw.Trim();
        if (s == "" || s.Any(c => c < 0x20 || c == 0x7f)) return "";
        if (s.StartsWith('/')) return s.StartsWith("//") || s.StartsWith("/\\") ? "" : s;
        return s.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ? s : "";
    }

    void OpenUrl(string raw)
    {
        var url = SafeHref(raw);
        if (url == "") return;
        if (url.StartsWith('/')) Go?.Invoke(url);
        else Native.Launch.External(url);
    }

    void SwitchTab(string next)
    {
        _tab = next == "admin" ? "admin" : "my";
        if (_tab == "admin") _ = Reload();
        else Redraw();
    }

    protected override void View(U u)
    {
        var isAdmin = IsAdmin;
        var tab = ActiveTab;
        var categories = D["courses"].List("categories").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

        if (tab == "admin")
            u.Header("Training", "Assigned courses, certificates, renewals and compliance tracking.", "lucide:book-open",
                U.Small("Export CSV", () => _ = Download("/api/training/export.csv", "training.csv"), "lucide:download"),
                U.Small("New course", () => OpenCourse(null, categories), "lucide:plus", "primary"));
        else
            u.Header("Training", "Assigned courses, certificates, renewals and compliance tracking.", "lucide:book-open",
                U.Small("Refresh", () => _ = Reload(), "lucide:refresh-cw"));

        if (isAdmin)
            u.Tabs(tab, SwitchTab, ("my", "My training", "lucide:book-open"), ("admin", "Admin", "lucide:sliders"));
        else
            u.Tabs("my", SwitchTab, ("my", "My training", "lucide:book-open"));

        if (tab == "admin" && isAdmin)
            ViewAdmin(u);
        else
            ViewMy(u);
    }

    void ViewMy(U u)
    {
        var my = D["my"];
        var items = my.Rows("items");
        var catalogue = my.Rows("catalogue");

        int todo = 0, overdue = 0, completed = 0;
        foreach (var r in items)
        {
            var st = r.Txt("state");
            if (st is "overdue" or "expired") { overdue++; todo++; }
            else if (st is "due" or "expiring") todo++;
            else if (st is "done" or "waived") completed++;
        }
        var hours = my.Dbl("hours");
        var hoursText = Fmt.N(hours, hours % 1 == 0 ? 0 : 1);

        u.Tiles(
            ("To do", todo.ToString(), todo > 0 ? "warn" : "", "pending or due"),
            ("Overdue", overdue.ToString(), overdue > 0 ? "crit" : "", "past due date"),
            ("Completed", completed.ToString(), "ok", "current & verified"),
            ("Training hours", hoursText, "", "logged hours"));

        u.H("My courses");
        if (items.Count == 0)
            u.Empty("No training assigned right now", "Assigned mandatory courses and certifications will show up here.", "lucide:graduation-cap");
        else
        {
            foreach (var r in items)
            {
                var rec = r;
                var st = rec.Txt("state");
                var id = rec.Num("id");
                var mat = SafeHref(rec.Txt("material_url"));
                var cert = rec.Txt("certificate");
                var status = rec.Txt("status");
                var canComplete = status != "waived";

                u.Add(u.Card(c =>
                {
                    c.Row(
                        U.Badge(StateText(st), StateTone(st)),
                        rec.Txt("category") is { Length: > 0 } cat ? U.Badge(cat) : null,
                        rec.IsOn("mandatory") ? U.Badge("Mandatory", "info") : null);
                    c.Text(rec.Txt("course"), 15, 650);
                    var meta = Fmt.Join(
                        rec.Txt("due") is { Length: > 0 } due ? $"Due: {due}" : "",
                        rec.Txt("completed_on") is { Length: > 0 } comp ? $"Completed: {comp}" : "",
                        rec.Txt("expires") is { Length: > 0 } exp ? $"Expires: {exp}" : "",
                        rec.Txt("score") is { Length: > 0 } sc ? $"Score: {sc}" : "",
                        rec.Txt("verified_by") is { Length: > 0 } vb ? $"Verified by {vb}" : "");
                    if (meta != "") c.Faint(meta);
                    if (rec.Txt("notes") is { Length: > 0 } notes) c.Text(notes, 12.5f);
                    c.Row(
                        mat != "" ? U.Small("Material", () => OpenUrl(mat), "lucide:external-link") : null,
                        cert != "" ? U.Small("Certificate", () => _ = Download($"/api/training/records/{id}/certificate", $"certificate-{id}"), "lucide:file-text") : null,
                        canComplete ? U.Small(status == "completed" ? "Update" : "Mark done", () => OpenMarkDone(rec), "lucide:check", "primary") : null);
                }, tone: StateTone(st)));
            }
        }

        u.H("Available courses");
        if (catalogue.Count == 0)
            u.Empty("No self-enrolment courses available", "Check back later when new optional courses are published.", "lucide:book-open");
        else
        {
            u.Grid(280, catalogue.Select(c =>
            {
                var course = c;
                var cid = course.Num("id");
                var title = course.Txt("title");
                var mat = SafeHref(course.Txt("material_url"));
                var hrs = course.Dbl("hours");
                var validMo = course.Num("valid_months");

                return u.Card(card =>
                {
                    card.Bar(U.T(title, 15, 650), U.Badge("Course"));
                    var desc = course.Txt("description");
                    if (desc == "") desc = course.Txt("provider");
                    if (desc == "") desc = "Self-enrol course";
                    card.Text(desc, 13);
                    card.Row(
                        course.Txt("category") is { Length: > 0 } cat ? U.Badge(cat) : null,
                        course.IsOn("mandatory") ? U.Badge("Mandatory", "info") : null);
                    card.Faint(Fmt.Join(
                        course.Txt("provider"),
                        hrs > 0 ? $"{Fmt.N(hrs, hrs % 1 == 0 ? 0 : 1)} h" : "",
                        validMo > 0 ? $"Valid {validMo} mo" : "No expiry"));
                    card.Bar(
                        mat != "" ? U.Small("Material", () => OpenUrl(mat), "lucide:external-link") : U.M(""),
                        course.IsOn("self_enrol") ? U.Small("Enrol", () => _ = Enrol(cid, title), "lucide:plus", "primary") : null);
                });
            }));
        }
    }

    void OpenMarkDone(JsonNode rec)
    {
        var id = rec.Num("id");
        Form.Open("Mark training done", new[]
        {
            F.Info(rec.Txt("course")),
            F.Row(
                F.Date("completed_on", "Completed on", Fmt.Iso(DateTime.Today)).Req(),
                F.Text("score", "Score / result", rec.Txt("score"), "e.g. 95% or Pass")),
            F.Area("notes", "Notes", rec.Txt("notes"), "Trainer, reference number or remarks…"),
            F.File("file", "Certificate (optional)"),
        }, "Save", v =>
        {
            var date = v.Txt("completed_on").Trim();
            if (date == "") return Task.FromResult("Completion date is required.");
            var body = new JsonObject
            {
                ["completed_on"] = date,
                ["score"] = v.Txt("score").Trim(),
                ["notes"] = v.Txt("notes").Trim(),
            };
            var fp = v.Txt("file");
            if (fp != "")
            {
                var up = ReadUpload(fp);
                if (up == null) return Task.FromResult("Could not read the certificate file.");
                body["file"] = new JsonObject
                {
                    ["name"] = up.Txt("name"),
                    ["mime"] = up.Txt("mime"),
                    ["data"] = up.Txt("data"),
                };
            }
            return Send($"/api/training/records/{id}/complete", body, "Training marked as completed");
        }, 500);
    }

    async Task Enrol(int id, string title)
    {
        var (d, err, _) = await Api.Call("POST", $"/api/training/courses/{id}/enrol", new JsonObject());
        if (err != "") { Overlay.I.Toast(err, true); return; }
        var added = d.Num("added");
        Overlay.I.Toast(added > 0 ? $"Enrolled in {title}" : $"Already enrolled in {title}");
        _ = Reload();
    }
}
