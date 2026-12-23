// Windows updates & drivers admin console (native port of web/pages/WinUpdates.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/consoles/winupdates", Staff = true)]
public partial class WinUpdatesPage : Live
{
    protected override string Title => "Windows updates";
    protected override string HeadIcon => "lucide:download";
    protected override double Every => 30;

    string _tab = "updates";
    string _q = "";
    string _kind = "all";

    static Dictionary<string, string> DivLabels => Site.Names;

    static string RingLabel(string r) => r switch { "test" => "Test", "early" => "Early", _ => "Everyone" };

    protected override Task Load() => Get(
        ("o", "/api/winupdates"),
        ("u", "/api/winupdates/updates"),
        ("h", "/api/winupdates/history"));

    protected override void View(U u)
    {
        var o = D["o"];
        var up = D["u"];
        var hi = D["h"];
        bool mayEdit = o.IsOn("may_edit");

        u.Header("Windows updates", "Software updates, drivers, rings and approvals for managed PCs", "lucide:download",
            U.Small("Refresh", () => _ = Reload(), "lucide:refresh-cw"));

        u.Tiles(
            ("Managed PCs", o.Num("managed_count").ToString(), "", $"{o.Num("online_count")} online now"),
            ("Read only (Fleet)", o.Num("readonly_count").ToString(), o.Num("readonly_count") > 0 ? "info" : "", ""),
            ("Updates found", o.Num("updates_count").ToString(), o.Num("updates_count") > 0 ? "warn" : "ok", ""),
            ("Waiting restart", o.Num("pending_restart_count").ToString(), o.Num("pending_restart_count") > 0 ? "warn" : "", ""),
            ("Driver issues", o.Num("problem_driver_pcs").ToString(), o.Num("problem_driver_pcs") > 0 ? "crit" : "ok", ""));

        u.Tabs(_tab, t => { _tab = t; Redraw(); },
            ("updates", "Updates", "lucide:download"),
            ("pcs", "PCs & rings", "lucide:monitor"),
            ("history", "History", "lucide:clock"));

        if (_tab == "updates") ShowUpdates(u, o, up.Rows("updates"), mayEdit);
        else if (_tab == "pcs") ShowPcs(u, o.Rows("devices"), mayEdit);
        else ShowHistory(u, hi.Rows("history"));
    }

    void ShowUpdates(U u, JsonNode? o, List<JsonNode> rows, bool mayEdit)
    {
        var shown = rows.Where(r =>
            (_kind == "all" || r.Txt("type") == _kind) &&
            (_q == "" || $"{r.Txt("title")} {r.Txt("key")}".Contains(_q, StringComparison.OrdinalIgnoreCase))).ToList();

        u.Bar(
            u.Search("wu-q", "Search updates or KB numbers", _q, s => { _q = s; Redraw(); }, 300),
            U.Seg(_kind, k => { _kind = k; Redraw(); }, ("all", "All"), ("software", "Windows"), ("driver", "Drivers")));

        u.Panel("Available updates", $"{shown.Count} found", p =>
        {
            p.Items(shown, (i, r) =>
            {
                var kbs = string.Join(", ", r.List("kb").Select(x => x?.ToString() ?? "").Where(x => x != ""));
                var sub = Fmt.Join(kbs != "" ? kbs : r.Txt("key"), r.Txt("type") == "driver" ? "Driver" : "Software", Fmt.Bytes(r.Dbl("size")),
                    $"{r.Num("need_count")} need", $"{r.Num("installed_count")} done",
                    r.Num("failed_count") > 0 ? $"{r.Num("failed_count")} failed" : "");
                var rings = r["rings"] as JsonObject;
                Control BadgeFor(string ring)
                {
                    var st = rings?[ring];
                    var action = st.Txt("action");
                    return U.Badge($"{RingLabel(ring)}: {(action == "approve" ? "Approved" : action == "decline" ? "Declined" : "Not set")}",
                        action == "approve" ? "ok" : action == "decline" ? "crit" : "");
                }
                i.Item(r.Txt("title"), sub, null,
                    mayEdit ? () => OpenApproval(o, r) : null,
                    BadgeFor("test"), BadgeFor("early"), BadgeFor("everyone"),
                    mayEdit ? U.Small("Set", () => OpenApproval(o, r)) : null);
            }, "No updates waiting. Scan a managed PC to check for updates.");
        });
    }

    void OpenApproval(JsonNode? o, JsonNode item)
    {
        var divs = o.List("divisions").Select(x => x?.ToString() ?? "").Distinct().ToList();
        var divOpts = divs.Select(d => (d, DivLabels.GetValueOrDefault(d, d))).ToList();
        if (divOpts.Count == 0) divOpts.Add(("", "Head office"));

        Form.Open($"Update rule: {item.Txt("key")}", new[]
        {
            F.Info(item.Txt("title")),
            F.Row(
                F.Select("ring", "Ring", new[] { ("test", "Test"), ("early", "Early"), ("everyone", "Everyone") }, "test"),
                F.Select("action", "Action", new[] { ("approve", "Approve"), ("decline", "Decline") }, "approve")),
            F.Select("division", "Division", divOpts, o.IsOn("top_admin") ? "" : divOpts[0].Item1),
            F.Date("deadline", "Restart deadline (optional)", ""),
        }, "Save rule", v => Send("/api/winupdates/approvals", new JsonObject
        {
            ["update_key"] = item.Txt("key"),
            ["kb"] = item.List("kb").FirstOrDefault()?.ToString() ?? "",
            ["title"] = item.Txt("title"),
            ["update_type"] = item.Txt("type", "software"),
            ["ring"] = v.Txt("ring", "test"),
            ["division"] = v.Txt("division"),
            ["action"] = v.Txt("action", "approve"),
            ["deadline"] = v.Txt("deadline"),
        }, "Saved and sent to online PCs."), 500);
    }

    void ShowPcs(U u, List<JsonNode> devs, bool mayEdit)
    {
        u.Bar(u.Search("wu-pc-q", "Search PCs or people", _q, s => { _q = s; Redraw(); }, 300));
        var shown = devs.Where(d => _q == "" || $"{d.Txt("hostname")} {d.Txt("user")} {d.Txt("os")}".Contains(_q, StringComparison.OrdinalIgnoreCase)).ToList();

        u.Panel("PCs and rings", $"{shown.Count} shown", p =>
        {
            p.Items(shown, (i, d) =>
            {
                bool managed = d.IsOn("managed");
                var div = DivLabels.GetValueOrDefault(d.Txt("division"), d.Txt("division"));
                var sub = Fmt.Join(div, d.Txt("os"), managed ? $"Ring: {RingLabel(d.Txt("ring", "everyone"))}" : "Read only (Fleet)",
                    d.Num("pending_count") > 0 ? $"{d.Num("pending_count")} waiting" : "",
                    d.IsOn("pending_restart") ? "Restart waiting" : "");
                i.Item(d.Txt("hostname"), sub, U.Dot(d.IsOn("online") ? "ok" : ""),
                    managed ? () => OpenPc(d, mayEdit) : null,
                    managed ? U.Badge("Managed", "ok") : U.Badge("Read only", "info"),
                    d.Num("problem_drivers") > 0 ? U.Badge($"{d.Num("problem_drivers")} driver issue", "crit") : null);
            }, "No PCs found.");
        });
    }

    async void OpenPc(JsonNode pc, bool mayEdit)
    {
        var id = pc.Txt("device_id");
        var (d, err, _) = await Api.Call("GET", $"/api/winupdates/devices/{id}");
        if (err != "") { Overlay.I.Toast(err, true); return; }

        Drawer(d.Txt("hostname"), Fmt.Join(DivLabels.GetValueOrDefault(d.Txt("division"), d.Txt("division")), d.IsOn("online") ? "Online" : "Offline"), p =>
        {
            p.Row(
                U.Small("Check for updates", () => _ = Do($"/api/winupdates/devices/{id}/scan", null, "Update scan finished.")),
                U.Small("Refresh drivers", () => _ = Do($"/api/winupdates/devices/{id}/drivers", null, "Driver list refreshed.")),
                mayEdit ? U.Small("Run driver tool", () => Ask("Install drivers", $"Run the driver tool on {d.Txt("hostname")}? A System Restore point is created first when possible.", "Install drivers", () => Do($"/api/winupdates/devices/{id}/drivers/install", null, "Driver install finished."))) : null);

            if (mayEdit)
            {
                p.H("Update ring");
                p.Add(U.Seg(d.Txt("ring", "everyone"), r => _ = Do($"/api/winupdates/devices/{id}/ring", new JsonObject { ["ring"] = r }, $"Moved to {RingLabel(r)}.", "PUT"),
                    ("test", "Test"), ("early", "Early"), ("everyone", "Everyone")));
            }

            if (d.IsOn("pending_restart")) p.Note("This PC is waiting for a restart to finish installing updates.", "warn");

            var pending = d.Rows("pending_updates");
            p.H($"Waiting updates ({pending.Count})");
            p.Items(pending, (i, u) => i.Item(u.Txt("title"), Fmt.Join(u.Txt("type"), Fmt.Bytes(u.Dbl("size"))), null, null,
                mayEdit ? U.Small("Install", () => _ = Do($"/api/winupdates/devices/{id}/install", new JsonObject { ["ids"] = new JsonArray(u.Txt("id")) }, "Install finished.")) : null),
                "No waiting updates reported.");

            var probs = d.Rows("problem_devices");
            if (probs.Count > 0)
            {
                p.H($"Devices with problems ({probs.Count})");
                p.Items(probs, (i, dr) => i.Item(dr.Txt("name"), $"Code {dr.Num("error_code")}: {dr.Txt("problem")}"), "No driver problems.");
            }
        }, 560);
    }

    void ShowHistory(U u, List<JsonNode> rows)
    {
        u.Panel("Update history", $"{rows.Count} recent", p =>
        {
            p.Items(rows, (i, h) =>
            {
                var res = h.Txt("result");
                i.Item(h.Txt("title"), Fmt.Join(h.Txt("hostname"), Fmt.When(h.Txt("date"))), null, null,
                    U.Badge(res.Replace("_", " "), res == "succeeded" ? "ok" : res == "failed" ? "crit" : "warn"));
            }, "No update history yet.");
        });
    }
}
