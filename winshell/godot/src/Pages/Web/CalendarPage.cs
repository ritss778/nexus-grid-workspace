// Company calendar (web: pages/Calendar.tsx): public holidays, company events and deadlines across offices.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/calendar")]
public partial class CalendarPage : Live
{
    protected override string Title => "Company calendar"; protected override string HeadIcon => "lucide:calendar"; protected override double Every => 120;
    DateTime _month = new(DateTime.Today.Year, DateTime.Today.Month, 1);
    string _site = "all", _sel = "";
    static readonly Dictionary<string, (Color color, string label, string tone)> Kinds = new()
    {
        ["holiday"] = (Tokens.Hex("#30d158"), "Holiday", "ok"),
        ["event"] = (Tokens.Hex("#0a84ff"), "Event", "info"),
        ["deadline"] = (Tokens.Hex("#ff9f0a"), "Deadline", "warn"),
    };
    Control MonthName() { var l = U.T(_month.ToString("MMMM yyyy", CultureInfo.InvariantCulture), 15, 700); l.CustomMinimumSize = new Vector2(150, 36); l.HorizontalAlignment = HorizontalAlignment.Center; l.VerticalAlignment = VerticalAlignment.Center; return l; }
    static string Dy(string iso) => Fmt.D(iso) is DateTime x ? x.ToString(x.Year == DateTime.Today.Year ? "ddd, MMM d" : "ddd, MMM d, yyyy", CultureInfo.InvariantCulture) : iso;
    static Control ToneBadge(string text, string tone)
    {
        var c = U.Tone(tone) ?? P.Muted;
        var r = K.H(5);
        var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(6, 6), SizeFlagsVertical = SizeFlags.ShrinkCenter };
        d.AddThemeStyleboxOverride("panel", K.Box(c, 3));
        r.AddChild(d);
        r.AddChild(K.Text(text, 11.5f, Tokens.Mix(c, P.Text, 0.25f), 700));
        var b = K.Panel(K.Box(Tokens.With(c, 0.12f), 6, Tokens.With(c, 0.35f), 1, 7, 2), r);
        b.SizeFlagsVertical = SizeFlags.ShrinkCenter; b.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; b.CustomMinimumSize = new Vector2(0, 24);
        return b;
    }
    static Label CapsHead(string text)
    {
        var l = K.Text(text, 14, P.Text, 650);
        l.LabelSettings.Font = Fonts.Tight(700, 1);
        return l;
    }
    DateTime First => _month.AddDays(-(((int)_month.DayOfWeek + 6) % 7));
    protected override Task Load() => Get("d", $"/api/calendar?frm={Fmt.Iso(First)}&to={Fmt.Iso(First.AddDays(41))}");

    protected override void View(U u)
    {
        var d = D["d"]; bool poster = d.IsOn("poster");
        var sites = d.List("sites").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
        var items = d.Rows("items").Where(e => _site == "all" || e.Txt("site") == "All" || e.Txt("site") == _site).ToList();
        var today = d.Txt("today", Fmt.Iso(DateTime.Today));
        List<JsonNode> On(string k) => items.Where(e => string.CompareOrdinal(e.Txt("day"), k) <= 0 && string.CompareOrdinal(e.Txt("end"), k) >= 0).ToList();
        var shown = _sel != "" ? On(_sel) : items.Where(e => string.CompareOrdinal(e.Txt("end"), today) >= 0).Take(12).ToList();

        u.Header("Company calendar", "Holidays, events and deadlines for every office.", "lucide:calendar",
            poster ? U.Primary("Add", () => AddEvent(sites), "lucide:plus") : null);

        var siteOpts = new List<(string id, string label)> { ("all", "All offices") };
        siteOpts.AddRange(sites.Where(s => s != "All").Select(s => (s, s)));
        u.Bar(U.Side(8, (U.Icon("lucide:arrow-left", "Previous month", () => { _month = _month.AddMonths(-1); _ = Reload(); }), 0), (MonthName(), 0),
            (U.Icon("lucide:chevron-right", "Next month", () => { _month = _month.AddMonths(1); _ = Reload(); }), 0), (U.Small("Today", () => { var n = DateTime.Today; _month = new DateTime(n.Year, n.Month, 1); _sel = Fmt.Iso(n); _ = Reload(); }), 0)),
            U.Select(_site, siteOpts, v => { _site = v; Redraw(); }, 180));

        u.MonthDots(_month, day => On(Fmt.Iso(day)).Select(e => Kinds.GetValueOrDefault(e.Txt("kind"), Kinds["event"]).color).ToList(), day => _sel == Fmt.Iso(day), day => { var k = Fmt.Iso(day); _sel = _sel == k ? "" : k; Redraw(); });

        var head = _sel != "" && Fmt.D(_sel) is DateTime sd ? sd.ToString("dddd, MMM d", CultureInfo.InvariantCulture) : "Coming up";
        u.Panel("", "", p =>
        {
            p.Bar(CapsHead(head), U.M($"{shown.Count}", 11.5f));
            p.Items(shown, (i, e) =>
            {
                var k = Kinds.GetValueOrDefault(e.Txt("kind"), Kinds["event"]);
                var range = e.Txt("end") != e.Txt("day") ? $"{Dy(e.Txt("day"))} → {Dy(e.Txt("end"))}" : Dy(e.Txt("day"));
                var note = e.Txt("note") != "" && !e.IsOn("seeded") ? e.Txt("note") : "";
                i.Item(e.Txt("title"), Fmt.Join(range, e.Txt("site"), note), U.Dot(k.tone, 9), null,
                    ToneBadge(k.label, k.tone),
                    poster ? U.Small("Remove", () => Ask("Remove event", $"Remove “{e.Txt("title")}” from the calendar?", "Remove", async () => { if (await Do($"/api/calendar/{e.Txt("id")}", null, "Removed", "DELETE")) { _sel = ""; Redraw(); } })) : null);
            }, _sel != "" ? "Nothing on this day." : "Nothing coming up.");
            p.Faint("Fixed-date public holidays are listed. Holidays that follow the moon (Eid and similar) are added here by HR once announced.");
        });
    }

    void AddEvent(List<string> sites)
    {
        var opts = (sites.Count > 0 ? sites : new List<string> { "All" }).Select(s => (s, s)).ToList();
        Form.Open("Add to the calendar", new[]
        {
            F.Text("title", "What", "", "Eid al-Fitr, audit deadline, town hall…").Req(),
            F.Row(F.Date("day", "From", Fmt.Iso(DateTime.Today)).Req(), F.Date("end_day", "To (optional)")),
            F.Row(F.Select("kind", "Type", new[] { ("holiday", "Holiday"), ("event", "Event"), ("deadline", "Deadline") }, "event"), F.Select("site", "Office", opts, opts[0].Item1)),
            F.Text("note", "Note (optional)"),
        }, "Add", v =>
        {
            if (v.Txt("title").Trim().Length < 2) return Task.FromResult("Title must be at least 2 characters.");
            var end = v.Txt("end_day").Trim();
            var body = new JsonObject { ["title"] = v.Txt("title").Trim(), ["day"] = v.Txt("day"), ["end_day"] = end == "" ? null : end, ["kind"] = v.Txt("kind"), ["site"] = v.Txt("site"), ["note"] = v.Txt("note") };
            return Send("/api/calendar", body, "Added");
        }, 540);
    }
}
