// Birthdays (web: pages/Birthdays.tsx): today's birthdays and wishes, month calendar, upcoming list, own birthday settings.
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

[Route("/birthdays")]
public partial class BirthdaysPage : Live
{
    protected override string Title => "Birthdays"; protected override string HeadIcon => "lucide:cake";
    static readonly string[] Mon = { "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" };
    static readonly string[] MonShort = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
    static readonly string[] Ideas =
    {
        "Happy birthday! 🎉 Have a wonderful day.",
        "Many happy returns of the day! 🎂",
        "Wishing you a fantastic year ahead! 🥳",
        "Happy birthday — enjoy your special day! 🎈",
    };
    static Label CapsHead(string text)
    {
        var l = K.Text(text.ToUpperInvariant(), 11.5f, P.Muted, 700);
        l.LabelSettings.Font = Fonts.Tight(700, 1);
        return l;
    }
    static Control ConfettiCard(Control body, bool small, Color tint)
    {
        var wrap = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill, ClipContents = true, MouseFilter = MouseFilterEnum.Pass };
        wrap.AddThemeStyleboxOverride("panel", K.Box(Tokens.Mix(P.Glass, tint, P.Dark ? 0.14f : 0.1f), 12, Tokens.Mix(P.Line, tint, 0.38f), 1));
        wrap.AddChild(new BirthdaysConfetti(small));
        wrap.AddChild(K.Pad(16, 14, 16, 14, body));
        return wrap;
    }
    int _month = DateTime.Today.Month - 1;
    bool _wishChecked;
    protected override async Task Load()
    {
        var d = await Get("d", "/api/birthdays");
        var me = Api.User.Txt("username");
        var meToday = d.Rows("people").FirstOrDefault(p => p.Txt("username") == me && p.IsOn("today"));
        if (meToday != null || Q("mine") != "") await Get("wishes", $"/api/birthdays/{Uri.EscapeDataString(me)}/wishes", true);
    }

    protected override void View(U u)
    {
        var d = D["d"]; var meUser = Api.User.Txt("username");
        var people = d.Rows("people");
        var meToday = people.FirstOrDefault(p => p.Txt("username") == meUser && p.IsOn("today"));
        var todayOthers = people.Where(p => p.IsOn("today") && p.Txt("username") != meUser).ToList();
        var soon = people.Where(p => !p.IsOn("today") && p.Num("in_days") <= 45).ToList();
        var inMonth = people.Where(p => p.Num("month") == _month + 1).OrderBy(p => p.Num("day")).ToList();

        if (!_wishChecked)
        {
            _wishChecked = true;
            var w = Q("wish");
            if (w != "")
            {
                var target = people.FirstOrDefault(x => x.Txt("username") == w && x.IsOn("today"));
                if (target != null && !target.IsOn("wished")) Callable.From(() => OpenWish(target)).CallDeferred();
            }
        }

        u.Header("Birthdays", "Celebrate your colleagues — today's birthdays, this month and what's coming up", "lucide:cake",
            U.Btn(d?["me"].IsOn("set") == true ? "My birthday" : "Add my birthday", () => OpenMine(d), "lucide:cake"),
            d.IsOn("can_edit_all") ? U.Btn("Add someone's", OpenOther, "lucide:plus") : null);

        if (meToday != null)
        {
            var mv = K.V(10);
            var mh = K.H(12);
            mh.AddChild(K.Text("🎂", 36, P.Text));
            var mt = K.V(3); mt.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            mt.AddChild(U.T($"Happy birthday, {meToday.Txt("first")}!", 19, 700));
            mt.AddChild(U.Wrap("Everyone at NEXUS-GRID wishes you a wonderful day and a great year ahead.", 13.5f, P.Text2));
            mh.AddChild(mt);
            mv.AddChild(mh);
            var wishes = D.TryGetValue("wishes", out var wn) ? wn.Rows("wishes") : new List<JsonNode>();
            var mu = u.In(mv, true);
            if (wishes.Count == 0) mu.Faint("Wishes from colleagues will appear here.");
            else mu.Items(wishes, (i, w) => i.Item(w.Txt("from"), w.Txt("message"), null, null, U.M(Fmt.Ago(w.Txt("at")), 12)));
            u.Add(ConfettiCard(mv, false, Tokens.Hex("#ff6ad5")));
        }

        if (todayOthers.Count > 0)
        {
            var tv = K.V(10);
            var tu = u.In(tv, true);
            tu.Bar(CapsHead("🎉 Today"), U.M($"{todayOthers.Count}", 11.5f));
            tu.Grid(220, todayOthers.Select(b => tu.Card(c =>
            {
                c.Add(U.Face(b.Txt("name"), b.Txt("username"), 72, b.Txt("photo")));
                c.Add(u.Person(b.Txt("name"), b.Txt("username")));
                var sub = Fmt.Join(b.Txt("title"), b.Txt("department"));
                if (sub != "") c.Faint(sub);
                if (b.Num("age") > 0) c.Add(U.Badge($"{b.Num("age")} today", "info"));
                c.Add(b.IsOn("wished") ? U.Badge($"✓ You wished {b.Txt("first")}", "ok") : U.Small($"Wish {b.Txt("first")}", () => OpenWish(b), "lucide:send", "primary"));
            })));
            u.Add(ConfettiCard(tv, true, Tokens.Hex("#ff6ad5")));
        }

        var cols = new Columns2(new[] { 1.61f, 1f }, 12, 760);
        var calPanel = u.PanelOf("", "", p =>
        {
            var nm = U.T(Mon[_month], 16.8f, 700); nm.HorizontalAlignment = HorizontalAlignment.Center;
            p.Add(U.Side(8, (U.Icon("lucide:chevron-left", "Previous month", () => { _month = (_month + 11) % 12; Redraw(); }, 30), 0), (nm.Center(), 1), (U.Icon("lucide:chevron-right", "Next month", () => { _month = (_month + 1) % 12; Redraw(); }, 30), 0)));
            var g = new GridContainer { Columns = 7, SizeFlagsHorizontal = SizeFlags.ExpandFill }; g.AddThemeConstantOverride("h_separation", 4); g.AddThemeConstantOverride("v_separation", 4);
            foreach (var x in new[] { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" }) { var l = K.Text(x, 11.5f, P.Muted, 600).Ellipsis(); l.HorizontalAlignment = HorizontalAlignment.Center; l.CustomMinimumSize = new Vector2(0, 26); g.AddChild(l); }
            var first = new DateTime(DateTime.Today.Year, _month + 1, 1); int lead = ((int)first.DayOfWeek + 6) % 7, days = DateTime.DaysInMonth(first.Year, first.Month);
            for (int i = 0; i < lead; i++) g.AddChild(K.Spacer(0, 0, true));
            for (int day = 1; day <= days; day++)
            {
                bool today = first.AddDays(day - 1) == DateTime.Today; var ps = inMonth.Where(x => x.Num("day") == day).ToList(); var pink = Tokens.Hex("#ff6ad5"); var c = K.V(3); c.AddChild(K.Text($"{day}", 12, today ? P.Accent : P.Muted, today ? 700 : 400));
                foreach (var x in ps.Take(3)) c.AddChild(K.Text($"🎂 {x.Txt("first")}", 11, P.Text, 500).Ellipsis()); if (ps.Count > 3) c.AddChild(U.M($"+{ps.Count - 3}", 11));
                var cell = K.Panel(K.Box(ps.Count > 0 ? Tokens.Mix(P.Card, pink, 0.2f) : P.CardSoft, 8, today ? P.Accent : null, today ? 2 : 0, 6, 5), c); cell.CustomMinimumSize = new Vector2(0, 58); cell.SizeFlagsHorizontal = SizeFlags.ExpandFill; cell.TooltipText = string.Join("\n", ps.Select(x => x.Txt("name"))); g.AddChild(cell);
            }
            p.Add(g);
        });
        calPanel.SizeFlagsVertical = SizeFlags.ExpandFill;

        var soonPanel = u.PanelOf("", "", p =>
        {
            p.Bar(CapsHead("Coming up"), soon.Count > 0 ? U.M($"{soon.Count}", 11.5f) : null);
            if (soon.Count == 0) p.Empty("No birthdays in the next 45 days.", "", "lucide:cake");
            else
            {
                p.Items(soon, (i, b) =>
                {
                    int inDays = b.Num("in_days"), m = Math.Clamp(b.Num("month") - 1, 0, 11);
                    var sub = $"{MonShort[m]} {b.Num("day")}" + (b.Num("age") > 0 ? $" · turns {b.Num("age")}" : "");
                    i.Item(b.Txt("name"), sub, U.Face(b.Txt("name"), b.Txt("username"), 36, b.Txt("photo")), () => Go?.Invoke("/people/" + Uri.EscapeDataString(b.Txt("username"))),
                        U.Badge(inDays == 1 ? "tomorrow" : $"in {inDays} days", inDays <= 7 ? "warn" : ""));
                }, "No birthdays in the next 45 days.");
            }
            p.Add(K.Spacer(0, 0, false));
            var footer = K.Text($"{people.Count} birthday(s) on the calendar · only day and month are shown, the age only if the person allows it.", 12, P.Muted);
            footer.AutowrapMode = TextServer.AutowrapMode.WordSmart;
            p.Add(footer);
        });
        soonPanel.SizeFlagsVertical = SizeFlags.ExpandFill;
        cols.AddChild(calPanel);
        cols.AddChild(soonPanel);
        u.Add(cols);
    }

    void OpenWish(JsonNode b)
    {
        var state = new JsonObject { ["message"] = Ideas[0] };
        Action redraw = () => { };
        var fields = new[] { F.Area("message", "Message", Ideas[0]).Req() };
        redraw = Drawer($"Wish {b.Txt("first")} a happy birthday 🎂", "", u =>
        {
            u.Row(Ideas.Select(idea => (Control?)U.Small(idea, () => { state["message"] = idea; redraw(); }, "", state.Txt("message") == idea ? "primary" : "")).ToArray());
            u.Fields(state, fields);
            u.Faint($"{b.Txt("first")} gets it as a notification and sees it on their birthday card.");
        }, 480, U.Btn("Cancel", CloseDrawer), U.Primary("Send", async () =>
        {
            var err = U.Check(state, fields);
            if (err != "") { Overlay.I.Toast(err, true); return; }
            if (await Do($"/api/birthdays/{Uri.EscapeDataString(b.Txt("username"))}/wish", new JsonObject { ["message"] = state.Txt("message").Trim() }, $"Wishes sent to {b.Txt("first")} 🎉")) CloseDrawer();
        }, "lucide:send"));
    }

    void OpenMine(JsonNode? d)
    {
        var m = d?["me"]; bool isSet = m.IsOn("set");
        int yr = m.Num("year"), mo = m.Num("month"), dy = m.Num("day");
        var initDt = isSet ? $"{(yr > 0 ? yr : 2000):0000}-{mo:00}-{dy:00}" : "";
        var state = new JsonObject { ["date"] = initDt, ["year"] = yr > 0, ["show_age"] = m.IsOn("show_age"), ["hidden"] = m.IsOn("hidden") };
        var fields = new[]
        {
            F.Date("date", "Date", initDt).Req(),
            F.Check("year", "Keep the year too", yr > 0),
            F.Check("show_age", "Show my age to colleagues", m.IsOn("show_age")).When(v => v.IsOn("year")),
            F.Check("hidden", "Don't celebrate me (keep it private)", m.IsOn("hidden")),
            F.Info("On your birthday everyone gets a notice to wish you, and you get a greeting from the team."),
        };
        var meUser = Uri.EscapeDataString(Api.User.Txt("username"));
        var foot = new List<Control> { U.Btn("Cancel", CloseDrawer) };
        if (isSet) foot.Add(U.Btn("Remove", () => Ask("Remove birthday", "Remove your birthday from the company calendar?", "Remove", async () => { if (await Do($"/api/birthdays/{meUser}", null, "Removed", "DELETE")) CloseDrawer(); }), "", "danger"));
        foot.Add(U.Primary("Save", async () =>
        {
            var err = U.Check(state, fields);
            if (err != "") { Overlay.I.Toast(err, true); return; }
            var dt = state.Txt("date"); bool keepYear = state.IsOn("year");
            var body = new JsonObject { ["date"] = keepYear ? dt : dt.Length >= 5 ? dt[5..] : dt, ["show_age"] = keepYear && state.IsOn("show_age"), ["hidden"] = state.IsOn("hidden") };
            if (await Do($"/api/birthdays/{meUser}", body, "Saved", "PUT")) CloseDrawer();
        }, "lucide:check"));
        Drawer("My birthday", "", u => u.Fields(state, fields), 460, foot.ToArray());
    }

    void OpenOther() => Form.Open("Add a colleague's birthday", new[]
    {
        F.Person("user", "Person").Req(),
        F.Date("date", "Date of birth").Req(),
        F.Info("Colleagues see the day and month only. New joiners are added automatically from the onboarding form."),
    }, "Save", v => Send($"/api/birthdays/{Uri.EscapeDataString(v.Txt("user"))}", new JsonObject { ["date"] = v.Txt("date") }, "Saved birthday", "PUT"), 460);
}

sealed partial class BirthdaysConfetti : Control
{
    readonly struct Piece
    {
        public readonly float X, Phase, Speed, W, H, Rot;
        public readonly Color Color;
        public Piece(float x, float phase, float speed, float w, float h, float rot, Color color)
        {
            X = x; Phase = phase; Speed = speed; W = w; H = h; Rot = rot; Color = color;
        }
    }

    static readonly string[] ColorsHex = { "#ff6ad5", "#ffd60a", "#64d2ff", "#30d158", "#bf5af2", "#ff9f0a" };
    readonly Piece[] _pieces;
    double _t;

    public BirthdaysConfetti(bool small)
    {
        MouseFilter = MouseFilterEnum.Ignore;
        SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        int count = small ? 24 : 46;
        var rng = new Random(small ? 17 : 42);
        _pieces = new Piece[count];
        for (int i = 0; i < count; i++)
        {
            float w = 6f + (float)rng.NextDouble() * 6f;
            float dur = 3f + (float)rng.NextDouble() * 4f;
            _pieces[i] = new Piece(
                (float)rng.NextDouble(),
                (float)rng.NextDouble(),
                1f / dur,
                w,
                w * 0.45f,
                (float)(rng.NextDouble() * Math.PI * 2),
                Tokens.Hex(ColorsHex[i % ColorsHex.Length]));
        }
    }

    public override void _Ready()
    {
        if (Look.Effects == "light")
        {
            SetProcess(false);
            QueueRedraw();
        }
    }

    public override void _Process(double delta)
    {
        if (!IsVisibleInTree() || Look.Effects == "light") return;
        _t += delta;
        QueueRedraw();
    }

    public override void _Draw()
    {
        if (Size.X < 20 || Size.Y < 20) return;
        float alpha = Look.Effects == "light" ? 0.35f : 0.72f;
        foreach (var p in _pieces)
        {
            float yFrac = Look.Effects == "light"
                ? p.Phase
                : (float)((p.Phase + _t * p.Speed) % 1.0);
            float x = p.X * Size.X;
            float y = yFrac * (Size.Y + 20f) - 10f;
            float rot = p.Rot + (Look.Effects == "light" ? 0f : (float)(_t * 1.4));
            DrawSetTransform(new Vector2(x, y), rot, Vector2.One);
            DrawRect(new Rect2(-p.W / 2f, -p.H / 2f, p.W, p.H), Tokens.With(p.Color, alpha));
        }
        DrawSetTransform(Vector2.Zero, 0f, Vector2.One);
    }
}
