// Talks to the NEXUS-GRID dashboard as the person signed in to Windows. Everything the shell shows comes from the dashboard's
// own API with that person's session, so the server applies the same permissions and division rules as on the web.
//
// Sign-in (no prompt): Windows sign-in (Kerberos) at Authentik's "windows" source -> Authentik session -> the dashboard's normal
// OpenID sign-in (/app/auth/login), driven through Authentik's flow executor API. If any step would ask for a password or a
// code, the shell stops and says so; it never asks for or stores a password. The session cookie lives in memory only.
using System;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace Nexus.Shell.Data;

public static class Api
{
    public static string Base { get; private set; } = Env.Dashboard;
    public static string SsoBase { get; private set; } = Env.Sso;
    public static JsonObject? Me { get; private set; }
    public static string Csrf => Me?["csrf"]?.GetValue<string>() ?? "";
    public static string Status { get; private set; } = "";
    public static bool SignedIn => Me != null;
    public static event Action? MeChanged;

    static readonly CookieContainer Jar = new();
    static HttpClient? _http, _sso, _slow;
    static string? _resolveIp;
    static bool _insecure;

    public static void Configure(string? baseUrl, string? resolveIp, bool insecure, string? devSid)
    {
        if (!string.IsNullOrEmpty(baseUrl)) Base = baseUrl.TrimEnd('/');
        _resolveIp = resolveIp; _insecure = insecure;
        _http = new HttpClient(Handler(true, false)) { Timeout = TimeSpan.FromSeconds(30) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"NexusShell/{Env.Version} (Windows NT 10.0; Win64; x64)");
        _slow = new HttpClient(Handler(false, false)) { Timeout = TimeSpan.FromMinutes(20) };       // uploads and wallpaper videos
        if (!string.IsNullOrEmpty(devSid)) Jar.Add(new Uri(Base), new Cookie("nexus_sid", devSid, "/") { Secure = true, HttpOnly = true });
    }

    // ---------- the way to the dashboard ----------
    // In the office the shell talks to the dashboard server directly, as KILO-Shell Agent does, and accepts only the server's own
    // public key. Anywhere else it uses the public address with normal certificate checks.
    static bool? _lan; static readonly SemaphoreSlim LanGate = new(1, 1);
    static bool Pinned(System.Security.Cryptography.X509Certificates.X509Certificate? c) => c is System.Security.Cryptography.X509Certificates.X509Certificate2 x && Convert.ToBase64String(System.Security.Cryptography.SHA256.HashData(x.PublicKey.ExportSubjectPublicKeyInfo())) == Env.LanPin;
    static async Task<bool> OnLan()
    {
        if (Env.LanServer == "" || Env.LanPin == "") return false; if (_lan is { } known) return known; await LanGate.WaitAsync();
        try
        {
            if (_lan is { } k) return k; using var t = new System.Net.Sockets.TcpClient(); using var cts = new CancellationTokenSource(2500); await t.ConnectAsync(Env.LanServer, 443, cts.Token);
            using var ssl = new System.Net.Security.SslStream(t.GetStream(), false, (_, c, _, _) => Pinned(c)); await ssl.AuthenticateAsClientAsync(new System.Net.Security.SslClientAuthenticationOptions { TargetHost = new Uri(Base).Host }, cts.Token); _lan = true;
        }
        catch (Exception e) { _lan = false; Log.I("office server not reachable directly: " + e.GetType().Name); }
        finally { LanGate.Release(); }
        Log.I(_lan == true ? "dashboard: office network" : "dashboard: public address"); return _lan == true;
    }
    static async ValueTask<System.IO.Stream> Connect(SocketsHttpConnectionContext ctx, CancellationToken ct)
    {
        var s = new System.Net.Sockets.Socket(System.Net.Sockets.SocketType.Stream, System.Net.Sockets.ProtocolType.Tcp) { NoDelay = true };
        try { if (ctx.DnsEndPoint.Host == new Uri(Base).Host && await OnLan()) await s.ConnectAsync(new IPEndPoint(IPAddress.Parse(Env.LanServer), ctx.DnsEndPoint.Port), ct); else await s.ConnectAsync(ctx.DnsEndPoint, ct); return new System.Net.Sockets.NetworkStream(s, true); }
        catch { s.Dispose(); _lan = null; throw; }        // the PC may have moved to another network
    }

    static SocketsHttpHandler Handler(bool redirects, bool windowsSignIn)
    {
        var h = new SocketsHttpHandler
        {
            CookieContainer = Jar, UseCookies = true, AllowAutoRedirect = redirects, MaxAutomaticRedirections = 12,
            AutomaticDecompression = DecompressionMethods.All, PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            ConnectTimeout = TimeSpan.FromSeconds(8),
        };
        if (windowsSignIn) h.Credentials = CredentialCache.DefaultCredentials;      // SSPI: Kerberos ticket of the signed-in user
        if (_resolveIp != null)
        {
            var ip = IPAddress.Parse(_resolveIp);
            h.ConnectCallback = async (ctx, ct) =>
            {
                var s = new System.Net.Sockets.Socket(System.Net.Sockets.SocketType.Stream, System.Net.Sockets.ProtocolType.Tcp) { NoDelay = true };
                await s.ConnectAsync(new IPEndPoint(ip, ctx.DnsEndPoint.Port), ct);
                return new System.Net.Sockets.NetworkStream(s, true);
            };
        }
        else if (Env.Windows) { h.ConnectCallback = Connect; h.SslOptions.RemoteCertificateValidationCallback = (o, c, _, err) => err == System.Net.Security.SslPolicyErrors.None || _lan == true && o is System.Net.Security.SslStream { TargetHostName: var host } && host == new Uri(Base).Host && Pinned(c); }
        if (_insecure) h.SslOptions.RemoteCertificateValidationCallback = (_, _, _, _) => true;   // preview builds on Linux only (see Env)
        return h;
    }

    static HttpMessageInvoker? _sock;
    /// <summary>A socket to the dashboard with the person's own sign-in (the phone line).</summary>
    public static async Task<System.Net.WebSockets.ClientWebSocket> Socket(string path, string protocol, CancellationToken ct)
    {
        var w = new System.Net.WebSockets.ClientWebSocket(); w.Options.AddSubProtocol(protocol); w.Options.SetRequestHeader("Origin", Base); w.Options.KeepAliveInterval = TimeSpan.FromSeconds(20); var b = new Uri(Base); using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct); limit.CancelAfter(12000);
        try { await w.ConnectAsync(new Uri($"wss://{b.Authority}{path}"), _sock ??= new HttpMessageInvoker(Handler(false, false)), limit.Token); return w; } catch { w.Dispose(); throw; }
    }
    public static bool HasSession() => Jar.GetCookies(new Uri(Base)).Any(c => c.Name == "nexus_sid" && !c.Expired);

    // ---------- sign-in ----------
    public static async Task<bool> SignIn(CancellationToken ct = default)
    {
        if (HasSession() && await LoadMe()) return true;
        if (!OperatingSystem.IsWindows()) { Status = "No dashboard session (preview build)."; return false; }
        _sso ??= new HttpClient(Handler(false, true)) { Timeout = TimeSpan.FromSeconds(20) };
        _sso.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) NexusShell/" + Env.Version);
        try
        {
            Status = "Signing in with Windows…";
            await Walk(SsoBase + "/source/kerberos/windows/", ct);                   // Authentik session from the Kerberos ticket
            if (await Walk(Base + "/app/auth/login?next=%2F", ct) && await LoadMe()) { Status = ""; return true; }
            Status = Status == "Signing in with Windows…" ? "Windows sign-in did not finish." : Status;
        }
        catch (Exception e) { Status = "Sign-in failed: " + e.Message; }
        return false;
    }

    public const string VpnRefused = "Your account is not allowed to use the office VPN. Ask IT.";
    /// <summary>Answers the VPN's sign-in page with the same Windows sign-in. Returns "" or what went wrong.</summary>
    public static async Task<string> VpnSignIn(string page, CancellationToken ct)
    {
        if (!Uri.TryCreate(page, UriKind.Absolute, out var url) || url.Scheme != "https" || url.Host != new Uri(Native.Vpn.Server).Host) return "The VPN asked for an unknown sign-in page.";
        _sso ??= new HttpClient(Handler(false, true)) { Timeout = TimeSpan.FromSeconds(20) };
        await Walk(SsoBase + "/source/kerberos/windows/", ct); var vpn = url.Host;
        for (int step = 0; step < 30; step++)
        {
            if (url.Host != vpn && url.Host != new Uri(SsoBase).Host) return "The VPN sign-in left NEXUS-GRID's own servers.";
            using var res = await _sso.GetAsync(url, ct); Log.I($"vpn sign-in {url.Host}{Regex.Replace(url.AbsolutePath, "/register/.*", "/register/…")} -> {(int)res.StatusCode}");
            if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is Uri loc) { url = new Uri(url, loc); continue; }
            if (url.AbsolutePath.StartsWith("/if/flow/")) { var next = await RunFlow(url, ct); if (next == null) return VpnRefused; url = next; continue; }
            var html = await res.Content.ReadAsStringAsync(ct);
            if (url.Host != vpn) return VpnRefused;                                  // Authentik's own page: no access
            if (!res.IsSuccessStatusCode) { Log.W("vpn sign-in: " + Regex.Replace(html, "<[^>]+>|\\s+", " ").Trim()[..Math.Min(200, Regex.Replace(html, "<[^>]+>|\\s+", " ").Trim().Length)]); return res.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized ? VpnRefused : "The VPN server refused the sign-in."; }
            // Headscale may ask "is this your device?" first: this PC asked for the page itself a second ago
            if (Regex.Match(html, "<form[^>]*method=\"post\"[^>]*>(.*?)</form>", RegexOptions.IgnoreCase | RegexOptions.Singleline) is { Success: true } f)
            {
                var act = Regex.Match(f.Value, "action=\"([^\"]*)\"").Groups[1].Value; var to = new Uri(url, WebUtility.HtmlDecode(act)); if (to.Host != vpn) return "The VPN sign-in left NEXUS-GRID's own servers.";
                var data = Regex.Matches(f.Value, "<input[^>]*>").Select(m => (n: Regex.Match(m.Value, "name=\"([^\"]*)\"").Groups[1].Value, v: Regex.Match(m.Value, "value=\"([^\"]*)\"").Groups[1].Value)).Where(x => x.n != "").ToDictionary(x => x.n, x => WebUtility.HtmlDecode(x.v));
                using var post = new HttpRequestMessage(HttpMethod.Post, to) { Content = new FormUrlEncodedContent(data) }; post.Headers.Referrer = url; post.Headers.TryAddWithoutValidation("Origin", $"https://{vpn}");
                using var done = await _sso.SendAsync(post, ct); Log.I($"vpn sign-in confirmed -> {(int)done.StatusCode}"); return (int)done.StatusCode < 400 ? "" : "The VPN server refused the sign-in.";
            }
            return "";
        }
        return "The VPN sign-in did not finish.";
    }

    /// <summary>Follows redirects and Authentik flows (through its executor API) until the dashboard session exists or a page needs input.</summary>
    static async Task<bool> Walk(string start, CancellationToken ct)
    {
        var url = new Uri(start);
        for (int step = 0; step < 30; step++)
        {
            if (HasSession() && url.Host == new Uri(Base).Host) return true;
            using var res = await _sso!.GetAsync(url, ct);
            Log.I($"sign-in {url.Host}{url.AbsolutePath} -> {(int)res.StatusCode}");        // never the query: it can carry one-time codes
            if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is Uri loc) { url = new Uri(url, loc); continue; }
            if (url.AbsolutePath.StartsWith("/if/flow/"))
            {
                var next = await RunFlow(url, ct);
                if (next == null) return false;
                url = next; continue;
            }
            if (res.StatusCode == HttpStatusCode.Unauthorized) { Status = "Windows sign-in was refused (no Kerberos ticket?)."; return false; }
            return HasSession();
        }
        return HasSession();
    }

    static async Task<Uri?> RunFlow(Uri flowUrl, CancellationToken ct)
    {
        var slug = flowUrl.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries).ElementAtOrDefault(2) ?? "";
        var exec = new Uri(flowUrl, $"/api/v3/flows/executor/{Uri.EscapeDataString(slug)}/?query={Uri.EscapeDataString(flowUrl.Query.TrimStart('?'))}");
        var ch = await FlowCall(exec, null, ct);
        for (int i = 0; i < 8 && ch != null; i++)
        {
            var comp = ch["component"]?.GetValue<string>() ?? ""; Log.I($"sign-in step {slug}: {comp}");
            switch (comp)
            {
                case "xak-flow-redirect": return new Uri(flowUrl, ch["to"]?.GetValue<string>() ?? "/");
                case "ak-stage-user-login": ch = await FlowCall(exec, new JsonObject { ["component"] = comp, ["remember_me"] = false }, ct); break;
                case "ak-stage-consent": ch = await FlowCall(exec, new JsonObject { ["component"] = comp, ["token"] = ch["token"]?.GetValue<string>() ?? "" }, ct); break;
                default: Status = comp.Contains("identification") || comp.Contains("password") || comp.Contains("authenticator")
                        ? "This PC is not signed in with an office account, so the dashboard asks for a password. Open NEXUS-GRID in the browser to sign in."
                        : "Sign-in stopped at an unexpected step (" + comp + ")."; return null;
            }
        }
        return null;
    }

    static async Task<JsonObject?> FlowCall(Uri exec, JsonObject? body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, exec);
        var csrf = Jar.GetCookies(exec).FirstOrDefault(c => c.Name == "authentik_csrf")?.Value;
        if (csrf != null) req.Headers.Add("X-authentik-CSRF", csrf);
        req.Headers.Referrer = exec; req.Headers.Accept.ParseAdd("application/json");
        if (body != null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        using var res = await _sso!.SendAsync(req, ct);
        if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is Uri to) { if (body != null || to.ToString().Contains("/executor/")) return await FlowCall(new Uri(exec, to), null, ct); return new JsonObject { ["component"] = "xak-flow-redirect", ["to"] = to.ToString() }; }        // after a posted step the executor answers with a redirect to itself
        var txt = await res.Content.ReadAsStringAsync(ct);
        try { return JsonNode.Parse(txt) as JsonObject; } catch { Log.W($"sign-in: no JSON from the flow ({(int)res.StatusCode}, {res.Content.Headers.ContentType})"); return null; }
    }

    // ---------- data ----------
    public static async Task<bool> LoadMe()
    {
        var me = await Get("/me") as JsonObject;
        if (me?["user"] == null) return false;
        Me = me; MeChanged?.Invoke();
        return true;
    }

    public static string Url(string path) => path.StartsWith("http") ? path : Base + (path.StartsWith("/app/") || path.StartsWith("/files/") || path.StartsWith("/portal/") || path.StartsWith("/taskmgr/") ? path : path.StartsWith("/api/") || path.StartsWith("/svc/") ? "/app" + path : "/app/api" + path);

    public static async Task<JsonNode?> Get(string path, CancellationToken ct = default)
    {
        if (_http == null) return null;
        try
        {
            using var res = await _http.GetAsync(Url(path), ct);
            if (!res.IsSuccessStatusCode) { Log.W($"GET {path} -> {(int)res.StatusCode}"); return null; }
            return JsonNode.Parse(await res.Content.ReadAsStringAsync(ct));
        }
        catch (Exception e) { Log.W($"GET {path}: {e.Message}"); return null; }
    }
    public static async Task<byte[]?> Bytes(string path, CancellationToken ct = default)
    {
        if (_http == null) return null;
        try
        {
            using var res = await _http.GetAsync(Url(path), ct);
            return res.IsSuccessStatusCode ? await res.Content.ReadAsByteArrayAsync(ct) : null;
        }
        catch (Exception e) { Log.W($"GET {path}: {e.Message}"); return null; }
    }
    public static Task<JsonNode?> Post(string path, JsonNode? body) => Send(HttpMethod.Post, path, body);
    public static Task<JsonNode?> Put(string path, JsonNode? body) => Send(HttpMethod.Put, path, body);

    static async Task<JsonNode?> Send(HttpMethod m, string path, JsonNode? body)
    {
        if (_http == null) return null;
        using var req = new HttpRequestMessage(m, Url(path));
        req.Headers.Add("X-CSRF-Token", Csrf);
        req.Content = new StringContent(body?.ToJsonString() ?? "{}", Encoding.UTF8, "application/json");
        try
        {
            using var res = await _http.SendAsync(req);
            var txt = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode) { Log.W($"{m} {path} -> {(int)res.StatusCode}"); return null; }
            return string.IsNullOrWhiteSpace(txt) ? new JsonObject() : JsonNode.Parse(txt);
        }
        catch (Exception e) { Log.W($"{m} {path}: {e.Message}"); return null; }
    }

    /// <summary>Any call, with the server's own message when it refuses (the web's ApiError). Paths may be written as on the web: /api/… and /svc/….</summary>
    public static async Task<(JsonNode? data, string error, int status)> Call(string method, string path, JsonNode? body = null, HttpContent? raw = null, CancellationToken ct = default)
    {
        if (_http == null) return (null, "Not connected.", 0);
        using var req = new HttpRequestMessage(new HttpMethod(method), Url(path));
        if (method != "GET") { req.Headers.Add("X-CSRF-Token", Csrf); req.Headers.Add("X-GA-Media", "1"); if (path.Contains("/taskmgr/")) req.Headers.Add("X-TM", "1"); if (path.Contains("/svc/")) foreach (var h in SvcHeaders) req.Headers.TryAddWithoutValidation(h, "1"); req.Content = raw ?? new StringContent(body?.ToJsonString() ?? "{}", Encoding.UTF8, "application/json"); }
        try
        {
            using var res = await (raw != null ? _slow! : _http).SendAsync(req, ct); var txt = await res.Content.ReadAsStringAsync(ct);
            JsonNode? j = null; try { j = string.IsNullOrWhiteSpace(txt) ? new JsonObject() : JsonNode.Parse(txt); } catch { }
            if (res.IsSuccessStatusCode) return (j ?? new JsonObject(), "", (int)res.StatusCode);
            Log.W($"{method} {path.Split('?')[0]} -> {(int)res.StatusCode}");
            var m = j is JsonObject o ? o.Txt("detail", o.Txt("error")) : "";
            if (m == "" || m.StartsWith("[") || m.StartsWith("{")) m = (int)res.StatusCode switch { 401 => "Sign in again.", 403 => "You don't have access to this.", 404 => "Not found.", 422 => "Check the form: something is missing or not valid.", _ => $"The server could not do that ({(int)res.StatusCode})." };
            return (j, m, (int)res.StatusCode);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return (null, "Cancelled.", 0); }
        catch (Exception e) { Log.W($"{method} {path.Split('?')[0]}: {e.Message}"); return (null, "No connection to the dashboard.", 0); }
    }
    /// <summary>The signed-in connection itself, for answers that arrive piece by piece (KILO) and for speed tests. The session is only ever sent to the dashboard's own address.</summary>
    public static HttpClient Http => _slow!;
    static readonly string[] SvcHeaders = { "X-GA-Tix", "X-GA-Files" };

    static readonly SemaphoreSlim PrefsGate = new(1, 1);
    /// <summary>Changes the profile: applied here at once, then re-read from the server, changed and saved, so edits made in a browser meanwhile are kept.</summary>
    public static async Task EditPrefs(Action<JsonObject> edit)
    {
        static JsonObject Prefs(JsonObject me) { if (me["prefs"] is not JsonObject p) me["prefs"] = p = new JsonObject(); return p; }
        if (Me == null) return;
        edit(Prefs(Me));
        await PrefsGate.WaitAsync();
        try
        {
            if (await Get("/me") is not JsonObject fresh || fresh["user"] == null) return;
            var p = Prefs(fresh); edit(p);
            await Put("/me/prefs", new JsonObject { ["data"] = p.DeepClone() });
        }
        finally { PrefsGate.Release(); }
    }

    /// <summary>The wallpaper service (dash-media). It takes the session plus the X-GA-Media header a cross-site form cannot send.</summary>
    public static async Task<JsonNode?> Media(string path, HttpContent content, CancellationToken ct = default)
    {
        if (_http == null) return null;
        using var req = new HttpRequestMessage(HttpMethod.Post, Url("/app/svc/media/wall/" + path)) { Content = content };
        req.Headers.Add("X-GA-Media", "1"); req.Headers.Add("X-CSRF-Token", Csrf);
        try
        {
            using var res = await _slow!.SendAsync(req, ct);
            var txt = await res.Content.ReadAsStringAsync(ct);
            JsonNode? j = null; try { j = JsonNode.Parse(txt); } catch { }
            if (!res.IsSuccessStatusCode) { Log.W($"media {path.Split('?')[0]} -> {(int)res.StatusCode}"); return new JsonObject { ["error"] = j.Txt("error", $"The server refused it ({(int)res.StatusCode}).") }; }
            return j ?? new JsonObject();
        }
        catch (Exception e) { Log.W($"media: {e.Message}"); return new JsonObject { ["error"] = "No connection to the dashboard." }; }
    }
    /// <summary>An endless answer (a camera's live picture), read while it arrives. Null when it was refused.</summary>
    public static async Task<System.IO.Stream?> Stream(string path, CancellationToken ct)
    {
        if (_slow == null) return null; var r = await _slow.GetAsync(Url(path), HttpCompletionOption.ResponseHeadersRead, ct); if (r.IsSuccessStatusCode) return await r.Content.ReadAsStreamAsync(ct); Log.W($"stream -> {(int)r.StatusCode}"); r.Dispose(); return null;
    }
    /// <summary>Saves a dashboard file to disk without holding it in memory.</summary>
    public static async Task<bool> Download(string path, string file, CancellationToken ct = default)
    {
        if (_slow == null) return false;
        var tmp = file + ".part";
        try
        {
            using var res = await _slow.GetAsync(Url(path), HttpCompletionOption.ResponseHeadersRead, ct);
            if (!res.IsSuccessStatusCode) return false;
            await using (var o = System.IO.File.Create(tmp)) await res.Content.CopyToAsync(o, ct);
            System.IO.File.Move(tmp, file, true);
            return true;
        }
        catch (Exception e) { Log.W("download: " + e.Message); try { System.IO.File.Delete(tmp); } catch { } return false; }
    }

    /// <summary>The person's level for an area, as the web's store.tsx: none &lt; read &lt; modify &lt; full.</summary>
    public static bool Can(string area, string need = "read")
    {
        static int R(string? s) => s switch { "read" => 1, "modify" => 2, "full" => 3, _ => 0 };
        return R(Me?["perms"]?[area]?.GetValue<string>()) >= R(need);
    }
    public static JsonObject User => Me?["user"] as JsonObject ?? new JsonObject();
    public static string Txt(this JsonNode? n, string key, string dflt = "")
    {
        try { var v = n?[key]; return v is JsonValue jv && jv.TryGetValue<string>(out var s) ? s : v?.ToString() ?? dflt; } catch { return dflt; }
    }
    public static double Dbl(this JsonNode? n, string key, double dflt = 0)
    {
                // numbers read from the server, numbers put in by a page (int, long, decimal), and numbers sent as text
        try { if (n?[key] is JsonValue v) { if (v.TryGetValue<double>(out var d)) return d; if (v.TryGetValue<int>(out var i)) return i; if (v.TryGetValue<long>(out var l)) return l; if (v.TryGetValue<decimal>(out var m)) return (double)m; if (v.TryGetValue<string>(out var s) && double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var p)) return p; } } catch { }
        return dflt;
    }
    public static bool IsOn(this JsonNode? n, string key) { try { return n?[key] is JsonValue jv && jv.TryGetValue<bool>(out var b) && b; } catch { return false; } }
    /// <summary>The objects of a list, without nulls.</summary>
    public static List<JsonNode> Rows(this JsonNode? n, string key) { var l = new List<JsonNode>(); foreach (var x in n.List(key)) if (x != null) l.Add(x); return l; }
    public static int Num(this JsonNode? n, string key) => (int)n.Dbl(key);
    public static JsonArray List(this JsonNode? n, string key) => n?[key] as JsonArray ?? new JsonArray();
}

public static class Log
{
    public static void I(string s) => Godot.GD.Print("[nexus] " + s);
    public static void W(string s) => Godot.GD.PushWarning("[nexus] " + s);
}
