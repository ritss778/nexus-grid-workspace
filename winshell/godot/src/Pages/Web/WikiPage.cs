// Knowledge hub (web: pages/Wiki.tsx): unified search across policies, guides, documents, wiki and runbooks, plus BookStack viewer.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/docs")]
public partial class WikiPage : Live
{
    protected override string Title => "Knowledge";
    protected override string HeadIcon => "lucide:book-open";

    string _q = "", _activeGroup = "all", _searchErr = "";
    int _pid, _bid;
    bool _init, _searching;
    int _reqSeq;
    JsonNode? _searchData;

    string Mode => _pid > 0 ? "page" : _bid > 0 ? "book" : _q.Trim() != "" ? "search" : "home";

    static string GroupIcon(string key) => key switch
    {
        "policy" => "lucide:shield",
        "guide" => "lucide:book-open",
        "document" => "lucide:file-text",
        "wiki" => "lucide:layers",
        "runbook" => "lucide:clipboard-list",
        _ => "lucide:file",
    };

    static string Day(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        var dt = Fmt.D(iso);
        return dt is DateTime d ? d.ToString(d.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", System.Globalization.CultureInfo.InvariantCulture) : iso;
    }

    static bool IsHttp(string url) => url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase);

    static string PlainText(string html)
    {
        var s = Regex.Replace(html, @"<(script|style)[\s\S]*?</\1>", "", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"<[^>]+>", " ");
        return Regex.Replace(System.Net.WebUtility.HtmlDecode(s), @"\s+", " ").Trim();
    }

    static string HighlightBb(string text, string query)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var esc = text.Replace("[", "[lb]");
        var words = query.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        if (words.Length == 0) return esc;
        var pat = string.Join("|", words.Select(Regex.Escape));
        var hl = "#" + Tokens.With(P.Accent, 0.25f).ToHtml(false);
        var fg = "#" + P.Text.ToHtml(false);
        return Regex.Replace(esc, $"({pat})", m => $"[bgcolor={hl}][color={fg}][b]{m.Groups[1].Value}[/b][/color][/bgcolor]", RegexOptions.IgnoreCase);
    }

    void Follow(string to)
    {
        if (string.IsNullOrEmpty(to)) return;
        if (IsHttp(to)) Native.Launch.External(to);
        else Go?.Invoke(to);
    }

    protected override async Task Load()
    {
        if (!_init)
        {
            _init = true;
            _q = Q("q");
            int.TryParse(Q("p"), out _pid);
            int.TryParse(Q("b"), out _bid);
        }

        var v = Mode;
        if (v == "home")
        {
            await Get(("hub", "/api/hub"), ("home", "/api/wiki/home"));
        }
        else if (v == "search")
        {
            var trimmed = _q.Trim();
            int seq = ++_reqSeq;
            _searching = true;
            _searchErr = "";
            var (d, err, _) = await Api.Call("GET", "/api/hub/search?q=" + Uri.EscapeDataString(trimmed));
            if (seq != _reqSeq) return;
            _searching = false;
            if (err != "") { _searchErr = err; _searchData = null; }
            else { _searchData = d; }
        }
        else if (v == "page")
        {
            D["book"] = null;
            var pg = await Get("page", "/api/wiki/page/" + _pid);
            var bkId = pg?["book"].Num("id") ?? 0;
            if (bkId > 0) await Get("book", "/api/wiki/book/" + bkId, true);
        }
        else if (v == "book")
        {
            D["page"] = null;
            await Get("book", "/api/wiki/book/" + _bid);
        }
    }

    void OpenPage(int id)
    {
        _pid = id;
        _bid = 0;
        _ = Reload();
    }

    void OpenBook(int id)
    {
        _bid = id;
        _pid = 0;
        _ = Reload();
    }

    void BackHome()
    {
        _pid = 0;
        _bid = 0;
        _q = "";
        _activeGroup = "all";
        _searchData = null;
        _searchErr = "";
        _ = Reload();
    }

    protected override void View(U u)
    {
        var v = Mode;
        u.Header(
            "Knowledge",
            "Policies, guides, documents and the wiki in one search",
            "lucide:book-open",
            U.Btn("Open the full wiki", () => OpenWeb("/wiki/"), "lucide:external-link"));

        if (v is "book" or "page")
        {
            u.Row(U.Btn("Back to Knowledge", BackHome, "lucide:arrow-left"));
        }

        if (v is "home" or "search")
        {
            var search = u.Search("wiki-q", "Search policies, guides, documents, wiki…", _q, s =>
            {
                if (s == _q) return;
                _q = s;
                _activeGroup = "all";
                if (s.Trim() == "") { _searchData = null; _searchErr = ""; }
                _ = Reload();
            }, 260, 0.3);
            search.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            u.Bar(search, _q != "" ? U.Small("Clear search", BackHome, "lucide:x") : null);
        }

        if (v == "home") DrawHome(u);
        else if (v == "search") DrawSearch(u);
        else DrawBookOrPage(u, v);
    }

    void DrawHome(U u)
    {
        var hub = D["hub"];
        var home = D["home"];
        if (hub == null) { u.Note("Could not load knowledge hub.", "warn", U.Small("Try again", () => _ = Reload())); return; }

        var toRead = hub.Rows("to_read");
        if (toRead.Count > 0)
        {
            var rv = K.V(10);
            var rh = K.H(8);
            rh.AddChild(Icons.Rect("lucide:triangle-alert", 17, P.Warn).Center());
            rh.AddChild(K.Text("Please read", 15, P.Text, 650).Grow());
            rh.AddChild(K.Text($"{toRead.Count}", 12.5f, P.Muted, 600));
            rv.AddChild(rh);
            var ru = new U(rv, this) { Inner = true };
            ru.Items(toRead, (i, r) =>
            {
                var to = r.Txt("to");
                i.Item(r.Txt("title"), "", null, () => Follow(to), Icons.Rect("lucide:chevron-right", 16, P.Muted));
            });
            u.Add(K.Panel(K.Box(Tokens.Mix(P.Card, P.Warn, 0.08f), 14, Tokens.With(P.Warn, 0.45f), 1, 16, 14), rv));
        }

        var cards = new List<Control>();

        // Policies & SOPs
        var pol = hub["policies"];
        var polCats = pol.List("categories").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        cards.Add(u.Card(c =>
        {
            c.Bar(u.RowOfIcon("lucide:shield", "Policies & SOPs"), U.Badge(pol?["total"] == null ? "—" : $"{pol.Num("total")}"));
            if (polCats.Count > 0)
                c.Row(polCats.Select(cat => (Control)U.Small(cat, () => Go?.Invoke("/policies"))).ToArray());
            else c.Faint("No policy categories yet.");
            c.Gap(2);
            c.Add(U.Small("Open policies", () => Go?.Invoke("/policies"), "lucide:arrow-right"));
        }));

        // How-to guides
        var gd = hub["guides"];
        var gdCats = gd.Rows("categories");
        cards.Add(u.Card(c =>
        {
            c.Bar(u.RowOfIcon("lucide:book-open", "How-to guides"), U.Badge(gd?["total"] == null ? "—" : $"{gd.Num("total")}"));
            if (gdCats.Count > 0)
                c.Row(gdCats.Select(cat =>
                {
                    var name = cat.Txt("name");
                    int count = cat.Num("count");
                    return (Control)U.Small($"{name} ({count})", () => Go?.Invoke("/guides?cat=" + Uri.EscapeDataString(name)));
                }).ToArray());
            else c.Faint("No guide categories yet.");
            c.Gap(2);
            c.Add(U.Small("Open guides", () => Go?.Invoke("/guides"), "lucide:arrow-right"));
        }));

        // Documents
        var docs = hub["documents"];
        bool docsDown = docs?["total"] == null;
        var docItems = docs.Rows("items");
        cards.Add(u.Card(c =>
        {
            c.Bar(u.RowOfIcon("lucide:file-text", "Documents"), U.Badge(docsDown ? "—" : $"{docs.Num("total")}"));
            if (docsDown) c.Faint("Documents is not answering right now.");
            else if (docItems.Count > 0)
            {
                c.Items(docItems, (i, r) =>
                {
                    var to = r.Txt("to");
                    var added = r.Txt("added");
                    i.Item(r.Txt("title"), "", null, () => Follow(to), U.M(added != "" ? Day(added) : "—", 12));
                });
            }
            else c.Faint("No recent documents.");
            c.Gap(2);
            c.Add(U.Small("Open documents", () => Go?.Invoke("/documents"), "lucide:arrow-right"));
        }));

        // Wiki
        var wiki = hub["wiki"];
        bool wikiNull = wiki?["total"] == null;
        int wikiTotal = wiki.Num("total");
        var books = home.Rows("books").Take(6).ToList();
        var recent = home.Rows("recent").Take(5).ToList();
        var wikiItems = wiki.Rows("items");
        cards.Add(u.Card(c =>
        {
            c.Bar(u.RowOfIcon("lucide:layers", "Wiki"), U.Badge(wikiNull ? "—" : $"{wikiTotal}"));
            if (!wikiNull && wikiTotal == 0) c.Faint("The wiki has no pages yet.");
            else if (wikiNull) c.Faint("Wiki is not answering right now.");
            else
            {
                if (books.Count > 0)
                    c.Row(books.Select(b =>
                    {
                        int bid = b.Num("id");
                        return (Control)U.Small(b.Txt("name"), () => OpenBook(bid));
                    }).ToArray());
                if (recent.Count > 0)
                {
                    c.Items(recent, (i, r) =>
                    {
                        int pid = r.Num("id");
                        i.Item(r.Txt("name"), r.Txt("book"), null, () => OpenPage(pid), U.M(Day(r.Txt("updated")), 12));
                    });
                }
                else if (wikiItems.Count > 0)
                {
                    c.Items(wikiItems, (i, r) =>
                    {
                        var to = r.Txt("to");
                        var tag = r.Txt("tag");
                        i.Item(r.Txt("title"), "", null, () => Follow(to), tag != "" ? U.Badge(tag) : null);
                    });
                }
            }
            c.Gap(2);
            c.Add(U.Small("Open the full wiki", () => OpenWeb("/wiki/"), "lucide:external-link"));
        }));

        // Runbooks
        if (hub.IsOn("runbooks"))
        {
            cards.Add(u.Card(c =>
            {
                c.Bar(u.RowOfIcon("lucide:clipboard-list", "Runbooks"));
                c.Faint("Step-by-step IT procedures and checklists.");
                c.Gap(2);
                c.Add(U.Small("Open runbooks", () => Go?.Invoke("/runbooks"), "lucide:arrow-right"));
            }));
        }

        u.Grid(320, cards);
    }

    void DrawSearch(U u)
    {
        if (_searchErr != "") u.Note(_searchErr, "crit");
        if (_searching && _searchData == null) { u.Faint("Searching…"); return; }

        var missing = _searchData.List("missing").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (missing.Count > 0)
            u.Note($"Not searched: {string.Join(", ", missing)}. Try again in a minute.", "warn");

        var groups = _searchData.Rows("groups");
        int totalHits = groups.Sum(g => g["total"] != null ? g.Num("total") : g.Rows("items").Count);
        var visible = _activeGroup == "all"
            ? groups.Where(g => g.Rows("items").Count > 0 || g.Num("total") > 0).ToList()
            : groups.Where(g => g.Txt("key") == _activeGroup).ToList();

        if (groups.Count > 0 && totalHits > 0)
        {
            var chips = new List<(string id, string label)> { ("all", $"All ({totalHits})") };
            foreach (var g in groups)
                chips.Add((g.Txt("key"), $"{g.Txt("name")} ({g.Num("total")})"));
            u.Add(U.Chips(_activeGroup, id => { _activeGroup = id; Redraw(); }, chips));
        }

        if (!_searching && _searchData != null && visible.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty(
                $"Nothing found for “{_q}”",
                "Try shorter words or ask KILO to search with you.",
                "lucide:search",
                U.Primary("Ask KILO", () => ShellView.I?.Kilo(_q.Trim(), "chat"), "lucide:sparkles"));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        foreach (var g in visible)
        {
            var key = g.Txt("key");
            var name = g.Txt("name");
            var items = g.Rows("items");
            u.Panel($"{name}", $"{g.Num("total")}", p =>
            {
                p.Items(items, (i, item) =>
                {
                    var to = item.Txt("to");
                    var tag = item.Txt("tag");
                    var text = item.Txt("text");
                    var inner = K.V(3);
                    inner.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    var top = K.H(8);
                    top.AddChild(i.Rich(HighlightBb(item.Txt("title"), _q), 13.5f));
                    if (tag != "") top.AddChild(U.Badge(tag));
                    inner.AddChild(top);
                    if (text != "") inner.AddChild(i.Rich(HighlightBb(text, _q), 12.5f));

                    var h = new Hit
                    {
                        Normal = K.Box(P.CardSoft, 10, P.Line),
                        Hover = K.Box(P.CardSoft.Lightened(0.03f), 10, P.LineHi),
                        Click = () => Follow(to),
                    };
                    h.AddChild(K.Pad(12, 9, 12, 9, inner));
                    i.Add(h);
                }, "No results in this group.");
            }, Icons.Rect(GroupIcon(key), 15, P.Muted));
        }
    }

    void DrawBookOrPage(U u, string v)
    {
        var book = D["book"];
        var page = D["page"];
        u.Cols(new[] { 1f, 3f },
            left =>
            {
                left.Panel(book?.Txt("name") ?? "…", "", p =>
                {
                    var contents = book.Rows("contents");
                    if (book != null && contents.Count == 0) { p.Faint("This book is empty."); return; }
                    DrawTree(p, contents, 0);
                });
            },
            right =>
            {
                if (v == "book")
                {
                    if (book == null) { right.Faint("Loading…"); return; }
                    right.Panel(book.Txt("name"), "", p => p.Text(book.Txt("description", "Pick a page on the left.")));
                }
                else
                {
                    if (page == null) { right.Faint("Loading…"); return; }
                    var updatedBy = page.Txt("updated_by");
                    var sub = Fmt.Join(page["book"].Txt("name"), "updated " + Day(page.Txt("updated")) + (updatedBy != "" ? " by " + updatedBy : ""));
                    var url = page.Txt("url");
                    var editBtn = IsHttp(url) ? U.Btn("Edit in the wiki", () => Native.Launch.External(url), "lucide:external-link") : null;
                    right.Panel(page.Txt("name"), sub, p =>
                    {
                        var tags = page.Rows("tags");
                        if (tags.Count > 0)
                            p.Row(tags.Select(t => (Control)U.Badge(t.Txt("name") + (t.Txt("value") != "" ? ": " + t.Txt("value") : ""))).ToArray());
                        var html = page.Txt("html");
                        if (html != "")
                        {
                            p.Html(html);
                            p.Translate(PlainText(html));
                        }
                    }, editBtn);
                }
            });
    }

    void DrawTree(U u, List<JsonNode> nodes, int depth)
    {
        foreach (var n in nodes)
        {
            var type = n.Txt("type");
            if (type == "chapter")
            {
                u.Add(K.Pad(depth * 14, 4, 0, 2, U.T(n.Txt("name"), 12.5f, 700, P.Text)));
                DrawTree(u, n.Rows("pages"), depth + 1);
            }
            else
            {
                int id = n.Num("id");
                bool on = id == _pid;
                var h = new Hit
                {
                    Normal = K.Box(on ? Tokens.With(P.Accent, 0.14f) : Colors.Transparent, 6, on ? Tokens.With(P.Accent, 0.4f) : null),
                    Hover = K.Box(P.CardSoft, 6),
                    Click = () => OpenPage(id),
                };
                h.AddChild(K.Pad(8 + depth * 14, 5, 8, 5, K.Text(n.Txt("name"), 12.5f, on ? P.Text : P.Text2, on ? 650 : 400).Ellipsis()));
                u.Add(h);
            }
        }
    }
}

static class WikiUiExt
{
    public static Control RowOfIcon(this U _, string icon, string label)
    {
        var h = K.H(8);
        h.AddChild(Icons.Rect(icon, 16, Tokens.P.Accent));
        h.AddChild(K.Text(label, 14.5f, Tokens.P.Text, 650));
        return h;
    }
}
