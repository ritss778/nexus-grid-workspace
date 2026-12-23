// Visitor log (web: pages/Visitors.tsx): reception checks visitors in and out; anyone can tell reception who they expect.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/visitors", Area = "feature:visitors")]
public partial class VisitorsPage : Live
{
    protected override string Title => "Visitors";
    protected override string HeadIcon => "lucide:users";
    protected override double Every => 30;

    string _q = "";

    protected override Task Load() => Get("d", $"/api/visitors?q={Uri.EscapeDataString(_q)}");

    static string Since(string iso)
    {
        var dt = Fmt.D(iso);
        if (dt == null) return "";
        int m = (int)Math.Round((DateTime.Now - dt.Value).TotalMinutes);
        return m < 60 ? $"{m} min" : $"{m / 60} h {m % 60} min";
    }

    static string VisitorTitle(JsonNode v)
    {
        var company = v.Txt("company");
        return company != "" ? $"{v.Txt("name")} · {company}" : v.Txt("name");
    }

    protected override void View(U u)
    {
        var d = D["d"];
        bool reception = d.IsOn("reception");
        var counts = d?["counts"];
        var inside = d.Rows("inside");
        var expected = d.Rows("expected");
        var recent = d.Rows("recent");
        var insideIds = inside.Select(i => i.Num("id")).ToHashSet();

        u.Header("Visitors",
            reception ? "Check visitors in and out. Their host is told when they arrive." : "Your visitors, and tell reception who you expect.",
            "lucide:users",
            U.Btn("I'm expecting someone", () => OpenForm(false), "lucide:plus"),
            reception ? U.Primary("Check in a visitor", () => OpenForm(true), "lucide:check") : null);

        int insideCount = counts.Num("inside");
        u.Tiles(new Control[]
        {
            VisitorTile("In the building", Fmt.N(insideCount), insideCount > 0 ? "info" : ""),
            VisitorTile("Visited today", Fmt.N(counts.Num("today")), ""),
            VisitorTile("Expected", Fmt.N(expected.Count), ""),
        }, 150);

        u.Panel("In the building now", "", p => p.Items(inside, (i, v) =>
        {
            int id = v.Num("id");
            var name = v.Txt("name");
            var sub = Fmt.Join(
                v.Txt("host_name") is { Length: > 0 } h ? $"to see {h}" : "no host",
                v.Txt("purpose"),
                v.Txt("badge") is { Length: > 0 } b ? $"badge {b}" : "",
                $"in {Since(v.Txt("arrived"))}");
            i.Item(VisitorTitle(v), sub, null, null,
                reception ? U.Small("Check out", () => _ = Do($"/api/visitors/{id}/out", new JsonObject(), $"{name} checked out"), "", "primary") : null);
        }, "Nobody."));

        if (expected.Count > 0)
        {
            u.Panel("Expected", "", p => p.Items(expected, (i, v) =>
            {
                int id = v.Num("id");
                var name = v.Txt("name");
                var sub = Fmt.Join(
                    v.Txt("host_name") is { Length: > 0 } h ? $"to see {h}" : "no host",
                    v.Txt("purpose"),
                    v.Txt("badge") is { Length: > 0 } b ? $"badge {b}" : "",
                    v.Txt("note"));
                i.Item(VisitorTitle(v), sub, null, null,
                    reception ? U.Small("Arrived", () => _ = Do($"/api/visitors/{id}/arrive", new JsonObject(), $"{name} checked in"), "", "primary") : null,
                    U.Small("Remove", () => Ask("Remove expected visitor", $"Remove expected visitor {name}?", "Remove",
                        () => Do($"/api/visitors/{id}/cancel", new JsonObject(), "Removed"))));
            }));
        }

        var past = recent.Where(v => v.Txt("left") != "" || !insideIds.Contains(v.Num("id"))).Take(60).ToList();
        u.Panel("Recent visitors", "last 14 days", p =>
        {
            var sb = p.Search("q", "Find a name, company, host or badge…", _q, s => { _q = s; _ = Reload(); }, 220);
            sb.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            p.Add(sb);
            p.Items(past, (i, v) =>
            {
                var left = v.Txt("left");
                var arrived = v.Txt("arrived");
                var dt = Fmt.D(arrived);
                var dayStr = dt != null ? dt.Value.ToString("MMM d", System.Globalization.CultureInfo.InvariantCulture) : Fmt.Day(arrived);
                var sub = Fmt.Join(
                    v.Txt("host_name") is { Length: > 0 } h ? $"to see {h}" : "no host",
                    v.Txt("purpose"),
                    v.Txt("badge") is { Length: > 0 } b ? $"badge {b}" : "",
                    $"{dayStr} {Fmt.Time(arrived)}–{(left != "" ? Fmt.Time(left) : "…")}");
                i.Item(VisitorTitle(v), sub, null, null,
                    left == "" ? U.Badge("no check-out", "warn") : null);
            }, "No visitors.");
        });
    }

    static Control VisitorTile(string label, string value, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(2);
        v.AddChild(K.Text(value, 24, tc is Color fc ? Tokens.Mix(fc, P.Text, 0.25f) : P.Text, 700).Ellipsis());
        v.AddChild(K.Text(label, 12, P.Muted).Ellipsis());
        var bg = tc is Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.36f) : P.Line;
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 14, 11),
            MouseDefaultCursorShape = Control.CursorShape.Arrow,
            CustomMinimumSize = new Vector2(0, 74),
        };
        h.AddChild(v);
        return h;
    }

    void OpenForm(bool checkIn)
    {
        var fields = checkIn
            ? new[]
            {
                F.Text("name", "Visitor's name").Req(),
                F.Text("company", "Company"),
                F.Text("purpose", "Purpose", "", "Meeting, delivery, interview…"),
                F.Person("host", "Visiting (they get a notice)", "", "Search a colleague…"),
                F.Row(F.Text("phone", "Phone"), F.Text("badge", "Badge no.")),
            }
            : new[]
            {
                F.Text("name", "Visitor's name").Req(),
                F.Text("company", "Company"),
                F.Text("purpose", "Purpose", "", "Meeting, delivery, interview…"),
                F.Text("when", "When (optional)", "", "Tomorrow 11:00"),
            };

        Form.Open(checkIn ? "Check in a visitor" : "I'm expecting someone", fields,
            checkIn ? "Check in" : "Tell reception", v =>
            {
                var name = v.Txt("name").Trim();
                if (name == "") return Task.FromResult("Please enter the visitor's name.");
                if (checkIn)
                {
                    var body = new JsonObject
                    {
                        ["name"] = name,
                        ["company"] = v.Txt("company"),
                        ["phone"] = v.Txt("phone"),
                        ["purpose"] = v.Txt("purpose"),
                        ["badge"] = v.Txt("badge"),
                        ["note"] = "",
                        ["when"] = "",
                        ["host"] = v.Txt("host"),
                    };
                    return Send("/api/visitors", body, "Visitor checked in");
                }
                return Send("/api/visitors/expect", new JsonObject
                {
                    ["name"] = name,
                    ["company"] = v.Txt("company"),
                    ["purpose"] = v.Txt("purpose"),
                    ["when"] = v.Txt("when"),
                }, "Reception has been told");
            }, 540);
    }
}
