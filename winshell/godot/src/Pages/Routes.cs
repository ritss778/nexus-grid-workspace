// Which dashboard paths have a native page: every page class carries [Route("/path")] with the same access rule as the web's
// router (main.tsx Guard). The server checks every request again, so this only decides what is shown.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

/// <summary>A dashboard path. "/people/*" matches one more part. Area/Staff/Hr are alternatives, like the web's Guard; Su = superadmin only.</summary>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = true)]
public sealed class RouteAttribute : Attribute { public readonly string Path; public string Area = ""; public bool Staff, Hr, Su; public RouteAttribute(string path) => Path = path; }

public static class Routes
{
    static Dictionary<string, (Type type, RouteAttribute rule)>? _map;
    static Dictionary<string, (Type type, RouteAttribute rule)> Map => _map ??= typeof(Routes).Assembly.GetTypes().Where(t => typeof(Page).IsAssignableFrom(t) && !t.IsAbstract).SelectMany(t => t.GetCustomAttributes<RouteAttribute>().Select(a => (a.Path, t, a))).ToDictionary(x => x.Path, x => (x.t, x.a));
    public static Func<Page>? Find(string path)
    {
        var k = path.Split('?')[0].TrimEnd('/'); if (k == "") k = "/";
        if (!Map.TryGetValue(k, out var m)) { var i = k.LastIndexOf('/'); if (i <= 0 || !Map.TryGetValue(k[..i] + "/*", out m)) return null; }
        return () => Allowed(m.rule) ? (Page)Activator.CreateInstance(m.type)! : new NoAccessPage();
    }
    /// <summary>Names of the shell's own pages (settings of this computer).</summary>
    public static string PcTitle(string path) => path.Split('?')[0] switch { "/pc/settings" => "Settings", "/pc/displays" => "Displays", "/pc/sound" => "Sound", "/pc/network" => "Network", "/pc/bluetooth" => "Bluetooth", "/pc/printers" => "Printers", "/pc/files" => "Files", "/pc/dock" => "Dock", "/pc/snipping" => "Snipping tool", "/pc/shortcuts" => "Keyboard shortcuts", "/pc/updates" => "Drivers & updates", _ => "Settings" };
    public static bool Allowed(RouteAttribute r)
    {
        if (r.Area == "" && !r.Staff && !r.Hr && !r.Su) return true; var u = Api.User; if (u.IsOn("superadmin")) return true; if (r.Su) return false;
        bool staff = u.Txt("role") is "admin" or "siteadmin" or "viewer" or "it" || Api.Can("feature:estate") || (Api.Me?["consoles"] as System.Text.Json.Nodes.JsonObject)?.Count > 0;
        return r.Area != "" && r.Area.Split(',').Any(a => Api.Can(a)) || r.Staff && staff || r.Hr && u.IsOn("hr");
    }
    public static IEnumerable<string> All => Map.Keys;
}

public partial class NoAccessPage : Page
{
    public override void Build() => new U(this, null).Locked("This page is not part of your access", "Access follows your Active Directory groups. If you need it, ask IT to add you to the right group — nothing is wrong with your sign-in.", U.Btn("Back to Home", () => Go?.Invoke("/")));
}
