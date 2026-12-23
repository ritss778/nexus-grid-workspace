// Weekly pulse (web: pages/Pulse.tsx): one anonymous question per week, 8-week mood chart, department breakdown for managers.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/pulse")]
public partial class PulsePage : Live
{
    protected override string Title => "Weekly pulse"; protected override string HeadIcon => "lucide:heart-pulse"; protected override double Every => 120;
    public static readonly (int score, string emoji, string label, string color)[] Faces =
    {
        (3, "😀", "Good", "#30d158"),
        (2, "😐", "OK", "#ffd60a"),
        (1, "🙁", "Not great", "#ff453a"),
    };
    int _score; readonly JsonObject _f = new() { ["comment"] = "" };
    protected override Task Load() => Get("d", "/api/pulse");

    protected override void View(U u)
    {
        var d = D["d"]; int minGroup = d.Num("min_group"); bool done = d.IsOn("done");
        u.Header("Weekly pulse", "One question a week. Anonymous: nobody can see who answered what.", "lucide:heart-pulse");

        u.Panel("How was your week?", "", p =>
        {
            if (done) p.Faint("Thanks for answering this week. A new question opens on Monday.");
            else
            {
                p.Row(Faces.Select(f => (Control?)U.Btn($"{f.emoji} {f.label}", () => { _score = f.score; Redraw(); }, "", _score == f.score ? "primary" : "")).ToArray());
                p.Fields(_f, F.Area("comment", "Anything to add? (optional, anonymous)", _f.Txt("comment"), "What would make next week better?"));
                p.Row(U.Primary("Send", () => _ = Submit(), "lucide:send", _score > 0));
            }
        }, done ? U.Badge("answered", "ok") : null);

        var trend = d.Rows("company");
        u.Panel("Company mood", $"last 8 weeks · shown when {minGroup}+ people answered", p =>
        {
            if (trend.Count == 0) { p.Faint("No data yet."); return; }
            var labels = trend.Select(t => { var w = t.Txt("week"); return w.Length > 5 ? w[5..] : w; }).ToArray();
            var values = trend.Select(t => t["score"] == null ? 0.0 : t.Dbl("score")).ToArray();
            p.Chart(ChartKind.Columns, labels, new[] { ("Score", values) }, 190, v => $"{v:0}/100");
            p.Row(trend.Select(t =>
            {
                var w = t.Txt("week"); var wk = w.Length > 5 ? w[5..] : w;
                if (t["score"] == null) return (Control?)U.Badge($"{wk}: –");
                int sc = t.Num("score");
                return (Control?)U.Badge($"{wk}: {sc}/100 ({t.Num("n")})", sc >= 66 ? "ok" : sc >= 40 ? "warn" : "crit");
            }).ToArray());
        });

        if (d.IsOn("manager")) u.Panel("This week by department", "management only", p =>
        {
            var depts = d.Rows("departments");
            p.Items(depts, (i, x) =>
            {
                bool hasN = x["n"] != null;
                var sub = !hasN ? $"fewer than {minGroup} answers — hidden to protect anonymity" : $"{x.Num("n")} answers · 😀 {x.Num("good")} · 😐 {x.Num("ok")} · 🙁 {x.Num("bad")}";
                Control? badge = x["score"] == null ? null : U.Badge($"{x.Num("score")}/100", x.Num("score") >= 66 ? "ok" : x.Num("score") >= 40 ? "warn" : "crit");
                i.Item(x.Txt("dept"), sub, null, null, badge);
            }, "No answers yet this week.");
            var comments = d.List("comments").Select(c => c?.ToString() ?? "").Where(c => c != "").ToList();
            if (comments.Count > 0)
            {
                p.H("Anonymous comments");
                foreach (var c in comments) p.Item(c, "");
            }
        });
    }

    async Task Submit()
    {
        if (_score <= 0) return;
        if (await Do("/api/pulse", new JsonObject { ["score"] = _score, ["comment"] = _f.Txt("comment") }, "Thanks — answered anonymously 💬 +2 points"))
        {
            _score = 0; _f["comment"] = ""; Redraw();
        }
    }
}
