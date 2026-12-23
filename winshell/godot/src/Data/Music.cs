// The Music pill, card and panel (web: components/MusicPlayer.tsx). The person's saved links and what the PC plays now. YouTube has
// no player outside a browser, so a link plays in its own Brave window and Windows' media controls steer it from here.
using System;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Nexus.Shell.Data;

public static class Music
{
    public sealed record Src(string Type, string Id, string V, string Title);
    /// <summary>Decided by the media service, and by the same short list as the web.</summary>
    public static bool Allowed { get; private set; }
    public static async Task Load() { Allowed = Api.User.IsOn("superadmin") && (await Api.Get("/app/svc/media/me")).IsOn("yt") || Env.Preview && Env.Args.ContainsKey("music"); }
    public static List<Src> Saved { get { try { return (JsonNode.Parse(Local.Get("music", "[]")) as JsonArray ?? new()).OfType<JsonNode>().Select(x => new Src(x.Txt("type"), x.Txt("id"), x.Txt("v"), x.Txt("title"))).ToList(); } catch { return new(); } } }
    static void Keep(IEnumerable<Src> l) => Local.Set("music", new JsonArray(l.Take(12).Select(s => (JsonNode)new JsonObject { ["type"] = s.Type, ["id"] = s.Id, ["v"] = s.V, ["title"] = s.Title }).ToArray()).ToJsonString());
    public static void Forget(string id) => Keep(Saved.Where(s => s.Id != id));
    public static string Thumb(Src s) => (s.Type == "video" ? s.Id : s.V) is { Length: 11 } v ? $"https://i.ytimg.com/vi/{v}/mqdefault.jpg" : "";
    public static void Play(Src s)
    {
        Keep(Saved.Where(x => x.Id != s.Id).Prepend(s)); if (s.Title == "") _ = Name(s);
        Native.Launch.External(s.Type == "video" ? $"https://www.youtube.com/watch?v={s.Id}" : s.V != "" ? $"https://www.youtube.com/watch?v={s.V}&list={s.Id}" : $"https://www.youtube.com/playlist?list={s.Id}");
    }
    static async Task Name(Src s)
    {
        var v = s.Type == "video" ? s.Id : s.V; if (v == "") return; var t = (await Api.Get("/app/svc/media/yt/meta?ids=" + v)).Rows("items").FirstOrDefault().Txt("title"); if (t == "") return;
        Keep(Saved.Select(x => x.Id == s.Id ? x with { Title = s.Type == "video" ? t : t + " · playlist" } : x));
    }
    /// <summary>A YouTube or YouTube Music link, or a bare video or playlist id. Anything else is null.</summary>
    public static Src? Parse(string text)
    {
        var raw = text.Trim(); if (raw == "") return null; var m = Regex.Match(raw, "https?://[^\\s\"'<>]+", RegexOptions.IgnoreCase); if (m.Success) raw = m.Value; string v = "", list = "";
        if (Uri.TryCreate(Regex.IsMatch(raw, "^https?:", RegexOptions.IgnoreCase) ? raw : "https://" + raw, UriKind.Absolute, out var u) && Regex.IsMatch(u.Host, @"(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$"))
        {
            foreach (var kv in u.Query.TrimStart('?').Split('&')) { var p = kv.Split('=', 2); if (p.Length < 2) continue; if (p[0] == "v") v = Uri.UnescapeDataString(p[1]); if (p[0] == "list") list = Uri.UnescapeDataString(p[1]); }
            if (v == "" && u.Host.EndsWith("youtu.be")) v = u.AbsolutePath.TrimStart('/').Split('/')[0]; var q = Regex.Match(u.AbsolutePath, "^/(shorts|embed|live|v)/([A-Za-z0-9_-]{11})"); if (v == "" && q.Success) v = q.Groups[2].Value;
        }
        if (v == "" && list == "") { if (Regex.IsMatch(raw, "^[A-Za-z0-9_-]{11}$")) v = raw; else if (Regex.IsMatch(raw, "^(PL|OLAK5uy_|RD|UU|LL|LM|FL)[A-Za-z0-9_-]{0,60}$")) list = raw; }
        if (!Regex.IsMatch(v, "^[A-Za-z0-9_-]{11}$")) v = ""; if (!Regex.IsMatch(list, "^[A-Za-z0-9_-]{2,64}$")) list = "";
        if (list.StartsWith("RD") && v != "") return new("video", v, "", ""); return list != "" ? new("playlist", list, v, "") : v != "" ? new("video", v, "", "") : null;
    }
}
