// Emergency info per site (web: pages/Emergency.tsx): call buttons, muster point, hospital, security, first-aiders, wardens.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/emergency")]
public partial class EmergencyPage : Live
{
    protected override string Title => "Emergency info"; protected override string HeadIcon => "lucide:triangle-alert"; protected override double Every => 300;
    string _key = Local.Get("emergency-site", "");
    static readonly (string key, string label)[] InfoFields =
    {
        ("muster", "Muster point"),
        ("hospital", "Nearest hospital"),
        ("security", "Site security"),
        ("first_aiders", "First-aiders"),
        ("wardens", "Fire wardens"),
        ("notes", "Notes"),
    };
    protected override Task Load() => Get("d", "/api/emergency");

    protected override void View(U u)
    {
        var d = D["d"]; var sites = d.Rows("sites");
        var s = sites.FirstOrDefault(x => x.Txt("key") == _key) ?? sites.FirstOrDefault();
        u.Header("Emergency info", "Who to call and where to go.", "lucide:triangle-alert",
            d.IsOn("can_edit") && s != null ? U.Small("Edit", () => EditSite(s), "lucide:pencil") : null);
        if (s == null) { u.Faint("No sites set up."); return; }

        _key = s.Txt("key");
        var opts = sites.Select(x => (x.Txt("key"), x.Txt("name"))).ToList();
        u.Row(
            U.Select(_key, opts, k => { _key = k; Local.Set("emergency-site", k); Redraw(); }, 220),
            s["lat"] != null && s["lon"] != null ? U.Small("Open in maps", () => Native.Launch.External($"https://www.google.com/maps?q={s.Dbl("lat")},{s.Dbl("lon")}"), "lucide:globe") : null);

        var nums = s.Rows("numbers");
        u.Panel("Call", "", p =>
        {
            if (nums.Count == 0) { p.Faint("No numbers set for this site."); return; }
            p.Grid(200, nums.Select(n =>
            {
                var num = n.Txt("number"); var fg = P.Dark ? P.OnAccent : Colors.White; var v = K.V(2); v.AddChild(K.Text(n.Txt("label"), 14.4f, fg, 600).Ellipsis()); v.AddChild(K.Text(num, 25.6f, fg, 700).Ellipsis());
                var h = new Hit { Normal = K.Box(P.Crit, 14), Hover = K.Box(P.Crit.Lightened(0.08f), 14), Down = K.Box(P.Crit.Darkened(0.08f), 14), Tip = $"Call {n.Txt("label")}, {num}", Click = () => Native.Launch.External("tel:" + Regex.Replace(num, @"[\s()-]", "")) }; h.AddChild(K.Pad(16, 14, 16, 14, v)); return (Control)h;
            }), 10);
        });

        var filled = InfoFields.Where(f => s.Txt(f.key).Trim() != "").ToList();
        if (filled.Count > 0) u.Grid(260, filled.Select(f => u.PanelOf(f.label, "", p => p.Text(s.Txt(f.key), 13.5f))));
        if (s.Txt("updated_by") != "") u.Faint($"Last updated by {s.Txt("updated_by")}.");
    }

    void EditSite(JsonNode s)
    {
        var numbers = s.Rows("numbers").Select(n => new JsonObject { ["label"] = n.Txt("label"), ["number"] = n.Txt("number") }).ToList();
        var state = new JsonObject { ["key"] = s.Txt("key") };
        foreach (var (k, _) in InfoFields) state[k] = s.Txt(k);
        var fields = InfoFields.Select(f => F.Area(f.key, f.label, state.Txt(f.key))).ToArray();
        Action redraw = () => { };
        redraw = Drawer($"Edit · {s.Txt("name")}", "", u =>
        {
            u.H("Phone numbers");
            for (int i = 0; i < numbers.Count; i++)
            {
                int idx = i; var row = numbers[i];
                u.Fields(row, F.Row(F.Text("label", "Label", row.Txt("label"), "Label"), F.Text("number", "Number", row.Txt("number"), "Number")));
                u.Row(U.Small("Remove number", () => { numbers.RemoveAt(idx); redraw(); }, "lucide:x"));
            }
            u.Row(U.Small("Add number", () => { numbers.Add(new JsonObject { ["label"] = "", ["number"] = "" }); redraw(); }, "lucide:plus"));
            u.Fields(state, fields);
        }, 580, U.Btn("Cancel", CloseDrawer), U.Primary("Save", async () =>
        {
            var body = new JsonObject { ["key"] = state.Txt("key") };
            var arr = new JsonArray();
            foreach (var n in numbers)
            {
                var l = n.Txt("label").Trim(); var num = n.Txt("number").Trim();
                if (l != "" && num != "") arr.Add(new JsonObject { ["label"] = l, ["number"] = num });
            }
            body["numbers"] = arr;
            foreach (var (k, _) in InfoFields) body[k] = state.Txt(k);
            if (await Do("/api/emergency", body, "Saved.", "PUT")) CloseDrawer();
        }, "lucide:check"));
    }
}
