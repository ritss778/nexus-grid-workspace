// The dashboard file manager's "My PC" folders. Only Desktop, Documents, Downloads, Pictures, Music and Videos of one profile
// are reachable; never the C: root, Windows or Program Files. For staff the work is done with their own Windows token, so
// normal file permissions apply. Every path is checked here again (the server checks too): no "..", drive letters,
// alternate data streams, reserved names, or junctions/symlinks that lead elsewhere.
using System.IO.Compression;
using System.Security.Principal;
using System.Text;
using System.Text.Json.Nodes;
using Nexus.Common;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace Nexus.Agent;

static class FileBridge
{
    static readonly string[] Reserved = { "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9" };
    static readonly string[] NotProfiles = { "public", "default", "default user", "all users", "administrator", "defaultapppool" };
    const int MaxRead = 1024 * 1024;

    sealed class Upload { public required FileStream Stream; public required string Temp, Target; public bool Replace; public DateTime At = DateTime.UtcNow; public SafeAccessTokenHandle? Token; }
    static readonly Dictionary<string, Upload> Uploads = new();

    sealed record Ctx(string Root, SafeAccessTokenHandle? Token);

    static Ctx Open(JsonObject a)
    {
        var profile = a.Str("profile").ToLowerInvariant();
        var root = a.Str("root").ToLowerInvariant();
        bool asUser = a.Bool("as_user", true);
        if (!Win32.KnownFolders.ContainsKey(root)) throw new OpError(404, "That folder isn't available.");
        if (profile.Length is 0 or > 64 || profile.Any(c => !(char.IsLetterOrDigit(c) || c is '.' or '_' or '$' or '-')) || NotProfiles.Contains(profile))
            throw new OpError(404, "That folder isn't available.");
        if (asUser)
        {
            var (session, user) = Win32.ConsoleUser();
            if (session == 0 || Win32.NormUser(user) != profile) throw new OpError(409, "That person isn't signed in to this PC now.");
            var tok = Win32.UserToken(session) ?? throw new OpError(409, "That person isn't signed in to this PC now.");
            var path = Win32.KnownFolder(root, tok) ?? throw new OpError(404, "That folder isn't available.");
            return new Ctx(Norm(path), tok);
        }
        // IT: the profile's own folder on this PC (not network-redirected copies)
        using var pl = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList");
        // Windows names a second profile "name.DOMAIN"; a person whose own name has a dot ("ali.smith") is not "ali"
        var other = profile + "." + Environment.UserDomainName.ToLowerInvariant(); var machine = profile + "." + Environment.MachineName.ToLowerInvariant();
        foreach (var sid in pl?.GetSubKeyNames() ?? Array.Empty<string>())
        {
            if (!sid.StartsWith("S-1-5-21-")) continue;
            using var k = pl!.OpenSubKey(sid);
            var img = Environment.ExpandEnvironmentVariables(k?.GetValue("ProfileImagePath") as string ?? "");
            var folder = Path.GetFileName(img.TrimEnd('\\')).ToLowerInvariant();
            if (folder != profile && folder != other && folder != machine && !System.Text.RegularExpressions.Regex.IsMatch(folder, "^" + System.Text.RegularExpressions.Regex.Escape(profile) + @"\.(nexus[a-z0-9-]*|corp|\d{3})$")) continue;
            var users = Norm(Path.Combine(Path.GetPathRoot(Environment.SystemDirectory)!, "Users"));
            if (!Norm(img).StartsWith(users + "\\", StringComparison.OrdinalIgnoreCase)) continue;
            var sub = root switch { "documents" => "Documents", "downloads" => "Downloads", "pictures" => "Pictures", "music" => "Music", "videos" => "Videos", _ => "Desktop" };
            var path = Norm(Path.Combine(img, sub));
            if (!Directory.Exists(path)) throw new OpError(404, "That folder doesn't exist on this PC.");
            // IT access runs as SYSTEM: the profile folder or its Documents/Desktop/... must not be a junction a user planted
            if (File.GetAttributes(Norm(img)).HasFlag(FileAttributes.ReparsePoint) || File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
                throw new OpError(400, "Links to other places can't be opened here.");
            return new Ctx(path, null);
        }
        throw new OpError(404, "No such profile on this PC.");
    }

    static string Norm(string p) => Path.GetFullPath(p).TrimEnd('\\');

    static string Rel(string rel)
    {
        rel = (rel ?? "").Replace('\\', '/');
        if (rel.Contains(':') || rel.Contains('\0') || rel.Length > 400) throw new OpError(400, "That path isn't allowed.");
        var parts = rel.Split('/', StringSplitOptions.RemoveEmptyEntries).Where(p => p != ".").ToList();
        foreach (var p in parts)
        {
            var bare = p.Contains('.') ? p[..p.IndexOf('.')] : p;
            if (p == ".." || p.EndsWith(' ') || p.EndsWith('.') || p.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || Reserved.Contains(bare.ToLowerInvariant()))
                throw new OpError(400, "That path isn't allowed.");
        }
        return string.Join('\\', parts);
    }

    static string Resolve(Ctx c, string rel)
    {
        var r = Rel(rel);
        var full = Norm(r.Length == 0 ? c.Root : Path.Combine(c.Root, r));
        if (!full.Equals(c.Root, StringComparison.OrdinalIgnoreCase) && !full.StartsWith(c.Root + "\\", StringComparison.OrdinalIgnoreCase))
            throw new OpError(400, "That path isn't allowed.");
        var cur = c.Root;
        foreach (var p in r.Split('\\', StringSplitOptions.RemoveEmptyEntries))
        {
            cur = Path.Combine(cur, p);
            if ((File.Exists(cur) || Directory.Exists(cur)) && File.GetAttributes(cur).HasFlag(FileAttributes.ReparsePoint))
                throw new OpError(400, "Links to other places can't be opened here.");
        }
        return full;
    }

    static string Name(string n)
    {
        n = (n ?? "").Trim();
        if (n.Length is 0 or > 200 || n.Contains('/') || n.Contains('\\')) throw new OpError(400, "That name isn't allowed.");
        Rel(n);
        return n;
    }

    static T As<T>(Ctx c, Func<T> f) => c.Token == null ? f() : WindowsIdentity.RunImpersonated(c.Token, f);

    static long Unix(DateTime t) => new DateTimeOffset(t.ToUniversalTime()).ToUnixTimeSeconds();

    public static JsonNode? Handle(string op, JsonObject a)
    {
        lock (Uploads)
            foreach (var k in Uploads.Where(u => DateTime.UtcNow - u.Value.At > TimeSpan.FromMinutes(15)).Select(u => u.Key).ToList())
            { try { Uploads[k].Stream.Dispose(); File.Delete(Uploads[k].Temp); } catch { } Uploads[k].Token?.Dispose(); Uploads.Remove(k); }

        if (op is "fs.write_chunk" or "fs.write_end") return Continue(op, a);
        var c = Open(a);
        try
        {
            return op switch
            {
                "fs.list" => As(c, () => List(Resolve(c, a.Str("path")))),
                "fs.stat" => As(c, () => Stat(Resolve(c, a.Str("path")))),
                "fs.read" => As(c, () => Read(Resolve(c, a.Str("path")), a.Long("offset"), a.Int("length"))),
                "fs.write_begin" => Begin(c, a),
                "fs.mkdir" => As(c, () => { var p = Resolve(c, Path.Combine(Rel(a.Str("path")), Name(a.Str("name")))); if (Directory.Exists(p) || File.Exists(p)) throw new OpError(409, "Something with that name already exists."); Directory.CreateDirectory(p); return (JsonNode?)new JsonObject(); }),
                "fs.rename" => As(c, () => RenameOp(c, a)),
                "fs.move" or "fs.copy" => As(c, () => MoveCopy(c, a, op == "fs.copy")),
                "fs.delete" => As(c, () => Delete(c, a)),
                "fs.save" => As(c, () => { var p = Resolve(c, a.Str("path")); var b = Convert.FromBase64String(a.Str("b64")); if (b.Length > 2_000_000) throw new OpError(413, "Too big"); File.WriteAllBytes(p, b); return (JsonNode?)new JsonObject(); }),
                "fs.search" => As(c, () => Search(c, Resolve(c, a.Str("path")), a.Str("q"))),
                "fs.size" => As(c, () => Size(c, a)),
                "fs.compress" => As(c, () => Compress(c, a)),
                "fs.extract" => As(c, () => Extract(c, a)),
                "fs.zip_list" => As(c, () => ZipList(Resolve(c, a.Str("path")))),
                "fs.zip_read" => As(c, () => ZipRead(Resolve(c, a.Str("path")), a.Str("entry"), a.Long("offset"), a.Int("length"))),
                _ => throw new OpError(404, "Unknown file operation"),
            };
        }
        finally { if (op != "fs.write_begin") c.Token?.Dispose(); }
    }

    static JsonNode List(string dir)
    {
        if (!Directory.Exists(dir)) throw new OpError(404, "Folder not found.");
        var items = new JsonArray();
        var opts = new EnumerationOptions { AttributesToSkip = FileAttributes.Hidden | FileAttributes.System, IgnoreInaccessible = true };
        foreach (var e in new DirectoryInfo(dir).EnumerateFileSystemInfos("*", opts).Take(5000))
        {
            bool isDir = e is DirectoryInfo;
            items.Add(new JsonObject { ["name"] = e.Name, ["dir"] = isDir, ["size"] = isDir ? 0 : ((FileInfo)e).Length, ["mtime"] = Unix(e.LastWriteTime) });
        }
        long free = 0;
        try { free = new DriveInfo(Path.GetPathRoot(dir)!).AvailableFreeSpace; } catch { }
        return new JsonObject { ["items"] = items, ["free"] = free };
    }

    static JsonNode Stat(string p)
    {
        if (Directory.Exists(p)) return new JsonObject { ["dir"] = true, ["size"] = 0 };
        var f = new FileInfo(p);
        if (!f.Exists) throw new OpError(404, "File not found.");
        return new JsonObject { ["dir"] = false, ["size"] = f.Length, ["mtime"] = Unix(f.LastWriteTime) };
    }

    static JsonNode Read(string p, long offset, int length)
    {
        length = Math.Clamp(length, 1, MaxRead);
        using var fs = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (offset < 0 || offset > fs.Length) throw new OpError(416, "Out of range");
        fs.Seek(offset, SeekOrigin.Begin);
        var buf = new byte[Math.Min(length, fs.Length - offset)];
        int n = 0;
        while (n < buf.Length) { int r = fs.Read(buf, n, buf.Length - n); if (r == 0) break; n += r; }
        return new JsonObject { ["b64"] = Convert.ToBase64String(buf, 0, n) };
    }

    static JsonNode? Begin(Ctx c, JsonObject a)
    {
        var target = Resolve(c, a.Str("path"));
        bool replace = a.Bool("replace");
        return As(c, () =>
        {
            if (!Directory.Exists(Path.GetDirectoryName(target))) throw new OpError(404, "Folder not found.");
            if ((File.Exists(target) || Directory.Exists(target)) && !replace) { c.Token?.Dispose(); return (JsonNode?)new JsonObject { ["exists"] = true }; }
            var temp = Path.Combine(Path.GetDirectoryName(target)!, $".{Path.GetFileName(target)}.nexus-{Guid.NewGuid():N}.part");
            var fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            File.SetAttributes(temp, FileAttributes.Hidden);
            var tok = Guid.NewGuid().ToString("N");
            lock (Uploads) Uploads[tok] = new Upload { Stream = fs, Temp = temp, Target = target, Replace = replace, Token = c.Token };
            return new JsonObject { ["token"] = tok };
        });
    }

    static JsonNode? Continue(string op, JsonObject a)
    {
        Upload? u;
        lock (Uploads) Uploads.TryGetValue(a.Str("token"), out u);
        if (u == null) throw new OpError(410, "The upload expired. Try again.");
        u.At = DateTime.UtcNow;
        if (op == "fs.write_chunk")
        {
            var b = Convert.FromBase64String(a.Str("b64"));
            if (u.Stream.Length + b.Length > 100L * 1024 * 1024) throw new OpError(413, "Too big");
            u.Stream.Write(b);
            return new JsonObject();
        }
        lock (Uploads) Uploads.Remove(a.Str("token"));
        u.Stream.Dispose();
        try
        {
            Func<JsonNode?> finish = () =>
            {
                if (a.Bool("commit")) { File.Move(u.Temp, u.Target, u.Replace); File.SetAttributes(u.Target, File.GetAttributes(u.Target) & ~FileAttributes.Hidden); }
                else File.Delete(u.Temp);
                return new JsonObject();
            };
            return u.Token == null ? finish() : WindowsIdentity.RunImpersonated(u.Token, finish);
        }
        finally { u.Token?.Dispose(); }
    }

    static JsonNode? RenameOp(Ctx c, JsonObject a)
    {
        var src = Resolve(c, a.Str("path"));
        if (src.Equals(c.Root, StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "That folder can't be renamed.");
        var dst = Resolve(c, Path.Combine(Path.GetDirectoryName(Rel(a.Str("path"))) ?? "", Name(a.Str("name"))));
        if (File.Exists(dst) || Directory.Exists(dst)) throw new OpError(409, "Something with that name already exists.");
        if (Directory.Exists(src)) Directory.Move(src, dst); else File.Move(src, dst);
        return new JsonObject();
    }

    static string Free(string dst)
    {
        if (!File.Exists(dst) && !Directory.Exists(dst)) return dst;
        var dir = Path.GetDirectoryName(dst)!; var stem = Path.GetFileNameWithoutExtension(dst); var ext = Path.GetExtension(dst);
        for (int i = 2; i < 1000; i++) { var p = Path.Combine(dir, $"{stem} ({i}){ext}"); if (!File.Exists(p) && !Directory.Exists(p)) return p; }
        throw new OpError(409, "Too many copies with that name.");
    }

    static JsonNode? MoveCopy(Ctx c, JsonObject a, bool copy)
    {
        var to = Resolve(c, a.Str("to"));
        if (!Directory.Exists(to)) throw new OpError(404, "Target folder not found.");
        foreach (var n in a.Arr("paths"))
        {
            var src = Resolve(c, n?.GetValue<string>() ?? "");
            if (src.Equals(c.Root, StringComparison.OrdinalIgnoreCase)) continue;
            if (to.StartsWith(src + "\\", StringComparison.OrdinalIgnoreCase) || to.Equals(src, StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "A folder can't go inside itself.");
            var dst = Free(Path.Combine(to, Path.GetFileName(src)));
            if (Directory.Exists(src)) { if (copy) CopyDir(src, dst, 0); else Directory.Move(src, dst); }
            else if (copy) File.Copy(src, dst); else File.Move(src, dst);
        }
        return new JsonObject();
    }

    static void CopyDir(string src, string dst, int depth)
    {
        if (depth > 20) throw new OpError(400, "Folders nested too deeply.");
        Directory.CreateDirectory(dst);
        foreach (var e in new DirectoryInfo(src).EnumerateFileSystemInfos())
        {
            if (e.Attributes.HasFlag(FileAttributes.ReparsePoint)) continue;
            var d = Path.Combine(dst, e.Name);
            if (e is DirectoryInfo) CopyDir(e.FullName, d, depth + 1); else File.Copy(e.FullName, d);
        }
    }

    static JsonNode? Delete(Ctx c, JsonObject a)
    {
        bool permanent = a.Bool("permanent");
        foreach (var n in a.Arr("paths"))
        {
            var p = Resolve(c, n?.GetValue<string>() ?? "");
            if (p.Equals(c.Root, StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "That folder can't be deleted.");
            bool isDir = Directory.Exists(p);
            if (!isDir && !File.Exists(p)) continue;
            if (permanent) { if (isDir) Directory.Delete(p, true); else File.Delete(p); continue; }
            try
            {
                if (isDir) Microsoft.VisualBasic.FileIO.FileSystem.DeleteDirectory(p, Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs, Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
                else Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(p, Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs, Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
            }
            catch (Exception e) { throw new OpError(409, $"Couldn't move it to the Recycle Bin ({e.Message}). Tick 'delete permanently' to remove it."); }
        }
        return new JsonObject();
    }

    static JsonNode Search(Ctx c, string dir, string q)
    {
        if (q.Length is 0 or > 80) throw new OpError(400, "Type 1–80 characters");
        var items = new JsonArray();
        var opts = new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 8, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint, MatchCasing = MatchCasing.CaseInsensitive };
        foreach (var e in new DirectoryInfo(dir).EnumerateFileSystemInfos("*" + q.Replace("*", "").Replace("?", "") + "*", opts).Take(400))
        {
            bool isDir = e is DirectoryInfo;
            items.Add(new JsonObject { ["name"] = e.Name, ["path"] = Path.GetRelativePath(c.Root, e.FullName).Replace('\\', '/'), ["dir"] = isDir, ["size"] = isDir ? 0 : ((FileInfo)e).Length, ["mtime"] = Unix(e.LastWriteTime) });
        }
        return new JsonObject { ["items"] = items };
    }

    // ---------------------------------------------------------------------------------------------------- sizes and zip files
    const long MaxZipTotal = 2L * 1024 * 1024 * 1024;   // unpacked size limit (zip bombs)
    const int MaxZipEntries = 20000;

    static JsonNode Size(Ctx c, JsonObject a)
    {
        long bytes = 0, files = 0, dirs = 0;
        var opts = new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 32, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint };
        var started = DateTime.UtcNow;
        foreach (var n in a.Arr("paths").Take(200))
        {
            var p = Resolve(c, n?.GetValue<string>() ?? "");
            if (File.Exists(p)) { bytes += new FileInfo(p).Length; files++; continue; }
            if (!Directory.Exists(p)) continue;
            dirs++;
            foreach (var e in new DirectoryInfo(p).EnumerateFileSystemInfos("*", opts))
            {
                if (e is FileInfo f) { bytes += f.Length; files++; } else dirs++;
                if ((DateTime.UtcNow - started).TotalSeconds > 20) return new JsonObject { ["bytes"] = bytes, ["files"] = files, ["dirs"] = dirs, ["partial"] = true };
            }
        }
        return new JsonObject { ["bytes"] = bytes, ["files"] = files, ["dirs"] = dirs };
    }

    static JsonNode Compress(Ctx c, JsonObject a)
    {
        var folder = Resolve(c, a.Str("path"));
        if (!Directory.Exists(folder)) throw new OpError(404, "Folder not found.");
        var names = a.Arr("names").Select(n => Name(n?.GetValue<string>() ?? "")).Distinct().ToList();
        if (names.Count is 0 or > 500) throw new OpError(400, "Pick 1–500 items.");
        var want = (a.Str("name") ?? "").Trim();
        if (want.Length == 0) want = names.Count == 1 ? Path.GetFileNameWithoutExtension(names[0]) : "Archive";
        if (!want.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) want += ".zip";
        var dst = Free(Resolve(c, Path.Combine(Rel(a.Str("path")), Name(want))));
        var temp = Path.Combine(folder, $".{Path.GetFileName(dst)}.nexus-{Guid.NewGuid():N}.part");
        long total = 0;
        try
        {
            using (var fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            using (var zip = new ZipArchive(fs, ZipArchiveMode.Create))
            {
                foreach (var n in names)
                {
                    var src = Resolve(c, Path.Combine(Rel(a.Str("path")), n));
                    if (File.Exists(src)) { AddFile(zip, src, n, ref total); continue; }
                    if (!Directory.Exists(src)) continue;
                    zip.CreateEntry(n + "/");
                    var opts = new EnumerationOptions { RecurseSubdirectories = true, MaxRecursionDepth = 32, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint };
                    foreach (var e in new DirectoryInfo(src).EnumerateFileSystemInfos("*", opts))
                    {
                        var rel = n + "/" + Path.GetRelativePath(src, e.FullName).Replace('\\', '/');
                        if (e is DirectoryInfo) zip.CreateEntry(rel + "/"); else AddFile(zip, e.FullName, rel, ref total);
                    }
                }
            }
            File.Move(temp, dst);
        }
        catch { try { File.Delete(temp); } catch { } throw; }
        return new JsonObject { ["name"] = Path.GetFileName(dst) };
    }

    static void AddFile(ZipArchive zip, string src, string rel, ref long total)
    {
        var len = new FileInfo(src).Length;
        total += len;
        if (total > MaxZipTotal) throw new OpError(413, "That is more than 2 GB — too big to zip here.");
        var entry = zip.CreateEntry(rel, CompressionLevel.Optimal);
        entry.LastWriteTime = File.GetLastWriteTime(src);
        using var from = new FileStream(src, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var to = entry.Open();
        from.CopyTo(to);
    }

    static void CheckZip(ZipArchive zip)
    {
        if (zip.Entries.Count > MaxZipEntries) throw new OpError(413, "That zip has too many files.");
        long sum = 0;
        foreach (var e in zip.Entries) { sum += e.Length; if (sum > MaxZipTotal) throw new OpError(413, "That zip unpacks to more than 2 GB."); }
    }

    static JsonNode Extract(Ctx c, JsonObject a)
    {
        var src = Resolve(c, a.Str("path"));
        if (!File.Exists(src)) throw new OpError(404, "File not found.");
        if (!src.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "Only .zip files can be unpacked on a PC.");
        var parentRel = Path.GetDirectoryName(Rel(a.Str("path"))) ?? "";
        var dest = Free(Resolve(c, Path.Combine(parentRel, Name(Path.GetFileNameWithoutExtension(src)))));
        using var fs = new FileStream(src, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Read);
        CheckZip(zip);
        Directory.CreateDirectory(dest);
        try
        {
            foreach (var e in zip.Entries)
            {
                var rel = Rel(e.FullName);                      // rejects "..", drive letters, reserved names
                if (rel.Length == 0) continue;
                var full = Norm(Path.Combine(dest, rel));
                if (!full.StartsWith(dest + "\\", StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "That zip has unsafe paths.");
                if (e.FullName.EndsWith('/')) { Directory.CreateDirectory(full); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                using var from = e.Open();
                using var to = new FileStream(full, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                from.CopyTo(to);
            }
        }
        catch { try { Directory.Delete(dest, true); } catch { } throw; }
        return new JsonObject { ["folder"] = Path.GetFileName(dest) };
    }

    static JsonNode ZipList(string p)
    {
        if (!p.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) throw new OpError(400, "Only .zip files open like folders on a PC.");
        using var fs = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Read);
        var arr = new JsonArray();
        foreach (var e in zip.Entries.Take(5000))
            arr.Add(new JsonObject { ["path"] = e.FullName.TrimEnd('/'), ["dir"] = e.FullName.EndsWith('/'), ["size"] = e.Length, ["mtime"] = e.LastWriteTime.ToUnixTimeSeconds() });
        return new JsonObject { ["entries"] = arr, ["truncated"] = zip.Entries.Count > 5000 };
    }

    static JsonNode ZipRead(string p, string entry, long offset, int length)
    {
        length = Math.Clamp(length, 1, MaxRead);
        using var fs = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Read);
        var e = zip.GetEntry(entry) ?? throw new OpError(404, "Not in the zip.");
        if (e.Length > 100L * 1024 * 1024) throw new OpError(413, "Too big");
        using var s = e.Open();
        var skip = new byte[81920]; long left = offset;
        while (left > 0) { int r = s.Read(skip, 0, (int)Math.Min(skip.Length, left)); if (r == 0) break; left -= r; }
        var buf = new byte[length]; int n = 0;
        while (n < length) { int r = s.Read(buf, n, length - n); if (r == 0) break; n += r; }
        return new JsonObject { ["b64"] = Convert.ToBase64String(buf, 0, n), ["size"] = e.Length };
    }
}
