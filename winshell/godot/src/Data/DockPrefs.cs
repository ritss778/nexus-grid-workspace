// How this person set up the dock on this PC: side of the screen, size, zoom, hiding, order, and what was added or taken off.
// It only arranges what IT allows: an app the policy does not list cannot be added here, and taking one off just hides its icon.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Common;
using Nexus.Shell.Native;

namespace Nexus.Shell.Data;

public static class DockPrefs
{
    public const int MinIcon = 36, MaxIcon = 64, DefIcon = 50, DefZoom = 56, MaxZoom = 80;
    static string Site => Env.Dashboard;
    static int Num(string k, int d, int lo, int hi) => Math.Clamp(int.TryParse(Local.Get(k), out var v) ? v : d, lo, hi);
    static string One(string k, params string[] of) { var v = Local.Get(k, of[0]); return of.Contains(v) ? v : of[0]; }

    public static string Edge { get => One("dock-edge", "bottom", "left", "right"); set => Local.Set("dock-edge", value); }
    /// <summary>always = in view; auto = slides away until the pointer touches its edge; off = not shown at all.</summary>
    public static string Show { get => One("dock-show", "always", "auto", "off"); set => Local.Set("dock-show", value); }
    public static int Icon { get => Num("dock-icon", DefIcon, MinIcon, MaxIcon); set => Local.Set("dock-icon", value.ToString()); }
    /// <summary>How much an icon grows under the pointer, in percent. 0 = not at all.</summary>
    public static int Zoom { get => Num("dock-zoom", DefZoom, 0, MaxZoom); set => Local.Set("dock-zoom", value.ToString()); }

    static List<string> List(string k) => Local.Get(k).Split('\n', StringSplitOptions.RemoveEmptyEntries).ToList();
    public static List<string> Order { get => List("dock-order"); set => Local.Set("dock-order", string.Join('\n', value)); }
    public static List<string> Hidden { get => List("dock-hidden"); set => Local.Set("dock-hidden", string.Join('\n', value.Distinct())); }

    static JsonArray Raw() { try { return JsonNode.Parse(Local.Get("dock-pins", "[]")) as JsonArray ?? new(); } catch { return new(); } }
    static bool Unlisted => Agent.Exempt || Agent.Policy.Obj("dock").Bool("allow_unlisted");
    /// <summary>What the person added: pages of the dashboard, and programs only while the policy allows programs it does not list.</summary>
    public static List<JsonObject> Pins => Raw().OfType<JsonObject>().Where(p => p.Str("id") != "" && (p.Str("kind") == "url" ? p.Str("target").StartsWith(Site + "/", StringComparison.Ordinal) : p.Str("kind") == "exe" && Unlisted)).ToList();
    public static bool CanPin(string exe) => exe != "" && Unlisted;
    public static void PinPage(string path, string name, string icon) => Pin(new JsonObject { ["id"] = "page:" + path, ["name"] = name, ["kind"] = "url", ["target"] = Site + path, ["icon"] = icon == "" ? "globe" : icon });
    public static void PinProgram(string exe, string name) { if (CanPin(exe)) Pin(new JsonObject { ["id"] = "exe:" + exe.ToLowerInvariant(), ["name"] = name, ["kind"] = "exe", ["target"] = exe, ["icon"] = "" }); }
    static void Pin(JsonObject o) { var l = Raw(); if (l.OfType<JsonObject>().Any(x => x.Str("id") == o.Str("id"))) return; l.Add(o); Local.Set("dock-pins", l.ToJsonString()); }
    public static bool IsPin(string id) => Raw().OfType<JsonObject>().Any(p => p.Str("id") == id);

    /// <summary>Takes an icon off. Returns what puts it back.</summary>
    public static Action Remove(string id)
    {
        string pins = Local.Get("dock-pins", "[]"), hidden = Local.Get("dock-hidden");
        if (IsPin(id)) { var l = Raw(); foreach (var p in l.OfType<JsonObject>().Where(p => p.Str("id") == id).ToList()) l.Remove(p); Local.Set("dock-pins", l.ToJsonString()); } else Hidden = Hidden.Append(id).ToList();
        return () => { Local.Set("dock-pins", pins); Local.Set("dock-hidden", hidden); };
    }
    public static void Restore(string id) => Hidden = Hidden.Where(h => h != id).ToList();

    /// <summary>The dock's apps in this person's order; apps IT adds later come at the end.</summary>
    public static List<JsonObject> Apps()
    {
        var hid = Hidden.ToHashSet(); var at = Order.Select((id, i) => (id, i)).GroupBy(x => x.id).ToDictionary(g => g.Key, g => g.First().i);
        return Agent.DockApps.Concat(Pins).Where(a => !hid.Contains(a.Str("id"))).GroupBy(a => a.Str("id")).Select(g => g.First()).Select((a, i) => (a, i)).OrderBy(x => at.GetValueOrDefault(x.a.Str("id"), 10000 + x.i)).Select(x => x.a).ToList();
    }
    public static void Reset() { foreach (var k in new[] { "dock-edge", "dock-show", "dock-icon", "dock-zoom", "dock-order", "dock-hidden" }) Local.Set(k, ""); Local.Set("dock-pins", "[]"); }
}
