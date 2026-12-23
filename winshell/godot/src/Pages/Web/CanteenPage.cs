// Canteen (web: pages/Canteen.tsx): daily menu per site, RSVP to eat, and menu editing for kitchen staff.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/canteen")]
public partial class CanteenPage : Live
{
    protected override string Title => "Canteen"; protected override string HeadIcon => "lucide:utensils"; protected override double Every => 60;
    string _site = Local.Get("canteen-site", ""), _open = ""; bool _tomorrow;
    static string Label(string m) => m switch { "breakfast" => "Breakfast", "lunch" => "Lunch", "dinner" => "Dinner", _ => m };
    protected override Task Load()
    {
        var day = _tomorrow ? Fmt.Iso(DateTime.Today.AddDays(1)) : "";
        return Get("d", $"/api/canteen?site={Uri.EscapeDataString(_site)}{(day != "" ? $"&day={day}" : "")}");
    }

    protected override void View(U u)
    {
        var d = D["d"]; var siteObj = d?["site"]; var sites = d.Rows("sites"); var meals = d.Rows("meals");
        var siteKey = siteObj.Txt("key"); var day = d.Txt("day"); bool kitchen = d.IsOn("kitchen");
        u.Header("Canteen", "Today's menu. Tell the kitchen you'll eat so they cook enough.", "lucide:utensils");
        u.Row(
            U.Select(siteKey, sites.Select(s => (s.Txt("key"), s.Txt("name"))), k => { _site = k; Local.Set("canteen-site", k); _ = Reload(); }, 200),
            U.Seg(_tomorrow ? "tomorrow" : "today", t => { _tomorrow = t == "tomorrow"; _ = Reload(); }, ("today", "Today"), ("tomorrow", "Tomorrow")),
            U.M(Fmt.D(day) is DateTime dt ? dt.ToString("dddd, d MMMM") : day, 13));
        u.Grid(260, meals.Select(m => u.Card(c =>
        {
            var meal = m.Txt("meal"); var serving = m.Txt("serving"); bool eating = m.IsOn("eating");
            var lines = m.Txt("items").Split('\n').Select(s => s.Trim()).Where(s => s != "").ToList();
            c.Bar(U.T(Label(meal), 15.5f, 650), serving != "" ? U.Badge(serving, "info") : null);
            if (lines.Count > 0) foreach (var l in lines) c.Text("• " + l, 13.5f);
            else c.Faint("Menu not posted yet.");
            c.Faint($"{m.Num("count")} eating");
            c.Add(U.Btn(eating ? "I'm eating ✓" : "I'll eat", () => _ = Do("/api/canteen/rsvp", new JsonObject
            {
                ["site"] = siteKey, ["day"] = day, ["meal"] = meal, ["eating"] = !eating
            }), "", eating ? "primary" : ""));
            if (kitchen)
            {
                c.Add(U.Small("Edit menu", () => EditMenu(siteKey, day, m), "lucide:pencil"));
                if (m["names"] is JsonArray na)
                {
                    bool open = _open == meal;
                    c.Add(U.Small($"{(open ? "▾" : "▸")} Who's eating ({na.Count})", () => { _open = open ? "" : meal; Redraw(); }));
                    if (open)
                    {
                        if (na.Count == 0) c.Faint("Nobody yet.");
                        else foreach (var n in na) c.Text("• " + (n?.ToString() ?? ""), 13);
                    }
                }
            }
        })));
        if (!meals.Any(m => m.Txt("items") != "") && !kitchen)
            u.Panel("", "", p => p.Empty("No menu posted yet", "The kitchen posts it here. You can still say you'll eat.", "lucide:utensils"));
    }

    void EditMenu(string siteKey, string day, JsonNode m)
    {
        var meal = m.Txt("meal");
        Form.Open($"{Label(meal)} menu", new[]
        {
            F.Area("items", "Dishes, one per line", m.Txt("items"), "Rice\nChicken curry\nSalad"),
            F.Text("serving", "Serving time", m.Txt("serving"), "12:30-14:00"),
        }, "Save", v => Send("/api/canteen/menu", new JsonObject
        {
            ["site"] = siteKey, ["day"] = day, ["meal"] = meal, ["items"] = v.Txt("items"), ["serving"] = v.Txt("serving")
        }, "Menu saved.", "PUT"));
    }
}
