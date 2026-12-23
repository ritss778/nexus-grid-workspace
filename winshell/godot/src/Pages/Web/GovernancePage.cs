// Management register (web: pages/Governance.tsx): risks with a 5x5 heat map and decisions, per division.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/governance")]
public partial class GovernancePage : Live
{
    static (string id, string label)[] DivLabels => Site.Divisions;
    static readonly (string id, string label)[] Statuses = { ("open", "Open"), ("watch", "Watching"), ("closed", "Closed") };
    static readonly string[] Lv = { "", "Very low", "Low", "Medium", "High", "Very high" };
    string _tab = "risks";
    string? _div;
    (int lik, int imp)? _cell;
    bool _showClosed;
    protected override string Title => "Management register"; protected override string HeadIcon => "lucide:briefcase";
    protected override Task Load() => Get("d", "/api/govern");

    static string Band(int s) => s >= 15 ? "crit" : s >= 6 ? "warn" : "ok";
    static string DivName(string d) => DivLabels.FirstOrDefault(x => x.id == d).label ?? (d != "" ? d : "Whole group");
    static string StatusName(string s) => Statuses.FirstOrDefault(x => x.id == s).label ?? s;

    
    static string FmtShortDay(string? iso)
    {
        var dt = Fmt.D(iso);
        if (dt == null) return "";
        return dt.Value.ToString(dt.Value.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", System.Globalization.CultureInfo.InvariantCulture);
    }

    static Control DivChips(string cur, Action<string> pick, IEnumerable<(string id, string label)> items)
    {
        var f = new HFlowContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        f.AddThemeConstantOverride("h_separation", 6);
        f.AddThemeConstantOverride("v_separation", 6);
        foreach (var (id, label) in items)
        {
            bool on = id == cur;
            var rawKey = id == "__all__" ? "" : id == "__group__" ? "" : id;
            var dotColor = Tokens.Hex(Site.Color(rawKey));
            var h = new Hit
            {
                Normal = K.Box(on ? Tokens.With(P.Accent, 0.14f) : P.Bg2, 999, on ? Tokens.Mix(P.Line, P.Accent, 0.45f) : P.Line),
                Hover = K.Box(on ? Tokens.With(P.Accent, 0.18f) : P.CardSoft, 999, P.LineHi),
                CustomMinimumSize = new Vector2(0, 30),
            };
            var r = K.H(6);
            if (id != "__all__")
            {
                var dot = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter };
                dot.AddThemeStyleboxOverride("panel", K.Box(dotColor, 4));
                r.AddChild(dot);
            }
            r.AddChild(K.Text(label, 12.5f, on ? Tokens.Mix(P.Accent, P.Text, 0.35f) : P.Text2, 600));
            h.AddChild(K.Pad(10, 0, 10, 0, r));
            var i = id;
            h.Click = () => pick(i);
            f.AddChild(h);
        }
        return f;
    }

    string FirstDiv(List<string> divs) => _div ?? divs.FirstOrDefault(x => x != "") ?? divs.FirstOrDefault() ?? "";

    protected override void View(U u)
    {
        var d = D["d"];
        var allRisks = d.Rows("risks"); var allDecs = d.Rows("decisions");
        var divs = d.List("divisions").Select(x => x?.ToString() ?? "").ToList();
        var risks = allRisks.Where(r => (_div == null || r.Txt("division") == _div) && (_showClosed || r.Txt("status") != "closed")).ToList();
        var shown = _cell is { } cl ? risks.Where(r => r.Num("likelihood") == cl.lik && r.Num("impact") == cl.imp).ToList() : risks;
        var decs = allDecs.Where(x => _div == null || x.Txt("division") == _div).ToList();

        u.Header("Management register", "What could go wrong and what's being done, and what was decided, by whom and why.", "lucide:briefcase",
            U.Primary(_tab == "risks" ? "Add risk" : "Record decision", () => { if (_tab == "risks") EditRisk(null, divs); else EditDec(null, divs); }, "lucide:plus"));

        var chips = new List<(string id, string label)> { ("__all__", "All") };
        chips.AddRange(divs.Select(x => (x == "" ? "__group__" : x, DivName(x))));
        u.Bar(
            U.Seg(_tab, t => { _tab = t; Redraw(); }, ("risks", $"Risks · {allRisks.Count(r => r.Txt("status") != "closed")}"), ("decisions", $"Decisions · {allDecs.Count}")),
            divs.Count > 1 ? DivChips(_div == null ? "__all__" : _div == "" ? "__group__" : _div, id => { _div = id == "__all__" ? null : id == "__group__" ? "" : id; Redraw(); }, chips) : null);

        if (_tab == "risks")
        {
            u.Panel("Heat map", "across: how likely · down: how bad", p =>
            {
                var g = new GridContainer { Columns = 6 };
                g.AddThemeConstantOverride("h_separation", 4); g.AddThemeConstantOverride("v_separation", 4);
                for (int imp = 5; imp >= 1; imp--)
                {
                    var ax = U.M($"{imp}", 12); ax.HorizontalAlignment = HorizontalAlignment.Center; ax.CustomMinimumSize = new Vector2(24, 38); g.AddChild(ax);
                    for (int lik = 1; lik <= 5; lik++)
                    {
                        int l1 = lik, i1 = imp;
                        int n = risks.Count(r => r.Num("likelihood") == l1 && r.Num("impact") == i1);
                        bool on = _cell is { } c0 && c0.lik == l1 && c0.imp == i1;
                        var b = U.Tone(Band(l1 * i1)) ?? P.Accent;
                        var h = new Hit
                        {
                            Normal = K.Box(on ? Tokens.With(b, 0.36f) : Tokens.With(b, n > 0 ? 0.22f : 0.08f), 6, on ? b : Tokens.With(b, 0.35f)),
                            Hover = K.Box(Tokens.With(b, 0.32f), 6, b),
                            Tip = $"Likelihood {Lv[l1]}, impact {Lv[i1]}: {n} risk{(n == 1 ? "" : "s")}",
                            Click = (n > 0 || on) ? () => { _cell = on ? null : (l1, i1); Redraw(); } : null,
                        };
                        var lbl = U.T(n > 0 ? $"{n}" : "", 13, 700, P.Text); lbl.HorizontalAlignment = HorizontalAlignment.Center;
                        h.AddChild(lbl); h.CustomMinimumSize = new Vector2(54, 38);
                        g.AddChild(h);
                    }
                }
                g.AddChild(K.Spacer(24, 20));
                for (int l = 1; l <= 5; l++) { var ax = U.M($"{l}", 12); ax.HorizontalAlignment = HorizontalAlignment.Center; g.AddChild(ax); }
                p.Add(g);
                if (_cell != null) p.Row(U.Small("Show all", () => { _cell = null; Redraw(); }));
            }, U.T("Show closed", 12.5f, 500), U.Switch(_showClosed, on => { _showClosed = on; Redraw(); }));

            if (shown.Count == 0)
                u.Panel("", "", p => p.Empty(allRisks.Count > 0 ? "No risks match" : "No risks recorded yet", "Add what could hurt the business: supply, safety, money, people, systems.", "lucide:shield"));
            else
                u.Panel("", "", p => p.Items(shown, (i, r) =>
                {
                    int score = r.Num("score"); int id = r.Num("id"); var title = r.Txt("title");
                    var mit = r.Txt("mitigation"); var rev = r.Txt("review");
                    var sub = Fmt.Join(
                        r.Txt("owner") is { Length: > 0 } ow ? $"Owner: {ow}" : "",
                        rev != "" ? $"Look again {FmtShortDay(rev)}" : "",
                        mit != "" ? $"Doing: {(mit.Length > 90 ? mit[..90] + "…" : mit)}" : "");
                    if (sub == "") sub = "No owner or plan yet";
                    i.Item(title, sub, U.Badge($"{score}", Band(score)), () => EditRisk(r, divs),
                        U.Badge(DivName(r.Txt("division"))),
                        U.Badge(StatusName(r.Txt("status")), r.Txt("status") == "open" ? "accent" : ""),
                        U.Icon("lucide:trash-2", "Delete risk", () => Ask("Delete risk", $"Delete “{title}”? This can't be undone.", "Delete", () => Do($"/api/govern/risks/{id}", null, "Deleted.", "DELETE")), 30));
                }));
        }
        else
        {
            if (decs.Count == 0)
                u.Panel("", "", p => p.Empty("No decisions recorded yet", "Write down what was decided, why and by whom, so nobody has to remember.", "lucide:briefcase"));
            else
                u.Panel("", "", p => p.Items(decs, (i, x) =>
                {
                    int id = x.Num("id"); var title = x.Txt("title");
                    var sub = Fmt.Join(x.Txt("decision"), x.Txt("decided_by") is { Length: > 0 } by ? $"Decided by {by}" : "");
                    i.Item(title, sub, null, () => EditDec(x, divs),
                        U.Badge(FmtShortDay(x.Txt("day"))),
                        U.Badge(DivName(x.Txt("division"))),
                        U.Icon("lucide:trash-2", "Delete decision", () => Ask("Delete decision", $"Delete “{title}”? This can't be undone.", "Delete", () => Do($"/api/govern/decisions/{id}", null, "Deleted.", "DELETE")), 30));
                }));
        }
    }

    void EditRisk(JsonNode? r, List<string> divs)
    {
        var scoreOpts = Enumerable.Range(1, 5).Select(n => (n.ToString(), $"{n} · {Lv[n]}")).ToList();
        var fields = new List<FormField>
        {
            F.Text("title", "What could go wrong?", r.Txt("title"), "e.g. Furnace lining fails before the planned stop").Req(),
            F.Area("detail", "Details", r.Txt("detail")),
            F.Row(
                F.Select("likelihood", "How likely", scoreOpts, (r != null ? r.Num("likelihood") : 3).ToString()),
                F.Select("impact", "How bad", scoreOpts, (r != null ? r.Num("impact") : 3).ToString())),
            F.Row(
                F.Text("owner", "Owner", r.Txt("owner"), "Who watches it"),
                F.Select("status", "Status", Statuses, r.Txt("status", "open")),
                F.Date("review", "Look again on", r.Txt("review"))),
            F.Area("mitigation", "What's being done about it", r.Txt("mitigation")),
        };
        if (divs.Count > 1)
            fields.Add(F.Select("division", "Division", divs.Select(x => (x == "" ? "__group__" : x, DivName(x))), (r != null ? r.Txt("division") : FirstDiv(divs)) is { Length: > 0 } dv ? dv : "__group__"));
        Form.Open(r != null ? "Risk" : "Add risk", fields.ToArray(), "Save", v =>
        {
            if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Title must be at least 3 characters.");
            var dv = divs.Count > 1 ? v.Txt("division") : FirstDiv(divs);
            if (dv == "__group__") dv = "";
            var body = new JsonObject
            {
                ["division"] = dv,
                ["title"] = v.Txt("title").Trim(),
                ["detail"] = v.Txt("detail"),
                ["likelihood"] = int.Parse(v.Txt("likelihood", "3")),
                ["impact"] = int.Parse(v.Txt("impact", "3")),
                ["owner"] = v.Txt("owner"),
                ["mitigation"] = v.Txt("mitigation"),
                ["status"] = v.Txt("status", "open"),
                ["review"] = v.Txt("review") is { Length: > 0 } rv ? rv : null,
            };
            return r != null
                ? Send($"/api/govern/risks/{r.Num("id")}", body, "Risk updated.", "PUT")
                : Send("/api/govern/risks", body, "Risk added.");
        }, 620);
    }

    void EditDec(JsonNode? x, List<string> divs)
    {
        var fields = new List<FormField>
        {
            F.Text("title", "Title", x.Txt("title"), "e.g. Move the warehouse to the new site").Req(),
            F.Area("context", "Why it came up", x.Txt("context")),
            F.Area("decision", "What was decided", x.Txt("decision")).Req(),
            F.Row(
                F.Text("decided_by", "Decided by", x.Txt("decided_by"), "Names or the meeting"),
                F.Date("day", "Date", x != null ? x.Txt("day") : Fmt.Iso(DateTime.Today)).Req()),
        };
        if (divs.Count > 1)
            fields.Add(F.Select("division", "Division", divs.Select(d => (d == "" ? "__group__" : d, DivName(d))), (x != null ? x.Txt("division") : FirstDiv(divs)) is { Length: > 0 } dv ? dv : "__group__"));
        Form.Open(x != null ? "Decision" : "Record a decision", fields.ToArray(), "Save", v =>
        {
            if (v.Txt("title").Trim().Length < 3 || v.Txt("decision").Trim().Length < 3 || v.Txt("day") == "")
                return Task.FromResult("Please enter a title, what was decided, and a date.");
            var dv = divs.Count > 1 ? v.Txt("division") : FirstDiv(divs);
            if (dv == "__group__") dv = "";
            var body = new JsonObject
            {
                ["division"] = dv,
                ["title"] = v.Txt("title").Trim(),
                ["context"] = v.Txt("context"),
                ["decision"] = v.Txt("decision"),
                ["decided_by"] = v.Txt("decided_by"),
                ["day"] = v.Txt("day"),
            };
            return x != null
                ? Send($"/api/govern/decisions/{x.Num("id")}", body, "Decision updated.", "PUT")
                : Send("/api/govern/decisions", body, "Decision recorded.");
        }, 620);
    }
}
