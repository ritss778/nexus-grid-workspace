// Downloads (web: pages/Hubs.tsx): files IT shared with you, grouped by category, with search.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/downloads", Area = "feature:downloads_page")]
public partial class DownloadsPage : Live
{
    protected override string Title => "Downloads";
    protected override string HeadIcon => "lucide:download";
    string _q = "";

    protected override Task Load() => Get("d", "/api/erp/downloads");

    static string FmtSize(double n) =>
        n <= 0 ? "" : n > 1e9 ? $"{n / 1e9:0.0} GB" : n > 1e6 ? $"{n / 1e6:0.0} MB" : $"{Math.Round(n / 1e3):0} KB";

    static void GroupHead(U u, string title, int count)
    {
        var r = K.H(8);
        var l = K.Text(title.ToUpperInvariant(), 12, P.Muted, 700);
        r.AddChild(l);
        r.AddChild(K.Text(count.ToString(), 11.5f, P.SubText, 600));
        u.Add(K.Pad(2, 6, 2, 0, r));
    }

    protected override void View(U u)
    {
        u.Header("Downloads", "Files IT shared with you — installers, forms, VPN profiles and your ERP apps", "lucide:download");
        var search = u.Search("dl-q", "Search downloads…", _q, s => { _q = s; Redraw(); }, 180, 0.1);
        search.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Toolbar(search);

        var all = D.GetValueOrDefault("d").Rows("files");
        if (all.Count == 0)
        {
            u.Panel("", "", p => p.Empty("Nothing has been shared with you yet.", "", "lucide:download"));
            return;
        }

        var term = _q.Trim().ToLowerInvariant();
        var filtered = all.Where(f =>
            term == "" || $"{f.Txt("title")} {f.Txt("filename")} {f.Txt("description")}".ToLowerInvariant().Contains(term)).ToList();

        if (filtered.Count == 0)
        {
            u.Panel("", "", p => p.Empty($"Nothing matches “{_q}”.", "", "lucide:search"));
            return;
        }

        var cats = new Dictionary<string, List<JsonNode>>();
        foreach (var f in filtered)
        {
            var cat = f.Txt("category");
            if (cat == "") cat = "Other";
            if (!cats.TryGetValue(cat, out var list)) cats[cat] = list = new();
            list.Add(f);
        }

        foreach (var (cat, list) in cats)
        {
            GroupHead(u, cat, list.Count);
            u.Grid(280, list.Select(f =>
            {
                var url = f.Txt("url");
                var fname = f.Txt("filename");
                var sz = FmtSize(f.Dbl("size"));
                bool builtin = f.IsOn("builtin");
                return u.Card(c =>
                {
                    var h = K.H(10);
                    h.AddChild(U.IconTile(cat == "Remote desktop" ? "lucide:monitor" : "lucide:download", Tokens.Hex("#ffe066"), Tokens.Hex("#f59e0b"), 42, 12, 20));
                    var tv = K.V(1);
                    tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    tv.AddChild(U.T(f.Txt("title"), 14, 650).Ellipsis());
                    tv.AddChild(U.M(f.Txt("description"), 12).Ellipsis());
                    h.AddChild(tv);
                    c.Add(h);
                    c.Row(U.Badge(fname), sz != "" ? U.Badge(sz) : null, builtin ? U.Badge("made for you", "info") : null);
                }, () =>
                {
                    if (url == "") return;
                    if (url.StartsWith("https://")) Native.Launch.External(url);
                    else _ = Download(url, fname != "" ? fname : "download");
                });
            }));
        }
    }
}
