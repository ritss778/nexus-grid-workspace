// The folders a person sees in the file manager and in file pickers. Three groups:
//   This PC           Desktop, Documents, Downloads ... wherever Windows keeps them for this person (redirected folders included);
//   My network folders the personal NAS folder (AD home folder, H:), the profile folders inside it, a roaming profile when the
//                     account has one, and the shared folders the dashboard says this person may open;
//   Drives            the data drives of this PC (D:, E: ...), USB sticks and mapped network drives.
// Nothing is mapped by hand: network folders open with the Windows sign-in, so the NAS decides what may be read or changed.
// The Windows drive (C:) is never listed and no path outside these folders can be opened.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading.Tasks;

namespace Nexus.Shell.Data;

public sealed record Place(string Name, string Icon, string Path, string Group, bool ReadOnly = false);

public static class Places
{
    public const string Pc = "This PC", Net = "My network folders", Drv = "Drives";
    static List<Place> _all = new(); static DateTime _at; static Task? _load;
    public static event Action? Changed;
    public static List<Place> All() { if (_all.Count == 0) _all = Local(); if (DateTime.UtcNow - _at > TimeSpan.FromMinutes(2)) _ = Refresh(); return _all; }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
    static string Known(string guid) { if (SHGetKnownFolderPath(new Guid(guid), 0x4000 /* do not check */, IntPtr.Zero, out var p) != 0) return ""; try { return Marshal.PtrToStringUni(p) ?? ""; } finally { Marshal.FreeCoTaskMem(p); } }
    static readonly (string name, string icon, string guid)[] Folders =
    {
        ("Desktop", "lucide:monitor", "B4BFCC3A-DB2C-424C-B029-7FE99A87C641"), ("Documents", "lucide:file-text", "FDD39AD0-238F-46AF-ADB4-6C85480369C7"), ("Downloads", "lucide:download", "374DE290-123F-4565-9164-39C4925E467B"),
        ("Pictures", "lucide:image", "33E28130-4E1E-4676-835A-98395C3BC3BB"), ("Videos", "lucide:video", "18989B1D-99B5-455B-841C-AB7C74E4DDFC"), ("Music", "lucide:music", "4BD8D571-6D19-48D3-BE97-422220080E43"),
    };
    static List<Place> Local()
    {
        var l = new List<Place>();
        if (Env.Windows) { foreach (var (n, i, g) in Folders) { var p = Known(g); if (p != "") l.Add(new(n, i, p, Pc)); } }
        else if (Env.Preview && Env.Args.TryGetValue("files", out var root) && Directory.Exists(root))
            foreach (var (n, i, _) in Folders) if (Directory.Exists(Path.Combine(root, n))) l.Add(new(n, i, Path.Combine(root, n), Pc));
        return l;
    }
    static async Task<bool> There(string p) { var t = Task.Run(() => { try { return Directory.Exists(p); } catch { return false; } }); return await Task.WhenAny(t, Task.Delay(4000)) == t && t.Result; }

    public static Task Refresh() => _load is { IsCompleted: false } ? _load : _load = Load();
    static async Task Load()
    {
        _at = DateTime.UtcNow; var want = Local(); var home = "";
        if (Env.Windows)
        {
            home = System.Environment.GetEnvironmentVariable("HOMESHARE") ?? "";
            var roam = RoamingProfile(); if (roam != "") want.Add(new("Roaming profile", "lucide:user-round", roam, Net));
            foreach (var d in DriveInfo.GetDrives()) try
            {
                if (IsOs(d.Name) || !(d.DriveType == DriveType.Network || d.DriveType is DriveType.Fixed or DriveType.Removable or DriveType.CDRom && d.IsReady)) continue; var label = d.IsReady ? d.VolumeLabel : ""; bool fixd = d.DriveType == DriveType.Fixed;
                want.Add(new($"{(label != "" ? label : fixd ? "Data" : d.DriveType == DriveType.Removable ? "USB drive" : d.DriveType == DriveType.CDRom ? "Disc" : "Network drive")} ({d.Name[..2]})", fixd ? "lucide:hard-drive" : d.DriveType == DriveType.Removable ? "lucide:usb" : d.DriveType == DriveType.CDRom ? "lucide:disc" : "lucide:server", d.Name, Drv, d.DriveType == DriveType.CDRom));
            }
            catch { }
        }
        // the dashboard's list for this person: own folder, department and division folders, all decided by AD groups
        var api = await Api.Get("/files/api/places");
        foreach (var p in api.List("places"))
        {
            var unc = p.Txt("unc"); if (!unc.StartsWith(@"\\") || p.Txt("key") == "nas") continue;
            if (p.Txt("key") is "me" or "home" or "mine" && home == "") home = unc;
            if (Env.Windows) want.Add(new(p.Txt("label"), unc == home ? "lucide:folder-heart" : "lucide:folder-open", unc, Net, !p.IsOn("writable")));
            else if (Env.Preview) want.Add(new(p.Txt("label"), "lucide:folder-open", "/work/testmedia/" + p.Txt("label"), Net, !p.IsOn("writable")));
        }
        if (home != "" && Env.Windows)
        {
            if (!want.Any(p => Same(p.Path, home))) want.Add(new("My folder", "lucide:folder-heart", home, Net));
            foreach (var (n, i, _) in Folders) want.Add(new($"{n} (network)", i, Path.Combine(home, n), Net));           // profile folders kept on the NAS
        }
        var ok = await Task.WhenAll(want.Select(async p => (p, ok: Env.Preview && p.Group == Net || await There(p.Path))));
        _all = ok.Where(x => x.ok).Select(x => x.p).DistinctBy(p => p.Path.TrimEnd('\\', '/').ToLowerInvariant()).ToList();
        Godot.Callable.From(() => Changed?.Invoke()).CallDeferred();
    }
    /// <summary>The drive Windows runs from (and its boot partition, when it has a letter).</summary>
    public static bool IsOs(string root) => string.Equals(Path.GetPathRoot(System.Environment.SystemDirectory), Path.GetPathRoot(root), StringComparison.OrdinalIgnoreCase) || Directory.Exists(Path.Combine(root, "Windows", "System32")) || Directory.Exists(Path.Combine(root, "EFI", "Microsoft"));
    /// <summary>True for the places themselves (Desktop, D:\, ...): they are never renamed or deleted.</summary>
    public static bool IsRoot(string path) => _all.Any(p => Same(Path.GetFullPath(p.Path), Path.GetFullPath(path)));
    static bool Same(string a, string b) => string.Equals(a.TrimEnd('\\'), b.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
    /// <summary>The account's roaming profile folder, when AD gives it one (Windows adds .V6 to the name).</summary>
    static string RoamingProfile()
    {
        try
        {
            var sid = System.Security.Principal.WindowsIdentity.GetCurrent().User?.Value; if (sid == null) return "";
            using var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\" + sid);
            var c = k?.GetValue("CentralProfile") as string ?? ""; return c == "" ? "" : c.EndsWith(".V6", StringComparison.OrdinalIgnoreCase) ? c : c + ".V6";
        }
        catch { return ""; }
    }

    /// <summary>The place a path belongs to, or null when it is outside all of them (".." and links are resolved first).</summary>
    public static Place? Of(string path)
    {
        try
        {
            var f = Path.GetFullPath(path);
            for (var d = new DirectoryInfo(f); d != null; d = d.Parent) if (d.Exists && d.LinkTarget is string t && Root(Path.GetFullPath(t, d.Parent?.FullName ?? f)) == null) return null;
            return Root(f);
        }
        catch { return null; }
    }
    static Place? Root(string f) => _all.Where(p => { var r = Path.GetFullPath(p.Path).TrimEnd(Path.DirectorySeparatorChar); return f.TrimEnd(Path.DirectorySeparatorChar).Equals(r, StringComparison.OrdinalIgnoreCase) || f.StartsWith(r + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase); }).OrderByDescending(p => p.Path.Length).FirstOrDefault();
    public static bool Allowed(string path) => Of(path) != null;
}
