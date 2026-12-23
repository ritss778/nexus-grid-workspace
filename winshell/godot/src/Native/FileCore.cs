// The shared file engine (/opt/nexus-grid/filecore, Rust): archives of every common kind, bulk rename, folder comparison, disk usage and
// duplicates. The dashboard and the Android apps use the same library. The caller's paths are checked against Places here, because
// the library itself knows nothing about people. It is loaded only from the shell's own folder, never through Windows' search path.
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;

namespace Nexus.Shell.Native;

public sealed class FileCoreError(string text, string password, bool stopped) : IOException(text) { public string Password => password; public bool Stopped => stopped; }

public static class FileCore
{
    static unsafe delegate* unmanaged[Cdecl]<byte*, byte*> _call; static unsafe delegate* unmanaged[Cdecl]<byte*, void> _free; static unsafe delegate* unmanaged[Cdecl]<ulong, void> _cancel; static unsafe delegate* unmanaged[Cdecl]<ulong, byte*> _progress;
    static readonly Lazy<bool> Loaded = new(Load); static long _job;
    public static bool Ready => Loaded.Value;
    static unsafe bool Load()
    {
        var name = Env.Windows ? "nexus_files.dll" : "libnexus_files.so"; var dirs = new[] { System.IO.Path.GetDirectoryName(Environment.ProcessPath ?? "") ?? "", AppContext.BaseDirectory, Env.Preview ? "/work/filecore/target/release" : "" };
        foreach (var d in dirs) { if (d == "" || !System.IO.Path.IsPathRooted(d)) continue; var p = System.IO.Path.Combine(d, name); if (!File.Exists(p) || !NativeLibrary.TryLoad(p, out var h)) continue; _call = (delegate* unmanaged[Cdecl]<byte*, byte*>)NativeLibrary.GetExport(h, "gf_call"); _free = (delegate* unmanaged[Cdecl]<byte*, void>)NativeLibrary.GetExport(h, "gf_free"); _cancel = (delegate* unmanaged[Cdecl]<ulong, void>)NativeLibrary.GetExport(h, "gf_cancel"); _progress = (delegate* unmanaged[Cdecl]<ulong, byte*>)NativeLibrary.GetExport(h, "gf_progress"); return true; }
        Data.Log.W("file engine missing"); return false;
    }
    static unsafe string Take(byte* p) { if (p == null) return "null"; try { return Marshal.PtrToStringUTF8((IntPtr)p) ?? "null"; } finally { _free(p); } }
    /// <summary>One call. Throws FileCoreError with a sentence people can read; Password is "required" or "wrong" when that is the reason.</summary>
    public static unsafe JsonNode Call(JsonObject c)
    {
        if (!Ready) throw new FileCoreError("The file engine is missing on this PC. Ask IT to repair NEXUS Shell.", "", false); var b = Encoding.UTF8.GetBytes(c.ToJsonString() + "\0"); string s; fixed (byte* p = b) s = Take(_call(p));
        var r = JsonNode.Parse(s); return r.IsOn("ok") ? r!["data"]!.DeepClone() : throw new FileCoreError(r.Txt("error", "This did not work."), r.Txt("password"), r.IsOn("stopped"));
    }
    static unsafe (long done, long total, string now) Progress(ulong id) { var n = JsonNode.Parse(Take(_progress(id))); return n == null ? (0, 0, "") : ((long)n.Dbl("done"), (long)n.Dbl("total"), n.Txt("now")); }
    /// <summary>A long call in the background; its progress shows in <paramref name="job"/>, whose Stop ends it.</summary>
    public static Task<JsonNode> Run(JsonObject c, FileJob job) => FileOps.Run(job, () =>
    {
        ulong id = (ulong)Interlocked.Increment(ref _job); c["job"] = id; if (!Ready) return Call(c); using var reg = job.Stop.Token.Register(() => Cancel(id));
        using var tick = new System.Threading.Timer(_ => { try { var (d, t, n) = Progress(id); if (n != "" || d > 0) { job.Done = d; job.Total = t; job.File = n; } } catch { } }, null, 150, 150);
        try { return Call(c); } catch (FileCoreError e) when (e.Stopped) { throw new OperationCanceledException(); }
    });
    static unsafe void Cancel(ulong id) => _cancel(id);

    static JsonArray Arr(IEnumerable<string> s) => new(s.Select(x => (JsonNode)x!).ToArray());
    static void Mine(params string[] p) { foreach (var x in p) if (!Places.Allowed(x)) throw new UnauthorizedAccessException("This folder is not one of your places."); }
    static JsonObject With(JsonObject o, string? pw) { if (!string.IsNullOrEmpty(pw)) o["password"] = pw; return o; }

    static readonly string[] Ends = { ".zip", ".7z", ".rar", ".iso", ".tar", ".tar.gz", ".tgz", ".tar.zst", ".tzst", ".tar.xz", ".txz", ".tar.bz2", ".tbz2", ".tbz", ".gz", ".xz", ".zst", ".bz2", ".cbz", ".cbr", ".cb7" };
    public static bool IsArchive(string name) => Ends.Any(e => name.EndsWith(e, StringComparison.OrdinalIgnoreCase));
    public static Task<JsonNode> ArcList(string arc, string? pw = null) => Task.Run(() => { Mine(arc); return Call(With(new() { ["op"] = "arc_list", ["path"] = arc, ["limit"] = 100000 }, pw)); });
    /// <summary>The most an archive may unpack to: 1 GB or 200 times its size, never over 50 GB.</summary>
    static long Limit(string arc) => Math.Min(50L << 30, Math.Max(1L << 30, new FileInfo(arc).Length * 200));
    public static Task<JsonNode> Extract(string arc, string to, IEnumerable<string>? only, bool flat, string? pw, FileJob job) { Mine(arc, to); return Run(With(new() { ["op"] = "arc_extract", ["path"] = arc, ["to"] = to, ["only"] = Arr(only ?? Array.Empty<string>()), ["flat"] = flat, ["max_bytes"] = Limit(arc) }, pw), job); }
    /// <summary>One file out of an archive into this person's temporary folder, to look at or open. Not a place: nothing else can go there.</summary>
    public static async Task<string> Peek(string arc, string entry, string? pw)
    {
        Mine(arc); var dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "NEXUS-GRID-open", Guid.NewGuid().ToString("N")[..8]); Directory.CreateDirectory(dir);
        await Task.Run(() => Call(With(new() { ["op"] = "arc_extract", ["path"] = arc, ["to"] = dir, ["only"] = Arr(new[] { entry }), ["flat"] = true, ["max_bytes"] = 2L << 30 }, pw)));
        var want = entry.Split('/')[^1]; return Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories).FirstOrDefault(f => System.IO.Path.GetFileName(f) == want) ?? throw new IOException("The file could not be taken out of the archive.");
    }
    public static void ClearPeeks() { try { var d = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "NEXUS-GRID-open"); if (Directory.Exists(d)) Directory.Delete(d, true); } catch { } }
    public static Task<JsonNode> Create(IReadOnlyList<string> src, string to, string format, int? level, string? pw, long? volume, FileJob job)
    { Mine(src.Append(to).ToArray()); var o = With(new() { ["op"] = "arc_create", ["sources"] = Arr(src), ["to"] = to, ["format"] = format }, pw); if (level != null) o["level"] = level; if (volume > 0) o["volume"] = volume; return Run(o, job); }
    public static Task<JsonNode> Add(string arc, IReadOnlyList<string> src, string dir, string? pw, FileJob job) { Mine(src.Append(arc).ToArray()); return Run(With(new() { ["op"] = "arc_add", ["path"] = arc, ["sources"] = Arr(src), ["dir"] = dir }, pw), job); }
    public static Task<JsonNode> Remove(string arc, IEnumerable<string> names, string? pw, FileJob job) { Mine(arc); return Run(With(new() { ["op"] = "arc_delete", ["path"] = arc, ["names"] = Arr(names) }, pw), job); }
    public static Task<JsonNode> RenameIn(string arc, string from, string to, string? pw, FileJob job) { Mine(arc); return Run(With(new() { ["op"] = "arc_rename", ["path"] = arc, ["from"] = from, ["to"] = to }, pw), job); }
    public static Task<JsonNode> MkdirIn(string arc, string dir, string name, string? pw, FileJob job) { Mine(arc); return Run(With(new() { ["op"] = "arc_mkdir", ["path"] = arc, ["dir"] = dir, ["name"] = name }, pw), job); }
    public static JsonNode Names(IReadOnlyList<FItem> items, JsonObject how, bool withExt, IEnumerable<string> existing) => Call(new() { ["op"] = "rename", ["how"] = how, ["with_ext"] = withExt, ["existing"] = Arr(existing), ["items"] = new JsonArray(items.Select(i => (JsonNode)new JsonObject { ["name"] = i.Name, ["dir"] = i.Dir, ["modified"] = new DateTimeOffset(i.Mod).ToUnixTimeMilliseconds() }).ToArray()) });
    public static Task<JsonNode> Compare(string l, string r, bool contents, FileJob job) { Mine(l, r); return Run(new() { ["op"] = "compare", ["left"] = l, ["right"] = r, ["contents"] = contents, ["limit"] = 2000 }, job); }
    public static Task<JsonNode> Diff(string a, string b) => Task.Run(() => Call(new() { ["op"] = "diff_text", ["left"] = a, ["right"] = b }));
    public static Task<JsonNode> Usage(string dir, float w, float h, FileJob job) { Mine(dir); return Run(new() { ["op"] = "usage", ["path"] = dir, ["w"] = w, ["h"] = h, ["limit"] = 160 }, job); }
    public static Task<JsonNode> Duplicates(string dir, FileJob job) { Mine(dir); return Run(new() { ["op"] = "duplicates", ["path"] = dir, ["min"] = 4096 }, job); }
}
