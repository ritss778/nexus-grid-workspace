namespace Nexus.Shell.Data;

/// <summary>The organisation's divisions, from the server's settings (/api/me).</summary>
public static class Site
{
    static readonly string[] Colors = { "#64d2ff", "#ff6ad5", "#30d158", "#ff9f0a", "#5e5ce6", "#ffd60a" };
    static List<(string key, string label)> Real => Api.Me.Rows("divisions").Select(d => (d.Txt("key"), d.Txt("name", d.Txt("key")))).ToList();
    /// <summary>"" (the whole group) first, then every division.</summary>
    public static (string key, string label)[] Divisions => Real.Prepend((key: "", label: "Whole group")).ToArray();
    public static Dictionary<string, string> Names { get { var d = new Dictionary<string, string> { [""] = "Head office" }; foreach (var (k, l) in Real) d[k] = l; return d; } }
    public static string Color(string key) => Real.FindIndex(d => d.key == key) is >= 0 and var i ? Colors[i % Colors.Length] : "#bf5af2";
}
