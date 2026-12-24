// Phone calls as the person's own line of the company phone system (web: lib/phone.ts). SIP over the dashboard's own socket
// /app/pbx/ws, where the server checks on every message who may call whom. Never log what /phone/me answers.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Shell.Native;

namespace Nexus.Shell.Data;

public sealed class PhoneCall
{
    public string Id = "", Peer = "", Name = "", State = "connecting", Note = ""; public bool In, Muted, Held; public DateTime? Since;
    public bool Live => State != "ended";
    // the dialog
    internal string CallId = "", Mine = "", Theirs = "", MyTag = "", Target = "", Sdp = "", Role = "actpass", Branch = "", Ufrag = ""; internal List<string> Route = new(); internal int Seq = 1, Sound, Version = 1; internal SipMsg? Invite; internal bool Rung, Cancelled, Answered, Far;
}

public sealed class SipMsg
{
    public string First = "", Body = ""; public readonly List<(string k, string v)> H = new();
    static readonly Dictionary<string, string> Short = new() { ["f"] = "from", ["t"] = "to", ["i"] = "call-id", ["m"] = "contact", ["r"] = "refer-to", ["v"] = "via", ["c"] = "content-type", ["l"] = "content-length", ["o"] = "event" };
    public string this[string k] => H.FirstOrDefault(x => x.k == k).v ?? ""; public IEnumerable<string> All(string k) => H.Where(x => x.k == k).Select(x => x.v);
    public int Code => First.StartsWith("SIP/2.0 ") && int.TryParse(First.AsSpan(8, Math.Min(3, First.Length - 8)), out var c) ? c : 0; public string Method => Code > 0 ? "" : First.Split(' ')[0]; public string CMethod => this["cseq"].Split(' ')[^1];
    public static SipMsg? Read(string t)
    {
        int e = t.IndexOf("\r\n\r\n", StringComparison.Ordinal); var top = e < 0 ? t : t[..e]; var l = top.Split("\r\n"); if (l.Length < 4) return null; var m = new SipMsg { First = l[0], Body = e < 0 ? "" : t[(e + 4)..] };
        foreach (var x in l.Skip(1)) { if (x.Length > 0 && x[0] is ' ' or '\t' && m.H.Count > 0) { var (k0, v0) = m.H[^1]; m.H[^1] = (k0, v0 + " " + x.Trim()); continue; } int c = x.IndexOf(':'); if (c < 1) continue; var k = x[..c].Trim().ToLowerInvariant(); m.H.Add((Short.GetValueOrDefault(k, k), x[(c + 1)..].Trim())); }
        return m;
    }
    public static string Tag(string v) => Regex.Match(v[(v.LastIndexOf('>') + 1)..], @";\s*tag\s*=\s*([^;\s]+)").Groups[1].Value;
    public static string Uri(string v) { var m = Regex.Match(v, "<([^>]+)>"); return m.Success ? m.Groups[1].Value : v.Split(';')[0].Trim(); }
    public static string User(string v) => System.Uri.UnescapeDataString(Regex.Match(Uri(v), @"^sips?:([^@;?:]+)@").Groups[1].Value);
    public static string Shown(string v) { int i = v.IndexOf('<'); return i < 1 ? "" : v[..i].Trim().Trim('"').Replace("\\\"", "\"").Trim(); }
}

public static class Phone
{
    public static readonly Regex Number = new(@"^[0-9*#+]{2,20}$"); public static string Clean(string s) => Regex.Replace(s, @"[\s()./-]", "");
    /// <summary>off, none, connecting, ready, problem</summary>
    public static string Status { get; private set; } = "off"; public static string Line { get; private set; } = ""; public static string Why { get; private set; } = ""; public static readonly List<PhoneCall> Calls = new(); public static event Action? Changed;
    public static bool Wanted => Local.Get("phone.on", "1") != "0"; public static bool Busy => Calls.Any(c => c.Live);
    static readonly Dictionary<string, string> Names = new(); static string _ha1 = "", _realm = "", _domain = "", _name = "", _host = "", _user = "", _uuid = "", _regId = "", _regTag = ""; static int _regSeq, _retry, _run; static ClientWebSocket? _ws; static readonly SemaphoreSlim Out = new(1, 1);
    static readonly Dictionary<string, Action<SipMsg>> Wait = new(); static CancellationTokenSource? _stop;
    static string Rnd(int n = 5) => Convert.ToHexString(RandomNumberGenerator.GetBytes(n)).ToLowerInvariant();
    static void Set(string status, string why = "") { Status = status; Why = why; Changed?.Invoke(); }
    public static void Learn(IEnumerable<(string ext, string name)> l) { foreach (var (e, n) in l) if (n != "") Names[e] = n; }

    public static void Start() { if (Status != "off" || !Wanted) return; int run = ++_run; Status = "connecting"; _ = Loop(run); _ = Watch(run); }
    public static void Power(bool on) { Local.Set("phone.on", on ? "1" : "0"); if (on) Start(); else Stop(); }
    public static void Stop() { _run++; foreach (var c in Calls.ToList()) { if (c.Live) Hangup(c.Id); } if (_ws?.State == WebSocketState.Open && _regId != "") _ = Register(0); var s = _stop; _ = Task.Delay(400).ContinueWith(_ => s?.Cancel()); Line = ""; Calls.Clear(); Set("off"); }
    public static void Again() { if (Status is "off") { Start(); return; } _retry = 0; int run = ++_run; _stop?.Cancel(); Set("connecting"); _ = Loop(run); _ = Watch(run); }

    static async Task Loop(int run)
    {
        while (run == _run)
        {
            var (d, err, code) = await Api.Call("GET", "/phone/me"); if (run != _run) return; var line = d.Txt("line");
            if (d == null) Set("problem", code == 403 && err != "" ? err : "The phone system can't be reached."); else if (line == "") { Set("none", d.Txt("why")); return; }
            else if (!PhoneSound.Ready) { Set("problem", "Calling could not be started on this PC."); return; }
            else
            {
                Line = line; (_ha1, _realm, _domain, _name) = (d.Txt("ha1"), d.Txt("realm"), d.Txt("domain"), Regex.Replace(d.Txt("name"), "[\"\\\\\r\n]", "")); if (!Regex.IsMatch(line, @"^\d{2,6}$") || !Regex.IsMatch(_domain, @"^[\w.-]+$")) { Set("problem", "The phone line is not set up properly. Tell IT."); return; }
                Set("connecting"); _host = Rnd() + ".invalid"; _user = Rnd(4); if (_uuid == "") _uuid = Guid.NewGuid().ToString(); _regId = Rnd(9); _regTag = Rnd(); _regSeq = 0; Wait.Clear(); _stop = new(); var ct = _stop.Token;
                try { _ws = await Api.Socket(d.Txt("ws"), "sip", ct); _ = Register(90, true); await Receive(_ws, run, ct); }
                catch (Exception e) when (e is WebSocketException or OperationCanceledException or System.Net.Http.HttpRequestException or System.IO.IOException or ObjectDisposedException or InvalidOperationException) { if (run == _run) Log.W("phone line: " + e.GetType().Name); }
                finally { _ws?.Dispose(); _ws = null; }
                if (run != _run) return; foreach (var c in Calls.Where(c => c.Live && c.State != "active").ToList()) End(c, "The connection to the phone system was lost.", true); if (Status != "problem") Set("connecting", "Connecting to the phone system…");
            }
            await Task.Delay(Math.Min(60000, 4000 << Math.Min(4, _retry++)));
        }
    }
    static async Task Receive(ClientWebSocket ws, int run, CancellationToken ct)
    {
        var b = new byte[70000]; while (run == _run && ws.State == WebSocketState.Open)
        {
            int n = 0; WebSocketReceiveResult r; do { r = await ws.ReceiveAsync(new ArraySegment<byte>(b, n, b.Length - n), ct); n += r.Count; if (n >= b.Length) return; } while (!r.EndOfMessage); if (r.MessageType == WebSocketMessageType.Close) return;
            var t = Encoding.UTF8.GetString(b, 0, n); if (t.Trim() == "") { await Send("\r\n"); continue; } try { if (SipMsg.Read(t) is { } m) Take(m); } catch (Exception e) { Log.W("phone message: " + e.GetType().Name + " " + e.Message); }
        }
    }
    static async Task Send(string t)
    {
        var ws = _ws; if (ws == null) return; await Out.WaitAsync(); try { if (ws.State == WebSocketState.Open) await ws.SendAsync(Encoding.UTF8.GetBytes(t), WebSocketMessageType.Text, true, CancellationToken.None); } catch (Exception e) { Log.W("phone line: " + e.GetType().Name); } finally { Out.Release(); }
    }

    // ---- requests ----
    static string Contact => $"<sip:{_user}@{_host};transport=ws>";
    static string Msg(string method, string uri, string branch, string from, string to, string callId, int seq, string body, params string[] more)
    {
        var s = new StringBuilder($"{method} {uri} SIP/2.0\r\nVia: SIP/2.0/WSS {_host};branch={branch}\r\nMax-Forwards: 69\r\nFrom: {from}\r\nTo: {to}\r\nCall-ID: {callId}\r\nCSeq: {seq} {method}\r\n"); foreach (var x in more) if (x != "") s.Append(x).Append("\r\n");
        if (body != "") s.Append("Content-Type: application/sdp\r\n"); return s.Append($"User-Agent: KILO-Shell {Env.Version}\r\nContent-Length: {Encoding.UTF8.GetByteCount(body)}\r\n\r\n{body}").ToString();
    }
    static string Md5(string s) => Convert.ToHexString(MD5.HashData(Encoding.UTF8.GetBytes(s))).ToLowerInvariant();
    static string Auth(SipMsg r, string method, string uri)
    {
        bool proxy = r.Code == 407; string P(string h, string k) => Regex.Match(h, $@"(?:^|[\s,]){k}\s*=\s*(?:""([^""]*)""|([^,\s]+))", RegexOptions.IgnoreCase) is { Success: true } m ? m.Groups[1].Value + m.Groups[2].Value : "";
        foreach (var h in r.All(proxy ? "proxy-authenticate" : "www-authenticate"))
        {
            var alg = P(h, "algorithm"); if (alg != "" && !alg.Equals("MD5", StringComparison.OrdinalIgnoreCase) || P(h, "realm") != _realm) continue; string nonce = P(h, "nonce"), opaque = P(h, "opaque"), cn = Rnd(6), a2 = Md5(method + ":" + uri); bool qop = P(h, "qop").Split(',').Any(q => q.Trim() == "auth");
            return $"{(proxy ? "Proxy-Authorization" : "Authorization")}: Digest username=\"{Line}\", realm=\"{_realm}\", nonce=\"{nonce}\", uri=\"{uri}\", response=\"{Md5(qop ? $"{_ha1}:{nonce}:00000001:{cn}:auth:{a2}" : $"{_ha1}:{nonce}:{a2}")}\", algorithm=MD5{(qop ? $", qop=auth, cnonce=\"{cn}\", nc=00000001" : "")}{(opaque != "" ? $", opaque=\"{opaque}\"" : "")}";
        }
        return "";
    }
    static async Task Register(int secs, bool first = false)
    {
        string uri = "sip:" + _domain, me = $"<sip:{Line}@{_domain}>"; void Go(string auth, int tries)
        {
            var br = "z9hG4bK" + Rnd(8); Wait[br] = m =>
            {
                if (m.Code < 200) return; Wait.Remove(br); if (secs == 0) return;
                if (m.Code is 401 or 407 && tries < 2 && Auth(m, "REGISTER", uri) is { Length: > 0 } a) { Go(a, tries + 1); return; }
                if (m.Code is >= 200 and < 300) { _retry = 0; if (Status != "ready") { Set("ready"); Log.I("phone line: ready"); } return; }
                Log.W("phone sign-in: " + m.Code); Set("problem", $"The phone system refused the sign-in ({m.Code})."); _stop?.Cancel();
            };
            _ = Send(Msg("REGISTER", uri, br, me + ";tag=" + _regTag, me, _regId, ++_regSeq, "", $"Contact: {Contact};+sip.ice;reg-id=1;+sip.instance=\"<urn:uuid:{_uuid}>\";expires={secs}", $"Expires: {secs}", "Supported: path, outbound", "Allow: " + Allow, auth));
        }
        Go("", 0); if (!first) return; var ws = _ws; int run = _run; while (true) { await Task.Delay(55000); if (run != _run || ws != _ws || ws == null) return; _ = Register(90); }
    }
    const string Allow = "INVITE,ACK,CANCEL,BYE,UPDATE,OPTIONS,INFO,NOTIFY";
    /// <summary>A request inside a running call.</summary>
    static void Within(PhoneCall c, string method, string body, Action<SipMsg>? done, params string[] more)
    {
        void Go(string auth, int tries)
        {
            int seq = ++c.Seq; var br = "z9hG4bK" + Rnd(8); if (method != "ACK") Wait[br] = m =>
            {
                if (m.Code < 200) return; Wait.Remove(br); if (method == "INVITE") Ack(c, seq, m, br); if (m.Code is 401 or 407 && tries < 2 && Auth(m, method, c.Target) is { Length: > 0 } a) { Go(a, tries + 1); return; } done?.Invoke(m);
            };
            _ = Send(Msg(method, c.Target, br, c.Mine, c.Theirs, c.CallId, seq, body, c.Route.Select(r => "Route: " + r).Concat(more).Append(method is "INVITE" or "REFER" ? "Contact: " + Contact : "").Append(auth).ToArray()));
        }
        Go("", 0);
    }
    static void Ack(PhoneCall c, int seq, SipMsg m, string branch)
    {
        bool ok = m.Code is >= 200 and < 300; _ = Send(Msg("ACK", c.Target, ok ? "z9hG4bK" + Rnd(8) : branch, c.Mine, ok ? c.Theirs : m["to"], c.CallId, seq, "", ok ? c.Route.Select(r => "Route: " + r).ToArray() : Array.Empty<string>()));
    }
    static void Reply(SipMsg q, int code, string text, PhoneCall? c = null, string body = "", params string[] more)
    {
        var to = q["to"]; if (SipMsg.Tag(to) == "" && code != 100) to += ";tag=" + (c?.MyTag ?? Rnd()); var s = new StringBuilder($"SIP/2.0 {code} {text}\r\n"); foreach (var v in q.All("via")) s.Append("Via: ").Append(v).Append("\r\n"); if (c != null) foreach (var r in q.All("record-route")) s.Append("Record-Route: ").Append(r).Append("\r\n");
        s.Append($"From: {q["from"]}\r\nTo: {to}\r\nCall-ID: {q["call-id"]}\r\nCSeq: {q["cseq"]}\r\n"); if (c != null) s.Append($"Contact: {Contact}\r\nAllow: {Allow}\r\n"); foreach (var x in more) s.Append(x).Append("\r\n"); if (body != "") s.Append("Content-Type: application/sdp\r\n"); _ = Send(s.Append($"Content-Length: {Encoding.UTF8.GetByteCount(body)}\r\n\r\n{body}").ToString());
    }

    // ---- session descriptions ----
    /// <summary>Keeps only what this phone speaks: G.711 and key presses. (The phone system's list has G.726 under a reserved number, too.)</summary>
    static string Tidy(string sdp)
    {
        var l = sdp.Replace("\r\n", "\n").Split('\n').Where(x => x != "").ToList(); var keep = new HashSet<string> { "0", "8" }; foreach (var x in l) if (Regex.Match(x, @"^a=rtpmap:(\d+) telephone-event/8000", RegexOptions.IgnoreCase) is { Success: true } m) keep.Add(m.Groups[1].Value);
        var o = new List<string>(); bool audio = false, other = false; foreach (var x in l) { if (x.StartsWith("m=")) { audio = x.StartsWith("m=audio"); other = !audio; if (audio) { var p = x.Split(' '); o.Add(string.Join(' ', p.Take(3).Concat(p.Skip(3).Where(keep.Contains)))); } continue; } if (other) continue; if (audio && Regex.Match(x, @"^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)") is { Success: true } a && !keep.Contains(a.Groups[1].Value)) continue; o.Add(x); }
        return string.Join("\r\n", o) + "\r\n";
    }
    static string Ufrag(string sdp) => Regex.Match(sdp, @"a=ice-ufrag:(\S+)").Groups[1].Value;
    static string Way(string sdp) => Regex.Match(sdp, @"^a=(sendrecv|sendonly|recvonly|inactive)\r?$", RegexOptions.Multiline) is { Success: true } m ? m.Groups[1].Value : "sendrecv";
    /// <summary>Our description again, with another direction, for hold and for what the other side asks during the call.</summary>
    static string Ours(PhoneCall c, string way, bool offer) { c.Version++; var s = Regex.Replace(c.Sdp, @"^(o=\S+ \S+) \d+", m => m.Groups[1].Value + " " + c.Version, RegexOptions.Multiline); s = Regex.Replace(s, @"a=(sendrecv|sendonly|recvonly|inactive)", "a=" + way); return Regex.Replace(s, @"a=setup:\w+", "a=setup:" + (offer ? "actpass" : c.Role)); }

    // ---- what comes in ----
    static void Take(SipMsg m)
    {
        if (m.Code > 0) { var br = Regex.Match(m["via"], @"branch=([^;,\s]+)").Groups[1].Value; if (Wait.TryGetValue(br, out var f)) f(m); else if (m.CMethod == "INVITE" && m.Code is >= 200 and < 300 && Calls.FirstOrDefault(c => c.CallId == m["call-id"]) is { } o) Ack(o, int.Parse(m["cseq"].Split(' ')[0]), m, ""); return; }
        var call = Calls.FirstOrDefault(c => c.CallId == m["call-id"] && c.Live); bool inside = SipMsg.Tag(m["to"]) != "";
        switch (m.Method)
        {
            case "INVITE" when !inside: Incoming(m); break;
            case "INVITE" or "UPDATE" when call != null: Change(call, m); break;
            case "ACK": break;
            case "CANCEL": Reply(m, 200, "OK"); if (call is { State: "ringing", In: true, Invite: { } inv }) { Reply(inv, 487, "Request Terminated", call); End(call, "", false); } break;
            case "BYE": Reply(m, call != null ? 200 : 481, call != null ? "OK" : "Call/Transaction Does Not Exist"); if (call != null) End(call, "Call ended", false); break;
            case "NOTIFY": Reply(m, 200, "OK"); if (call != null && m["event"].StartsWith("refer") && Regex.Match(m.Body, @"SIP/2\.0 (\d{3})") is { Success: true } s) { int code = int.Parse(s.Groups[1].Value); if (code is >= 200 and < 300) Hangup(call.Id); else if (code >= 300) Say(call, "The transfer did not work."); } break;
            case "OPTIONS" or "INFO" or "MESSAGE": Reply(m, m.Method == "MESSAGE" ? 405 : 200, m.Method == "MESSAGE" ? "Method Not Allowed" : "OK"); break;
            default: Reply(m, inside && call == null ? 481 : 405, inside && call == null ? "Call/Transaction Does Not Exist" : "Method Not Allowed"); break;
        }
    }
    static void Incoming(SipMsg m)
    {
        if (Calls.Any(c => c.CallId == m["call-id"])) return; Reply(m, 100, "Trying"); if (Calls.Count(c => c.Live) >= 2 || m.Body == "") { Reply(m, m.Body == "" ? 488 : 486, m.Body == "" ? "Not Acceptable Here" : "Busy Here"); return; }
        var peer = SipMsg.User(m["from"]); var c = new PhoneCall { Id = Rnd(), In = true, Peer = peer, Name = Names.GetValueOrDefault(peer) ?? SipMsg.Shown(m["from"]), State = "ringing", CallId = m["call-id"], MyTag = Rnd(), Invite = m, Note = Busy ? "Second call" : "", Seq = 100 }; if (c.Name == peer) c.Name = "";
        c.Mine = m["to"] + ";tag=" + c.MyTag; c.Theirs = m["from"]; c.Target = SipMsg.Uri(m["contact"]); c.Route = m.All("record-route").ToList(); Calls.RemoveAll(x => !x.Live); Calls.Add(c); Reply(m, 180, "Ringing", c); Changed?.Invoke();
    }
    static async void Change(PhoneCall c, SipMsg m)
    {
        if (m["contact"] != "") c.Target = SipMsg.Uri(m["contact"]); if (m.Body == "" && m.Method == "UPDATE") { Reply(m, 200, "OK", c); return; } if (m.Body == "") { Reply(m, 200, "OK", c, Ours(c, c.Held ? "sendonly" : "sendrecv", true)); return; }
        if (Ufrag(m.Body) != "" && Ufrag(m.Body) != c.Ufrag)        // the phone system moved the call to a new connection
        {
            var (id, sdp) = await PhoneSound.Open(Tidy(m.Body)); if (id < 0) { Reply(m, 488, "Not Acceptable Here", c); return; } if (!c.Live) { PhoneSound.Close(id); return; } int old = c.Sound; c.Sound = id; c.Sdp = sdp; c.Version = 1; c.Role = Regex.Match(sdp, @"a=setup:(\w+)").Groups[1].Value; c.Ufrag = Ufrag(m.Body); PhoneSound.Mute(id, c.Muted); PhoneSound.Hold(id, c.Held); Reply(m, 200, "OK", c, sdp); PhoneSound.Close(old); return;
        }
        var way = Way(m.Body); c.Far = way is "sendonly" or "inactive"; Reply(m, 200, "OK", c, Ours(c, way switch { "sendonly" => c.Held ? "inactive" : "recvonly", "inactive" => "inactive", _ => c.Held ? "sendonly" : "sendrecv" }, false)); Changed?.Invoke();
    }

    // ---- what the person does ----
    static PhoneCall? Of(string id) => Calls.FirstOrDefault(c => c.Id == id && c.Live);
    static void Say(PhoneCall c, string note) { c.Note = note; Changed?.Invoke(); }
    /// <summary>Only one call is heard at a time.</summary>
    static void Quiet(string keep = "") { foreach (var c in Calls.Where(c => c.Id != keep && c.State == "active" && !c.Held)) Hold(c.Id, true); }
    static void End(PhoneCall c, string note, bool bad)
    {
        if (!c.Live) return; c.State = "ended"; c.Note = note; PhoneSound.Close(c.Sound); c.Sound = 0; if (note == "") Calls.Remove(c); Changed?.Invoke(); if (note != "") _ = Later(); async Task Later() { await Task.Delay(bad ? 5000 : 1800); Calls.Remove(c); Changed?.Invoke(); }
    }
    static string Reason(int code) => code switch { 486 or 600 => "Busy", 603 => "Declined", 487 => "Cancelled", 404 or 604 or 484 => "This number doesn't exist", 480 or 503 or 502 or 410 => "Not available right now", 408 => "No answer", 403 => "This number is not available to you", _ => "The call did not go through." };
    public static async void Call(string number, string name = "")
    {
        var n = Clean(number); if (!Number.IsMatch(n) || Status != "ready" || Calls.Count(c => c.Live) >= 2) return; if (name != "") Names[n] = name; Quiet();
        var c = new PhoneCall { Id = Rnd(), Peer = n, Name = Names.GetValueOrDefault(n, name), CallId = Rnd(10), MyTag = Rnd() }; Calls.RemoveAll(x => !x.Live); Calls.Add(c); Changed?.Invoke();
        var (id, sdp) = await PhoneSound.Open(""); if (id < 0) { End(c, "The sound could not be started on this PC.", true); return; } c.Sound = id; c.Sdp = sdp; if (!c.Live) { PhoneSound.Close(id); return; } if (c.Cancelled) { End(c, "Call ended", false); return; }
        var uri = $"sip:{Uri.EscapeDataString(n).Replace("%2B", "+").Replace("%2A", "*")}@{_domain}"; c.Target = uri; c.Mine = $"\"{_name}\" <sip:{Line}@{_domain}>;tag={c.MyTag}"; c.Theirs = $"<{uri}>"; c.Seq = 0;
        void Go(string auth, int tries)
        {
            int seq = ++c.Seq; var br = c.Branch = "z9hG4bK" + Rnd(8); c.Rung = false; Wait[br] = m =>
            {
                if (m.Code < 200)
                {
                    if (m.Code == 100 && c.Cancelled || m.Code > 100) { c.Rung = true; if (c.Cancelled) { Cancel(c, uri, seq); return; } } if (m.Code == 100 || !c.Live) return;
                    if (m.Body != "" && !c.Answered && Ufrag(m.Body) != "") Media(c, m.Body); if (c.State == "connecting") { c.State = "ringing"; Changed?.Invoke(); } return;
                }
                Wait.Remove(br); if (m.Code < 300)
                {
                    c.Theirs = m["to"]; c.Target = m["contact"] != "" ? SipMsg.Uri(m["contact"]) : uri; c.Route = m.All("record-route").Reverse().ToList(); Ack(c, seq, m, br); if (c.Cancelled || !c.Live) { Within(c, "BYE", "", null); End(c, "Call ended", false); return; }
                    if (!c.Answered && !Media(c, m.Body)) { Within(c, "BYE", "", null); End(c, "The sound connection could not be made.", true); return; } c.State = "active"; c.Since = DateTime.Now; c.Note = ""; Changed?.Invoke(); return;
                }
                Ack(c, seq, m, br); if (m.Code is 401 or 407 && tries < 2 && !c.Cancelled && Auth(m, "INVITE", uri) is { Length: > 0 } a) { Go(a, tries + 1); return; } End(c, c.Cancelled ? "Call ended" : Reason(m.Code), !c.Cancelled);
            };
            _ = Send(Msg("INVITE", uri, br, c.Mine, c.Theirs, c.CallId, seq, c.Sdp, "Contact: " + Contact, "Allow: " + Allow, auth));
        }
        Go("", 0);
    }
    static bool Media(PhoneCall c, string sdp) { if (sdp == "" || !PhoneSound.Answer(c.Sound, Tidy(sdp))) return false; c.Answered = true; c.Ufrag = Ufrag(sdp); c.Role = sdp.Contains("a=setup:passive") ? "active" : "passive"; return true; }
    static void Cancel(PhoneCall c, string uri, int seq) { _ = Send(Msg("CANCEL", uri, c.Branch, c.Mine, $"<{uri}>", c.CallId, seq, "")); }
    public static async void Answer(string id)
    {
        if (Of(id) is not { In: true, State: "ringing", Invite: { } inv } c) return; Quiet(id); c.State = "connecting"; c.Note = ""; Changed?.Invoke(); var offer = Tidy(inv.Body); var (s, sdp) = await PhoneSound.Open(offer); if (!c.Live) { PhoneSound.Close(s); return; }
        if (s < 0) { Reply(inv, 488, "Not Acceptable Here", c); End(c, "The sound could not be started on this PC.", true); return; } c.Sound = s; c.Sdp = sdp; c.Answered = true; c.Ufrag = Ufrag(offer); c.Role = Regex.Match(sdp, @"a=setup:(\w+)").Groups[1].Value; Reply(inv, 200, "OK", c, sdp); c.State = "active"; c.Since = DateTime.Now; Changed?.Invoke();
    }
    public static void Hangup(string id)
    {
        if (Of(id) is not { } c) return; if (c.In && c.State == "ringing" && c.Invite != null) { Reply(c.Invite, 486, "Busy Here", c); End(c, "", false); return; }
        if (c.State == "active" || c.In) { Within(c, "BYE", "", null); End(c, "Call ended", false); return; }
        c.Cancelled = true; if (c.Rung) Cancel(c, $"sip:{Uri.EscapeDataString(c.Peer).Replace("%2B", "+").Replace("%2A", "*")}@{_domain}", c.Seq); End(c, "Call ended", false);
    }
    public static void Mute(string id, bool on) { if (Of(id) is { } c) { c.Muted = on; PhoneSound.Mute(c.Sound, on); Changed?.Invoke(); } }
    public static void Hold(string id, bool on)
    {
        if (Of(id) is not { State: "active" } c || c.Held == on) return; if (!on) Quiet(id); c.Held = on; PhoneSound.Hold(c.Sound, on); Changed?.Invoke(); Within(c, "INVITE", Ours(c, on ? c.Far ? "inactive" : "sendonly" : "sendrecv", true), m => { if (m.Code >= 300 && c.Live) { c.Held = !on; PhoneSound.Hold(c.Sound, !on); Say(c, "That did not work."); } });
    }
    public static void Key(string id, char k) { if (Of(id) is { State: "active" } c) PhoneSound.Key(c.Sound, k); }
    public static void Transfer(string id, string to) { to = Clean(to); if (!Number.IsMatch(to) || Of(id) is not { State: "active" } c) return; Say(c, "Transferring…"); Within(c, "REFER", "", m => { if (m.Code >= 300) Say(c, "The transfer did not work."); }, $"Refer-To: <sip:{Uri.EscapeDataString(to).Replace("%2B", "+").Replace("%2A", "*")}@{_domain}>", $"Referred-By: <sip:{Line}@{_domain}>"); }
    static async Task Watch(int run)
    {
        while (run == _run) { await Task.Delay(1000); foreach (var c in Calls.Where(c => c.State == "active").ToList()) { int t = PhoneSound.Trouble; var s = PhoneSound.Stats(c.Sound); var n = s.state == 3 ? "No sound gets through. Calls work in the office network or over the VPN." : (t & 2) != 0 ? "The microphone is blocked. Allow desktop apps to use it in Windows' privacy settings." : (t & 1) != 0 ? "No microphone was found. The other side can't hear you." : (t & 4) != 0 ? "No speakers or headset were found." : ""; if (n != c.Note && (n != "" || c.Note.Contains("icrophone") || c.Note.StartsWith("No s"))) Say(c, n); } }
    }
}
