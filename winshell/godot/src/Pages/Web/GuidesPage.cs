// How-to guides (web: pages/Guides.tsx): categories, search, step-by-step cards filtered by account access, local step progress.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/guides")]
public partial class GuidesPage : Live
{
    protected override string Title => "How to"; protected override string HeadIcon => "lucide:book-open";
    sealed record Guide(string Cat, string Icon, string Title, string Who, string Summary, string[] Steps, string Tip);
    string _cat = "All", _q = "", _open = "";
    bool _init;
    readonly Dictionary<string, HashSet<int>> _done = new();
    protected override Task Load() => Task.CompletedTask;

    void InitOnce()
    {
        if (_init) return;
        _init = true;
        var c = Q("cat"); if (c != "") _cat = c;
        _q = Q("q");
        _open = Q("g");
        try
        {
            if (JsonNode.Parse(Local.Get("nexus-guides-done", "{}")) is JsonObject obj)
                foreach (var kv in obj)
                    _done[kv.Key] = new HashSet<int>((kv.Value as JsonArray ?? new()).Select(x => x?.GetValue<int>() ?? -1).Where(i => i >= 0));
        }
        catch { }
    }

    static bool Allowed(string w)
    {
        var user = Api.User; var role = user.Txt("role"); bool su = user.IsOn("superadmin");
        var consoles = Api.Me?["consoles"] as JsonObject;
        return w == "all"
            || (w == "site" && user.Txt("division") != "")
            || (w == "staff" && (role is "admin" or "siteadmin" or "viewer" or "it" || su))
            || (w == "admin" && (role == "admin" || su))
            || (w.StartsWith("c:") && consoles?[w[2..]] != null)
            || (w == "cctv" && Api.Can("feature:cctv"))
            || (w == "tm" && Api.Can("tab:taskmgr"))
            || (w == "perm" && (user.IsOn("manager") || Api.Can("feature:permissions")));
    }

    void Tick(string title, int i)
    {
        if (!_done.TryGetValue(title, out var set)) _done[title] = set = new HashSet<int>();
        if (!set.Remove(i)) set.Add(i);
        var obj = new JsonObject();
        foreach (var kv in _done) obj[kv.Key] = new JsonArray(kv.Value.Select(n => (JsonNode)n).ToArray());
        Local.Set("nexus-guides-done", obj.ToJsonString());
        Redraw();
    }

    protected override void View(U u)
    {
        InitOnce();
        var mine = AllGuides.Where(g => Allowed(g.Who)).ToList();
        var counts = new Dictionary<string, int>();
        foreach (var g in mine) counts[g.Cat] = counts.GetValueOrDefault(g.Cat) + 1;
        var cats = new List<(string id, string label, int n)> { ("All", "All", mine.Count) }; cats.AddRange(counts.Select(kv => (kv.Key, kv.Key, kv.Value)));

        var ql = _q.ToLowerInvariant();
        var list = mine.Where(g => (_cat == "All" || g.Cat == _cat)
            && (ql == "" || $"{g.Title} {g.Summary} {string.Join(" ", g.Steps)} {g.Tip}".ToLowerInvariant().Contains(ql))).ToList();

        u.Header("How to", $"Step-by-step guides for what your account can use · {mine.Count} guides", "lucide:book-open");
        u.Toolbar(u.Search("q", "Search the guides — e.g. password, VPN, ERP, screenshot…", _q, s => { _q = s; Redraw(); }, 420, 0));
        u.CTabs(_cat, c => { _cat = c; Redraw(); }, cats);

        if (list.Count == 0) { u.Empty("No guide matches.", "Ask IT with Need help (top right).", "lucide:book-open"); return; }
        foreach (var g in list)
        {
            var title = g.Title;
            bool isOpen = _open == title || list.Count == 1;
            var done = _done.GetValueOrDefault(title) ?? new HashSet<int>();
            var prog = done.Count > 0 ? $"{done.Count}/{g.Steps.Length}" : "";
            var ic = g.Icon.Split('|'); u.Fold(U.IconTile("", Tokens.Hex(ic[1]), Tokens.Hex(ic[2]), 48, 16, 24, ic[0]), title, g.Summary, prog, isOpen, () => { _open = isOpen ? "" : title; Redraw(); }, p =>
            {
                for (int i = 0; i < g.Steps.Length; i++)
                {
                    int idx = i; bool ok = done.Contains(idx);
                    var r = K.H(10);
                    r.AddChild(U.Small(ok ? "✓" : $"{idx + 1}", () => Tick(title, idx), "", ok ? "primary" : ""));
                    var txt = p.Rich(U.HtmlToBb(g.Steps[idx]), 13.5f);
                    txt.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    r.AddChild(txt);
                    p.Add(r);
                }
                if (g.Tip != "")
                {
                    var tipBox = K.H(8);
                    tipBox.AddChild(Icons.Rect("lucide:info", 15, P.Info));
                    var tipRich = p.Rich(U.HtmlToBb(g.Tip), 13);
                    tipRich.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    tipBox.AddChild(tipRich);
                    p.Add(K.Panel(K.Box(Tokens.With(P.Info, 0.08f), 10, Tokens.With(P.Info, 0.34f), 1, 12, 9), tipBox));
                }
                p.Row(
                    U.Badge(g.Cat),
                    U.Small("Copy link", () => Copy($"{Api.Base}/guides?g={Uri.EscapeDataString(title)}", "Link copied"), "lucide:share-2"),
                    U.Small("Still stuck? Ask IT", () => Go?.Invoke("/tickets?new=ticket"), "lucide:circle-help"));
            });
        }
    }
}
