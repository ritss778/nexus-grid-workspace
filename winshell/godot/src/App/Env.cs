// Start-up settings. On Windows the shell takes no options that change security (sign-in, certificates, server):
// the preview options below only work on Linux, where the shell is built and checked.
using System;
using System.Collections.Generic;
using Godot;

namespace Nexus.Shell;

public static class Env
{
    public const string Version = "1.4.7";
    /// <summary>Where the dashboard is. Group Policy (NexusShell.admx) comes first, then what the installer wrote (MSI properties DASHBOARDURL,
    /// SSOURL, LANSERVER, LANPIN). LanServer and LanPin are optional: with both set, the shell goes straight to that address in the office and
    /// accepts only the server whose public key has this SHA-256.</summary>
    public static readonly string Dashboard = Setting("DashboardUrl", "https://home.example.com"), Sso = Setting("SsoUrl", App("sso", Dashboard)), LanServer = Setting("LanServer", ""), LanPin = Setting("LanPin", "");
    static string Setting(string name, string otherwise)
    {
        if (OperatingSystem.IsWindows())
            foreach (var key in new[] { @"SOFTWARE\Policies\NexusGrid\Shell", @"SOFTWARE\NexusGrid\Shell" })
                try { using var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(key); if (k?.GetValue(name) is string { Length: > 0 } v) return v.Trim().TrimEnd('/'); } catch (Exception e) when (e is System.Security.SecurityException or UnauthorizedAccessException or System.IO.IOException) { }
        return otherwise;
    }
    /// <summary>Another app of the organisation, published next to the dashboard: home.company.com → status.company.com.</summary>
    public static string App(string name, string? home = null) => "https://" + AppHost(name, home);
    public static string AppHost(string name, string? home = null) => Uri.TryCreate(home ?? Data.Api.Base, UriKind.Absolute, out var u) && u.HostNameType == UriHostNameType.Dns && u.Host.IndexOf('.') is > 0 and var i ? name + u.Host[i..] : name + ".example.com";
    public static readonly bool Windows = OperatingSystem.IsWindows();
    public static readonly Dictionary<string, string> Args = new();
    public static readonly string Exe = System.Environment.ProcessPath ?? "";
    public static bool Preview => !Windows && Args.ContainsKey("preview");
    public static bool AsEmployee => Preview && Args.ContainsKey("employee");        // looks only: what the server allows does not change
    public static string Page => Args.GetValueOrDefault("page", "/");
    public static string Mode => Args.GetValueOrDefault("mode", "");
    public static string Shot => Preview ? Args.GetValueOrDefault("shot", "") : "";
    public static double ShotDelay => double.TryParse(Args.GetValueOrDefault("shot-delay", "12"), out var d) ? d : 12;
    public static string Js => Args.GetValueOrDefault("click", "");

    public static void Parse()
    {
        foreach (var a in OS.GetCmdlineUserArgs())
        {
            var t = a.TrimStart('-');
            var i = t.IndexOf('=');
            if (i < 0) Args[t] = "1"; else Args[t[..i]] = t[(i + 1)..];
        }
    }

    public static (string? baseUrl, string? resolve, bool insecure, string? sid) Server()
    {
        if (!Preview) return (null, null, false, null);
        string? sid = null;
        if (Args.TryGetValue("sid-file", out var f) && System.IO.File.Exists(f)) sid = System.IO.File.ReadAllText(f).Trim();
        return (Args.GetValueOrDefault("base"), Args.GetValueOrDefault("resolve"), Args.ContainsKey("insecure"), sid);
    }
}
