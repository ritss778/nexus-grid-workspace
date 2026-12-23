// Ecosystem overview (web: pages/Ecosystem.tsx): every app and service of the company stack, status, sign-in and links.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/ecosystem")]
public partial class EcosystemPage : Live
{
    static readonly string[] Groups = { "Identity", "Work", "Knowledge", "Devices", "Network", "Monitoring", "Automation" };
    static readonly Dictionary<string, string> Colours = new()
    {
        ["Identity"] = "#8e8cff", ["Work"] = "#5ac8fa", ["Knowledge"] = "#30d158",
        ["Devices"] = "#ff6a88", ["Network"] = "#64d2ff", ["Monitoring"] = "#ff9f0a", ["Automation"] = "#bf5af2"
    };
    string? _sel;
    protected override string Title => "Ecosystem"; protected override string HeadIcon => "lucide:network"; protected override double Every => 30;
    protected override Task Load() => Get("d", "/api/ecosystem/overview");

    void OpenRoute(string r)
    {
        if (r.StartsWith("ext:"))
        {
            var url = r[4..];
            if (url.StartsWith("https://") || url.StartsWith("http://") || url.StartsWith("mailto:"))
                Native.Launch.External(url);
        }
        else if (r != "") Go?.Invoke(r);
    }

    protected override void View(U u)
    {
        var d = D["d"]; var apps = d.Rows("apps"); var down = d.List("down").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var flows = d.Rows("flows"); int checkedN = d.Num("checked"), upN = d.Num("up");
        var by = apps.GroupBy(a => a.Txt("id")).ToDictionary(g => g.Key, g => g.First());
        var cur = _sel != null && by.TryGetValue(_sel, out var c0) ? c0 : null;
        var rel = new HashSet<string>();
        List<string> connected = new();
        if (cur != null)
        {
            var cid = cur.Txt("id");
            rel.Add(cid);
            foreach (var l in cur.List("links").Select(x => x?.ToString() ?? "").Where(x => x != "")) { rel.Add(l); connected.Add(l); }
            foreach (var a in apps.Where(a => a.List("links").Any(x => x?.ToString() == cid))) { var aid = a.Txt("id"); rel.Add(aid); connected.Add(aid); }
            connected = connected.Distinct().Where(id => by.ContainsKey(id)).ToList();
        }

        u.Header("Ecosystem", $"{apps.Count} apps working together{(checkedN > 0 ? $" · {upN} of {checkedN} monitored are up" : "")}. Tap one to see what it is connected to.", "lucide:network");
        if (down.Count > 0) u.Note($"Not answering right now: {string.Join(", ", down)}.", "crit");

        foreach (var g in Groups)
        {
            var grp = apps.Where(a => a.Txt("group") == g).ToList();
            if (grp.Count == 0) continue;
            var gc = Tokens.Hex(Colours.GetValueOrDefault(g, "#64d2ff"));
            var gv = K.V(10);
            var gh = K.H(10);
            var stripe = new Panel { CustomMinimumSize = new Vector2(4, 18), MouseFilter = MouseFilterEnum.Ignore, SizeFlagsVertical = SizeFlags.ShrinkCenter };
            stripe.AddThemeStyleboxOverride("panel", K.Box(gc, 2));
            gh.AddChild(stripe);
            var gLbl = K.Text(g.ToUpperInvariant(), 12.5f, P.Muted, 700);
            gLbl.LabelSettings.FontSize = 12;
            gh.AddChild(gLbl);
            gh.AddChild(K.Text($"{grp.Count}", 11.5f, P.SubText, 600));
            gv.AddChild(gh);

            var grid = new AutoGrid(250, 10);
            foreach (var a in grp)
            {
                var aid = a.Txt("id"); var route = a.Txt("route"); bool isSel = _sel == aid; bool dim = _sel != null && !rel.Contains(aid);
                bool hasUp = a["up"] is JsonValue jv && jv.TryGetValue<bool>(out _); bool isUp = a.IsOn("up");
                var cv = K.V(4);
                var top = K.H(9);
                top.AddChild(U.SoftTile("lucide:app-window", gc, 32, 9, 16));
                top.AddChild(U.T(a.Txt("name"), 14, 650).Ellipsis());
                if (hasUp)
                {
                    var dot = U.Dot(isUp ? "ok" : "crit", 9);
                    dot.TooltipText = isUp ? "Running" : "Not answering";
                    top.AddChild(dot);
                }
                cv.AddChild(top);
                cv.AddChild(U.Wrap(a.Txt("what"), 12.5f, P.Muted));
                cv.AddChild(U.M($"{a.Txt("where")} · sign-in: {a.Txt("signin")}", 11.5f));
                cv.AddChild(K.Pad(0, 4, 0, 0, U.Small("Open", () => OpenRoute(route), "lucide:external-link")));

                var normal = K.Box(Tokens.Mix(P.CardSoft, gc, isSel ? 0.22f : 0.08f), 20, Tokens.With(gc, isSel ? 0.65f : 0.35f), 1, 14, 12);
                var hover = K.Box(Tokens.Mix(P.CardSoft, gc, isSel ? 0.26f : 0.14f), 20, Tokens.With(gc, 0.7f), 1, 14, 12);
                var card = new Hit { Normal = normal, Hover = hover, Click = () => { _sel = _sel == aid ? null : aid; Redraw(); } };
                card.AddChild(cv);
                card.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                if (dim) card.Modulate = new Color(1, 1, 1, 0.35f);
                grid.AddChild(card);
            }
            gv.AddChild(grid);
            var panel = K.Panel(Parts.GlassBox(14, 14, 12), gv);
            panel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            u.Add(panel);
        }

        if (cur != null)
        {
            u.Panel(cur.Txt("name"), "connected to", p =>
            {
                if (connected.Count == 0) p.Faint("Works on its own.");
                else p.Row(connected.Select(id => { var id1 = id; return U.Small(by[id1].Txt("name"), () => { _sel = id1; Redraw(); }); }).ToArray());
            });
        }

        u.Panel("How the pieces work together", "", p => p.Items(flows, (i, f) => i.Item(f.Txt("name"), f.Txt("text")), "No flows."));
    }
}
