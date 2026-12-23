// Who gets alerts tab for PushPage (web: pages/alert-recipients.tsx): admin view for Phone app (ntfy) and WhatsApp recipients.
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

public partial class PushPage
{
    static readonly (string id, string label)[] WaSevOpts =
    {
        ("critical", "Critical only"),
        ("warning", "Critical and warnings"),
        ("info", "Everything"),
    };

    static string FmtAgoAny(JsonNode? n, string key)
    {
        var raw = n?[key];
        if (raw == null) return "—";
        if (raw is JsonValue jv)
        {
            if (jv.TryGetValue<double>(out var sec) && sec > 0)
            {
                double diff = Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - sec);
                if (diff < 90) return "just now";
                if (diff < 3600) return $"{(int)Math.Round(diff / 60)} min ago";
                if (diff < 86400) return $"{(int)Math.Round(diff / 3600)} h ago";
                return $"{(int)Math.Round(diff / 86400)} d ago";
            }
            var s = raw.ToString();
            if (s != "") return Fmt.Ago(s);
        }
        return "—";
    }

    void DrawRecipients(U u)
    {
        var data = D["rec"];
        if (data == null)
        {
            u.Empty("Could not load recipients", "", "lucide:bell", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }

        var pushList = data.Rows("push");
        var waList = data.Rows("whatsapp");
        var how = data.List("how").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var guide = data.Txt("guide");
        var note = data.Txt("note");

        u.Panel("Phone app", $"{pushList.Count}", p =>
        {
            if (pushList.Count == 0)
            {
                p.Faint("Nobody has set up phone alerts yet. Each person does it under My phone.");
                return;
            }
            p.Grid(280, pushList.Select(x =>
            {
                var username = x.Txt("username");
                var display = x.Txt("name") is { Length: > 0 } nm ? nm : username;
                bool may = x.IsOn("may_see_alerts");
                bool on = x.IsOn("on");
                var sev = x.Txt("min_severity", "critical");
                var q = x["quiet"] as JsonObject;
                var qTxt = q != null ? $"{q.Txt("from")} – {q.Txt("to")}" : "—";

                return p.Card(c =>
                {
                    c.Bar(U.T(display, 14, 650).Ellipsis(),
                        may ? U.Switch(on, v => _ = Do($"/api/alert-recipients/push/{Uri.EscapeDataString(username)}",
                                new JsonObject { ["on"] = v }, "Saved", "PUT"))
                            : U.Badge("no access", "warn"));
                    c.Faint(x.Txt("title") is { Length: > 0 } tl ? tl : "—");
                    if (!may) c.Note("No right to see alerts, so none are sent.", "warn");
                    if (may)
                    {
                        c.Add(U.Select(sev, WaSevOpts, next =>
                            _ = Do($"/api/alert-recipients/push/{Uri.EscapeDataString(username)}",
                                new JsonObject { ["min_severity"] = next }, "Saved", "PUT"), 200));
                    }
                    c.Faint($"Quiet hours: {qTxt} · Last message: {FmtAgoAny(x, "last")}");
                });
            }));
        });

        u.Panel("WhatsApp", $"{waList.Count}", p =>
        {
            if (note != "") p.Note(note, "info");
            if (waList.Count == 0)
            {
                p.Faint("No WhatsApp recipients yet.");
                return;
            }
            p.Grid(280, waList.Select(w =>
            {
                var id = w.Txt("id");
                var name = w.Txt("name");
                var sev = w.Txt("min_severity", "critical");
                bool active = w.IsOn("active");
                var sevLabel = WaSevOpts.FirstOrDefault(o => o.id == sev).label ?? sev;

                return p.Card(c =>
                {
                    c.Bar(U.T(name, 14, 650).Ellipsis(),
                        U.Switch(active, v => _ = Do($"/api/alert-recipients/whatsapp/{Uri.EscapeDataString(id)}",
                            new JsonObject
                            {
                                ["name"] = name,
                                ["phone"] = "",
                                ["apikey"] = "",
                                ["min_severity"] = sev,
                                ["active"] = v,
                            }, "Saved", "PUT")));
                    c.Faint(w.Txt("phone") is { Length: > 0 } ph ? ph : "—");
                    c.Faint($"Level: {sevLabel} · Last test: {FmtAgoAny(w, "tested_at")}");
                    if (w.Txt("error") is { Length: > 0 } er) c.Note(er, "crit");
                    c.Row(
                        U.Small("Test", () => _ = Do($"/api/alert-recipients/whatsapp/{Uri.EscapeDataString(id)}/test", new JsonObject(), "Test message sent")),
                        U.Small("Edit", () => OpenWhatsAppForm(w, how, guide)),
                        U.Small("Remove", () => Ask("Remove WhatsApp recipient", $"Remove {name} from WhatsApp alerts?", "Remove",
                            () => Do($"/api/alert-recipients/whatsapp/{Uri.EscapeDataString(id)}", null, "Removed", "DELETE")), "", "danger"));
                });
            }));
        }, U.Primary("Add a person", () => OpenWhatsAppForm(null, how, guide), "lucide:plus"));
    }

    void OpenWhatsAppForm(JsonNode? item, List<string> how, string guide)
    {
        bool isNew = item == null;
        var fields = new List<FormField>();
        foreach (var step in how) fields.Add(F.Info(step));
        if (guide != "" && (guide.StartsWith("https://") || guide.StartsWith("http://")))
            fields.Add(F.Info("Guide: " + guide));

        fields.Add(F.Text("name", "Name", item?.Txt("name") ?? "").Req());
        var phoneF = F.Text("phone", isNew ? "Phone" : "Phone (leave empty to keep current)", "", isNew ? "+971 50 123 4567" : "Keep current");
        if (isNew) phoneF.Req();
        fields.Add(phoneF);

        var keyF = F.Secret("apikey", isNew ? "Key" : "Key (leave empty to keep current)", isNew ? "CallMeBot API key" : "Keep current");
        if (isNew) keyF.Req();
        fields.Add(keyF);

        fields.Add(F.Select("min_severity", "Severity", WaSevOpts, item?.Txt("min_severity", "critical") ?? "critical"));
        fields.Add(F.Check("active", "Active", item == null || item.IsOn("active")));

        Form.Open(isNew ? "Add a person" : $"Edit {item!.Txt("name")}", fields.ToArray(),
            isNew ? "Add" : "Save", v =>
            {
                var body = new JsonObject
                {
                    ["name"] = v.Txt("name").Trim(),
                    ["phone"] = v.Txt("phone").Trim(),
                    ["apikey"] = v.Txt("apikey").Trim(),
                    ["min_severity"] = v.Txt("min_severity", "critical"),
                    ["active"] = v.IsOn("active"),
                };
                if (isNew) return Send("/api/alert-recipients/whatsapp", body, "Added");
                return Send($"/api/alert-recipients/whatsapp/{Uri.EscapeDataString(item!.Txt("id"))}", body, "Saved", "PUT");
            }, 520);
    }
}
