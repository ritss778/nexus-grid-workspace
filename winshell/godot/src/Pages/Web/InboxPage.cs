// Personal notices inbox (web: components/Inbox.tsx): phone bills, equipment forms, items to review, birthdays.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/inbox")]
public partial class InboxPage : Live
{
    protected override string Title => "Inbox"; protected override string HeadIcon => "lucide:inbox"; protected override double Every => 60;
    string _f = "all"; bool _busy;
    static readonly Dictionary<string, (string icon, string c1, string c2, string label)> Kinds = new()
    {
        ["bill"] = ("lucide:smartphone", "#1797c8", "#b45ae8", "Phone bill"),
        ["assets"] = ("lucide:clipboard-check", "#22a86a", "#1797c8", "Equipment"),
        ["review"] = ("lucide:badge-check", "#ff9f0a", "#ff6a3d", "To review"),
        ["info"] = ("lucide:bell", "#64d2ff", "#5e5ce6", "Notice"),
        ["birthday"] = ("lucide:cake", "#ff6ad5", "#ffd60a", "Birthday"),
        ["birthday-me"] = ("lucide:cake", "#ffd60a", "#ff6ad5", "Happy birthday!"),
        ["birthday-wish"] = ("lucide:cake", "#ff6ad5", "#bf5af2", "Birthday wish"),
    };
    protected override Task Load() => Get("d", "/api/notices");
    static string SafeInternal(string p) => p.StartsWith('/') && !p.StartsWith("//") && !p.Contains('\\') ? p : "";

    protected override void View(U u)
    {
        var d = D["d"]; int unread = d.Num("unread");
        var items = d.Rows("items").Where(n => _f == "all" || (_f == "unread" ? !n.IsOn("read") : n.Txt("kind") == _f)).ToList();
        u.Header("Inbox", "Your phone bills, equipment forms and things waiting for you", "lucide:inbox",
            unread > 0 ? U.Btn(_busy ? "Saving…" : "Mark all read", () => _ = MarkAll(), "lucide:check", "", !_busy) : null);
        u.Add(U.Seg(_f, id => { _f = id; Redraw(); },
            ("all", "All"),
            ("unread", unread > 0 ? $"Unread {unread}" : "Unread"),
            ("bill", "Bills"),
            ("assets", "Equipment"),
            ("review", "To review")));
        if (items.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty(_f == "unread" ? "Nothing unread" : "Your inbox is clear", "Bills, equipment forms, and personal notices will show up here.", "lucide:inbox");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        u.Items(items, (i, n) =>
        {
            var k = Kinds.GetValueOrDefault(n.Txt("kind"), Kinds["info"]);
            bool read = n.IsOn("read");
            var tile = U.IconTile(k.icon, Tokens.Hex(k.c1), Tokens.Hex(k.c2), 38, 12, 18);
            if (read) tile.Modulate = new Color(1, 1, 1, 0.5f);
            var row = i.Item(n.Txt("title"), n.Txt("body"), tile, () => OpenNotice(n),
                U.M(Fmt.Ago(n.Txt("at")), 12), !read ? U.Dot("info", 8) : null);
            if (read) row.Modulate = new Color(1, 1, 1, 0.72f);
        });
    }

    void OpenNotice(JsonNode n)
    {
        if (!n.IsOn("read") && D["d"] is JsonObject cur)
        {
            var prev = cur.DeepClone();
            var id = n.Num("id");
            if (cur["items"] is JsonArray arr)
                foreach (var x in arr)
                    if (x is JsonObject xo && xo.Num("id") == id) xo["read"] = true;
            cur["unread"] = System.Math.Max(0, cur.Num("unread") - 1);
            Redraw();
            _ = SendReadOne(id, prev);
        }
        var link = SafeInternal(n.Txt("link"));
        if (link != "") Go?.Invoke(link);
    }

    async Task SendReadOne(int id, JsonNode prev)
    {
        var (_, err, _) = await Api.Call("POST", "/api/notices/read", new JsonObject { ["ids"] = new JsonArray(id) });
        if (err != "")
        {
            D["d"] = prev;
            Overlay.I.Toast(err, true);
            if (IsInstanceValid(this)) Redraw();
            return;
        }
        if (IsInstanceValid(this)) _ = Reload();
    }

    async Task MarkAll()
    {
        if (_busy || D["d"] is not JsonObject cur) return;
        _busy = true;
        var prev = cur.DeepClone();
        cur["unread"] = 0;
        if (cur["items"] is JsonArray arr)
            foreach (var x in arr)
                if (x is JsonObject xo) xo["read"] = true;
        Redraw();
        var (_, err, _) = await Api.Call("POST", "/api/notices/read", new JsonObject());
        _busy = false;
        if (err != "")
        {
            D["d"] = prev;
            Overlay.I.Toast(err, true);
            if (IsInstanceValid(this)) Redraw();
            return;
        }
        Overlay.I.Toast("All marked read");
        if (IsInstanceValid(this)) _ = Reload();
    }
}
