// Shout-outs (web: pages/Kudos.tsx): thank a colleague in public; latest posts and most-thanked leaderboard.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/kudos")]
public partial class KudosPage : Live
{
    protected override string Title => "Shout-outs"; protected override string HeadIcon => "lucide:heart"; protected override double Every => 60;
    readonly JsonObject _to = new() { ["to"] = "" };
    string _badge = "thanks", _msg = "";
    protected override Task Load() => Get("d", "/api/kudos");

    protected override void View(U u)
    {
        var d = D["d"]; int mineCount = d.Num("mine"); string mine = Api.User.Txt("username"); bool manager = d.IsOn("manager");
        var badges = (d?["badges"] as JsonObject ?? new()).Select(b => (id: b.Key, label: b.Value?.ToString() ?? b.Key)).ToList();
        var items = d.Rows("items"); var top = d.Rows("top");
        u.Header("Shout-outs", mineCount > 0 ? $"{mineCount} thank-you{(mineCount == 1 ? "" : "s")} for you this month" : "Say thanks to a colleague — it makes their day.", "lucide:heart");
        u.Cols(new[] { 2f, 1f }, left =>
        {
            left.Panel("Thank someone", "", p =>
            {
                p.Add(U.T("Who? *", 12.5f, 600, P.Text2));
                p.Add(new PeopleBox(F.Person("to", "", _to.Txt("to"), "Search a colleague…"), _to, x => _to["to"] = x?.DeepClone()));
                if (badges.Count > 0) p.Add(U.Chips(_badge, b => { _badge = b; Redraw(); }, badges));
                p.Add(U.T("What did they do? *", 12.5f, 600, P.Text2));
                var te = new TextEdit { Text = _msg, PlaceholderText = "Thanks for staying late to fix the invoice run…", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 88) };
                Form.Style(te); te.TextChanged += () => _msg = te.Text.Length > 500 ? te.Text[..500] : te.Text;
                p.Add(te);
                p.Add(U.Primary("Send shout-out", () => _ = SendKudos()));
            });
            if (items.Count == 0) left.Panel("", "", p => p.Empty("No shout-outs yet — be the first."));
            foreach (var k in items)
            {
                bool isMine = k.Txt("from_user") == mine; bool feat = k.IsOn("featured");
                left.Panel((feat ? "🌟 " : "") + k.Txt("badge_label"), Fmt.Ago(k.Txt("at")), p =>
                {
                    p.Text($"{k.Txt("from")} → {k.Txt("to")}", 13.5f, 650);
                    p.Text(k.Txt("message"));
                    if (isMine || manager)
                        p.Row(
                            manager ? U.Small(feat ? "★ Unfeature" : "☆ Shout-out of the week", () => _ = Do($"/api/kudos/{k.Txt("id")}/feature", new JsonObject())) : null,
                            isMine ? U.Small("Remove", () => Ask("Remove shout-out", $"Remove this shout-out for {k.Txt("to")}?", "Remove", () => Do($"/api/kudos/{k.Txt("id")}", null, "", "DELETE"))) : null);
                });
            }
        }, right =>
        {
            right.Panel("Most thanked", "last 30 days", p =>
            {
                var ranked = top.Select((t, i) => (t, i)).ToList();
                if (ranked.Count == 0) { p.Empty("Nobody yet."); return; }
                foreach (var (t, i) in ranked)
                {
                    string prefix = i < 3 ? new[] { "🥇 ", "🥈 ", "🥉 " }[i] : "";
                    p.Item(prefix + t.Txt("name"), "", i >= 3 ? Icons.Rect("lucide:star", 14, P.Warn) : null, null, U.M(t.Txt("count"), 12.5f));
                }
            });
        });
    }

    async Task SendKudos()
    {
        var to = _to.Txt("to").Trim(); var msg = _msg.Trim();
        if (to == "") { Overlay.I.Toast("Choose a colleague first.", true); return; }
        if (msg.Length < 3) { Overlay.I.Toast("Write a short thank-you message.", true); return; }
        if (await Do("/api/kudos", new JsonObject { ["to"] = to, ["message"] = msg, ["badge"] = _badge }, "Shout-out sent"))
        { _to["to"] = ""; _msg = ""; Redraw(); }
    }
}
