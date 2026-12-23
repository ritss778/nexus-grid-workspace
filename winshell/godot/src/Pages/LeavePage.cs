// Leave planner (web: pages/Leave.tsx): ask for leave, balance of the year, decisions for approvers, who is away.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/leave")]
public partial class LeavePage : Live
{
    protected override string Title => "Leave planner"; protected override string HeadIcon => "lucide:calendar"; protected override double Every => 60;
    protected override Task Load() => Get("d", "/api/leave");
    static string Range(JsonNode r) => r.Txt("start") == r.Txt("end") ? Fmt.Day(r.Txt("start")) + (r.IsOn("half") ? " (half day)" : "") : Fmt.Range(r.Txt("start"), r.Txt("end"));
    static string Tone(string s) => s switch { "pending" => "warn", "approved" => "ok", "rejected" => "crit", _ => "" };

    protected override void View(U u)
    {
        var d = D["d"]; var kinds = (d?["kinds"] as JsonObject ?? new()).Select(k => (id: k.Key, label: k.Value?.ToString() ?? k.Key)).ToList();
        u.Header("Leave planner", "Ask for leave, see what you have taken this year, and who is away.", "lucide:calendar", U.Primary("Ask for leave", () => AskFor(kinds), "lucide:plus"));
        u.Tiles(kinds.Select(k => (k.label, $"{Fmt.N(d?["year_days"].Dbl(k.id) ?? 0, 1)} d", k.id == "annual" ? "info" : "", $"taken in {DateTime.Now.Year}")).ToArray());
        var wait = d.Rows("pending");
        if (d.IsOn("approver") && wait.Count > 0) u.Panel("Waiting for your decision", $"{wait.Count}", p => p.Items(wait, (i, r) => i.Item(r.Txt("name"), Fmt.Join(r.Txt("kind_label"), Range(r), $"{r.Txt("days")} day(s)", r.Txt("note") is { Length: > 0 } n ? $"“{n}”" : ""), null, null,
            U.Btn("Approve", () => Decide(r, true), "", "sm primary"), U.Small("Decline", () => Decide(r, false)))));
        var mine = d.Rows("mine");
        u.Panel("My requests", $"{mine.Count}", p => p.Items(mine, (i, r) =>
        {
            var st = r.Txt("status"); bool can = st == "pending" || st == "approved" && Fmt.D(r.Txt("end")) >= DateTime.Today;
            i.Item(Fmt.Join(r.Txt("kind_label"), Range(r)), Fmt.Join($"{r.Txt("days")} working day(s)", r.Txt("note"), r.Txt("decided_by") is { Length: > 0 } by ? $"{st} by {by}" : "") + (r.Txt("decided_note") is { Length: > 0 } dn ? $" — {dn}" : ""), null, null, U.Badge(st, Tone(st)),
                can ? U.Small("Cancel", () => Ask("Cancel request", "Cancel this leave request?", "Cancel request", () => Do($"/api/leave/{r.Txt("id")}/cancel", null, "Cancelled"))) : null);
        }, "No leave requested yet."));
        if (!d.IsOn("approver")) return; var away = d.Rows("calendar");
        u.Panel("Who is away", "next 3 weeks · approved leave of the people you manage", p => { if (away.Count == 0) p.Empty("Nobody is away."); else p.Add(new AwayView(away)); });
    }

    void AskFor(System.Collections.Generic.List<(string, string)> kinds)
    {
        var t = Fmt.Iso(DateTime.Today);
        Form.Open("Ask for leave", new[] { F.Select("kind", "Type", kinds, "annual"), F.Row(F.Date("start", "First day", t).Req(), F.Date("end", "Last day", t).Req()), F.Check("half", "Half day (single day only)").When(v => v.Txt("start") == v.Txt("end")), F.Text("note", "Note (optional)", "", "Family event, travel…"), F.Info("Weekends are not counted. Your approvers get a notice and you get the answer in your notices.") },
            "Send request", v => { if (string.CompareOrdinal(v.Txt("end"), v.Txt("start")) < 0) return Task.FromResult("The last day is before the first day."); if (v.Txt("start") != v.Txt("end")) v["half"] = false; return Send("/api/leave", v); }, 460);
    }
    void Decide(JsonNode r, bool yes) => Form.Open($"{(yes ? "Approve" : "Decline")} · {r.Txt("name")}", new[] { F.Info(Fmt.Join(r.Txt("kind_label"), Range(r), $"{r.Txt("days")} working day(s)")), F.Text("note", $"Note to {r.Txt("name")} (optional)") },
        yes ? "Approve" : "Decline", v => Send($"/api/leave/{r.Txt("id")}/decide", new JsonObject { ["approve"] = yes, ["note"] = v.Txt("note") }, yes ? "Approved" : "Declined"), 460, "", !yes);
}

/// <summary>People against the next 21 days.</summary>
public partial class AwayView : Control
{
    readonly System.Collections.Generic.List<JsonNode> _a; readonly string[] _n; const float Row = 24, Left = 170, Top = 34;
    public AwayView(System.Collections.Generic.List<JsonNode> a) { _a = a; _n = a.Select(x => x.Txt("name")).Distinct().ToArray(); CustomMinimumSize = new Vector2(0, Top + _n.Length * Row); MouseFilter = MouseFilterEnum.Pass; TooltipText = " "; Resized += QueueRedraw; }
    JsonNode? Hit(string n, DateTime d) => _a.FirstOrDefault(a => a.Txt("name") == n && string.CompareOrdinal(Fmt.Iso(d), a.Txt("start")) >= 0 && string.CompareOrdinal(Fmt.Iso(d), a.Txt("end")) <= 0);
    float W => Math.Min(34, (Size.X - Left) / 21);
    public override string _GetTooltip(Vector2 at) { int i = (int)((at.X - Left) / W), r = (int)((at.Y - Top) / Row); if (at.X < Left || i > 20 || r < 0 || r >= _n.Length) return ""; var h = Hit(_n[r], DateTime.Today.AddDays(i)); return h == null ? "" : Fmt.Join(h.Txt("kind_label"), Fmt.Range(h.Txt("start"), h.Txt("end"))); }
    public override void _Draw()
    {
        var P = Tokens.P; var f = Fonts.Get(600); var g = Fonts.Get(400);
        for (int i = 0; i < 21; i++) { var d = DateTime.Today.AddDays(i); var c = d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? Tokens.With(P.Text2, 0.45f) : P.Text2; void T(string s, float y, Font ft, int sz) => DrawString(ft, new(Left + i * W + W / 2 - ft.GetStringSize(s, HorizontalAlignment.Left, -1, sz).X / 2, y), s, HorizontalAlignment.Left, -1, sz, c); T(d.Day.ToString(), 13, f, 12); T(d.ToString("ddd").Substring(0, 1), 27, g, 10); }
        for (int r = 0; r < _n.Length; r++) { float y = Top + r * Row; DrawString(g, new(2, y + 16), _n[r], HorizontalAlignment.Left, Left - 10, 12, P.Text); for (int i = 0; i < 21; i++) { var h = Hit(_n[r], DateTime.Today.AddDays(i)); DrawStyleBox(K.Box(h == null ? P.CardSoft : h.Txt("kind") == "sick" ? Tokens.Hex("#ff9f0a") : Tokens.Hex("#30d158"), 4), new Rect2(Left + i * W + 1, y + 3, W - 2, 18)); } }
    }
}
