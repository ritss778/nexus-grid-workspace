// Polls (web: pages/Polls.tsx): quick questions to everyone; one vote each; anonymous results after voting.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/polls")]
public partial class PollsPage : Live
{
    protected override string Title => "Polls"; protected override string HeadIcon => "lucide:bar-chart-2"; protected override double Every => 30;
    readonly Dictionary<int, HashSet<int>> _pick = new();
    protected override Task Load() => Get("d", "/api/polls");

    protected override void View(U u)
    {
        var d = D["d"]; var items = d.Rows("items"); bool maker = d.IsOn("maker");
        u.Header("Polls", "Quick questions to the whole company. One vote each; results are anonymous.", "lucide:bar-chart-2",
            maker ? U.Primary("New poll", NewPoll, "lucide:plus") : null);
        if (items.Count == 0) { u.Panel("", "", p => p.Empty("No polls yet.")); return; }
        foreach (var p in items)
        {
            int id = p.Num("id"), voters = p.Num("voters"); bool closed = p.IsOn("closed"), multi = p.IsOn("multi"), showRes = p["counts"] is JsonArray;
            var mine = p.List("mine").Select(x => x?.GetValue<int>() ?? -1).Where(x => x >= 0).ToList();
            var counts = p.List("counts").Select(x => x?.GetValue<int>() ?? 0).ToList();
            var opts = p.List("options").Select(x => x?.ToString() ?? "").ToList();
            int total = counts.Sum(), max = counts.Count > 0 ? Math.Max(counts.Max(), 1) : 1;
            if (!_pick.TryGetValue(id, out var sel)) _pick[id] = sel = new();
            var badge = closed ? U.Badge("closed", "muted") : mine.Count > 0 ? U.Badge("you voted", "ok") : U.Badge("open", "warn");
            u.Panel(p.Txt("question"), "", pr =>
            {
                for (int i = 0; i < opts.Count; i++)
                {
                    int idx = i; string opt = opts[i]; bool isMine = mine.Contains(idx);
                    if (showRes)
                    {
                        int c = idx < counts.Count ? counts[idx] : 0;
                        string right = $"{c}" + (total > 0 ? $" · {(int)Math.Round((double)c / total * 100)}%" : "");
                        pr.Progress(opt + (isMine ? " ✓" : ""), total > 0 ? (double)c / max * 100 : 0, right, isMine ? "ok" : "accent");
                    }
                    else
                    {
                        bool on = sel.Contains(idx);
                        var ic = multi ? (on ? "lucide:square-check" : "lucide:square") : (on ? "lucide:circle-dot" : "lucide:circle");
                        pr.Add(pr.Card(c =>
                        {
                            var r = K.H(10); r.AddChild(Icons.Rect(ic, 16, on ? P.Accent : P.Muted)); r.AddChild(U.Wrap(opt, 13.5f, P.Text, on ? 600 : 400));
                            c.Add(r);
                        }, () =>
                        {
                            if (multi) { if (!sel.Remove(idx)) sel.Add(idx); }
                            else { sel.Clear(); sel.Add(idx); }
                            Redraw();
                        }, on ? "accent" : ""));
                    }
                }
                var foot = Fmt.Join(p.Txt("by"), $"{voters} vote{(voters == 1 ? "" : "s")}", multi ? "pick several" : "",
                    !closed && p.Txt("closes") is { Length: > 0 } cl ? $"closes {Fmt.Day(cl)}" : "");
                pr.Bar(U.M(foot, 12),
                    !closed && mine.Count == 0 ? U.Btn("Vote", () => _ = Vote(id), "", "sm primary", sel.Count > 0) : null,
                    !closed && maker ? U.Small("Close poll", () => Ask("Close poll", $"Close “{p.Txt("question")}” so no more votes are counted?", "Close poll", () => Do($"/api/polls/{id}/close", null, "Poll closed"))) : null);
            }, badge);
        }
    }

    Task Vote(int id)
    {
        if (!_pick.TryGetValue(id, out var sel) || sel.Count == 0) return Task.CompletedTask;
        var opts = new JsonArray(sel.OrderBy(x => x).Select(x => (JsonNode)x).ToArray());
        return Do($"/api/polls/{id}/vote", new JsonObject { ["options"] = opts }, "Vote counted");
    }

    void NewPoll() => Form.Open("New poll", new[]
    {
        F.Text("question", "Question", "").Req(),
        F.Area("options", "Options (one per line)", "", "Option 1\nOption 2").Req().Note("Add between 2 and 10 options, one per line."),
        F.Row(F.Num("days", "Closes after (days, 0 = never)", 7).Limits(0, 90), F.Check("multi", "Allow several answers", false)),
    }, "Publish", v =>
    {
        var q = v.Txt("question").Trim();
        var opts = v.Txt("options").Split('\n').Select(s => s.Trim()).Where(s => s != "").Take(10).ToList();
        if (q.Length < 3) return Task.FromResult("Question must be at least 3 characters.");
        if (opts.Count < 2) return Task.FromResult("Add at least 2 options.");
        var body = new JsonObject
        {
            ["question"] = q,
            ["options"] = new JsonArray(opts.Select(o => (JsonNode)o).ToArray()),
            ["multi"] = v.IsOn("multi"),
            ["days"] = (int)Math.Clamp(Math.Round(v.Dbl("days")), 0, 90),
        };
        return Send("/api/polls", body, "Poll published");
    }, 520);
}
