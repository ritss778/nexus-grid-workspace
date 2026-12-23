// Rewards store (web: pages/Rewards.tsx): redeem points for small rewards, manage catalogue, handle redemptions, award points.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/rewards")]
public partial class RewardsPage : Live
{
    protected override string Title => "Rewards"; protected override string HeadIcon => "lucide:coins"; protected override double Every => 60;
    protected override Task Load() => Get("d", "/api/rewards");
    static string Tone(string s) => s switch { "pending" => "warn", "approved" => "info", "delivered" => "ok", "rejected" => "crit", _ => "" };

    protected override void View(U u)
    {
        var d = D["d"]; int pts = d.Num("points"); bool mgr = d.IsOn("manager");
        var items = d.Rows("items"); var queue = d.Rows("queue"); var mine = d.Rows("mine");

        u.Header("Rewards", $"You have {pts} points. Small thank-yous for real contributions.", "lucide:coins",
            mgr ? U.Btn("Award points", Award, "lucide:star") : null,
            mgr ? U.Primary("New reward", () => Edit(null), "lucide:plus") : null);

        if (items.Count == 0) u.Panel("", "", p => p.Faint("No rewards yet — management is setting them up."));
        else u.Grid(240, items.Select(r => u.Card(c =>
        {
            int id = r.Num("id"), cost = r.Num("cost"), stock = r.Num("stock"); bool active = r.IsOn("active");
            c.Add(U.T(r.Txt("icon", "🎁"), 30, 400));
            c.Text(r.Txt("title"), 15.5f, 650);
            if (!active) c.Add(U.Badge("draft — not visible to staff"));
            if (r.Txt("text") != "") c.Faint(r.Txt("text"));
            c.Row(
                U.Badge($"{cost} pts", "info"),
                stock >= 0 ? U.M($"{stock} left", 12) : null,
                mgr ? U.Small("Edit", () => Edit(r)) : null,
                active ? U.Btn(pts < cost ? $"{cost - pts} to go" : "Get it", () => Ask(r.Txt("title"), $"Use {cost} points for this? Management will confirm it.", "Use points", async () =>
                {
                    if (await Do($"/api/rewards/{id}/redeem", new JsonObject(), "Request sent 🎁")) U.Celebrate();
                }, false), "", "sm primary", pts >= cost && stock != 0) : null);
        })));

        if (mgr) u.Panel("Requests to handle", queue.Count > 0 ? $"{queue.Count}" : "", p => p.Items(queue, (i, x) =>
        {
            var st = x.Txt("status");
            i.Item($"{x.Txt("name")}: {x.Txt("title")}", Fmt.Join($"{x.Num("cost")} pts", Fmt.Full(x.Txt("at"))), null, null,
                U.Badge(st, Tone(st)),
                st == "pending" ? U.Small("Approve", () => Decide(x, "approved"), "", "primary") : null,
                U.Small("Delivered", () => Decide(x, "delivered")),
                U.Small("Decline", () => Decide(x, "rejected")));
        }, "Nothing waiting."));

        u.Panel("My requests", "", p => p.Items(mine, (i, x) =>
            i.Item(x.Txt("title"), Fmt.Join($"{x.Num("cost")} pts", Fmt.Full(x.Txt("at")), x.Txt("note")), null, null, U.Badge(x.Txt("status"), Tone(x.Txt("status")))),
            "You haven't used any points yet."));
    }

    void Decide(JsonNode x, string status)
    {
        var label = status == "rejected" ? "Decline" : status == "approved" ? "Approve" : "Mark delivered";
        Form.Open($"{label}: {x.Txt("title")} for {x.Txt("name")}", new[] { F.Text("note", "Note to the employee (optional)") }, label,
            v => Send($"/api/redemptions/{x.Num("id")}", new JsonObject { ["status"] = status, ["note"] = v.Txt("note") }), 460, "", status == "rejected");
    }

    void Edit(JsonNode? r)
    {
        int id = r?.Num("id") ?? 0;
        Form.Open(id > 0 ? "Edit reward" : "New reward", new[]
        {
            F.Row(F.Text("icon", "Icon", r?.Txt("icon", "🎁") ?? "🎁"), F.Text("title", "Title", r?.Txt("title") ?? "").Req()),
            F.Area("text", "Description", r?.Txt("text") ?? ""),
            F.Row(F.Num("cost", "Cost (points)", r?.Dbl("cost", 100) ?? 100).Limits(1), F.Num("stock", "Stock (-1 = unlimited)", r?.Dbl("stock", -1) ?? -1).Limits(-1)),
            F.Check("active", "Visible to staff", r == null || r.IsOn("active")),
        }, "Save", v =>
        {
            if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Title must be at least 3 characters.");
            var body = new JsonObject
            {
                ["id"] = id,
                ["icon"] = v.Txt("icon", "🎁"),
                ["title"] = v.Txt("title").Trim(),
                ["text"] = v.Txt("text"),
                ["cost"] = (int)v.Dbl("cost"),
                ["stock"] = (int)v.Dbl("stock"),
                ["active"] = v.IsOn("active"),
            };
            return Send($"/api/rewards?rid={id}", body, "Saved");
        }, 480);
    }

    void Award() => Form.Open("Award points", new[]
    {
        F.Person("to", "Who?").Req(),
        F.Num("points", "Points (1–500)", 25).Limits(1, 500),
        F.Text("reason", "Why?", "", "e.g. Handled the audit visit brilliantly").Req(),
    }, "Award", v =>
    {
        if (v.Txt("reason").Trim().Length < 3) return Task.FromResult("Reason must be at least 3 characters.");
        return Send("/api/points/award", new JsonObject { ["to"] = v.Txt("to"), ["points"] = (int)v.Dbl("points"), ["reason"] = v.Txt("reason").Trim() }, "Points awarded ⭐");
    }, 460);
}
