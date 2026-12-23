// Suggestion box (web: pages/Suggestions.tsx): ideas, problems and praise for management, optionally anonymous.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/suggestions")]
public partial class SuggestionsPage : Live
{
    protected override string Title => "Suggestion box"; protected override string HeadIcon => "lucide:message-square"; protected override double Every => 60;
    static readonly (string id, string label)[] Cats = { ("idea", "💡 Idea"), ("problem", "⚠️ Problem"), ("praise", "🙏 Praise"), ("other", "💬 Other") };
    static string CatLabel(string c) => Cats.FirstOrDefault(x => x.id == c).label ?? c;
    static string Tone(string s) => s switch { "new" => "warn", "seen" => "info", "planned" => "info", "done" => "ok", "declined" => "muted", _ => "" };
    string _cat = "idea", _text = ""; bool _anon;
    protected override Task Load() => Get("d", "/api/suggestions");

    protected override void View(U u)
    {
        var d = D["d"]; bool poster = d.IsOn("poster"); var items = d.Rows("items");
        var statuses = d.List("statuses").Select(x => (x?.ToString() ?? "", x?.ToString() ?? "")).Where(x => x.Item1 != "").ToList();
        u.Header("Suggestion box", poster ? $"{d.Num("new")} new message{(d.Num("new") == 1 ? "" : "s")} for management" : "Tell management what could be better — or what went well.", "lucide:message-square");
        u.Panel("Write a message", "", p =>
        {
            p.Add(U.Chips(_cat, c => { _cat = c; Redraw(); }, Cats));
            p.Add(U.T("Your message *", 12.5f, 600, P.Text2));
            var te = new TextEdit { Text = _text, PlaceholderText = "What would you change? What should we keep doing?", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 96) };
            Form.Style(te); te.TextChanged += () => _text = te.Text.Length > 3000 ? te.Text[..3000] : te.Text;
            p.Add(te);
            var chk = K.H(10); chk.AddChild(new Toggle(_anon, b => _anon = b)); chk.AddChild(U.Wrap("Send without my name (management won't see who wrote it, and you won't get a reply)", 13, P.Text));
            p.Add(chk);
            p.Add(U.Primary("Send", () => _ = SendMsg()));
        });
        u.Panel(poster ? "Messages" : "Your messages", $"{items.Count}", p =>
        {
            if (items.Count == 0) { p.Empty(poster ? "Nothing yet." : "You haven't sent anything (anonymous messages aren't listed here)."); return; }
            foreach (var s in items)
            {
                var id = s.Txt("id"); var st = s.Txt("status");
                p.Add(p.Card(c =>
                {
                    c.Bar(U.T(CatLabel(s.Txt("category")) + (poster ? $" · {s.Txt("from")}" : ""), 13.5f, 650),
                        U.M(Fmt.Day(s.Txt("at")), 12), U.Badge(st, Tone(st)));
                    c.Text(s.Txt("text"));
                    if (s.Txt("reply") is { Length: > 0 } rep) c.Faint($"Management: {rep}");
                    if (poster)
                        c.Row(
                            statuses.Count > 0 ? U.Select(st, statuses, x => _ = Do($"/api/suggestions/{id}", new JsonObject { ["status"] = x }), 140) : null,
                            U.Small("Reply", () => ReplyTo(s), "lucide:reply"));
                }));
            }
        });
    }

    async Task SendMsg()
    {
        var txt = _text.Trim();
        if (txt.Length < 5) { Overlay.I.Toast("Write at least 5 characters.", true); return; }
        if (await Do("/api/suggestions", new JsonObject { ["text"] = txt, ["category"] = _cat, ["anonymous"] = _anon }, _anon ? "Sent anonymously — thank you" : "Sent — thank you"))
        { _text = ""; Redraw(); }
    }

    void ReplyTo(JsonNode s) => Form.Open("Reply", new[]
    {
        F.Area("reply", "Reply (they get a notice if they gave their name)", "").Req(),
    }, "Reply", v => Send($"/api/suggestions/{s.Txt("id")}", new JsonObject { ["reply"] = v.Txt("reply").Trim() }), 460);
}
