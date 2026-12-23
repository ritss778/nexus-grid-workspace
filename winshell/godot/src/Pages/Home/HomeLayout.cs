// Which Home cards are shown, where and in what order (web: next/homeLayout.ts). The saved layout is the same record the web uses
// (prefs.home_layout, or the company default), so arranging Home on the PC also arranges it in the browser and the other way round.
namespace Nexus.Shell.Pages;

public sealed class HomeLayout
{
    public List<string> Top = new(), Left = new(), Right = new(), Hidden = new(), Compact = new();
    public List<string> Region(string r) => r == "top" ? Top : r == "left" ? Left : Right;
    public string Where(string id) => Top.Contains(id) ? "top" : Left.Contains(id) ? "left" : Right.Contains(id) ? "right" : "";
    public HomeLayout Copy() => new() { Top = Top.ToList(), Left = Left.ToList(), Right = Right.ToList(), Hidden = Hidden.ToList(), Compact = Compact.ToList() };
    public JsonObject Json() { static JsonArray A(List<string> l) => new(l.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()); return new JsonObject { ["top"] = A(Top), ["left"] = A(Left), ["right"] = A(Right), ["hidden"] = A(Hidden), ["compact"] = A(Compact) }; }
    public bool Same(HomeLayout o) => Top.SequenceEqual(o.Top) && Left.SequenceEqual(o.Left) && Right.SequenceEqual(o.Right) && Hidden.ToHashSet().SetEquals(o.Hidden) && Compact.ToHashSet().SetEquals(o.Compact);

    public static readonly (string key, string label, bool staff, string[] top, string[] left, string[] right)[] Presets =
    {
        ("standard", "Standard", false, Array.Empty<string>(), Array.Empty<string>(), Array.Empty<string>()),
        ("my-day", "My day", false, Array.Empty<string>(), new[] { "your-day", "my-tasks", "wf", "trips" }, new[] { "attendance", "my-hr", "focus-notes", "quick-links" }),
        ("manager", "Manager", false, new[] { "wf" }, new[] { "your-day", "requests", "my-tasks" }, new[] { "expiry", "pulse", "my-hr", "quick-links" }),
        ("operations", "Operations", true, new[] { "alerts" }, new[] { "desk", "requests", "my-tasks" }, new[] { "consoles", "stores", "expiry", "quick-links" }),
    };
    public static HomeLayout Builtin(IReadOnlyList<(string id, string col)> slots) => new() { Left = slots.Where(s => s.col == "left").Select(s => s.id).ToList(), Right = slots.Where(s => s.col == "right").Select(s => s.id).ToList() };
    public static HomeLayout Preset(string key, IReadOnlyList<(string id, string col)> slots)
    {
        var p = Presets.First(x => x.key == key); if (key == "standard") return Builtin(slots); var known = slots.Select(s => s.id).ToHashSet(); var seen = new HashSet<string>();
        List<string> Take(string[] a) => a.Where(x => known.Contains(x) && seen.Add(x)).ToList(); var l = new HomeLayout { Top = Take(p.top), Left = Take(p.left), Right = Take(p.right) }; l.Hidden = slots.Select(s => s.id).Where(x => !seen.Contains(x)).ToList(); return l;
    }
    /// <summary>A saved layout made complete: unknown cards dropped, none twice, new cards placed after their built-in neighbour.</summary>
    public static HomeLayout From(JsonNode? saved, IReadOnlyList<(string id, string col)> slots)
    {
        if (saved is not JsonObject) return Builtin(slots); var known = slots.Select(s => s.id).ToHashSet(); var seen = new HashSet<string>();
        List<string> Take(string key) { var r = new List<string>(); foreach (var x in saved.List(key)) if (x is JsonValue v && v.TryGetValue<string>(out var s) && known.Contains(s) && seen.Add(s)) r.Add(s); return r; }
        var l = new HomeLayout { Hidden = Take("hidden") }; l.Top = Take("top"); l.Left = Take("left"); l.Right = Take("right"); seen = new(); l.Compact = Take("compact"); var all = l.Hidden.Concat(l.Top).Concat(l.Left).Concat(l.Right).ToHashSet();
        for (int i = 0; i < slots.Count; i++)
        {
            var (id, c) = slots[i]; if (!all.Add(id)) continue; var col = l.Region(c); string? prev = null; for (int k = i - 1; k >= 0 && prev == null; k--) if (slots[k].col == c && col.Contains(slots[k].id)) prev = slots[k].id;
            if (prev == null) col.Insert(0, id); else col.Insert(col.IndexOf(prev) + 1, id);
        }
        return l;
    }
    public HomeLayout Move(string id, string to, string? before) { var n = Copy(); n.Top.Remove(id); n.Left.Remove(id); n.Right.Remove(id); var l = n.Region(to); int at = before == null ? -1 : l.IndexOf(before); if (at < 0) l.Add(id); else l.Insert(at, id); return n; }
    public HomeLayout Wide(string id, string home) => Top.Contains(id) ? Move(id, home, Region(home).FirstOrDefault()) : Move(id, "top", null);
    public HomeLayout Hide(string id) { var n = Copy(); n.Top.Remove(id); n.Left.Remove(id); n.Right.Remove(id); if (!n.Hidden.Contains(id)) n.Hidden.Add(id); return n; }
    public HomeLayout Show(string id, string home) { var n = Copy(); n.Hidden.Remove(id); if (n.Where(id) == "") n.Region(home).Add(id); return n; }
    public HomeLayout Small(string id) { var n = Copy(); if (!n.Compact.Remove(id)) n.Compact.Add(id); return n; }
}
