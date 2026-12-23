// Everything the file manager does to files: listing, copy and move with progress, the recycle bin of every drive,
// the Windows clipboard (so Ctrl+C here pastes into Outlook or Excel and the other way round), folder sizes and checksums.
// Every path is checked against Places first: nothing outside this person's folders and data drives can be read or changed.
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace Nexus.Shell.Native;

public sealed record FItem(string Path, string Name, bool Dir, long Size, DateTime Mod, bool Hidden, string From = "")
{
    public string Ext => Dir ? "" : System.IO.Path.GetExtension(Name).TrimStart('.').ToLowerInvariant();
    public string Kind => FileOps.KindOf(Name, Dir);
}

/// <summary>A copy, move, zip or unzip that is running. The page shows it and can stop it.</summary>
public sealed class FileJob
{
    public string Title = "", File = ""; public long Done, Total; public int Files, Count; public string Error = ""; public bool Finished; public readonly CancellationTokenSource Stop = new();
    public double Part => Total > 0 ? Math.Clamp((double)Done / Total, 0, 1) : Finished ? 1 : 0;
}

public static class FileOps
{
    public static readonly List<FileJob> Jobs = new();
    static readonly Dictionary<string, string> Kinds = new[] { ("image", "png jpg jpeg jpe jfif gif bmp webp tif tiff ico heic heif avif jxl svg psd dds tga raw cr2 nef arw"), ("video", "mp4 mkv avi mov wmv webm m4v mpg mpeg flv 3gp ts ogv"), ("audio", "mp3 wav flac m4a ogg opus aac wma mid"), ("pdf", "pdf xps"), ("word", "doc docx docm dot dotx odt rtf"), ("sheet", "xls xlsx xlsm xlsb csv ods tsv"), ("slides", "ppt pptx pptm pps ppsx odp"), ("text", "txt md log ini cfg conf json xml yml yaml csv sql html htm css js ts py cs cpp c h java php sh bat cmd ps1 rdp eml"), ("archive", "zip rar 7z tar gz bz2 xz iso cab"), ("cad", "dwg dxf step stp igs stl"), ("app", "exe msi msix appx"), ("font", "ttf otf woff woff2") }
        .SelectMany(k => k.Item2.Split(' ').Select(e => (e, k.Item1))).GroupBy(x => x.e).ToDictionary(g => g.Key, g => g.First().Item2);
    public static string KindOf(string name, bool dir) => dir ? "folder" : Kinds.GetValueOrDefault(System.IO.Path.GetExtension(name).TrimStart('.').ToLowerInvariant(), "file");
    public static string KindName(FItem f) => f.Dir ? "Folder" : f.Kind switch { "image" => "Picture", "video" => "Video", "audio" => "Audio", "pdf" => "PDF document", "word" => "Word document", "sheet" => "Spreadsheet", "slides" => "Presentation", "text" => "Text file", "archive" => "Archive", "cad" => "Drawing", "app" => "Program", "font" => "Font", _ => f.Ext == "" ? "File" : f.Ext.ToUpperInvariant() + " file" };
    public static string Size(long b) => b < 0 ? "" : b < 1024 ? $"{b} B" : b < 1048576 ? $"{b / 1024d:0.#} KB" : b < 1073741824 ? $"{b / 1048576d:0.#} MB" : b < 1099511627776 ? $"{b / 1073741824d:0.##} GB" : $"{b / 1099511627776d:0.##} TB";

    static void Mine(string path) { if (!Places.Allowed(path)) throw new UnauthorizedAccessException("This folder is not one of your places."); }
    static bool Junk(string n) => n.Equals("desktop.ini", StringComparison.OrdinalIgnoreCase) || n.Equals("thumbs.db", StringComparison.OrdinalIgnoreCase) || n is "$RECYCLE.BIN" or "$Recycle.Bin" or "System Volume Information" or ".nexus-trash";

    public static Task<List<FItem>> List(string dir, bool hidden) => Task.Run(() =>
    {
        Mine(dir); var l = new List<FItem>();
        foreach (var i in new DirectoryInfo(dir).EnumerateFileSystemInfos("*", new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = 0 }))
        {
            if (Junk(i.Name)) continue; bool h = (i.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0; if (h && !hidden) continue;
            try { l.Add(new(i.FullName, i.Name, i is DirectoryInfo, i is FileInfo f ? f.Length : -1, i.LastWriteTime, h)); } catch { }
        }
        return l;
    });
    /// <summary>Files whose name contains every word, below a folder. Results arrive while the search runs.</summary>
    public static Task Search(string dir, string text, Action<FItem> found, CancellationToken ct, int max = 2000) => Task.Run(() =>
    {
        Mine(dir); var words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries); int n = 0;
        foreach (var i in new DirectoryInfo(dir).EnumerateFileSystemInfos("*", new EnumerationOptions { IgnoreInaccessible = true, RecurseSubdirectories = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint }))
        {
            if (ct.IsCancellationRequested || n >= max) return; if (Junk(i.Name) || !words.All(w => i.Name.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;
            try { found(new(i.FullName, i.Name, i is DirectoryInfo, i is FileInfo f ? f.Length : -1, i.LastWriteTime, false, System.IO.Path.GetDirectoryName(i.FullName) ?? "")); n++; } catch { }
        }
    }, ct);
    public static Task<(long size, int files, int dirs)> Measure(string dir, CancellationToken ct) => Task.Run(() =>
    {
        Mine(dir); long s = 0; int f = 0, d = 0;
        foreach (var i in new DirectoryInfo(dir).EnumerateFileSystemInfos("*", new EnumerationOptions { IgnoreInaccessible = true, RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint })) { if (ct.IsCancellationRequested) break; if (i is FileInfo fi) { try { s += fi.Length; } catch { } f++; } else d++; }
        return (s, f, d);
    });
    public static Task<string> Sha256(string path, CancellationToken ct) => Task.Run(async () => { Mine(path); await using var s = File.OpenRead(path); return Convert.ToHexString(await SHA256.HashDataAsync(s, ct)).ToLowerInvariant(); }, ct);

    static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase) { "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9" };
    /// <summary>Why Windows would refuse this name, or "".</summary>
    public static string BadName(string n) => string.IsNullOrWhiteSpace(n) ? "Type a name." : n.IndexOfAny(new[] { '\\', '/', ':', '*', '?', '"', '<', '>', '|' }) >= 0 || n.Any(c => c < 32) ? "A name can't contain \\ / : * ? \" < > |" : n.EndsWith('.') || n.EndsWith(' ') ? "A name can't end with a dot or a space." : Reserved.Contains(n.Split('.')[0]) ? "Windows keeps this name for itself." : n.Length > 240 ? "That name is too long." : "";
    public static string Free(string path)
    {
        if (!File.Exists(path) && !Directory.Exists(path)) return path; var d = System.IO.Path.GetDirectoryName(path)!; bool dir = Directory.Exists(path); var b = dir ? System.IO.Path.GetFileName(path) : System.IO.Path.GetFileNameWithoutExtension(path); var x = dir ? "" : System.IO.Path.GetExtension(path);
        for (int i = 2; ; i++) { var p = System.IO.Path.Combine(d, $"{b} ({i}){x}"); if (!File.Exists(p) && !Directory.Exists(p)) return p; }
    }
    public static string NewFolder(string dir, string name) { Mine(dir); var e = BadName(name); if (e != "") throw new IOException(e); var p = Free(System.IO.Path.Combine(dir, name)); Directory.CreateDirectory(p); return p; }
    public static string NewFile(string dir, string name) { Mine(dir); var e = BadName(name); if (e != "") throw new IOException(e); var p = Free(System.IO.Path.Combine(dir, name)); using (File.Create(p)) { } return p; }
    public static string Rename(string path, string name)
    {
        Mine(path); var e = BadName(name); if (e != "") throw new IOException(e); var to = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(path)!, name); if (to == path) return path; bool same = string.Equals(to, path, StringComparison.OrdinalIgnoreCase);
        if (!same && (File.Exists(to) || Directory.Exists(to))) throw new IOException($"“{name}” already exists here."); if (Directory.Exists(path)) { if (same) { var t = path + ".tmp" + Random.Shared.Next(9999); Directory.Move(path, t); Directory.Move(t, to); } else Directory.Move(path, to); } else File.Move(path, to); return to;
    }

    /// <summary>What to do when a name is taken: replace, skip or keep both.</summary>
    public enum Clash { Keep, Replace, Skip }
    public static List<string> Clashes(IEnumerable<string> src, string to) => src.Where(s => System.IO.Path.GetDirectoryName(s) != to).Select(s => System.IO.Path.Combine(to, System.IO.Path.GetFileName(s))).Where(p => File.Exists(p) || Directory.Exists(p)).ToList();
    /// <summary>Copies or moves into a folder. Returns what was made (source, target), so it can be undone.</summary>
    public static Task<List<(string from, string to)>> Transfer(IReadOnlyList<string> src, string to, bool move, Clash clash, FileJob job) => Run(job, () =>
    {
        Mine(to); var made = new List<(string, string)>(); foreach (var s in src) Mine(s);
        foreach (var s in src) { if (Directory.Exists(s) && (to + System.IO.Path.DirectorySeparatorChar).StartsWith(s.TrimEnd(System.IO.Path.DirectorySeparatorChar) + System.IO.Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("A folder can't go into itself."); }
        bool sameVolume = move && src.All(s => string.Equals(System.IO.Path.GetPathRoot(s), System.IO.Path.GetPathRoot(to), StringComparison.OrdinalIgnoreCase));
        if (!sameVolume) foreach (var s in src) foreach (var f in Walk(s)) { job.Total += f.Length; job.Count++; }
        foreach (var s in src)
        {
            job.Stop.Token.ThrowIfCancellationRequested(); var t = System.IO.Path.Combine(to, System.IO.Path.GetFileName(s.TrimEnd(System.IO.Path.DirectorySeparatorChar))); job.File = System.IO.Path.GetFileName(t);
            if (string.Equals(s, t, StringComparison.OrdinalIgnoreCase)) { if (move) continue; t = Free(t); }
            else if (File.Exists(t) || Directory.Exists(t)) { if (clash == Clash.Skip) continue; if (clash == Clash.Keep) t = Free(t); else if (File.Exists(t) && File.Exists(s)) { if (move && sameVolume) { File.Move(s, t, true); made.Add((s, t)); continue; } } }
            if (Directory.Exists(s))
            {
                if (move && sameVolume && !Directory.Exists(t)) { Directory.Move(s, t); made.Add((s, t)); continue; }
                bool existed = Directory.Exists(t); CopyDir(s, t, clash, job); if (move) Directory.Delete(s, true); if (!existed) made.Add((s, t));
            }
            else { if (move && sameVolume) File.Move(s, t); else { CopyFile(s, t, job); if (move) File.Delete(s); } made.Add((s, t)); }
        }
        return made;
    });
    /// <summary>Puts moved files back where they were (undo). Anything that is there again by now is left alone.</summary>
    public static Task<int> MoveBack(IReadOnlyList<(string from, string to)> made, FileJob job) => Run(job, () =>
    {
        int n = 0;
        foreach (var (from, to) in Enumerable.Reverse(made))
        {
            Mine(from); Mine(to); if (File.Exists(from) || Directory.Exists(from) || !File.Exists(to) && !Directory.Exists(to)) continue; Directory.CreateDirectory(System.IO.Path.GetDirectoryName(from)!);
            if (string.Equals(System.IO.Path.GetPathRoot(from), System.IO.Path.GetPathRoot(to), StringComparison.OrdinalIgnoreCase)) { if (Directory.Exists(to)) Directory.Move(to, from); else File.Move(to, from); }
            else if (Directory.Exists(to)) { CopyDir(to, from, Clash.Keep, job); Directory.Delete(to, true); } else { CopyFile(to, from, job); File.Delete(to); }
            n++;
        }
        return n;
    });
    static IEnumerable<FileInfo> Walk(string p) => File.Exists(p) ? new[] { new FileInfo(p) } : new DirectoryInfo(p).EnumerateFiles("*", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint });
    static void CopyDir(string s, string t, Clash clash, FileJob job)
    {
        Directory.CreateDirectory(t);
        foreach (var i in new DirectoryInfo(s).EnumerateFileSystemInfos("*", new EnumerationOptions { AttributesToSkip = FileAttributes.ReparsePoint })) { var n = System.IO.Path.Combine(t, i.Name); if (i is DirectoryInfo) CopyDir(i.FullName, n, clash, job); else { if (File.Exists(n)) { if (clash == Clash.Skip) continue; if (clash == Clash.Keep) n = Free(n); } CopyFile(i.FullName, n, job); } }
    }
    static void CopyFile(string s, string t, FileJob job)
    {
        job.File = System.IO.Path.GetFileName(s); var part = t + ".part"; var buf = new byte[1 << 20];
        try
        {
            using (var a = new FileStream(s, FileMode.Open, System.IO.FileAccess.Read, FileShare.ReadWrite, 1 << 16, FileOptions.SequentialScan)) using (var b = new FileStream(part, FileMode.Create, System.IO.FileAccess.Write, FileShare.None, 1 << 16)) { int n; while ((n = a.Read(buf)) > 0) { job.Stop.Token.ThrowIfCancellationRequested(); b.Write(buf, 0, n); job.Done += n; } }
            File.SetLastWriteTimeUtc(part, File.GetLastWriteTimeUtc(s)); File.Move(part, t, true); job.Files++;
        }
        catch { try { File.Delete(part); } catch { } throw; }
    }
    public static async Task<T> Run<T>(FileJob job, Func<T> work) { Jobs.Add(job); try { return await Task.Run(work); } catch (OperationCanceledException) { job.Error = "Stopped"; throw; } catch (Exception e) { job.Error = e.Message; throw; } finally { job.Finished = true; Jobs.Remove(job); } }

    // ── recycle bin ──
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct FILEOP { public IntPtr hwnd; public uint func; [MarshalAs(UnmanagedType.LPWStr)] public string from; [MarshalAs(UnmanagedType.LPWStr)] public string? to; public ushort flags; [MarshalAs(UnmanagedType.Bool)] public bool aborted; public IntPtr map; [MarshalAs(UnmanagedType.LPWStr)] public string? title; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperation(ref FILEOP op);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHEmptyRecycleBin(IntPtr h, string? root, uint flags);
    static string Trash => System.IO.Path.Combine(Env.Args.GetValueOrDefault("files", System.IO.Path.GetTempPath()), ".nexus-trash");                      // preview on Linux only
    /// <summary>False on network folders: Windows has no recycle bin there, so deleting is final.</summary>
    public static bool HasBin(string path) { if (!Env.Windows) return true; if (path.StartsWith(@"\\")) return false; try { return new DriveInfo(System.IO.Path.GetPathRoot(path)!).DriveType == DriveType.Fixed; } catch { return false; } }
    public static Task Delete(IReadOnlyList<string> paths, bool forever) => Task.Run(() =>
    {
        foreach (var p in paths) { Mine(p); if (Places.IsRoot(p)) throw new IOException("This folder is one of your places and can't be deleted."); }
        if (forever || paths.Any(p => !HasBin(p))) { foreach (var p in paths) if (Directory.Exists(p)) Directory.Delete(p, true); else File.Delete(p); return; }
        if (!Env.Windows) { Directory.CreateDirectory(Trash); foreach (var p in paths) { var id = Guid.NewGuid().ToString("N")[..8]; File.WriteAllText(System.IO.Path.Combine(Trash, "$I" + id), p); var t = System.IO.Path.Combine(Trash, "$R" + id); if (Directory.Exists(p)) Directory.Move(p, t); else File.Move(p, t); } return; }
        var op = new FILEOP { func = 3, from = string.Join('\0', paths) + "\0\0", flags = 0x40 | 0x10 | 0x4 | 0x400 };   // undo allowed, no questions, no window
        int r = SHFileOperation(ref op); if (r != 0 || op.aborted) throw new IOException("Windows could not move it to the recycle bin. It may be open in a program.");
    });
    static IEnumerable<string> Bins()
    {
        if (!Env.Windows) { if (Directory.Exists(Trash)) yield return Trash; yield break; }
        var sid = System.Security.Principal.WindowsIdentity.GetCurrent().User?.Value; if (sid == null) yield break;
        foreach (var d in DriveInfo.GetDrives()) { if (d.DriveType != DriveType.Fixed || !d.IsReady) continue; var p = System.IO.Path.Combine(d.Name, "$Recycle.Bin", sid); if (Directory.Exists(p)) yield return p; }
    }
    /// <summary>What this person deleted, on every drive, newest first. From = where it was.</summary>
    public static Task<List<FItem>> Bin() => Task.Run(() =>
    {
        var l = new List<FItem>();
        foreach (var bin in Bins()) foreach (var i in Directory.EnumerateFiles(bin, "$I*")) try
        {
            var r = System.IO.Path.Combine(bin, "$R" + System.IO.Path.GetFileName(i)[2..]); bool dir = Directory.Exists(r); if (!dir && !File.Exists(r)) continue; string from; DateTime when; long size;
            if (Env.Windows) { var b = File.ReadAllBytes(i); long v = BitConverter.ToInt64(b, 0); size = BitConverter.ToInt64(b, 8); when = DateTime.FromFileTime(BitConverter.ToInt64(b, 16)); from = v >= 2 ? Encoding.Unicode.GetString(b, 28, Math.Max(0, (BitConverter.ToInt32(b, 24) - 1) * 2)) : Encoding.Unicode.GetString(b, 24, b.Length - 24).TrimEnd('\0'); }
            else { from = File.ReadAllText(i); when = File.GetLastWriteTime(i); size = dir ? -1 : new FileInfo(r).Length; }
            if (from.StartsWith(System.IO.Path.GetTempPath(), StringComparison.OrdinalIgnoreCase)) continue; l.Add(new(r, System.IO.Path.GetFileName(from), dir, size, when, false, from));
        } catch { }
        return l.OrderByDescending(x => x.Mod).ToList();
    });
    static string InfoOf(string r) => System.IO.Path.Combine(System.IO.Path.GetDirectoryName(r)!, "$I" + System.IO.Path.GetFileName(r)[2..]);
    static void InBin(string p) { if (!Bins().Any(b => string.Equals(System.IO.Path.GetDirectoryName(p), b, StringComparison.OrdinalIgnoreCase)) || !System.IO.Path.GetFileName(p).StartsWith("$R")) throw new UnauthorizedAccessException("Not in your recycle bin."); }
    public static Task<int> Restore(IReadOnlyList<FItem> items) => Task.Run(() => { int n = 0; foreach (var f in items) { InBin(f.Path); Mine(f.From); Directory.CreateDirectory(System.IO.Path.GetDirectoryName(f.From)!); var t = Free(f.From); if (f.Dir) Directory.Move(f.Path, t); else File.Move(f.Path, t); File.Delete(InfoOf(f.Path)); n++; } return n; });
    public static Task Purge(IReadOnlyList<FItem> items) => Task.Run(() => { foreach (var f in items) { InBin(f.Path); if (f.Dir) Directory.Delete(f.Path, true); else File.Delete(f.Path); File.Delete(InfoOf(f.Path)); } });
    public static Task EmptyBin() => Task.Run(() => { if (Env.Windows) SHEmptyRecycleBin(IntPtr.Zero, null, 7); else if (Directory.Exists(Trash)) Directory.Delete(Trash, true); });

    // ── Windows clipboard: a list of files, as Explorer and Outlook use it ──
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr h); [DllImport("user32.dll")] static extern bool CloseClipboard(); [DllImport("user32.dll")] static extern bool EmptyClipboard(); [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint f, IntPtr h); [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint f); [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string n);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint f, nuint n); [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h); [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h); [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern uint DragQueryFile(IntPtr h, uint i, StringBuilder? s, uint n);
    static (List<string> files, bool cut) _own = (new(), false);
    static IntPtr Mem(byte[] b) { var h = GlobalAlloc(0x42, (nuint)b.Length); var p = GlobalLock(h); Marshal.Copy(b, 0, p, b.Length); GlobalUnlock(h); return h; }
    static bool Open() { for (int i = 0; i < 6; i++) { if (OpenClipboard(IntPtr.Zero)) return true; Thread.Sleep(15); } return false; }
    public static void SetClip(IReadOnlyList<string> files, bool cut)
    {
        _own = (files.ToList(), cut); if (!Env.Windows || !Open()) return;
        try { EmptyClipboard(); var names = Encoding.Unicode.GetBytes(string.Join('\0', files) + "\0\0"); var b = new byte[20 + names.Length]; BitConverter.GetBytes(20).CopyTo(b, 0); BitConverter.GetBytes(1).CopyTo(b, 16); names.CopyTo(b, 20); SetClipboardData(15, Mem(b)); SetClipboardData(RegisterClipboardFormat("Preferred DropEffect"), Mem(BitConverter.GetBytes(cut ? 2 : 5))); } finally { CloseClipboard(); }
    }
    public static (List<string> files, bool cut) GetClip()
    {
        if (!Env.Windows) return _own; if (!Open()) return (new(), false);
        try { var h = GetClipboardData(15); if (h == IntPtr.Zero) return (new(), false); uint n = DragQueryFile(h, 0xFFFFFFFF, null, 0); var l = new List<string>(); for (uint i = 0; i < n; i++) { var s = new StringBuilder(32768); DragQueryFile(h, i, s, (uint)s.Capacity); l.Add(s.ToString()); } bool cut = false; var e = GetClipboardData(RegisterClipboardFormat("Preferred DropEffect")); if (e != IntPtr.Zero) { cut = (Marshal.ReadInt32(GlobalLock(e)) & 2) != 0; GlobalUnlock(e); } return (l, cut); }
        finally { CloseClipboard(); }
    }
    public static void ClearClip() { _own = (new(), false); if (Env.Windows && Open()) { EmptyClipboard(); CloseClipboard(); } }
    /// <summary>Windows' own "Open with" list.</summary>
    public static void OpenWith(string path) { Mine(path); if (!Env.Windows) return; var p = new System.Diagnostics.ProcessStartInfo(System.IO.Path.Combine(Environment.SystemDirectory, "OpenWith.exe")) { UseShellExecute = false }; p.ArgumentList.Add(path); System.Diagnostics.Process.Start(p); }
}
