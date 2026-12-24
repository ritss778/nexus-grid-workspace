// Room booking (web: pages/Bookings.tsx): a day per tab, one time line per room, car or item; click a free spot to book.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/bookings")]
public partial class BookingsPage : Live
{
    static readonly (string id, string label)[] Kinds = { ("room", "Meeting rooms"), ("equipment", "Equipment"), ("vehicle", "Vehicles") };
    readonly DateTime _start = DateTime.Today; DateTime _day = DateTime.Today;
    protected override string Title => "Room booking"; protected override string HeadIcon => "lucide:calendar"; protected override double Every => 60;
    protected override Task Load() => Get("d", $"/api/bookings?start={Fmt.Iso(_start)}&days=14");

    protected override void View(U u)
    {
        var d = D["d"]; var rs = d.Rows("resources"); var bs = d.Rows("bookings"); bool man = d.IsOn("can_manage");
        u.Header("Room booking", "Meeting rooms, projector, pool car — see who has what, and book a free slot in two clicks.", "lucide:calendar",
            man ? U.Btn("Add room / item", () => Edit(null), "lucide:plus") : null, U.Primary("Book", () => Book(rs, rs.FirstOrDefault().Txt("id"), "10:00", "11:00"), "lucide:calendar", rs.Count > 0));
        var days = K.H(6);
        for (int i = 0; i < 14; i++)
        {
            var x = _start.AddDays(i); int n = bs.Count(b => Fmt.D(b.Txt("start"))?.Date == x); bool on = x == _day, we = x.DayOfWeek is DayOfWeek.Friday or DayOfWeek.Saturday;
            var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : P.Card, 10, on ? P.Accent : P.Line), Hover = K.Box(on ? Tokens.With(P.Accent, 0.2f) : P.CardSoft, 10, on ? P.Accent : P.LineHi), Click = () => { _day = x; Redraw(); } };
            var v = K.V(0); var a = K.Text(x.ToString("ddd"), 11, P.Muted, 500); a.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(a); var b1 = K.Text(x.Day.ToString(), 17, we ? P.Muted : P.Text, 700); b1.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(b1); if (n > 0) { var c = K.Text(n.ToString(), 10.5f, P.Accent, 700); c.HorizontalAlignment = HorizontalAlignment.Center; v.AddChild(c); } h.AddChild(K.Pad(4, 7, 4, 7, v)); h.SizeFlagsHorizontal = SizeFlags.ExpandFill; h.CustomMinimumSize = new Vector2(44, 58); days.AddChild(h);
        }
        u.Add(days);
        if (rs.Count == 0) u.Panel("", "", p => p.Empty("No rooms or items yet", man ? "Add your meeting rooms, projector or pool car — then everyone can book them." : "IT hasn't added any rooms yet.", "lucide:calendar", man ? U.Primary("Add the first room", () => Edit(null), "lucide:plus") : null));
        foreach (var (k, label) in Kinds)
        {
            var list = rs.Where(r => r.Txt("kind") == k).ToList(); if (list.Count == 0) continue;
            u.Panel(label, $"{Fmt.Long(_day)} · click a free spot to book", p => p.Add(new TrackView(list, bs.Where(b => Fmt.D(b.Txt("start"))?.Date == _day).ToList(), man ? Edit : null, (r, h) => Book(rs, r.Txt("id"), $"{h:00}:00", $"{Math.Min(h + 1, 23):00}:00"))));
        }
        var mine = d.Rows("mine"); var pend = man ? bs.Where(b => b.Txt("status") == "pending").ToList() : new(); JsonNode? Res(JsonNode b) => rs.FirstOrDefault(r => r.Txt("id") == b.Txt("resource_id"));
        void Mine(U c) => c.Panel("My bookings", "yours and ones you're invited to", p => p.Items(mine, (i, b) => i.Item(b.Txt("title"), Fmt.Join(Res(b).Txt("name"), $"{Fmt.D(b.Txt("start")):ddd d MMM} {Fmt.Time(b.Txt("start"))}–{Fmt.Time(b.Txt("end"))}", b.IsOn("mine") ? "" : $"by {b.Txt("name")}"), new ColorRect { Color = Tokens.Hex(Res(b).Txt("color", "#0a84ff")), CustomMinimumSize = new Vector2(4, 28), MouseFilter = MouseFilterEnum.Ignore }, null,
            b.Txt("status") == "pending" ? U.Badge("Waiting", "warn") : null, b.IsOn("mine") || man ? U.Small("Cancel", () => Ask("Cancel booking", $"Cancel “{b.Txt("title")}”?", "Cancel booking", () => Do($"/api/bookings/{b.Txt("id")}/cancel", null, "Cancelled"))) : null), "Nothing booked."));
        if (pend.Count == 0) { Mine(u); return; }
        u.Cols(new[] { 1f, 1f }, Mine, c => c.Panel("Waiting for approval", $"{pend.Count}", p => p.Items(pend, (i, b) => i.Item(b.Txt("title"), Fmt.Join(Res(b).Txt("name"), b.Txt("name"), Fmt.When(b.Txt("start"))), null, null, U.Btn("Approve", () => _ = Do($"/api/bookings/{b.Txt("id")}/approve", null, "Approved"), "", "sm primary"), U.Small("Decline", () => _ = Do($"/api/bookings/{b.Txt("id")}/cancel", null, "Declined"))))));
    }

    void Book(List<JsonNode> rs, string id, string from, string to) => Form.Open("Book", new[]
    {
        F.Text("title", "What for?", "", "Weekly finance meeting").Req(), F.Select("resource_id", "Room / item", rs.Where(r => r.IsOn("active")).Select(r => (r.Txt("id"), r.Txt("name") + (r.IsOn("needs_approval") ? " (needs approval)" : ""))), id),
        F.Row(F.Date("date", "Day", Fmt.Iso(_day)).Req(), F.Time("from", "From", from).Req(), F.Time("to", "To", to).Req()), F.Select("repeat", "Repeat", new[] { 0, 1, 3, 7, 11 }.Select(n => (n.ToString(), n == 0 ? "Just once" : $"Every week, {n + 1} weeks"))),
        F.People("who", "Invite colleagues (they get a notice)"), F.Text("note", "Note", "", "Projector needed, guests from…"),
    }, "Book it", v =>
    {
        if (!int.TryParse(v.Txt("resource_id"), out var rid)) return Task.FromResult("Choose a bookable room or item.");
        if (!DateTime.TryParse($"{v.Txt("date")}T{v.Txt("from")}", out var a) || !DateTime.TryParse($"{v.Txt("date")}T{v.Txt("to")}", out var b)) return Task.FromResult("Write the times as HH:MM."); if (b <= a) return Task.FromResult("End time must be after start time.");
        return Send("/api/bookings", new JsonObject { ["resource_id"] = rid, ["title"] = v.Txt("title"), ["start"] = a.ToUniversalTime().ToString("o"), ["end"] = b.ToUniversalTime().ToString("o"), ["attendees"] = v["who"]?.DeepClone() ?? new JsonArray(), ["note"] = v.Txt("note"), ["repeat_weeks"] = int.Parse(v.Txt("repeat")) });
    }, 480);
    void Edit(JsonNode? r) => Form.Open(r == null ? "Add a room or item" : $"Edit {r.Txt("name")}", new[]
    {
        F.Text("name", "Name", r.Txt("name"), "Board room").Req(), F.Row(F.Select("kind", "Type", Kinds, r.Txt("kind", "room")), F.Num("capacity", "Seats", r.Dbl("capacity")).Limits(0), F.Colour("color", "Colour", r.Txt("color", "#0a84ff"))),
        F.Text("site", "Site", r.Txt("site", "Head office")), F.Text("features", "Has", r.Txt("features"), "TV, whiteboard, video call"), F.Check("needs_approval", "Bookings need IT approval", r.IsOn("needs_approval")), F.Check("active", "Bookable", r == null || r.IsOn("active")),
    }, "Save", v => { v["capacity"] = (int)Math.Round(v.Dbl("capacity")); return Send($"/api/bookings/resources?id={(r == null ? "0" : r.Txt("id"))}", v, "Saved"); });
}

/// <summary>07:00–20:00 per room with the bookings of one day.</summary>
public partial class TrackView : Control
{
    readonly List<JsonNode> _r, _b; readonly Action<JsonNode>? _edit; readonly Action<JsonNode, int> _free; const float H0 = 7, H1 = 20, Row = 50, Top = 20; float Left => Math.Min(190, Size.X * 0.28f); (int row, int hour) _hot = (-1, -1);
    public TrackView(List<JsonNode> r, List<JsonNode> b, Action<JsonNode>? edit, Action<JsonNode, int> free) { _r = r; _b = b; _edit = edit; _free = free; CustomMinimumSize = new Vector2(0, Top + r.Count * Row); TooltipText = " "; MouseFilter = MouseFilterEnum.Pass; Resized += QueueRedraw; MouseExited += () => { _hot = (-1, -1); QueueRedraw(); }; }
    float X(double h) => Left + (float)((Math.Clamp(h, H0, H1) - H0) / (H1 - H0)) * (Size.X - Left - 4);
    static double Hr(string s) => Fmt.D(s) is DateTime d ? d.TimeOfDay.TotalHours : 0;
    (int, int) At(Vector2 p) { int r = (int)((p.Y - Top) / Row); return p.Y < Top || r >= _r.Count ? (-1, -1) : (r, p.X < Left ? -1 : (int)(H0 + (p.X - Left) / (Size.X - Left - 4) * (H1 - H0))); }
    JsonNode? Over(Vector2 p) { var (r, _) = At(p); return r < 0 ? null : _b.FirstOrDefault(b => b.Txt("resource_id") == _r[r].Txt("id") && p.X >= X(Hr(b.Txt("start"))) && p.X <= X(Hr(b.Txt("end")))); }
    public override string _GetTooltip(Vector2 p) => Over(p) is { } b ? Fmt.Join(b.Txt("title"), b.Txt("name"), $"{Fmt.Time(b.Txt("start"))}–{Fmt.Time(b.Txt("end"))}") + (b.Txt("status") == "pending" ? " (waiting for approval)" : "") : "";
    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseMotion m) { var h = At(m.Position); MouseDefaultCursorShape = h.Item1 >= 0 && (h.Item2 >= 0 || _edit != null) ? CursorShape.PointingHand : CursorShape.Arrow; if (h != _hot) { _hot = h; QueueRedraw(); } }
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left, Pressed: false } b) { var (r, h) = At(b.Position); if (r < 0) return; if (h < 0) _edit?.Invoke(_r[r]); else if (Over(b.Position) == null && _r[r].IsOn("active")) _free(_r[r], h); }
    }
    public override void _Draw()
    {
        var P = Tokens.P; var f = Fonts.Get(400); var b6 = Fonts.Get(600); for (int h = (int)H0; h <= H1; h++) { var t = $"{h:00}"; var w = f.GetStringSize(t, HorizontalAlignment.Left, -1, 11).X; DrawString(f, new(Mathf.Clamp(X(h) - w / 2, Left, Size.X - w), 12), t, HorizontalAlignment.Left, -1, 11, P.Muted); }
        for (int i = 0; i < _r.Count; i++)
        {
            var r = _r[i]; float y = Top + i * Row; float a = r.IsOn("active") ? 1 : 0.45f; DrawStyleBox(K.Box(Tokens.Hex(r.Txt("color", "#0a84ff")), 2), new Rect2(0, y + 9, 4, 28)); DrawString(b6, new(12, y + 21), r.Txt("name"), HorizontalAlignment.Left, Left - 20, 13, Tokens.With(P.Text, a)); DrawString(f, new(12, y + 37), Fmt.Join(r.Txt("site"), r.Num("capacity") > 0 ? $"{r.Num("capacity")} people" : "", r.Txt("features")), HorizontalAlignment.Left, Left - 20, 11, P.Muted);
            DrawStyleBox(K.Box(P.Bg2, 8, P.Line), new Rect2(Left, y + 4, Size.X - Left - 4, Row - 8)); for (int h = (int)H0 + 1; h < H1; h++) DrawLine(new(X(h), y + 6), new(X(h), y + Row - 6), Tokens.With(P.Line, 0.7f)); if (_hot.row == i && _hot.hour >= H0 && _hot.hour < H1) DrawStyleBox(K.Box(Tokens.With(P.Accent, 0.12f), 6), new Rect2(X(_hot.hour), y + 5, X(_hot.hour + 1) - X(_hot.hour), Row - 10));
            foreach (var b in _b.Where(b => b.Txt("resource_id") == r.Txt("id"))) { var c = Tokens.Hex(r.Txt("color", "#0a84ff")); var bx = new Rect2(X(Hr(b.Txt("start"))) + 1, y + 7, Math.Max(12, X(Hr(b.Txt("end"))) - X(Hr(b.Txt("start"))) - 2), Row - 14); DrawStyleBox(K.Box(Tokens.Mix(P.Card, c, b.Txt("status") == "pending" ? 0.2f : 0.42f), 6, b.IsOn("mine") ? c : Tokens.With(c, 0.5f)), bx); if (bx.Size.X > 34) { DrawString(b6, bx.Position + new Vector2(7, 14), b.Txt("title"), HorizontalAlignment.Left, bx.Size.X - 12, 12, P.Text); DrawString(f, bx.Position + new Vector2(7, 29), Fmt.Join(Fmt.Time(b.Txt("start")), b.Txt("name")), HorizontalAlignment.Left, bx.Size.X - 12, 10, P.Text2); } }
        }
    }
}
