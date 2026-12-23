// Staff noticeboard (web: pages/Market.tsx): buy, sell, give away, lost & found, carpools.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/market")]
public partial class MarketPage : Live
{
    protected override string Title => "Noticeboard"; protected override string HeadIcon => "lucide:tag"; protected override double Every => 60;
    static readonly HashSet<string> NoPrice = new() { "lost", "found", "carpool" };
    string _kind = "", _q = ""; bool _mine; readonly HashSet<int> _more = new();
    protected override Task Load() => Get("d", $"/api/market?kind={Uri.EscapeDataString(_kind)}&q={Uri.EscapeDataString(_q)}&mine={(_mine ? "true" : "false")}");

    protected override void View(U u)
    {
        var d = D["d"]; bool mod = d.IsOn("moderator"); var items = d.Rows("items");
        var kinds = (d?["kinds"] as JsonObject ?? new()).Select(k => (id: k.Key, label: k.Value?.ToString() ?? k.Key)).ToList();
        var chips = new List<(string id, string label)> { ("all", "All") };
        chips.AddRange(kinds);
        chips.Add(("mine", "My posts"));
        var cur = _mine ? "mine" : _kind == "" ? "all" : _kind;

        u.Header("Noticeboard", "Buy, sell, give away, lost and found, carpools. Colleagues of your division see your posts.", "lucide:tag",
            U.Primary("New post", () => Edit(null, kinds), "lucide:plus"));
        u.Bar(U.Chips(cur, id =>
        {
            if (id == "all") { _kind = ""; _mine = false; }
            else if (id == "mine") { _mine = true; _kind = ""; }
            else { _kind = id; _mine = false; }
            _ = Reload();
        }, chips), u.Search("q", "Search…", _q, s => { _q = s; _ = Reload(); }, 240));
        u.Faint("Posts disappear after 30 days. Don't share passwords or bank details here.");
        if (items.Count == 0) { u.Empty(_mine ? "You haven't posted anything" : "Nothing here yet", "Be the first to post.", "lucide:tag"); return; }

        u.Grid(280, items.Select(p => u.Card(c =>
        {
            int id = p.Num("id"), reps = p.Num("reports"); bool isMine = p.IsOn("mine"), closed = p.IsOn("closed");
            var body = p.Txt("body"); bool longBody = body.Length > 220, open = _more.Contains(id);
            c.Bar(U.Badge(p.Txt("kind_label")), p.Txt("price") is { Length: > 0 } pr ? U.T(pr, 13.5f, 700) : null);
            c.Text(p.Txt("title") + (closed ? " · done" : ""), 15, 650);
            if (body != "")
            {
                c.Text(longBody && !open ? body[..220] + "…" : body, 13);
                if (longBody) c.Add(U.Small(open ? "Less" : "More", () => { if (!open) _more.Add(id); else _more.Remove(id); Redraw(); }));
            }
            c.Faint(Fmt.Join(isMine ? "You" : p.Txt("name"), Fmt.Ago(p.Txt("at")), p.Txt("site"),
                mod && reps > 0 ? $"{reps} report{(reps > 1 ? "s" : "")}" : ""));
            c.Row(
                !isMine ? U.Small("Message", () => Go?.Invoke($"/chat?with={Uri.EscapeDataString(p.Txt("username"))}"), "lucide:message-circle") : null,
                isMine ? U.Small("Edit", () => Edit(p, kinds)) : null,
                isMine && !closed ? U.Small("Mark as done", () => _ = Do($"/api/market/{id}/close", new JsonObject(), "Marked as done.")) : null,
                isMine || mod ? U.Small("Delete", () => Ask("Delete post", $"Delete “{p.Txt("title")}”?", "Delete", () => Do($"/api/market/{id}", null, "Deleted.", "DELETE"))) : null,
                !isMine ? U.Small("Report", () => Ask("Report post", "Report this post to an administrator?", "Report", () => Do($"/api/market/{id}/report", new JsonObject(), "Thanks, an administrator will look at it."), false)) : null);
        })));
    }

    void Edit(JsonNode? p, List<(string id, string label)> kinds) => Form.Open(p == null ? "New post" : "Edit post", new[]
    {
        F.Select("kind", "Type", kinds, p == null ? "sell" : p.Txt("kind", "sell")),
        F.Text("title", "Title", p.Txt("title"), "Short and clear").Req(),
        F.Area("body", "Details", p.Txt("body")),
        F.Text("price", "Price (optional)", p.Txt("price"), "e.g. 150 AED").When(v => !NoPrice.Contains(v.Txt("kind"))),
        F.Text("site", "Site (optional)", p.Txt("site"), "e.g. head office"),
    }, p == null ? "Post" : "Save", v =>
    {
        if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Title must be at least 3 characters.");
        var kind = v.Txt("kind");
        var body = new JsonObject
        {
            ["kind"] = kind,
            ["title"] = v.Txt("title").Trim(),
            ["body"] = v.Txt("body"),
            ["price"] = NoPrice.Contains(kind) ? "" : v.Txt("price").Trim(),
            ["site"] = v.Txt("site").Trim(),
        };
        return p == null ? Send("/api/market", body, "Posted.") : Send($"/api/market/{p.Txt("id")}", body, "Saved.", "PUT");
    }, 480);
}
