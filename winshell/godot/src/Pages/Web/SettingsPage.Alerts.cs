// Settings → Alert recipients (web: pages/alert-recipients.tsx): admin view for Phone app (ntfy) and WhatsApp recipients.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class SettingsPage
{
    static readonly (string id, string label)[] SevOptions =
    {
        ("critical", "Critical only"),
        ("warning", "Critical and warnings"),
        ("info", "Everything"),
    };

    static string SevLabel(string v) => SevOptions.FirstOrDefault(o => o.id == v).label ?? (v == "" ? "—" : v);

    static string FmtAgoSec(JsonNode? n, string key)
    {
        var v = n?[key];
        if (v == null) return "—";
        double sec = 0;
        if (v is JsonValue jv && (jv.TryGetValue<double>(out var d) || jv.TryGetValue<long>(out var l) && (d = l) >= 0))
            sec = d;
        else if (DateTimeOffset.TryParse(v.ToString(), out var dt))
            sec = dt.ToUnixTimeSeconds();
        if (sec <= 0 || double.IsNaN(sec)) return "—";
        var diff = Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - sec);
        if (diff < 90) return "just now";
        if (diff < 3600) return $"{Math.Round(diff / 60)} min ago";
        if (diff < 86400) return $"{Math.Round(diff / 3600)} h ago";
        return $"{Math.Round(diff / 86400)} d ago";
    }

    void DrawAlerts(U u)
    {
        var d = D.GetValueOrDefault("ar");
        if (d == null)
        {
            u.Panel("Alert recipients", "", p => p.Empty("Could not load alert recipients", "Check your permissions or try again.", "lucide:bell-off",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }

        var push = d.Rows("push");
        u.Panel("Phone app", $"{push.Count}", p =>
        {
            if (push.Count == 0)
            {
                p.Empty("Nobody has set up phone alerts yet. Each person does it under My phone.");
                return;
            }
            p.Grid(280, push.Select(item =>
            {
                var username = item.Txt("username");
                var name = item.Txt("name", username);
                var title = item.Txt("title", "—");
                bool maySee = item.IsOn("may_see_alerts");
                bool on = item.IsOn("on");
                var sev = item.Txt("min_severity", "critical");
                var quiet = item["quiet"];
                var quietTxt = quiet == null ? "—" : $"{quiet.Txt("from")} – {quiet.Txt("to")}";
                var encoded = Uri.EscapeDataString(username);

                return p.Card(c =>
                {
                    var sw = U.Switch(on, v => _ = Do($"/api/alert-recipients/push/{encoded}", new JsonObject { ["on"] = v }, "Saved", "PUT"));
                    if (!maySee) sw.Modulate = new Godot.Color(1, 1, 1, 0.45f);
                    c.Bar(U.T(name, 14, 650), maySee ? sw : U.Badge("Disabled"));
                    c.Faint(title);
                    if (!maySee) c.Note("No right to see alerts, so none are sent.", "warn");
                    if (maySee)
                        c.Add(U.Select(sev, SevOptions, v => _ = Do($"/api/alert-recipients/push/{encoded}", new JsonObject { ["min_severity"] = v }, "Saved", "PUT"), 190));
                    c.Faint(Fmt.Join($"Quiet hours: {quietTxt}", $"Last message: {FmtAgoSec(item, "last")}"));
                });
            }));
        });

        var wa = d.Rows("whatsapp");
        var how = d.List("how").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var guide = d.Txt("guide");
        u.Panel("WhatsApp", $"{wa.Count}", p =>
        {
            if (d.Txt("note") is { Length: > 0 } note) p.Note(note, "info");
            if (wa.Count == 0)
            {
                p.Empty("No WhatsApp recipients yet.");
                return;
            }
            p.Grid(280, wa.Select(w =>
            {
                var id = Uri.EscapeDataString(w.Txt("id"));
                var name = w.Txt("name");
                var phone = w.Txt("phone", "—");
                var sev = w.Txt("min_severity", "critical");
                bool active = w.IsOn("active");
                var err = w.Txt("error");

                return p.Card(c =>
                {
                    c.Bar(U.T(name, 14, 650), U.Switch(active, on => _ = Do($"/api/alert-recipients/whatsapp/{id}", new JsonObject
                    {
                        ["name"] = name,
                        ["phone"] = "",
                        ["apikey"] = "",
                        ["min_severity"] = sev,
                        ["active"] = !active,
                    }, "Saved", "PUT")));
                    c.Faint(phone);
                    c.Faint(Fmt.Join($"Level: {SevLabel(sev)}", $"Last test: {FmtAgoSec(w, "tested_at")}"));
                    if (err != "") c.Note(err, "crit");
                    c.Row(
                        U.Small("Test", () => _ = Do($"/api/alert-recipients/whatsapp/{id}/test", new JsonObject(), "Test message sent")),
                        U.Small("Edit", () => OpenWhatsAppModal(w, how, guide)),
                        U.Small("Remove", () => Ask("Remove WhatsApp recipient", $"Remove {name} from WhatsApp alerts?", "Remove",
                            () => Do($"/api/alert-recipients/whatsapp/{id}", null, "Removed", "DELETE")), "", "danger"));
                });
            }));
        }, U.Primary("Add a person", () => OpenWhatsAppModal(null, how, guide), "lucide:plus"));
    }

    void OpenWhatsAppModal(JsonNode? item, List<string> how, string guide)
    {
        bool isNew = item == null;
        var fields = new List<FormField>();
        for (int i = 0; i < how.Count; i++)
            fields.Add(F.Info($"{i + 1}. {how[i]}"));
        if (guide.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || guide.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            fields.Add(F.Info($"Guide: {guide}"));

        fields.Add(F.Text("name", "Name", item.Txt("name")).Req());
        var phoneField = F.Text("phone", isNew ? "Phone" : "Phone (leave empty to keep current)", "", isNew ? "+971 50 123 4567" : "Keep current");
        if (isNew) phoneField.Req();
        fields.Add(phoneField);

        var keyField = F.Text("apikey", isNew ? "Key" : "Key (leave empty to keep current)", "", isNew ? "CallMeBot API key" : "Keep current");
        if (isNew) keyField.Req();
        fields.Add(keyField);

        fields.Add(F.Select("min_severity", "Severity", SevOptions, item.Txt("min_severity", "critical")));
        fields.Add(F.Check("active", "Active", item == null || item.IsOn("active")));

        Form.Open(isNew ? "Add a person" : $"Edit {item.Txt("name")}", fields.ToArray(), isNew ? "Add" : "Save", v =>
        {
            var body = new JsonObject
            {
                ["name"] = v.Txt("name").Trim(),
                ["phone"] = v.Txt("phone").Trim(),
                ["apikey"] = v.Txt("apikey").Trim(),
                ["min_severity"] = v.Txt("min_severity", "critical"),
                ["active"] = v.IsOn("active"),
            };
            return isNew
                ? Send("/api/alert-recipients/whatsapp", body, "Added")
                : Send($"/api/alert-recipients/whatsapp/{Uri.EscapeDataString(item.Txt("id"))}", body, "Saved", "PUT");
        }, 520);
    }
}
