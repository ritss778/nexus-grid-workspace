// Ideas board (web: pages/Ideas.tsx): share ideas, vote, and track management decisions.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/ideas")]
public partial class IdeasPage : Live
{
    protected override string Title => "Ideas"; protected override string HeadIcon => "lucide:rocket"; protected override double Every => 60;
    string _sort = "top";
    static readonly string[] Statuses = { "planned", "done", "declined", "open" };
    static string Tone(string s) => s switch { "open" => "info", "planned" => "warn", "done" => "ok", _ => "" };
    static string Label(string s) => s switch { "open" => "Open", "planned" => "Accepted", "done" => "Done ✔", "declined" => "Not now", _ => s };
    protected override Task Load() => Get("d", $"/api/ideas?sort={_sort}");

    protected override void View(U u)
    {
        var d = D["d"]; int doneTotal = d.Num("done_total"); bool manager = d.IsOn("manager"); var items = d.Rows("items");
        u.Header("Ideas", $"Share ideas, vote for the best ones. {doneTotal} idea{(doneTotal == 1 ? "" : "s")} made real so far.", "lucide:rocket",
            U.Primary("New idea", NewIdea, "lucide:plus"));
        u.Tabs(_sort, t => { _sort = t; _ = Reload(); }, ("top", "Most votes", null), ("new", "Newest", null), ("done", "Made real", null));
        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty(_sort == "done" ? "No ideas made real yet — yours could be the first." : "No ideas yet. Got one? Share it!"));
            return;
        }
        foreach (var i in items)
        {
            var id = i.Txt("id"); var st = i.Txt("status", "open"); int votes = i.Num("votes"); bool voted = i.IsOn("voted"); bool canVote = st != "done" && st != "declined";
            u.Panel("", "", p =>
            {
                var row = K.H(14);
                var voteBtn = U.Btn($"▲ {votes}", () => _ = Do($"/api/ideas/{id}/vote", new JsonObject()), "", voted ? "primary sm" : "sm", canVote, $"Vote ({votes})");
                voteBtn.CustomMinimumSize = new Vector2(64, 34);
                voteBtn.SizeFlagsVertical = SizeFlags.ShrinkBegin;
                row.AddChild(voteBtn);
                var body = K.V(6); body.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                var head = K.H(8); head.AddChild(U.T(i.Txt("title"), 15.5f, 650)); head.AddChild(U.Badge(Label(st), Tone(st)));
                body.AddChild(head);
                body.AddChild(U.M($"by {i.Txt("by")} · {Fmt.Full(i.Txt("at"))}", 12));
                if (i.Txt("text") is { Length: > 0 } txt) body.AddChild(U.Wrap(txt));
                if (i.Txt("reply") is { Length: > 0 } rep) body.AddChild(U.Wrap($"Management: {rep}", 13, P.Text, 500));
                if (manager || i.IsOn("can_remove"))
                {
                    var acts = new List<Control?>();
                    if (manager) foreach (var s in Statuses.Where(s => s != st)) { var ns = s; acts.Add(U.Small(Label(ns), () => Decide(i, ns))); }
                    if (i.IsOn("can_remove")) acts.Add(U.Small("Remove", () => Ask("Remove idea", $"Remove “{i.Txt("title")}”?", "Remove", () => Do($"/api/ideas/{id}", null, "", "DELETE"))));
                    body.AddChild(U.RowOf(acts.ToArray()));
                }
                row.AddChild(body);
                p.Add(row);
            });
        }
    }

    void NewIdea() => Form.Open("Share an idea", new[]
    {
        F.Text("title", "Your idea in one line", "", "e.g. Shared car pool for the north site").Req(),
        F.Area("text", "Why it helps (optional)"),
        F.Info("Everyone sees your name with it. For something private, use the Suggestion box."),
    }, "Share idea", v =>
    {
        if (v.Txt("title").Trim().Length < 5) return Task.FromResult("Please write at least 5 characters.");
        return Send("/api/ideas", v, "Idea shared 💡 +2 points");
    }, 480);

    void Decide(JsonNode i, string status) => Form.Open($"{Label(status)}: {i.Txt("title")}", new[]
    {
        F.Text("reply", "Message to the author (optional)", i.Txt("reply")),
    }, Label(status), async v =>
    {
        var err = await Send($"/api/ideas/{i.Txt("id")}/status", new JsonObject { ["status"] = status, ["reply"] = v.Txt("reply") }, "Saved — the author was told");
        if (err == "" && status == "done") U.Celebrate();
        return err;
    }, 460);
}
