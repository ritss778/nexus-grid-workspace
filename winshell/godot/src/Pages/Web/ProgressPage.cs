// My progress (web: pages/Progress.tsx): points, how to earn, badges, personal and team/company goals, points history.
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

[Route("/progress")]
public partial class ProgressPage : Live
{
    protected override string Title => "My progress"; protected override string HeadIcon => "lucide:flag"; protected override double Every => 60;
    protected override Task Load() => Get("d", "/api/progress");

    static readonly (string label, string key)[] Rules =
    {
        ("Shout-out from a colleague", "kudos_in"),
        ("Thank a colleague (3 a week)", "kudos_out"),
        ("Finish a training course", "training"),
        ("Share an idea", "idea"),
        ("Idea accepted", "idea_planned"),
        ("Idea made real", "idea_done"),
        ("Answer the weekly pulse", "pulse"),
        ("Reach a goal", "goal"),
    };

    protected override void View(U u)
    {
        var d = D["d"];
        var goals = d?["goals"];
        var badges = d.Rows("badges");
        var earned = badges.Count(b => b.IsOn("earned"));
        var rules = d?["rules"];

        u.Header("My progress", "Your badges, goals and points. Only you see this page.", "lucide:flag",
            U.Btn("Rewards", () => Go?.Invoke("/rewards"), "lucide:coins"));

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Points", "", p =>
            {
                p.Add(U.T($"{d.Num("points")}", 38, 750));
                p.Faint($"+{d.Num("month")} in the last 30 days");
                p.Row(U.Small("Spend points", () => Go?.Invoke("/rewards"), "", "primary"));
            });
        }, right =>
        {
            right.Panel("How to earn", "", p =>
            {
                foreach (var (label, key) in Rules)
                    p.Item(label, "", null, null, U.Badge($"+{rules.Num(key)}", "ok"));
            });
        });

        u.Panel("Badges", $"{earned} of {badges.Count} earned", p => p.Grid(170, badges.Select(b =>
        {
            bool has = b.IsOn("earned"); int have = b.Num("have"), need = Math.Max(1, b.Num("need")); var v = K.V(4); Label C(string t, float px, Color c, int w = 400) { var l = U.Wrap(t, px, c, w); l.HorizontalAlignment = HorizontalAlignment.Center; return l; }
            v.AddChild(C(b.Txt("icon"), 26, Colors.White)); v.AddChild(C(b.Txt("title"), 14, P.Text, 650)); v.AddChild(C(b.Txt("desc"), 12, P.Muted)); if (!has) { v.AddChild(U.Meter(100f * have / need, "info", 6)); v.AddChild(C($"{have} / {need}", 12, P.Muted)); }
            var cell = K.Panel(K.Box(P.CardSoft, 12, has ? Tokens.With(P.Ok, 0.5f) : P.Line, 1, 12, 14), v); cell.SizeFlagsHorizontal = SizeFlags.ExpandFill; if (!has) cell.Modulate = new Color(1, 1, 1, 0.62f); return (Control)cell;
        })));

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("My goals", "", p => DrawGoals(p, goals.Rows("mine"), "No personal goals yet. Add one — small ones count too."),
                U.Small("Add", () => AddGoal("me", goals), "lucide:plus"));
        }, right =>
        {
            right.Panel("Team & company goals", "", p => DrawGoals(p, goals.Rows("team"), "No team goals yet."),
                goals.IsOn("manager") ? U.Small("Add", () => AddGoal("team", goals), "lucide:plus") : null);
        });

        u.Panel("Points history", "", p => p.Items(d.Rows("history"), (i, h) =>
        {
            int pts = h.Num("points");
            i.Item(h.Txt("reason"), Fmt.Full(h.Txt("at")), null, null, U.Badge($"{(pts > 0 ? "+" : "")}{pts}", pts > 0 ? "ok" : "warn"));
        }, "Nothing yet — thank a colleague or share an idea to get started."));
    }

    void DrawGoals(U p, List<JsonNode> rows, string empty)
    {
        if (rows.Count == 0) { p.Faint(empty); return; }
        foreach (var g in rows)
        {
            var id = g.Txt("id"); bool done = g.IsOn("done"), edit = g.IsOn("edit"); var scope = g.Txt("scope");
            var due = g.Txt("due") != "" ? $" · due {Fmt.Full(g.Txt("due"))}" : "";
            var right = $"{g.Dbl("current")} / {g.Dbl("target")} {g.Txt("unit")} · {g.Num("pct")}%{due}";
            p.Add(p.Card(c =>
            {
                c.Bar(U.T((done ? "✅ " : "") + g.Txt("title"), 13.5f, 650),
                    scope != "me" ? U.Badge(scope == "company" ? "company" : g.Txt("owner"), "info") : null,
                    edit && !done ? U.Small("Update", () => StepGoal(g)) : null,
                    edit ? U.Icon("lucide:trash-2", "Remove goal", () => Ask("Remove goal", $"Remove “{g.Txt("title")}”?", "Remove", () => Do($"/api/goals/{id}", null, "Removed", "DELETE")), 28) : null);
                c.Progress("", g.Dbl("pct"), right, done ? "ok" : "accent");
            }));
        }
    }

    void StepGoal(JsonNode g)
    {
        bool wasDone = g.IsOn("done"); var id = g.Txt("id");
        Form.Open(g.Txt("title"), new[]
        {
            F.Num("current", $"How far are you? (out of {g.Dbl("target")} {g.Txt("unit")})", g.Dbl("current")).Limits(0),
        }, "Save", async v =>
        {
            var err = await Send($"/api/goals/{id}", new JsonObject { ["current"] = v.Dbl("current") });
            if (err == "" && LastReply.IsOn("done") && !wasDone)
            {
                U.Celebrate();
                Overlay.I.Toast("🎯 Goal reached — well done!");
            }
            return err;
        }, 440);
    }

    void AddGoal(string initScope, JsonNode? goals)
    {
        var fields = new List<FormField>();
        if (initScope != "me")
        {
            var teamName = goals.Txt("my_team_name", "—");
            fields.Add(F.Select("scope", "Scope", new[] { ("team", $"My team ({teamName})"), ("company", "Whole company") }, initScope));
        }
        fields.Add(F.Text("title", "Goal", "", initScope == "me" ? "e.g. Finish the forklift safety course" : "e.g. 95% on-time deliveries this month").Req());
        fields.Add(F.Row(
            F.Num("target", "Target", 100).Limits(1),
            F.Text("unit", "Unit", "%"),
            F.Date("due", "Due (optional)")));
        Form.Open(initScope == "me" ? "New personal goal" : "New team or company goal", fields.ToArray(), "Add goal", v =>
        {
            if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Goal must be at least 3 characters.");
            var body = new JsonObject
            {
                ["title"] = v.Txt("title").Trim(),
                ["target"] = v.Dbl("target"),
                ["unit"] = v.Txt("unit"),
                ["due"] = v.Txt("due"),
                ["scope"] = initScope == "me" ? "me" : v.Txt("scope", initScope),
            };
            return Send("/api/goals", body, "Goal added");
        }, 500);
    }
}
