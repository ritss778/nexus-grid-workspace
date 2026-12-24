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

    public static bool Hidden(JsonNode? a) => Part("snooze").Dbl(a.Txt("key")) > Now || Part("dismiss").ContainsKey(a.Txt("key")) || a.Txt("rule") is { Length: > 0 } r && Part("muteRule").ContainsKey(r) || Part("muteCat").IsOn(a.Txt("cat")) || a.Txt("sev") is { Length: > 0 } sv && !Sev(sv);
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
    public static bool Quiet => Dnd < 0 || Dnd > Now || InHours;
    /// <summary>Quiet hours: the same time every day.</summary>
    public static bool HoursOn { get => S.IsOn("quietOn"); set { S["quietOn"] = value; Save(); } }
    public static string From { get => S.Txt("quietFrom", "22:00"); set { S["quietFrom"] = value; Save(); } }
    public static string To { get => S.Txt("quietTo", "07:00"); set { S["quietTo"] = value; Save(); } }
    static int Mins(string t) { var p = t.Split(':'); return (int.TryParse(p[0], out var h) ? h : 0) * 60 + (p.Length > 1 && int.TryParse(p[1], out var m) ? m : 0); }
    static bool InHours { get { if (!HoursOn) return false; int n = DateTime.Now.Hour * 60 + DateTime.Now.Minute, a = Mins(From), b = Mins(To); return a <= b ? n >= a && n < b : n >= a || n < b; } }
    /// <summary>Critical alerts still show in quiet mode (on unless it was turned off).</summary>
    public static bool Critical { get => !S.ContainsKey("critThrough") || S.IsOn("critThrough"); set { S["critThrough"] = value; Save(); } }
    public static bool Sev(string sev) => !Part("sevOff").IsOn(sev);
    public static void SetSev(string sev, bool show) { Part("sevOff")[sev] = !show; Save(); }
    /// <summary>"until 14:30", "until tomorrow 08:00", "quiet hours until 07:00"; empty when nothing is muted.</summary>
    public static string Summary { get { var d = Dnd; if (d < 0) return "until turned back on"; if (d > Now) { var t = DateTimeOffset.FromUnixTimeMilliseconds((long)d).LocalDateTime; return (t.Date == DateTime.Today ? "until " : "until tomorrow ") + t.ToString("HH:mm"); } return InHours ? "quiet hours until " + To : ""; } }
    /// <summary>For some hours; 0 = off, below 0 = until turned off.</summary>
    public static void Hours(double h) => Dnd = h == 0 ? 0 : h < 0 ? -1 : Now + h * 3600_000;
    public static double UntilMorning { get { var n = DateTime.Now; return Math.Max(0.1, (n.Date.AddDays(n.Hour >= 8 ? 1 : 0).AddHours(8) - n).TotalHours); } }
}
