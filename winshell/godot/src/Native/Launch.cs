// Opens things outside the shell: dashboard pages that are not drawn natively open in Brave (signed in by Windows sign-in),
// and dock apps start from the IT policy. Only https links to the dashboard are opened from here.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Nexus.Shell.Data;

namespace Nexus.Shell.Native;

public static class Launch
{
    /// <summary>The company browser (Brave), else Firefox; empty when neither is installed.</summary>
    static string Browser(out bool brave)
    {
        brave = false; var pf = new[] { "ProgramFiles", "ProgramFiles(x86)" }.Select(v => Environment.GetEnvironmentVariable(v) ?? "").Where(v => v != "").ToArray();
        foreach (var d in pf) { var p = Path.Combine(d, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"); if (File.Exists(p)) { brave = true; return p; } }
        foreach (var d in pf) { var p = Path.Combine(d, "Mozilla Firefox", "firefox.exe"); if (File.Exists(p)) return p; }
        return "";
    }
    static void Start(string url, bool app)
    {
        var exe = Browser(out var brave); var psi = exe != "" ? new ProcessStartInfo(exe) { UseShellExecute = false } : new ProcessStartInfo(url) { UseShellExecute = true };
        if (brave && app) psi.ArgumentList.Add("--app=" + url); else if (exe != "") { psi.ArgumentList.Add(brave ? "--new-window" : "-new-window"); psi.ArgumentList.Add(url); }
        Process.Start(psi);
    }

    /// <summary>A web app from the person's launcher (Zammad, Vaultwarden, ...): https only, in its own Brave window.</summary>
    public static void External(string url)
    {
        if (url.StartsWith("tel:")) { Shell.PhoneLayer.I?.Open(url[4..]); return; }
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme != "https") return;
        Log.I("open app " + u.Host); if (!Env.Windows) return;
        try { Start(u.AbsoluteUri, true); } catch (Exception e) { Log.W("open: " + e.Message); }
    }

    /// <summary>A page of the dashboard in the browser. Paths only (never a full URL from data), so nothing else can be opened this way.</summary>
    public static void Web(string path)
    {
        if (!path.StartsWith("/") || path.StartsWith("//")) return;
        var url = Api.Base + path;
        Log.I("open " + url);
        if (!Env.Windows) return;
        try { Start(url, false); }
        catch (Exception e) { Log.W("open: " + e.Message); }
    }
}
