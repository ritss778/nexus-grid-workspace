// Alerts this PC has silenced (web: lib/notifyState.ts, kept per device there too): snoozed or dismissed ones, muted rules and
// categories, do not disturb and quiet hours.
namespace Nexus.Shell.Data;

public static class Mute
{
    static JsonObject? _s; public static event Action? Changed;
    static JsonObject S { get { if (_s != null) return _s; try { _s = JsonNode.Parse(Local.Get("notify", "{}")) as JsonObject; } catch { } return _s ??= new JsonObject(); } }
    static JsonObject Part(string k) { if (S[k] is JsonObject o) return o; var n = new JsonObject(); S[k] = n; return n; }
    static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    static void Save() { Local.Set("notify", S.ToJsonString()); Changed?.Invoke(); }

    public static bool Hidden(JsonNode? a) => Part("snooze").Dbl(a.Txt("key")) > Now || Part("dismiss").ContainsKey(a.Txt("key")) || a.Txt("rule") is { Length: > 0 } r && Part("muteRule").ContainsKey(r) || Part("muteCat").IsOn(a.Txt("cat"));
    public static List<JsonNode> Visible(JsonNode? alerts) => alerts.Rows("items").Where(a => !Hidden(a)).ToList();
    public static void Snooze(string key, double minutes) { Part("snooze")[key] = Now + minutes * 60000; Save(); }
    public static void Dismiss(string key) { Part("dismiss")[key] = Now; Save(); }
    public static void Rule(string rule, string title) { var p = Part("muteRule"); if (!p.Remove(rule)) p[rule] = title; Save(); }
    public static void Cat(string cat) { var p = Part("muteCat"); p[cat] = !p.IsOn(cat); Save(); }
    public static bool CatMuted(string cat) => Part("muteCat").IsOn(cat);
    public static List<(string rule, string title)> Rules => Part("muteRule").Select(k => (k.Key, k.Value?.ToString() ?? "")).ToList();
    public static int Silenced => Part("dismiss").Count + Part("snooze").Count(k => k.Value is JsonValue v && v.TryGetValue<double>(out var t) && t > Now);
    public static void Reset() { S.Remove("snooze"); S.Remove("dismiss"); S.Remove("muteRule"); S.Remove("muteCat"); Save(); }
    /// <summary>Do not disturb: 0 = off, -1 = until turned off, else the end in ms.</summary>
    public static double Dnd { get => S.Dbl("dnd"); set { S["dnd"] = value; Save(); } }
    public static bool Quiet => Dnd < 0 || Dnd > Now;
}
