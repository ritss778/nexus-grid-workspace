// NEXUS-GRID Chat's live state for the whole desktop (web: chat/ChatStore.tsx): one long poll keeps rooms, messages, unread
// counts and ringing calls current on every page. The server decides which rooms and people this person can reach.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Nexus.Shell.Data;

public sealed class ChatEv
{
    public string Id = "", Sender = "", Name = "", Kind = "msg", Type = "", Body = "", Url = "", Mime = "", Key = "", Fwd = "", Thread = "", ReplyTo = "", Of = "", Act = "", CallId = "", Media = "", Room = "";
    public double Ts, Size; public int W, H; public bool Edited, Missed; public JsonNode? Poll;
    public bool Deleted => Type == "deleted";
    public bool IsText => Type == "m.text";
    public static ChatEv From(JsonNode n) => new()
    {
        Id = n.Txt("id"), Sender = n.Txt("sender"), Name = n.Txt("name"), Kind = n.Txt("kind", "msg"), Type = n.Txt("msgtype"), Body = n.Txt("body"), Url = n.Txt("url"), Mime = n.Txt("mime"), Key = n.Txt("key"), Fwd = n.Txt("fwd"),
        Thread = n.Txt("thread"), ReplyTo = n.Txt("reply_to"), Of = n.Txt("of"), Act = n.Txt("action"), CallId = n.Txt("call_id"), Media = n.Txt("media"), Room = n.Txt("room"), Ts = n.Dbl("ts"), Size = n.Dbl("size"), W = n.Num("w"), H = n.Num("h"),
        Edited = n.IsOn("edited"), Missed = n.IsOn("missed"), Poll = n["poll"] as JsonObject,
    };
    public DateTime At => DateTimeOffset.FromUnixTimeMilliseconds((long)Ts).LocalDateTime;
}

public sealed class ChatRoom
{
    public string Id = "", Name = "Chat", Dm = "", Topic = "", Prev = ""; public int Members, Unread; public bool Encrypted, Loaded, Fav, Muted, Archived;
    public List<ChatEv> Events = new(), Reacts = new(); public List<string> Typing = new(); public Dictionary<string, string> Reads = new(); public ChatEv? Last;
    public string Path => "/api/im/rooms/" + Uri.EscapeDataString(Id);
}

public sealed class ChatPresence { public bool On; public double Ago = -1, At; public string State = "", Text = ""; }
public sealed record ChatCall(string Room, string CallId, string Media, string Url, string Token, bool Outgoing, string Title, string Dm) { public DateTime Started = DateTime.Now; }
public sealed record ChatRing(string Room, string CallId, string Media, string From, string Name, string Title) { public double At = Chat.Now; }

public static class Chat
{
    public static readonly Dictionary<string, ChatRoom> Rooms = new(); public static readonly Dictionary<string, ChatPresence> Presence = new();
    public static string Me = "", Error = "", Current = ""; public static bool Ready, NotStaff; public static (string state, string text) Status = ("available", "");
    public static ChatCall? Active; public static ChatRing? Incoming;
    /// <summary>Something in the chat state changed (rooms, messages, presence, calls).</summary>
    public static event Action? Changed;
    /// <summary>One new event that arrived live, after the first load.</summary>
    public static event Action<string, ChatEv>? Fresh;
    /// <summary>A new message to announce: not in the open chat, not muted.</summary>
    public static event Action<ChatRoom, ChatEv>? Announce;
    public static event Action? CallChanged;
    /// <summary>Somebody turned our call down: room, call, name.</summary>
    public static event Action<string, string, string>? Declined;
    static bool _run; public static double Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static bool Dnd => Status.state == "dnd";
    public static bool Sound { get => Local.Get("nexus-im-sound", "1") != "0"; set => Local.Set("nexus-im-sound", value ? "1" : "0"); }
    public static int Unread => Rooms.Values.Sum(r => r.Muted || r.Archived ? 0 : r.Unread);
    /// <summary>True while the chat page is in front, so an open chat needs no pop-up.</summary>
    public static Func<bool> Looking = () => false;

    public static void Start() { if (_run) return; _run = true; _ = Loop(); }
    static async Task Loop()
    {
        var st = await Api.Get("/api/im/status"); if (st != null) Status = (st.Txt("state", "available"), st.Txt("text"));
        string since = ""; int fails = 0;
        while (_run)
        {
            if (!Api.SignedIn) { await Task.Delay(2000); continue; }
            var (d, err, code) = await Api.Call("GET", "/api/im/sync" + (since != "" ? "?since=" + Uri.EscapeDataString(since) : ""));
            if (err == "" && d != null) { fails = 0; Error = ""; since = d.Txt("next", since); try { Apply(d); } catch (Exception e) { Log.W("chat: " + e.GetType().Name); } continue; }
            if (code == 403) { Error = err; NotStaff = true; Ready = true; Changed?.Invoke(); _run = false; return; }
            fails++; var was = Error; Error = fails > 2 ? "Chat is reconnecting…" : ""; if (Error != was) Changed?.Invoke();
            await Task.Delay(Math.Min(30000, 2000 * fails));
        }
    }

    static ChatEv? LastOf(List<ChatEv> l) => l.FindLast(e => e.Kind is "msg" or "call");
    static void MergeReacts(List<ChatEv> to, IEnumerable<ChatEv> add) { foreach (var e in add) { if (e.Kind == "react" && !to.Exists(x => x.Id == e.Id)) to.Add(e); if (e.Kind == "redact") to.RemoveAll(x => x.Id == e.Of); } }
    static void Merge(List<ChatEv> to, IEnumerable<ChatEv> add)
    {
        foreach (var e in add)
        {
            if (e.Kind == "react") continue;
            if (e.Kind == "edit") { var x = to.Find(v => v.Id == e.Of); if (x != null) { x.Body = e.Body; x.Edited = true; } continue; }
            if (e.Kind == "redact") { var x = to.Find(v => v.Id == e.Of); if (x != null) { x.Type = "deleted"; x.Body = "This message was deleted."; x.Url = ""; } continue; }
            int i = to.FindIndex(v => v.Id == e.Id); if (i >= 0) to[i] = e; else to.Add(e);
        }
    }
    static List<ChatEv> Evs(JsonNode? n) => n.Rows("events").Select(ChatEv.From).ToList();

    static void Apply(JsonNode s)
    {
        Me = s.Txt("me", Me); double now = Now; bool first = s.IsOn("initial"); var fresh = new List<(string room, ChatEv e)>();
        if (s["presence"] is JsonObject pr) foreach (var (u, v) in pr) Presence[u] = new ChatPresence { On = v.IsOn("on"), Ago = v?["ago"] != null ? v.Dbl("ago") : -1, At = now, State = v.Txt("state"), Text = v.Txt("text") };
        if (first) Rooms.Clear();
        foreach (var r in s.Rows("rooms"))
        {
            var id = r.Txt("id"); var evs = Evs(r); if (!first) fresh.AddRange(evs.Select(e => (id, e))); bool had = Rooms.TryGetValue(id, out var o); o ??= Rooms[id] = new ChatRoom { Id = id };
            if (r.IsOn("limited") && o.Loaded) { o.Events = new(); o.Reacts = new(); o.Loaded = false; }        // a gap: the chat is loaded again when it is opened
            Merge(o.Events, evs); MergeReacts(o.Reacts, evs);
            if (r.Txt("name") != "") o.Name = r.Txt("name"); if (r["dm"] != null) o.Dm = r.Txt("dm"); if (r["members"] != null) o.Members = r.Num("members"); if (r["topic"] != null) o.Topic = r.Txt("topic"); if (r["encrypted"] != null) o.Encrypted = r.IsOn("encrypted");
            if (r["typing"] is JsonArray ty) o.Typing = ty.Select(x => x?.ToString() ?? "").Where(x => x != "").ToList(); if (r["unread"] != null) o.Unread = r.Num("unread"); if (!o.Loaded && r["prev"] != null) o.Prev = r.Txt("prev");
            if (r["archived"] != null) o.Archived = r.IsOn("archived"); if (r["fav"] != null) o.Fav = r.IsOn("fav"); if (r["muted"] != null) o.Muted = r.IsOn("muted"); if (r["reads"] is JsonObject rd) foreach (var (u, v) in rd) o.Reads[u] = v?.ToString() ?? "";
            o.Last = LastOf(o.Events) ?? o.Last;
        }
        foreach (var l in s.List("left")) if (l != null) Rooms.Remove(l.ToString());
        Ready = true;
        foreach (var (room, e) in fresh)
        {
            Fresh?.Invoke(room, e); Rooms.TryGetValue(room, out var r);
            if (e.Kind == "call" && now - e.Ts < 90_000)
            {
                if (e.Act == "ring" && e.Sender != Me && Active == null && Incoming == null) { Incoming = new ChatRing(room, e.CallId, e.Media == "" ? "voice" : e.Media, e.Sender, e.Name, r?.Dm is { Length: > 0 } ? e.Name : r?.Name ?? e.Name); CallChanged?.Invoke(); _ = StopRinging(Incoming); }
                if (e.Act == "decline" && e.Sender != Me) Declined?.Invoke(room, e.CallId, e.Name);
                if (e.Act is "end" or "decline" && Incoming is { } i && i.CallId == e.CallId && (e.Sender == i.From || e.Act == "end")) { Incoming = null; CallChanged?.Invoke(); }
            }
            if (e.Kind == "msg" && e.Sender != Me && r is { Muted: false, Archived: false } && !(Looking() && Current == room)) Announce?.Invoke(r, e);
        }
        Changed?.Invoke();
    }
    static async Task StopRinging(ChatRing i) { await Task.Delay(50_000); if (Incoming == i) { Incoming = null; CallChanged?.Invoke(); } }

    public static async Task<string> Open(string id)
    {
        if (!Rooms.TryGetValue(id, out var r) || r.Loaded) return "";
        var (d, err, _) = await Api.Call("GET", r.Path + "/messages"); if (err != "") return err;
        var evs = Evs(d); var l = new List<ChatEv>(); Merge(l, evs); Merge(l, r.Events.Where(e => !evs.Exists(x => x.Id == e.Id)).ToList()); r.Events = l; MergeReacts(r.Reacts, evs); r.Loaded = true; r.Prev = d.Txt("end"); r.Last = LastOf(l) ?? r.Last; Changed?.Invoke(); return "";
    }
    public static async Task Older(string id)
    {
        if (!Rooms.TryGetValue(id, out var r) || r.Prev == "") return; var from = r.Prev;
        var (d, err, _) = await Api.Call("GET", r.Path + "/messages?from=" + Uri.EscapeDataString(from)); if (err != "" || r.Prev != from) return;
        var evs = Evs(d); var l = new List<ChatEv>(); Merge(l, evs); Merge(l, r.Events); r.Events = l; MergeReacts(r.Reacts, evs); r.Prev = evs.Count > 0 ? d.Txt("end") : ""; Changed?.Invoke();
    }
    public static void MarkRead(string id)
    {
        if (!Rooms.TryGetValue(id, out var r) || r.Unread == 0 || r.Events.Count == 0) return; r.Unread = 0; Changed?.Invoke();
        _ = Api.Call("POST", r.Path + "/read", new JsonObject { ["event_id"] = r.Events[^1].Id });
    }
    public static async Task<string> SetStatus(string state, string text) { var (_, err, _) = await Api.Call("POST", "/api/im/status", new JsonObject { ["state"] = state, ["text"] = text }); if (err == "") { Status = (state, text); Changed?.Invoke(); } return err; }
    /// <summary>Opens (or makes) the direct chat with somebody. Returns the room, or "" and the reason.</summary>
    public static async Task<(string room, string err)> With(string login) { var (d, err, _) = await Api.Call("POST", "/api/im/dm", new JsonObject { ["with"] = login }); return (d.Txt("room"), err); }

    // ---------- calls ----------
    static async Task<string> Enter(string room, string act, string media, string? callId, bool outgoing, string title)
    {
        if (Active != null) return ""; Rooms.TryGetValue(room, out var r); var b = new JsonObject { ["action"] = act, ["media"] = media }; if (callId != null) b["call_id"] = callId;
        var (d, err, _) = await Api.Call("POST", "/api/im/rooms/" + Uri.EscapeDataString(room) + "/call", b); if (err != "") return err;
        Active = new ChatCall(room, d.Txt("call_id"), media, d.Txt("url"), d.Txt("token"), outgoing, title != "" ? title : r?.Name ?? "Call", r?.Dm ?? ""); CallChanged?.Invoke(); return "";
    }
    public static Task<string> StartCall(string room, string media) => Enter(room, "start", media, null, true, "");
    public static Task<string> Join(string room) => Enter(room, "join", "voice", null, false, "");
    public static async Task<string> Accept() { if (Incoming is not { } i) return ""; Incoming = null; CallChanged?.Invoke(); return await Enter(i.Room, "join", i.Media, i.CallId, false, i.Title); }
    public static async Task Decline() { if (Incoming is not { } i) return; Incoming = null; CallChanged?.Invoke(); await Api.Call("POST", "/api/im/rooms/" + Uri.EscapeDataString(i.Room) + "/call", new JsonObject { ["action"] = "decline", ["media"] = i.Media, ["call_id"] = i.CallId }); }
    public static async Task HangUp(bool missed = false) { if (Active is not { } a) return; Active = null; CallChanged?.Invoke(); await Api.Call("POST", "/api/im/rooms/" + Uri.EscapeDataString(a.Room) + "/call", new JsonObject { ["action"] = missed ? "cancel" : "end", ["media"] = a.Media, ["call_id"] = a.CallId }); }

    // ---------- words ----------
    public static readonly (string id, string label, string color, string hint)[] States =
    {
        ("available", "Available", "#22a06b", ""), ("busy", "Busy", "#e5484d", ""), ("dnd", "Do not disturb", "#c4141a", "No pop-ups or sounds"), ("meeting", "In a meeting", "#8e4ec6", ""), ("travel", "Travelling", "#3e7bfa", ""), ("away", "Away", "#f0a43a", ""),
    };
    public static (string id, string label, string color, string hint) State(string id) => Array.Find(States, s => s.id == id) is { id: not null } s ? s : States[0];
    public static ChatPresence? Of(string login) => login != "" && Presence.TryGetValue(login, out var p) ? p : null;
    public static string Dot(ChatPresence? p) => p == null ? "" : p.State != "" && p.State != "available" ? State(p.State).color : p.On ? States[0].color : "";
    public static string Label(ChatPresence? p)
    {
        if (p == null) return ""; var b = p.State != "" && p.State != "available" ? State(p.State).label : p.On ? "Online" : p.Ago >= 0 ? "Last seen " + Ago(p.Ago + (Now - p.At)) : ""; return p.Text != "" ? b != "" ? $"{b} — {p.Text}" : p.Text : b;
    }
    static string Ago(double ms) { var m = Math.Round(ms / 60000); return m < 1 ? "just now" : m < 60 ? $"{m} min ago" : m < 1440 ? $"{Math.Round(m / 60)} h ago" : $"{Math.Round(m / 1440)} d ago"; }
    /// <summary>A message on one line without formatting marks.</summary>
    public static string Plain(string t)
    {
        t = Regex.Replace(t, "```[a-z0-9+-]*\n?", "", RegexOptions.IgnoreCase); t = Regex.Replace(t, @"\*\*|~~|`", ""); t = Regex.Replace(t, @"(^|\s)[_*]([^_*\n]+)[_*](?=\s|$|[.,!?])", "$1$2"); t = Regex.Replace(t, @"^>\s?", "", RegexOptions.Multiline);
        return Regex.Replace(Regex.Replace(t, @"^\s*[-•]\s+", "• ", RegexOptions.Multiline), @"\s*\n\s*", " ").Trim();
    }
    public static string Brief(ChatEv e) => e.Poll != null ? "📊 " + e.Poll.Txt("q") : e.Type == "m.image" ? "📷 Photo" : e.Type == "m.audio" ? "🎤 Voice message" : e.Type == "m.video" ? "🎬 Video" : e.Url != "" ? "📎 " + (e.Body != "" ? e.Body : "File") : Plain(e.Body);
    public static string Preview(ChatEv? e)
    {
        if (e == null) return ""; if (e.Kind == "call") return e.Missed ? "Missed call" : e.Act == "ring" ? (e.Media == "video" ? "Video call" : "Voice call") : "Call ended";
        var who = e.Sender == Me ? "You: " : ""; return who + (e.Type != "" && e.Type is not ("m.text" or "m.notice" or "deleted" or "m.image" or "m.audio" or "m.video") && e.Poll == null ? "📎 " + (e.Body != "" ? e.Body : "File") : Brief(e));
    }
}
