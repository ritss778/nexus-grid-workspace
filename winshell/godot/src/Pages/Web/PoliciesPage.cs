// Policies, compliance & SOPs (web: pages/Policies.tsx): confirm reading, publish/edit/retire, PDF upload, pending list.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/policies")]
public partial class PoliciesPage : Live
{
    protected override string Title => "Policies"; protected override string HeadIcon => "lucide:shield"; protected override double Every => 60;
    string _openedTarget = "";
    static readonly string[] Categories = { "IT Compliance", "IT SOP", "HR Policy", "Security", "General" };
    protected override Task Load() => Get("d", "/api/policies");
    static bool SafeUrl(string u) => u.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || u.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || (u.StartsWith('/') && !u.StartsWith("//") && !u.Contains('\\'));

    protected override void View(U u)
    {
        var d = D["d"]; bool poster = d.IsOn("poster"); int pending = d.Num("pending"), people = d.Num("people");
        var items = d.Rows("items");
        var cats = items.Select(i => i.Txt("category")).Distinct().ToList();

        var target = Q("p");
        if (target != "" && _openedTarget != target && items.Count > 0)
        {
            var found = items.FirstOrDefault(i => i.Txt("id") == target);
            if (found != null) { _openedTarget = target; Callable.From(() => OpenPolicy(found, poster)).CallDeferred(); }
        }

        u.Header("Policies, Compliance & SOPs", pending > 0 ? $"{pending} waiting for you to read" : "You've read everything that applies to you.", "lucide:shield",
            poster ? U.Primary("New policy", () => EditPolicy(null), "lucide:plus") : null);

        if (items.Count == 0) { u.Panel("", "", p => p.Faint("No policies published yet.")); return; }
        foreach (var cat in cats)
        {
            var list = items.Where(i => i.Txt("category") == cat).ToList();
            u.Panel(cat, $"{list.Count}", p => p.Items(list, (i, pol) =>
            {
                bool active = pol.IsOn("active"), reqAck = pol.IsOn("requires_ack"), acked = pol.IsOn("acked");
                var sum = pol.Txt("summary") != "" ? pol.Txt("summary") : $"Version {pol.Txt("version")}";
                var sub = $"{sum} · v{pol.Txt("version")}" + (poster && reqAck ? $" · read by {pol.Num("acks")} of {people}" : "");
                var badge = reqAck ? (acked ? U.Badge("read", "ok") : U.Badge("to read", "warn")) : U.Badge("info");
                i.Item(pol.Txt("title") + (!active ? " (retired)" : ""), sub, null, () => OpenPolicy(pol, poster), badge);
            }));
        }
    }

    void OpenPolicy(JsonNode pol, bool poster)
    {
        var id = pol.Txt("id"); bool active = pol.IsOn("active"), reqAck = pol.IsOn("requires_ack"), acked = pol.IsOn("acked");
        var foot = new List<Control>();
        if (poster)
        {
            foot.Add(U.Btn("Edit", () => { CloseDrawer(); EditPolicy(pol); }));
            foot.Add(U.Btn("Who hasn't read it", () => _ = ShowPending(pol)));
            foot.Add(U.Btn(active ? "Retire" : "Restore", () =>
            {
                if (active) Ask("Retire policy", $"Retire “{pol.Txt("title")}”?", "Retire", async () => { if (await Do($"/api/policies/{id}", null, "Retired", "DELETE")) CloseDrawer(); });
                else _ = DoAndClose($"/api/policies/{id}", "DELETE", "Restored");
            }));
        }
        if (reqAck && !acked && active)
            foot.Add(U.Primary("I have read and understood this", () => _ = DoAndClose($"/api/policies/{id}/ack", "POST", "Thank you — confirmed")));
        else if (acked)
            foot.Add(U.Badge($"You confirmed v{pol.Txt("version")}", "ok"));

        Drawer(pol.Txt("title"), $"{pol.Txt("category")} · version {pol.Txt("version")} · updated {Fmt.Full(pol.Txt("updated"))}", u =>
        {
            if (pol.IsOn("pdf")) u.Row(
                U.Primary("View document", () => { CloseDrawer(); Go?.Invoke($"/doc?policy={id}"); }, "lucide:file-text"),
                U.Btn("Download PDF", () => _ = Download($"/api/policies/{id}/pdf", $"policy-{id}.pdf"), "lucide:download"));
            var url = pol.Txt("url");
            if (url != "" && SafeUrl(url)) u.Row(U.Btn("Open the full document", () => { if (url.StartsWith('/')) { CloseDrawer(); Go?.Invoke(url); } else Native.Launch.External(url); }, "lucide:external-link"));
            var body = pol.Txt("body");
            u.Text(body != "" ? body : pol.Txt("summary") != "" ? pol.Txt("summary") : "See the full document.", 14);
        }, 620, foot.ToArray());
    }

    async Task DoAndClose(string path, string method, string ok)
    {
        if (await Do(path, new JsonObject(), ok, method)) CloseDrawer();
    }

    async Task ShowPending(JsonNode pol)
    {
        var (d, err, _) = await Api.Call("GET", $"/api/policies/{pol.Txt("id")}/pending");
        if (err != "") { Overlay.I.Toast(err, true); return; }
        var people = d.Rows("people");
        Drawer($"Not yet read: {pol.Txt("title")} (v{pol.Txt("version")})", $"{d.Num("count")} people", u =>
            u.Items(people, (i, x) => i.Item(x.Txt("name"), x.Txt("department")), "Everyone has read this version."), 500);
    }

    void EditPolicy(JsonNode? pol)
    {
        var id = pol?.Txt("id") ?? ""; bool isEdit = id != "";
        var fields = new List<FormField>
        {
            F.Text("title", "Title", pol?.Txt("title") ?? "").Req(),
            F.Row(F.Suggest("category", "Category", Categories, pol?.Txt("category", "General") ?? "General"), F.Check("requires_ack", "Everyone must confirm", pol == null || pol.IsOn("requires_ack"))),
            F.Text("summary", "Short summary", pol?.Txt("summary") ?? ""),
            F.Area("body", "Text", pol?.Txt("body") ?? ""),
            F.File("pdf", pol?.IsOn("pdf") == true ? "PDF document (this version has one — choose a file to replace it)" : "PDF document", ".pdf"),
            F.Text("url", "Link to the full document (optional)", pol?.Txt("url") ?? "", "https://…"),
        };
        if (isEdit) fields.Add(F.Check("new_version", "This is a new version — everyone must read it again", false));
        Form.Open(isEdit ? "Edit policy" : "New policy", fields.ToArray(), isEdit ? "Save" : "Publish", async v =>
        {
            if (v.Txt("title").Trim().Length < 3) return "Title must be at least 3 characters.";
            var body = new JsonObject
            {
                ["title"] = v.Txt("title").Trim(),
                ["category"] = v.Txt("category"),
                ["summary"] = v.Txt("summary"),
                ["body"] = v.Txt("body"),
                ["url"] = v.Txt("url"),
                ["requires_ack"] = v.IsOn("requires_ack"),
                ["new_version"] = v.IsOn("new_version"),
            };
            var (res, err, _) = isEdit ? await Api.Call("PUT", $"/api/policies/{id}", body) : await Api.Call("POST", "/api/policies", body);
            if (err != "") return err;
            var saveId = isEdit ? id : res.Txt("id");
            var pdfPath = v.Txt("pdf");
            if (pdfPath != "")
            {
                if (!pdfPath.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)) return "Choose a PDF file.";
                var up = ReadUpload(pdfPath, 25);
                if (up == null) return "The PDF could not be read.";
                var (_, pErr, _) = await Api.Call("POST", $"/api/policies/{saveId}/pdf", new JsonObject { ["data"] = $"data:application/pdf;base64,{up.Txt("data")}" });
                if (pErr != "") return pErr;
            }
            Overlay.I.Toast(isEdit ? "Saved" : "Published — everyone has been notified");
            _ = Reload();
            return "";
        }, 560);
    }
}
