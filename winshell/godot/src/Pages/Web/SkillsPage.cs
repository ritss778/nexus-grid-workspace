// Skills directory (web: pages/Skills.tsx): find colleagues by skill and manage your own skill list.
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

[Route("/skills")]
public partial class SkillsPage : Live
{
    protected override string Title => "Skills directory"; protected override string HeadIcon => "lucide:sparkles";
    string _q = ""; readonly JsonObject _f = new() { ["name"] = "", ["level"] = "2", ["note"] = "" };
    protected override Task Load() { var t = _q.Trim(); return Get("d", "/api/skills" + (t != "" ? "?q=" + Uri.EscapeDataString(t) : "")); }
    static string Lv(JsonNode? d, int n) { var s = d?["levels"]?[n.ToString()]?.ToString() ?? ""; return s != "" ? s : n switch { 1 => "Learning", 2 => "Good", 3 => "Expert", _ => "" }; }
    static Control Dots(int level)
    {
        var r = K.H(3);
        for (int i = 1; i <= 3; i++) r.AddChild(U.Dot(i <= level ? "accent" : "", 7));
        return r;
    }

    static Label CapsHead(string text)
    {
        var l = K.Text(text.ToUpperInvariant(), 11.5f, P.Muted, 700);
        l.LabelSettings.Font = Fonts.Tight(700, 1);
        return l;
    }

    protected override void View(U u)
    {
        var d = D["d"]; var dq = _q.Trim();
        u.Header("Skills directory", "Find colleagues who know something, and list what you know so they can find you.", "lucide:sparkles");
        u.BigSearch("q", "Who knows… French, welding, AutoCAD, first aid", _q, s => { _q = s; _ = Reload(); });

        if (dq != "")
        {
            var res = d.Rows("results");
            if (res.Count == 0)
            {
                var ev = K.V(0);
                u.In(ev, true).Empty($"Nobody has listed “{dq}” yet", "Try a shorter word, or ask in chat.", "lucide:search");
                u.Add(K.Panel(Parts.GlassBox(12), ev));
            }
            else u.Grid(260, res.Select(h => u.Card(c =>
            {
                int lv = h.Num("level");
                c.Bar(U.T(h.Txt("name"), 14, 650), Dots(lv));
                if (h.Txt("title") != "") c.Faint(h.Txt("title"));
                c.Row(U.Badge(h.Txt("skill"), "accent"), U.M(Lv(d, lv), 12));
                if (h.Txt("note") != "") c.Faint(h.Txt("note"));
            })));
        }
        else
        {
            var pop = d.Rows("popular");
            if (pop.Count > 0)
            {
                u.Add(CapsHead("Popular here"));
                var fl = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
                fl.AddThemeConstantOverride("h_separation", 6);
                fl.AddThemeConstantOverride("v_separation", 6);
                foreach (var p in pop)
                {
                    var name = p.Txt("name");
                    var chip = new Hit { Normal = K.Box(P.CardSoft, 16, P.Line), Hover = K.Box(Tokens.With(P.Accent, 0.14f), 16, Tokens.With(P.Accent, 0.4f)), Click = () => { _q = name; _ = Reload(); }, CustomMinimumSize = new Vector2(0, 32) };
                    chip.AddChild(K.Pad(12, 0, 12, 0, K.Text($"{name} · {p.Num("count")}", 12.5f, P.Text2, 600)));
                    fl.AddChild(chip);
                }
                u.Add(fl);
            }
        }

        u.Panel("", "", p =>
        {
            p.Add(CapsHead("My skills"));
            var mine = d.Rows("mine");
            if (mine.Count == 0) p.Faint("You haven't listed any skills yet. Languages, machines, software, licences: anything a colleague might need.");
            else p.Row(mine.Select(s =>
            {
                int id = s.Num("id"), lv = s.Num("level"); var name = s.Txt("name");
                var box = K.H(6); box.AddChild(U.T(name, 13, 600)); box.AddChild(Dots(lv));
                box.AddChild(U.Icon("lucide:x", $"Remove {name}", () => _ = Do($"/api/skills/{id}", null, $"Removed {name}.", "DELETE"), 22));
                var pn = K.Panel(K.Box(P.CardSoft, 16, P.Line, 1, 10, 5), box); pn.TooltipText = s.Txt("note");
                return (Control?)pn;
            }).ToArray());

            var suggest = d.List("suggest").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            var lvOpts = new[] { 1, 2, 3 }.Select(n => (n.ToString(), Lv(d, n))).ToList();
            var fields = new[]
            {
                F.Row(
                    F.Suggest("name", "Skill", suggest, _f.Txt("name"), "e.g. French").Req(),
                    F.Select("level", "Level", lvOpts, _f.Txt("level", "2")),
                    F.Text("note", "Note (optional)", _f.Txt("note"), "e.g. certified 2024")),
            };
            var add = U.Primary("Add", () => _ = AddSkill(fields), "lucide:plus"); add.CustomMinimumSize = new Vector2(0, 36); var form = K.V(0); p.In(form).Fields(_f, fields); var at = K.V(0); at.Alignment = BoxContainer.AlignmentMode.End; at.AddChild(add); p.Add(U.Side(10, (form, 3), (at, 1)));
            var hint = K.H(6); hint.AddChild(Icons.Rect("lucide:info", 13, P.Muted)); hint.AddChild(U.Wrap("Colleagues in your division and head office can find you by these.", 12.5f, P.Muted)); p.Add(hint);
        });
    }

    async Task AddSkill(FormField[] fields)
    {
        var err = U.Check(_f, fields);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        var name = _f.Txt("name").Trim();
        if (name.Length < 2) { Overlay.I.Toast("Skill must be at least 2 characters.", true); return; }
        int lv = int.TryParse(_f.Txt("level"), out var n) ? n : 2;
        if (await Do("/api/skills", new JsonObject { ["name"] = name, ["level"] = lv, ["note"] = _f.Txt("note") }, "Added to your skills."))
        {
            _f["name"] = ""; _f["level"] = "2"; _f["note"] = ""; Redraw();
        }
    }
}
