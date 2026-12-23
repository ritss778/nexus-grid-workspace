// PersonPage dialogs and details: EmployeeDetails, MyDetails, ProfileItemModal, PhotoDialog.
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

public partial class PersonPage
{
    void ViewEmployeeDetails(U u, string username, bool isMe)
    {
        var emp = D.GetValueOrDefault("emp");
        var groups = emp.Rows("groups");
        if (groups.Count == 0) return;
        int missing = emp.Num("missing");

        u.Panel("Employee details", "", p =>
        {
            foreach (var g in groups)
            {
                var fs = g.Rows("fields").Where(f => _showEmptyDetails || f.Txt("value") != "").ToList();
                if (fs.Count == 0) continue;
                p.H(g.Txt("name"));
                p.Kv(fs.Select(f => (f.Txt("label"), f.Txt("value") != "" ? f.Txt("value") : f.IsOn("required") ? "missing" : "—")).ToArray());
            }
        },
            missing > 0 ? U.Badge($"{missing} required missing", "warn") : null,
            U.Small(_showEmptyDetails ? "Only filled in" : "Show empty too", () => { _showEmptyDetails = !_showEmptyDetails; Redraw(); }),
            isMe ? U.Primary("Update my details", () => _ = OpenMyDetails(), "lucide:pencil") : null);
    }

    async Task OpenMyDetails()
    {
        var (d, err, _) = await Api.Call("GET", "/api/emp-update/me");
        if (err != "" || d == null) { Overlay.I.Toast(err != "" ? err : "Could not load details.", true); return; }

        var fields = d.Rows("fields");
        var values = d["values"] as JsonObject ?? new JsonObject();
        var pending = d["pending"] as JsonObject ?? new JsonObject();
        var people = d.Rows("people");

        var formList = new List<FormField>
        {
            F.Info("Changes go to the administrator for approval before they show on the dashboard."),
        };
        foreach (var f in fields)
        {
            var fk = f.Txt("key");
            var lbl = f.Txt("label") + (f.IsOn("required") ? " *" : "");
            var kind = f.Txt("kind");
            var curVal = pending.ContainsKey(fk) ? pending.Txt(fk) : values.Txt(fk);
            FormField ff;
            if (kind.StartsWith("select:", StringComparison.Ordinal))
            {
                var opts = new List<(string id, string label)> { ("", "—") };
                opts.AddRange(kind[7..].Split('|').Select(o => (o, o)));
                ff = F.Select(fk, lbl, opts, curVal);
            }
            else if (kind == "person")
            {
                var opts = new List<(string id, string label)> { ("", "— nobody —") };
                opts.AddRange(people.Select(p => (p.Txt("username"), p.Txt("name"))));
                ff = F.Select(fk, lbl, opts, curVal);
            }
            else if (kind == "date") ff = F.Date(fk, lbl, curVal);
            else ff = F.Text(fk, lbl, curVal);
            if (pending.ContainsKey(fk)) ff.Note("waiting for approval");
            formList.Add(ff);
        }

        Form.Open("Update my details", formList.ToArray(), "Send for approval", async v =>
        {
            var outObj = new JsonObject();
            foreach (var f in fields)
            {
                var fk = f.Txt("key");
                var baseVal = pending.ContainsKey(fk) ? pending.Txt(fk) : values.Txt(fk);
                var newVal = v.Txt(fk);
                if (newVal != baseVal) outObj[fk] = newVal;
            }
            if (outObj.Count == 0) return "Nothing changed.";
            var sendErr = await Send("/api/emp-update/me", new JsonObject { ["values"] = outObj }, "");
            if (sendErr != "") return sendErr;
            Overlay.I.Toast($"Sent {LastReply.Num("changes")} change(s) for approval.");
            return "";
        }, 680, "lucide:send");
    }

    void OpenItemModal(string username, string action, string category, JsonNode? item = null)
    {
        var pl = item?["payload"];
        string itemId = "", title = "", makeModel = "", serial = "", tag = "", number = "", license = "", original = "";
        int snipeId = 0;

        if (item != null && action == "modify")
        {
            if (category == "sim" && pl == null)
            {
                number = item.Txt("number");
                itemId = number;
                title = $"{item.Txt("operator")} {item.Txt("plan")}".Trim();
                original = number;
            }
            else if (pl != null)
            {
                itemId = item.Txt("id");
                title = pl.Txt("title");
                makeModel = pl.Txt("make_model");
                serial = pl.Txt("serial");
                tag = pl.Txt("tag");
                number = pl.Txt("number");
                license = pl.Txt("license");
                original = title;
            }
            else
            {
                itemId = item.Txt("id");
                if (item.Txt("kind") == "asset") snipeId = item.Num("id");
                title = item.Txt("name");
                makeModel = $"{item.Txt("manufacturer")} {item.Txt("model")}".Trim();
                if (makeModel == "") makeModel = title;
                serial = item.Txt("serial");
                tag = item.Txt("tag");
                original = $"{title} ({(tag != "" ? tag : serial)})";
            }
        }

        var catOpts = new[]
        {
            ("equipment", "Equipment / Hardware"),
            ("sim", "Company SIM"),
            ("software", "Software / License"),
            ("phone", "Desk phone"),
            ("tablet", "Tablet"),
            ("other", "Other"),
        };

        Form.Open(action == "modify" ? "Request item modification" : "Add or report equipment / SIM / software", new[]
        {
            F.Select("category", "Category", catOpts, category),
            F.Text("title", "Item / Software name", title, "Type name, model, serial, or tag…"),
            F.Row(
                F.Text("make_model", "Make & model", makeModel, "e.g. Lenovo ThinkPad"),
                F.Text("serial", "Serial number", serial, "Serial no.")),
            F.Row(
                F.Text("tag", "Asset tag", tag, "e.g. GA-0123"),
                F.Text("number", "SIM / Mobile number", number, "050…").When(v => v.Txt("category") == "sim"),
                F.Text("license", "License key / Plan", license, "Optional").When(v => v.Txt("category") != "sim")),
            F.Area("note", "Note / reason for change", "", "Details for IT approval…"),
        }, "Submit for approval", async v =>
        {
            var cat = v.Txt("category");
            var any = new[] { v.Txt("title"), v.Txt("make_model"), v.Txt("serial"), v.Txt("tag"), v.Txt("number"), v.Txt("license") }
                .Any(s => s.Trim() != "");
            if (!any) return "Fill in at least one identifying field.";
            var body = new JsonObject
            {
                ["category"] = cat,
                ["title"] = v.Txt("title"),
                ["make_model"] = v.Txt("make_model"),
                ["serial"] = v.Txt("serial"),
                ["tag"] = v.Txt("tag"),
                ["number"] = cat == "sim" ? v.Txt("number") : "",
                ["license"] = cat == "sim" ? "" : v.Txt("license"),
                ["note"] = v.Txt("note"),
                ["action"] = action,
                ["item_id"] = itemId,
                ["original"] = original,
            };
            if (snipeId > 0) body["snipe_id"] = snipeId;
            return await Send($"/api/people/{Uri.EscapeDataString(username)}/item-requests", body, "Submitted for IT approval");
        }, 560);
    }

    void OpenPhotoDialog(string username, string name, string? photo, bool isMe)
    {
        var fields = new List<FormField>
        {
            F.Info("Any photo up to 12 MB (JPEG, PNG, WebP). It is shown on People, Birthdays and next to your name."),
            F.File("file", "Choose a picture", ".png", ".jpg", ".jpeg", ".webp", ".gif").Req().When(v => !v.IsOn("remove")),
        };
        if (!string.IsNullOrEmpty(photo))
            fields.Add(F.Check("remove", "Remove current photo instead", false));

        Form.Open(isMe ? "Your photo" : $"Photo for {name}", fields.ToArray(), "Save", async v =>
        {
            if (v.IsOn("remove"))
            {
                var ok = await Do($"/api/people/{Uri.EscapeDataString(username)}/photo", null, "Photo removed", "DELETE");
                if (ok) { _photoSet = true; _photoOverride = null; Redraw(); }
                return ok ? "" : "Could not remove photo.";
            }
            var up = ReadUpload(v.Txt("file"), 12);
            if (up == null) return "Could not read that picture.";
            var mime = up.Txt("mime", "image/jpeg");
            var data = $"data:{mime};base64,{up.Txt("data")}";
            var endpoint = isMe ? "/api/me/photo" : $"/api/people/{Uri.EscapeDataString(username)}/photo";
            var (res, err, _) = await Api.Call("PUT", endpoint, new JsonObject { ["data"] = data });
            if (err != "") return err;
            _photoSet = true;
            _photoOverride = res.Txt("v");
            Overlay.I.Toast("Photo saved");
            Redraw();
            return "";
        }, 460, "lucide:camera");
    }
}
