// Today dashboard (web: pages/Today.tsx): news, meetings, leave, team out, visitors, birthdays, progress, pulse, quick actions.
using System;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/today")]
public partial class TodayPage : Live
{
    protected override string Title => "Today"; protected override string HeadIcon => "lucide:calendar"; protected override double Every => 60;
    string _wishBusy = "";
    static readonly (string to, string icon, string label, string color)[] Actions =
    {
        ("/notes", "lucide:pencil", "New note", "#ffd60a"),
        ("/bookings", "lucide:calendar", "Book a room", "#5ac8fa"),
        ("/leave", "lucide:clock", "Request leave", "#30d158"),
        ("/kudos", "lucide:heart", "Give a shout-out", "#ff6a88"),
        ("/ideas", "lucide:rocket", "Share an idea", "#ff9f0a"),
        ("/tickets", "lucide:ticket", "Ticket", "#ff9f0a"),
    };
    protected override Task Load() => Get("d", "/api/today");
    static string Hm(string s) => Fmt.D(s) is DateTime dt ? dt.ToString("HH:mm", CultureInfo.InvariantCulture) : s;
    static string Dm(string s) => Fmt.D(s) is DateTime dt ? dt.ToString("ddd d MMM", CultureInfo.InvariantCulture) : s;
    static string LevelTone(string s) => s switch { "info" => "info", "important" => "warn", "urgent" => "crit", _ => "" };

    protected override void View(U u)
    {
        var d = D["d"];
        var sub = Fmt.D(d.Txt("date")) is DateTime dt ? dt.ToString("dddd, d MMMM yyyy", CultureInfo.InvariantCulture) : "";
        u.Header($"{d.Txt("greeting", "Hello")}, {d.Txt("name")}", sub, "lucide:calendar");
        u.Grid(140, Actions.Select(a =>
        {
            var h = new Hit { Normal = K.Box(Tokens.With(P.Text, 0.08f), 18), Hover = K.Box(Tokens.With(P.Text, 0.13f), 18), Down = K.Box(Tokens.With(P.Text, 0.05f), 18), Click = () => Go?.Invoke(a.to), CustomMinimumSize = new Vector2(0, 63) };
            var r = K.H(10); r.AddChild(U.SoftTile(a.icon, Tokens.Hex(a.color), 38, 13, 20)); r.AddChild(U.Wrap(a.label, 14, P.Text, 650).Center()); h.AddChild(K.Pad(14, 8, 14, 8, r)); return (Control)h;
        }), 10);

        if (d.IsOn("pulse_due")) u.Panel("💬 How was your week?", "", p =>
            p.Row(PulsePage.Faces.Select(f => (Control?)U.Btn($"{f.emoji} {f.label}", () => _ = Do("/api/pulse", new JsonObject { ["score"] = f.score, ["comment"] = "" }, "Thanks — answered anonymously 💬 +2 points"))).ToArray()), U.M("anonymous · 1 tap", 12));

        Control Card(string title, string? link, Action<U> body, int count = 0) =>
            u.PanelOf(title, "", body,
                count > 0 ? U.Badge($"{count}", "info") : null,
                link != null ? U.Small("Open", () => Go?.Invoke(link)) : null);

        var cards = new System.Collections.Generic.List<Control>();
        int approvals = d.Num("approvals"), trainingDue = d.Num("training_due");
        if (approvals + trainingDue > 0) cards.Add(Card("Waiting for you", null, p =>
        {
            if (approvals > 0) p.Item("Approvals", "requests waiting for your decision", null, () => Go?.Invoke("/requests?box=todo"), U.Badge($"{approvals}", "warn"));
            if (trainingDue > 0) p.Item("Training", "courses to complete", null, () => Go?.Invoke("/training"), U.Badge($"{trainingDue}", "info"));
        }));

        if (d?["featured"] is JsonObject feat) cards.Add(Card("🌟 Shout-out of the week", "/kudos", p =>
        {
            p.Text($"{feat.Txt("from")} → {feat.Txt("to")}", 14, 650);
            p.Text(feat.Txt("message"), 13.5f);
        }));

        var anniv = d.Rows("anniversaries");
        if (anniv.Count > 0) cards.Add(Card("🎉 Work anniversaries today", null, p =>
            p.Items(anniv, (i, a) => { int y = a.Num("years"); i.Item(a.Txt("name"), $"{y} year{(y == 1 ? "" : "s")} with us"); })));

        if (d?["points"] != null) cards.Add(Card("My progress", "/progress", p =>
        {
            p.Bar(U.Side(6, (U.T($"{d.Num("points")}", 26, 750), 0), (U.M("points", 12), 0)), U.Small("Rewards", () => Go?.Invoke("/rewards")));
            var goals = d.Rows("goals");
            if (goals.Count == 0) p.Faint("No open goals — set one on your progress page.");
            else foreach (var g in goals) p.Progress(g.Txt("title"), g.Dbl("pct"), $"{g.Dbl("current")} / {g.Dbl("target")} {g.Txt("unit")} · {g.Num("pct")}%", g.IsOn("done") ? "ok" : "accent");
        }));

        var news = d.Rows("announcements");
        cards.Add(Card("News for you", "/announcements", p =>
        {
            if (news.Count == 0) { p.Empty("You're all caught up."); return; }
            p.Items(news, (i, a) => i.Item(a.Txt("title"), "", null, () => Go?.Invoke("/announcements"), U.Badge(a.Txt("level"), LevelTone(a.Txt("level")))));
        }, d.Num("announcements_unread")));

        int notices = d.Num("notices");
        cards.Add(Card("Inbox", "/inbox", p => p.Empty(notices > 0 ? $"{notices} unread notification{(notices == 1 ? "" : "s")}" : "No unread notifications."), notices));

        var bookings = d.Rows("bookings");
        cards.Add(Card("Meetings & bookings", "/bookings", p =>
        {
            if (bookings.Count == 0) { p.Empty("Nothing booked today or tomorrow."); return; }
            p.Items(bookings, (i, b) => i.Item(b.Txt("title"), $"{Dm(b.Txt("start"))} · {Hm(b.Txt("start"))}–{Hm(b.Txt("end"))}"));
        }));

        var leave = d.Rows("leave");
        cards.Add(Card("My leave", "/leave", p =>
        {
            if (leave.Count == 0) { p.Empty("No upcoming leave."); return; }
            p.Items(leave, (i, l) => i.Item($"{Dm(l.Txt("start"))} → {Dm(l.Txt("end"))}", l.Txt("kind"), null, null, U.Badge(l.Txt("status"), l.Txt("status") == "approved" ? "ok" : "warn")));
        }));

        var teamOut = d.Rows("team_out");
        if (teamOut.Count > 0) cards.Add(Card("Out today in your team", null, p =>
            p.Items(teamOut, (i, t) => i.Item(t.Txt("name"), $"back after {Dm(t.Txt("until"))}"))));

        var visitors = d.Rows("visitors");
        if (visitors.Count > 0) cards.Add(Card("Your visitors", "/visitors", p =>
            p.Items(visitors, (i, v) =>
            {
                var st = v.Txt("state") == "here";
                i.Item(Fmt.Join(v.Txt("name"), v.Txt("company")), "", null, null, U.Badge(st ? "in the building" : "expected", st ? "ok" : "info"));
            })));

        var bdays = d.Rows("birthdays");
        if (bdays.Count > 0) cards.Add(Card("Birthdays today", "/birthdays", p =>
            p.Items(bdays, (i, b) =>
            {
                var user = b.Txt("username"); bool busy = _wishBusy == user;
                i.Item(b.Txt("name"), "", null, null, b.IsOn("wished") ? U.Badge("wished", "ok") : U.Btn(busy ? "Sending…" : "Wish them", () => _ = Wish(user), "", "sm primary", !busy));
            })));

        var coming = d.Rows("coming_up");
        if (coming.Count > 0) cards.Add(Card("Coming up", "/calendar", p =>
            p.Items(coming, (i, e) => { int days = e.Num("in_days"); i.Item(e.Txt("title"), Fmt.Join(days == 0 ? "today" : days == 1 ? "tomorrow" : $"in {days} days", e.Txt("site"))); })));

        int pollsOpen = d.Num("polls_open"), kudosMonth = d.Num("kudos_month"), notes = d.Num("notes");
        cards.Add(Card("Community", null, p =>
        {
            p.Item("Polls", pollsOpen > 0 ? $"{pollsOpen} waiting for your vote" : "nothing waiting", null, () => Go?.Invoke("/polls"), pollsOpen > 0 ? U.Badge($"{pollsOpen}", "warn") : null);
            p.Item("Shout-outs", kudosMonth > 0 ? $"{kudosMonth} thank-you{(kudosMonth == 1 ? "" : "s")} for you this month" : "say thanks to a colleague", null, () => Go?.Invoke("/kudos"));
            p.Item("Ideas", "share and vote on ideas", null, () => Go?.Invoke("/ideas"));
            p.Item("Notes", $"{notes} saved", null, () => Go?.Invoke("/notes"));
        }));

        u.Grid(320, cards);
    }

    async Task Wish(string user)
    {
        if (_wishBusy == user) return;
        _wishBusy = user; Redraw();
        await Do($"/api/birthdays/{Uri.EscapeDataString(user)}/wish", new JsonObject { ["message"] = "Happy birthday! 🎉" }, "Wish sent");
        _wishBusy = ""; Redraw();
    }
}
