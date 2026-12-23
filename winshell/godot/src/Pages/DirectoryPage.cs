// People directory (web: pages/People.tsx). The list is /api/people for the signed-in person: the server already leaves out
// people of divisions that person may not see, so the shell shows exactly what the web shows.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/people")]
public partial class DirectoryPage : Page
{
    List<JsonNode> _people = new();
    string _q = "", _div = "all", _view = "cards";
    Control? _filters, _grid;
    HBoxContainer? _bar;
    double _debounce = -1;

    static Control DotBadge(string text, Color dotColor, string tone = "")
    {
        var r = K.H(5);
        var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(6, 6), SizeFlagsVertical = SizeFlags.ShrinkCenter };
        d.AddThemeStyleboxOverride("panel", K.Box(dotColor, 3));
        r.AddChild(d);
        var fg = tone == "" ? P.Text2 : Tokens.Mix(dotColor, P.Text, 0.25f);
        r.AddChild(K.Text(text, 11.5f, fg, 700));
        var bg = tone == "" ? P.Bg2 : Tokens.With(dotColor, 0.12f);
        var bd = tone == "" ? P.Line : Tokens.With(dotColor, 0.35f);
        var b = K.Panel(K.Box(bg, 6, bd, 1, 7, 2), r);
        b.SizeFlagsVertical = SizeFlags.ShrinkCenter; b.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; b.CustomMinimumSize = new Vector2(0, 24);
        return b;
    }

    public override void Build()
    {
        AddChild(Parts.PageHeader("People", "Everyone in the company · open a person to see their account, devices, equipment, phone, SIM, tickets and forms in one place",
            "users", () => Go?.Invoke("/"), new Control[] { Parts.Btn("My photo", "camera", () => Go?.Invoke("/people/" + System.Uri.EscapeDataString(Api.User.Txt("username")))) }, () => Go?.Invoke("/")));
        Gap(20);
        var tabs = new List<(string id, string label, string icon)> { ("people", "People", "users"), ("org", "Org chart", "network") };
        if (Api.User.IsOn("superadmin")) tabs.Add(("updates", "Data updates", "clipboard-check"));
        AddChild(Parts.Seg(tabs.Select(t => (t.id, t.label, (string?)t.icon)).ToList(), "people", id => { if (id == "org") OpenWeb("/people?v=org"); else if (id == "updates") OpenWeb("/people?v=updates"); }));
        Gap(16);
        _bar = K.H(12);
        var (sbox, edit) = Parts.SearchBox("Search name, login, title, department…", t => { _q = t; _debounce = 0.16; });
        sbox.CustomMinimumSize = new Vector2(240, 40);
        sbox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _bar.AddChild(sbox.Center());
        _filters = new Control { MouseFilter = MouseFilterEnum.Ignore };
        _bar.AddChild(_filters);
        _bar.AddChild(Parts.Seg(new List<(string, string, string?)> { ("cards", "Cards", "lucide:layout-grid"), ("list", "List", "lucide:list") }, _view, v => { _view = v; Render(); }));
        AddChild(K.Panel(Parts.GlassBox(12, 12, 6), _bar).Fixed(0, 54));
        Gap(16);
        _grid = K.V(12);
        AddChild(_grid);
        edit.CallDeferred(Control.MethodName.GrabFocus);
        _ = Load();
    }

    public override void _Process(double delta)
    {
        if (_debounce < 0) return;
        _debounce -= delta;
        if (_debounce < 0) _ = Load();
    }

    async Task Load()
    {
        var d = await Api.Get("/people?q=" + System.Uri.EscapeDataString(_q));
        if (!IsInstanceValid(this)) return;
        _people = d.List("people").Where(x => x != null).Select(x => x!).ToList();
        if (_people.Count == 0 && _q == "") { Go?.Invoke("/people/" + System.Uri.EscapeDataString(Api.User.Txt("username"))); return; }
        Render();
    }

    void Render()
    {
        if (_filters == null || _grid == null || _bar == null) return;
        var divs = new List<string> { "all" };
        foreach (var p in _people) { var dv = p.Txt("division"); if (dv == "") dv = "company"; if (!divs.Contains(dv)) divs.Add(dv); }
        if (!divs.Contains(_div)) _div = "all";
        var chipRow = K.H(4);
        foreach (var x in divs)
        {
            bool on = _div == x;
            var lbl = x == "all" ? $"All {_people.Count}" : Parts.Cap(x);
            var h = new Hit { Normal = on ? K.Box(P.Card, 6, P.Line, 1, 10, 4) : K.Box(Colors.Transparent, 6, null, 0, 10, 4), Hover = on ? K.Box(P.Card, 6, P.Line, 1, 10, 4) : K.Box(Tokens.With(P.Card, 0.55f), 6, null, 0, 10, 4), CustomMinimumSize = new Vector2(0, 28) };
            var rr = K.H(6);
            rr.AddChild(K.Text(lbl, 12, on ? P.Text : P.Muted, 600));
            h.AddChild(rr);
            var dx = x; h.Click = () => { _div = dx; Render(); };
            chipRow.AddChild(h);
        }
        var seg = K.Panel(K.Box(P.Bg2, 8, P.Line, 1, 3, 3), chipRow);
        seg.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        var idx = _filters.GetIndex();
        _filters.QueueFree();
        _filters = seg; _bar.AddChild(seg); _bar.MoveChild(seg, idx);
        var last = _bar.GetChild(_bar.GetChildCount() - 1);
        _bar.RemoveChild(last);
        _bar.AddChild(Parts.Seg(new List<(string, string, string?)> { ("cards", "Cards", "lucide:layout-grid"), ("list", "List", "lucide:list") }, _view, v => { _view = v; Render(); }));

        foreach (var c in _grid.GetChildren()) c.QueueFree();
        var shown = _people.Where(p => _div == "all" || (p.Txt("division") == "" ? "company" : p.Txt("division")) == _div).ToList();
        if (shown.Count == 0)
        {
            var eLbl = K.Text("Nobody matches.", 14, P.Muted);
            eLbl.HorizontalAlignment = HorizontalAlignment.Center;
            _grid.AddChild(K.Panel(Parts.GlassBox(12, 24, 28), eLbl));
            return;
        }
        if (_view == "cards")
        {
            var g = new AutoGrid(280, 12);
            foreach (var p in shown) g.AddChild(Card(p));
            _grid.AddChild(g);
        }
        else
        {
            var list = K.Panel(Parts.GlassBox(12, 0, 4), K.V(0));
            var v = list.GetChild<VBoxContainer>(0);
            for (int i = 0; i < shown.Count; i++)
            {
                if (i > 0) v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore });
                v.AddChild(Row(shown[i]));
            }
            _grid.AddChild(list);
        }
    }

    Control Card(JsonNode p)
    {
        var user = p.Txt("username");
        var dv = p.Txt("division") == "" ? "company" : p.Txt("division");
        var dc = Tokens.Hex(Site.Color(dv));
        var h = new Hit { Normal = Parts.GlassBox(12), Hover = K.Box(P.Glass.Lightened(0.04f), 12, Tokens.Mix(P.LineHi, dc, 0.35f)), Tip = p.Txt("name") };
        var row = K.H(14);
        row.AddChild(Face(p, 54));
        var t = K.V(3); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        t.AddChild(K.Text(p.Txt("name"), 14.5f, P.Text, 650).Ellipsis());
        t.AddChild(K.Text(Sub(p), 12, P.SubText).Ellipsis());
        var chips = K.H(5);
        if (p.Txt("division") != "") chips.AddChild(Parts.Badge(Parts.Cap(p.Txt("division"))));
        if (p.IsOn("sim")) chips.AddChild(DotBadge("SIM", P.Info, "info"));
        if (p.Txt("last_login") != "") chips.AddChild(DotBadge("uses NEXUS-GRID", P.Ok, "ok"));
        if (chips.GetChildCount() > 0) t.AddChild(chips);
        row.AddChild(t);
        h.AddChild(K.Pad(16, 12, 14, 12, row));
        h.CustomMinimumSize = new Vector2(280, 92);
        h.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        h.Click = () => Go?.Invoke("/people/" + System.Uri.EscapeDataString(user));
        return h;
    }

    Control Row(JsonNode p)
    {
        var user = p.Txt("username");
        var dv = p.Txt("division") == "" ? "company" : p.Txt("division");
        var dc = Tokens.Hex(Site.Color(dv));
        var h = new Hit { Normal = K.Empty(14, 8, 14, 8), Hover = K.Box(Tokens.With(P.Card, 0.6f), 0, null, 0, 14, 8) };
        var row = K.H(12);
        row.AddChild(Face(p, 36));
        var t = K.V(1); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        t.AddChild(K.Text(p.Txt("name"), 14, P.Text, 600).Ellipsis());
        t.AddChild(K.Text(Sub(p), 12, P.SubText).Ellipsis());
        row.AddChild(t);
        if (p.Txt("division") != "") row.AddChild(Parts.Badge(Parts.Cap(p.Txt("division"))));
        h.AddChild(row);
        h.Click = () => Go?.Invoke("/people/" + System.Uri.EscapeDataString(user));
        return h;
    }

    static string Sub(JsonNode p)
    {
        foreach (var k in new[] { "title", "department", "ou", "username" }) { var v = p.Txt(k); if (v != "") return v; }
        return "";
    }

    static Control Face(JsonNode p, int size)
    {
        var a = Avatar.Make(p.Txt("name"), p.Txt("username"), p.Txt("photo") == "" ? null : p.Txt("photo"), size);
        if (p.Txt("last_login") != "")
        {
            var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore };
            dot.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex("#30d158"), 6, Tokens.P.Bg, 2));
            dot.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomRight); dot.OffsetLeft = -10; dot.OffsetTop = -10; dot.OffsetRight = 2; dot.OffsetBottom = 2;
            a.AddChild(dot);
        }
        return a;
    }
}
