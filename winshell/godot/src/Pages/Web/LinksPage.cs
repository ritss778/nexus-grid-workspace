// Company links (web: pages/Links.tsx): grouped websites everyone needs, with editing for authorised users.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/links")]
public partial class LinksPage : Live
{
    protected override string Title => "Company links"; protected override string HeadIcon => "lucide:link"; protected override double Every => 120;
    string _q = "";
    static string Host(string url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.Host.StartsWith("www.") ? u.Host[4..] : u.Host : url;
    protected override Task Load() => Get("d", "/api/links");

    protected override void View(U u)
    {
        var d = D["d"]; bool editor = d.IsOn("editor"); var all = d.Rows("items");
        var cats = all.Select(x => x.Txt("category")).Where(x => x != "").Distinct().ToList();
        var filtered = all.Where(l => _q == "" || $"{l.Txt("title")} {l.Txt("note")} {l.Txt("category")} {l.Txt("url")}".Contains(_q, StringComparison.OrdinalIgnoreCase)).ToList();
        var groups = filtered.GroupBy(l => l.Txt("category")).ToList();
        u.Header("Company links", "The websites and tools everyone needs, in one place.", "lucide:link",
            u.Search("q", "Find a link…", _q, s => { _q = s; Redraw(); }, 240),
            editor ? U.Primary("Add a link", () => Edit(null, cats), "lucide:plus") : null);
        if (groups.Count == 0)
        {
            u.Panel("", "", p => p.Empty(_q != "" ? "Nothing matches." : editor ? "No links yet — press Add a link." : "Nothing here yet."));
            return;
        }
        foreach (var g in groups)
        {
            var list = g.ToList();
            u.Panel(g.Key, $"{list.Count}", p => p.Grid(250, list.Select(l =>
            {
                var url = l.Txt("url"); var title = l.Txt("title"); var em = l.Txt("emoji"); var sub = l.Txt("note") is { Length: > 0 } n ? n : Host(url);
                var badgeText = em != "" ? em : title.Length > 0 ? title[..1].ToUpperInvariant() : "·";
                return p.Card(c => c.Bar(
                    Row(badgeText, title, sub),
                    editor ? U.Icon("lucide:pencil", $"Edit {title}", () => Edit(l, cats), 28) : null,
                    editor ? U.Icon("lucide:trash-2", $"Remove {title}", () => Ask("Remove link", $"Remove “{title}” from Company links?", "Remove", () => Do($"/api/links/{l.Txt("id")}", null, "Link removed", "DELETE")), 28) : null),
                    () => { if (url != "") Native.Launch.External(url); });
            })));
        }
    }

    static Control Row(string mark, string title, string sub)
    {
        var r = K.H(10); var m = K.Panel(K.Box(P.Bg2, 8, P.Line), K.Text(mark, 15, P.Text, 700)); m.CustomMinimumSize = new Vector2(34, 34);
        var v = K.V(2); v.SizeFlagsHorizontal = SizeFlags.ExpandFill; v.AddChild(K.Text(title, 13.5f, P.Text, 650).Ellipsis()); v.AddChild(K.Text(sub, 12, P.Muted).Ellipsis());
        r.AddChild(m); r.AddChild(v); return r;
    }

    void Edit(JsonNode? l, List<string> cats) => Form.Open(l == null ? "Add a link" : "Edit link", new[]
    {
        F.Text("title", "Name", l.Txt("title")).Req(),
        F.Text("url", "Address", l.Txt("url"), "https://…").Req(),
        F.Row(F.Text("category", "Group", l == null ? "General" : l.Txt("category")).Note(cats.Count > 0 ? $"Groups: {string.Join(", ", cats)}" : ""),
            F.Text("emoji", "Emoji (optional)", l.Txt("emoji")),
            F.Num("sort", "Order", l == null ? 100 : l.Dbl("sort"))),
        F.Text("note", "Short note (optional)", l.Txt("note")),
    }, "Save", v =>
    {
        var body = new JsonObject
        {
            ["title"] = v.Txt("title").Trim(),
            ["url"] = v.Txt("url").Trim(),
            ["category"] = v.Txt("category").Trim(),
            ["note"] = v.Txt("note").Trim(),
            ["emoji"] = v.Txt("emoji").Trim(),
            ["sort"] = v.Dbl("sort") == 0 ? 100 : (int)Math.Round(v.Dbl("sort")),
        };
        return l == null ? Send("/api/links", body) : Send($"/api/links/{l.Txt("id")}", body, "Saved", "PUT");
    }, 500);
}
