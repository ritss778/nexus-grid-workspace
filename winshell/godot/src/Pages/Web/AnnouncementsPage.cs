// Announcements (web: pages/Announcements.tsx): company notices with importance levels, read tracking and posting.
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

[Route("/announcements")]
public partial class AnnouncementsPage : Live
{
    protected override string Title => "Announcements"; protected override string HeadIcon => "lucide:bell"; protected override double Every => 60;
    string _show = "all";
    readonly HashSet<string> _readSent = new();
    static string Tone(string s) => s switch { "info" => "info", "important" => "warn", "urgent" => "crit", _ => "" };
    protected override Task Load() => Get("d", "/api/announcements");

    async Task SilentRead(string id)
    {
        if (!_readSent.Add(id)) return;
        var (_, err, _) = await Api.Call("POST", $"/api/announcements/{id}/read", new JsonObject());
        if (err != "") { _readSent.Remove(id); return; }
        _ = Reload();
    }

    Control BuildCard(U u, JsonNode a, bool poster, int people)
    {
        var id = a.Txt("id"); var lvl = a.Txt("level", "info"); bool isRead = a.IsOn("read"), expired = a.IsOn("expired");
        var panel = u.PanelOf("", "", p =>
        {
            var head = K.H(8);
            if (a.IsOn("pinned")) head.AddChild(Icons.Rect("lucide:pin", 15, P.Accent));
            head.AddChild(U.T(a.Txt("title"), 15.5f, 650).Ellipsis());
            head.AddChild(U.Badge(lvl, Tone(lvl)));
            if (expired) head.AddChild(U.Badge("expired", "warn"));
            p.Add(head);
            var body = a.Txt("body");
            if (body != "") p.Text(body);
            p.Translate(a.Txt("title") + (body != "" ? $"\n\n{body}" : ""));
            var exStr = a.Txt("expires");
            var until = exStr != "" && !expired ? $"until {(Fmt.D(exStr) is DateTime edt ? edt.ToString("MMM d") : Fmt.Day(exStr))}" : "";
            var foot = Fmt.Join(a.Txt("by"), Fmt.Ago(a.Txt("at")), until, poster ? $"read by {a.Num("reads")} of {people}" : "");
            p.Bar(U.M(foot, 12),
                !isRead ? U.Small("Mark as read", () => _ = Do($"/api/announcements/{id}/read", new JsonObject())) : null,
                poster ? U.Small("Remove", () => Ask("Remove announcement", $"Remove “{a.Txt("title")}”?", "Remove", () => Do($"/api/announcements/{id}", null, "Announcement removed", "DELETE"))) : null);
        });
        if (!isRead && lvl == "info")
            panel.MouseEntered += () => { _ = SilentRead(id); };
        return panel;
    }

    protected override void View(U u)
    {
        var d = D["d"]; bool poster = d.IsOn("poster"); int unread = d.Num("unread"), people = d.Num("people");
        var vm = U.Mode("news", "list");
        var items = d.Rows("items").Where(a => _show == "all" || !a.IsOn("read")).ToList();
        var vmToggle = Parts.Seg(new (string id, string label, string? icon)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("list", "List", "lucide:list"),
        }, vm, m => { Local.Set("view-news", m); Redraw(); });

        u.Header("Announcements", unread > 0 ? $"{unread} you haven't read yet" : "You're all caught up.", "lucide:bell",
            vmToggle,
            unread > 0 ? U.Btn("Mark all read", () => _ = Do("/api/announcements/read-all", new JsonObject())) : null,
            poster ? U.Primary("New announcement", Post, "lucide:plus") : null);
        u.Tabs(_show, t => { _show = t; Redraw(); }, ("all", "All", null), ("unread", "Unread", null));
        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty(_show == "unread" ? "Nothing unread." : "No announcements yet."));
            return;
        }
        if (vm == "cards")
            u.Grid(320, items.Select(a => BuildCard(u, a, poster, people)));
        else
            foreach (var a in items) u.Add(BuildCard(u, a, poster, people));
    }

    void Post() => Form.Open("New announcement", new[]
    {
        F.Text("title", "Headline", "").Req(),
        F.Area("body", "Details"),
        F.Row(
            F.Select("level", "Importance", new[] { ("info", "Info — quiet"), ("important", "Important — notifies everyone"), ("urgent", "Urgent — notifies everyone") }, "info"),
            F.Num("days", "Show for (days, 0 = always)", 14).Limits(0, 365)),
        F.Check("pinned", "Pin to the top", false),
    }, "Post", v =>
    {
        if (v.Txt("title").Trim().Length < 2) return Task.FromResult("Please enter a headline.");
        var lvl = v.Txt("level", "info");
        var body = new JsonObject
        {
            ["title"] = v.Txt("title").Trim(),
            ["body"] = v.Txt("body"),
            ["level"] = lvl,
            ["pinned"] = v.IsOn("pinned"),
            ["days"] = (int)Math.Clamp(Math.Round(v.Dbl("days")), 0, 365),
        };
        return Send("/api/announcements", body, lvl == "info" ? "Posted" : "Posted — everyone has been notified");
    }, 520);
}
