// My team (web: pages/Team.tsx): today's attendance, team members table, 45-day team calendar, 30-day attendance drawer.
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

[Route("/team")]
public partial class TeamPage : Live
{
    protected override string Title => "My team"; protected override string HeadIcon => "lucide:users"; protected override double Every => 60;
    string _scope = "auto", _q = "";

    protected override Task Load() => Get("d", $"/api/hr/team?scope={Uri.EscapeDataString(_scope)}");

    protected override void View(U u)
    {
        var d = D["d"];
        var members = d.Rows("members");
        var calendar = d.Rows("calendar");
        var counts = d?["today"];
        bool isHr = d.IsOn("is_hr");
        var activeScope = _scope == "auto" ? (isHr ? "all" : "reports") : _scope;

        u.Header("My team", "Today's attendance, leave schedule and upcoming birthdays.", "lucide:users",
            isHr ? U.Chips(activeScope, s => { _scope = s; _ = Reload(); }, new[] { ("reports", "Direct reports"), ("all", "All in scope") }) : null,
            U.Small("My HR", () => Go?.Invoke("/my-hr"), "lucide:user"));

        u.Kpis(
            ("Members", $"{(counts?["members"] != null ? counts.Num("members") : members.Count)}", "", ""),
            ("Present", $"{counts.Num("present")}", "", "ok"),
            ("Late", $"{counts.Num("late")}", "", "warn"),
            ("Absent", $"{counts.Num("absent")}", "", "crit"),
            ("On leave", $"{counts.Num("on_leave")}", "", ""));

        if (members.Count == 0) { u.Empty("No team members found under your management scope."); return; }

        var q = _q.Trim().ToLowerInvariant();
        var filtered = q == "" ? members : members.Where(m =>
            $"{m.Txt("name")} {m.Txt("username")} {m.Txt("title")} {m.Txt("division")} {m.Txt("department")} {m.Txt("today")}"
                .ToLowerInvariant().Contains(q)).ToList();

        u.Panel("Team members", $"{filtered.Count} of {members.Count} · click a person for 30-day attendance", p =>
        {
            if (filtered.Count == 0) { p.Faint($"No members match “{_q}”."); return; }
            p.Table("team-members", filtered, new[]
            {
                new Col("Person", r =>
                {
                    var name = r.Txt("name", r.Txt("username"));
                    var dept = Fmt.Join(r.Txt("department"), r.Txt("division"));
                    var row = K.H(9);
                    row.AddChild(U.Face(name, r.Txt("username"), 28));
                    var v = K.V(0); v.AddChild(U.T(name, 13, 650)); if (dept != "") v.AddChild(U.M(dept, 11.5f));
                    row.AddChild(v);
                    return row;
                }, Flex: 2.2f, Sort: r => r.Txt("name", r.Txt("username"))),
                new Col("Title", r => r.Txt("title", "—"), Flex: 1.5f),
                new Col("Today", r => r.Txt("today") is { Length: > 0 } t ? (object)U.Badge(t, MyHrPage.AttStatusTone(t)) : "—", W: 140, Sort: r => r.Txt("today")),
                new Col("First in", r => r.Txt("first_in", "—"), W: 90),
                new Col("Next leave", r =>
                {
                    var nl = r?["next_leave"];
                    if (nl == null) return "—";
                    var st = nl.Txt("start"); var en = nl.Txt("end"); var status = nl.Txt("status");
                    var txt = (st == en ? MyHrPage.FmtDateShort(st) : $"{MyHrPage.FmtDateShort(st)} – {MyHrPage.FmtDateShort(en)}") + (status == "pending" ? " (pending)" : "");
                    return U.Badge(txt, status == "approved" ? "ok" : "warn");
                }, Flex: 1.5f, Sort: r => r?["next_leave"].Txt("start") ?? ""),
            }, OpenMember);
        }, u.Search("q", "Filter by name, title, dept…", _q, s => { _q = s; Redraw(); }, 250, 0));

        // 45-day team calendar
        u.Panel("45-day team calendar", "Approved & pending leave, birthdays and public holidays", p =>
        {
            var cal = new TeamCalView(filtered, calendar, OpenMember);
            var sc = new ScrollContainer { VerticalScrollMode = ScrollContainer.ScrollMode.Disabled, SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            sc.AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
            Scroll.Style(sc.GetHScrollBar());
            sc.AddChild(cal);
            p.Add(sc);

            p.Row(
                Swatch(Tokens.Mix(Tokens.P.Ok, Tokens.P.Card, 0.55f), "Approved leave"),
                Swatch(Tokens.Mix(Tokens.P.Warn, Tokens.P.Card, 0.55f), "Sick leave"),
                Swatch(Tokens.Mix(Tokens.P.Warn, Tokens.P.Card, 0.78f), "Pending leave"),
                Swatch(Tokens.Mix(Tokens.P.Accent, Tokens.P.Card, 0.8f), "Public holiday"),
                Swatch(Tokens.P.Accent, "Birthday"));
        });
    }

    static Control Swatch(Color c, string label)
    {
        var r = K.H(6);
        var box = new Panel { CustomMinimumSize = new Vector2(12, 12), MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter };
        box.AddThemeStyleboxOverride("panel", K.Box(c, 3, Tokens.P.Line));
        r.AddChild(box);
        r.AddChild(U.M(label, 12));
        return r;
    }

    void OpenMember(JsonNode m)
    {
        var username = m.Txt("username");
        var name = m.Txt("name", username);
        var sub = Fmt.Join(m.Txt("title"), m.Txt("department"), m.Txt("division"));
        List<JsonNode>? rows = null;
        JsonNode? sum = null;
        bool loading = true;
        string err = "";
        Action redraw = () => { };

        async Task LoadDrawer()
        {
            loading = true; err = ""; redraw();
            var now = DateTime.Today;
            var d30 = now.AddDays(-30);
            var (res, e, _) = await Api.Call("GET",
                $"/api/hr/attendance?from={Uri.EscapeDataString(Fmt.Iso(d30))}&to={Uri.EscapeDataString(Fmt.Iso(now))}&user={Uri.EscapeDataString(username)}");
            loading = false;
            if (e != "") { rows = new(); sum = null; err = e; }
            else { rows = res.Rows("rows").OrderByDescending(r => r.Txt("date")).ToList(); sum = res?["summary"]; }
            redraw();
        }

        redraw = Drawer(name, sub != "" ? sub : username, u =>
        {
            u.Row(
                m.Txt("today") is { Length: > 0 } t ? U.Badge("Today: " + t, MyHrPage.AttStatusTone(t)) : null,
                m.Txt("first_in") is { Length: > 0 } fi ? U.Badge("First in today " + fi) : null);
            u.H("Last 30 days attendance");
            if (sum != null)
            {
                u.Row(
                    U.Badge($"Present {sum.Num("present")}", "ok"),
                    U.Badge($"Late {sum.Num("late")}", "warn"),
                    U.Badge($"Absent {sum.Num("absent")}", "crit"),
                    U.Badge($"Hours {Fmt.N(sum.Dbl("hours"), 1)}"));
            }
            if (loading) { u.Faint("Loading attendance…"); return; }
            if (err != "") { u.Note(err, "crit", U.Small("Retry", () => _ = LoadDrawer())); return; }
            if (rows == null || rows.Count == 0) { u.Faint("No attendance terminal records in the last 30 days."); return; }
            u.Table("team-drw", rows, new[]
            {
                new Col("Date", r => MyHrPage.FmtDateShort(r.Txt("date")), Flex: 1.5f, Weight: 600),
                new Col("First in", r => r.Txt("first", "—"), W: 82),
                new Col("Last out", r => r.Txt("last", r.Txt("last_out", "—")), W: 82),
                new Col("Hours", r => r?["hours"] == null ? "—" : $"{Fmt.N(r.Dbl("hours"), 1)} h", W: 80, Right: true),
                new Col("Status", r => U.Badge(r.Txt("status", "—"), MyHrPage.AttStatusTone(r.Txt("status"))), W: 130),
            });
        }, 640,
            U.Small("Open directory profile", () => { CloseDrawer(); Go?.Invoke("/people/" + Uri.EscapeDataString(username)); }, "lucide:user"),
            U.Primary("Done", CloseDrawer));

        _ = LoadDrawer();
    }
}

/// <summary>45-day horizontal team calendar showing leave, public holidays and birthdays.</summary>
public partial class TeamCalView : Control
{
    readonly List<JsonNode> _members;
    readonly HashSet<string> _holidays = new();
    readonly Dictionary<string, List<JsonNode>> _byUser = new();
    readonly DateTime[] _days;
    readonly string[] _isos;
    readonly Action<JsonNode> _pick;
    const float Left = 175, Top = 46, RowH = 28, CellW = 28;
    const int DaysCount = 45;

    public TeamCalView(List<JsonNode> members, List<JsonNode> calendar, Action<JsonNode> pick)
    {
        _members = members; _pick = pick;
        _days = Enumerable.Range(0, DaysCount).Select(i => DateTime.Today.AddDays(i)).ToArray();
        _isos = _days.Select(Fmt.Iso).ToArray();
        foreach (var ev in calendar)
        {
            if (ev.Txt("kind") == "holiday") { _holidays.Add(ev.Txt("start")); continue; }
            var u = ev.Txt("username");
            if (u == "") continue;
            if (!_byUser.TryGetValue(u, out var l)) _byUser[u] = l = new();
            l.Add(ev);
        }
        CustomMinimumSize = new Vector2(Left + DaysCount * CellW + 8, Top + _members.Count * RowH + 6);
        MouseFilter = MouseFilterEnum.Stop;
        TooltipText = " ";
        MouseDefaultCursorShape = CursorShape.PointingHand;
    }

    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left } mb)
        {
            int r = (int)((mb.Position.Y - Top) / RowH);
            if (mb.Position.Y >= Top && r >= 0 && r < _members.Count) _pick(_members[r]);
        }
    }

    public override string _GetTooltip(Vector2 at)
    {
        int r = (int)((at.Y - Top) / RowH);
        int i = (int)((at.X - Left) / CellW);
        if (i < 0 || i >= DaysCount) return "";
        var iso = _isos[i];
        var parts = new List<string> { iso };
        if (_holidays.Contains(iso)) parts.Add("Public holiday");
        if (at.Y >= Top && r >= 0 && r < _members.Count)
        {
            var u = _members[r].Txt("username");
            if (_byUser.TryGetValue(u, out var evs))
            {
                var lv = evs.FirstOrDefault(e => e.Txt("kind") != "birthday" && string.CompareOrdinal(iso, e.Txt("start")) >= 0 && string.CompareOrdinal(iso, e.Txt("end")) <= 0);
                if (lv != null) parts.Add($"{lv.Txt("kind")} leave ({lv.Txt("status")}): {lv.Txt("start")} – {lv.Txt("end")}");
                if (evs.Any(e => e.Txt("kind") == "birthday" && e.Txt("start") == iso)) parts.Add("Birthday");
            }
        }
        return string.Join(" · ", parts);
    }

    public override void _Draw()
    {
        var P = Tokens.P;
        var f = Fonts.Get(650);
        var g = Fonts.Get(400);

        for (int i = 0; i < DaysCount; i++)
        {
            var d = _days[i];
            var iso = _isos[i];
            float x = Left + i * CellW;
            bool wknd = d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
            bool isHol = _holidays.Contains(iso);
            bool isToday = i == 0;
            if (isHol) DrawRect(new Rect2(x, 0, CellW - 1, Top + _members.Count * RowH), Tokens.With(P.Accent, 0.1f));
            else if (wknd) DrawRect(new Rect2(x, 0, CellW - 1, Top + _members.Count * RowH), Tokens.With(P.Text2, 0.06f));
            if (isToday) DrawRect(new Rect2(x, 0, CellW - 1, Top - 2), Tokens.With(P.Accent, 0.22f));

            var fg = isToday ? P.Accent : wknd ? Tokens.With(P.Muted, 0.65f) : P.Text2;
            if (d.Day == 1 || i == 0)
            {
                var ms = d.ToString("MMM", CultureInfo.InvariantCulture).ToUpperInvariant();
                DrawString(f, new Vector2(x + 2, 12), ms, HorizontalAlignment.Left, -1, 9, P.Muted);
            }
            var dn = d.Day.ToString();
            DrawString(f, new Vector2(x + CellW / 2 - f.GetStringSize(dn, HorizontalAlignment.Left, -1, 11).X / 2, 26), dn, HorizontalAlignment.Left, -1, 11, fg);
            var wk = d.ToString("ddd", CultureInfo.InvariantCulture)[..1];
            DrawString(g, new Vector2(x + CellW / 2 - g.GetStringSize(wk, HorizontalAlignment.Left, -1, 10).X / 2, 40), wk, HorizontalAlignment.Left, -1, 10, Tokens.With(fg, 0.75f));
        }

        for (int r = 0; r < _members.Count; r++)
        {
            var m = _members[r];
            float y = Top + r * RowH;
            var name = m.Txt("name", m.Txt("username"));
            DrawString(g, new Vector2(4, y + 18), name, HorizontalAlignment.Left, Left - 12, 13, P.Text);
            DrawLine(new Vector2(0, y + RowH), new Vector2(Left + DaysCount * CellW, y + RowH), Tokens.With(P.Line, 0.5f), 1);

            _byUser.TryGetValue(m.Txt("username"), out var evs);
            for (int i = 0; i < DaysCount; i++)
            {
                var iso = _isos[i];
                float x = Left + i * CellW;
                JsonNode? lv = null; bool bday = false;
                if (evs != null)
                {
                    lv = evs.FirstOrDefault(e => e.Txt("kind") != "birthday" && string.CompareOrdinal(iso, e.Txt("start")) >= 0 && string.CompareOrdinal(iso, e.Txt("end")) <= 0);
                    bday = evs.Any(e => e.Txt("kind") == "birthday" && e.Txt("start") == iso);
                }
                if (lv != null)
                {
                    var col = lv.Txt("status") == "pending" ? Tokens.With(P.Warn, 0.3f)
                        : lv.Txt("kind") == "sick" ? Tokens.With(P.Warn, 0.55f)
                        : lv.Txt("kind") == "unpaid" ? Tokens.With(P.Muted, 0.4f)
                        : Tokens.With(P.Ok, 0.45f);
                    DrawStyleBox(K.Box(col, 4, lv.Txt("status") == "pending" ? Tokens.With(P.Warn, 0.7f) : null), new Rect2(x + 2, y + 5, CellW - 5, RowH - 10));
                }
                if (bday)
                {
                    DrawCircle(new Vector2(x + CellW / 2 - 0.5f, y + RowH / 2), 4.5f, P.Accent);
                }
            }
        }
    }
}
