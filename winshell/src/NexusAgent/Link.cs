// The live link to the dashboard: enrolment (once), then one WebSocket kept open. The server's TLS key is pinned.
using System.Net.Http.Json;
using System.Net.Security;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json.Nodes;
using Nexus.Common;

namespace Nexus.Agent;

static class Log
{
    static readonly object Gate = new();
    public static void Write(string msg)
    {
        try
        {
            lock (Gate)
            {
                var f = Path.Combine(Config.DataDir, "agent.log");
                if (File.Exists(f) && new FileInfo(f).Length > 2_000_000) File.Move(f, f + ".1", true);
                File.AppendAllText(f, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {msg}{Environment.NewLine}");
            }
        }
        catch { }
    }
}

static class Pin
{
    /// <summary>Accept the server only if its public key is one we pinned (the LAN certificate is self-signed).</summary>
    public static bool Check(object? sender, X509Certificate? cert, X509Chain? chain, SslPolicyErrors errors)
    {
        if (cert == null) return false;
        using var c2 = new X509Certificate2(cert);
        var spki = Convert.ToBase64String(SHA256.HashData(c2.PublicKey.ExportSubjectPublicKeyInfo()));
        var pins = Config.Pins;
        if (pins.Length == 0) return errors == SslPolicyErrors.None;
        foreach (var p in pins)
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(p), Encoding.ASCII.GetBytes(spki))) return true;
        Log.Write($"TLS pin mismatch: server key {spki} is not pinned");
        return false;
    }
}

sealed class Link
{
    readonly Func<JsonObject, Task<JsonNode?>> _onRequest;
    readonly Func<JsonObject, Task> _onPolicy;
    readonly Func<JsonObject> _hello, _heartbeat;
    readonly Func<JsonObject> _inventory;
    ClientWebSocket? _ws;
    readonly SemaphoreSlim _send = new(1, 1);
    public bool Connected => _ws?.State == WebSocketState.Open;

    public Link(Func<JsonObject, Task<JsonNode?>> onRequest, Func<JsonObject, Task> onPolicy, Func<JsonObject> hello, Func<JsonObject> heartbeat, Func<JsonObject> inventory)
    { _onRequest = onRequest; _onPolicy = onPolicy; _hello = hello; _heartbeat = heartbeat; _inventory = inventory; }

    static HttpClient Http() => new(new SocketsHttpHandler
    {
        SslOptions = new SslClientAuthenticationOptions { RemoteCertificateValidationCallback = Pin.Check },
        ConnectTimeout = TimeSpan.FromSeconds(15),
    }) { Timeout = TimeSpan.FromSeconds(40) };

    public static async Task<bool> EnrollAsync(CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(Config.DeviceId) && !string.IsNullOrEmpty(Config.Secret)) return true;
        var token = Config.EnrollToken;
        if (string.IsNullOrEmpty(token)) { Log.Write("not enrolled: no enrolment token (MSI property ENROLLTOKEN or Group Policy)"); return false; }
        using var http = Http();
        var body = new JsonObject
        {
            ["token"] = token,
            ["hostname"] = Environment.MachineName,
            ["machine_id"] = Config.MachineId,
            ["domain"] = System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().DomainName,
            ["os"] = Inventory.OsName(),
            ["agent_ver"] = Config.Version,
        };
        using var res = await http.PostAsync(Config.Server + "/app/api/winctl/agent/enroll",
            new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"), ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) { Log.Write($"enrolment refused: {(int)res.StatusCode} {text[..Math.Min(200, text.Length)]}"); return false; }
        var j = JsonNode.Parse(text);
        Config.Set("DeviceId", j.Str("device_id"));
        Config.Secret = j.Str("secret");
        Config.Set("Division", j.Str("division"));
        Config.Set("EnrollToken", null);                     // used up: never kept on the PC
        Log.Write($"enrolled as {j.Str("device_id")} (division '{j.Str("division")}')");
        return true;
    }

    public async Task RunAsync(CancellationToken ct)
    {
        int backoff = 5;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (!await EnrollAsync(ct)) { await Task.Delay(TimeSpan.FromMinutes(2), ct); continue; }
                using var ws = new ClientWebSocket();
                ws.Options.RemoteCertificateValidationCallback = Pin.Check;
                ws.Options.SetRequestHeader("Authorization", $"NexusDevice {Config.DeviceId}.{Config.Secret}");
                ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(25);
                var url = "wss://" + Config.Server["https://".Length..] + "/app/api/winctl/agent/ws";
                await ws.ConnectAsync(new Uri(url), ct);
                _ws = ws;
                backoff = 5;
                Log.Write("connected to the dashboard");
                await SendAsync(_hello(), ct);
                await SendAsync(_inventory(), ct);
                using var beat = CancellationTokenSource.CreateLinkedTokenSource(ct);
                _ = Task.Run(async () =>
                {
                    int n = 0;
                    while (!beat.IsCancellationRequested)
                    {
                        await Task.Delay(TimeSpan.FromSeconds(30), beat.Token);
                        await SendAsync(_heartbeat(), beat.Token);
                        if (++n % 720 == 0) await SendAsync(_inventory(), beat.Token);     // every 6 hours
                    }
                }, beat.Token);
                try { await ReceiveLoop(ws, ct); } finally { beat.Cancel(); }          // also after a lost connection, or the old heartbeat would go on beside the new one
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (WebSocketException e) when (e.Message.Contains("4401") || e.Message.Contains("403"))
            {
                Log.Write("the dashboard refused this PC's secret: enrolling again on the next token");
                Config.Set("Secret", null); Config.Set("DeviceId", null);
            }
            catch (Exception e) { Log.Write($"link: {e.GetType().Name}: {e.Message}"); }
            _ws = null;
            await Task.Delay(TimeSpan.FromSeconds(backoff + Random.Shared.Next(0, 5)), ct).ContinueWith(_ => { });
            backoff = Math.Min(backoff * 2, 120);
        }
    }

    async Task ReceiveLoop(ClientWebSocket ws, CancellationToken ct)
    {
        var buf = new byte[64 * 1024];
        using var ms = new MemoryStream();
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            ms.SetLength(0);
            WebSocketReceiveResult r;
            do
            {
                r = await ws.ReceiveAsync(buf, ct);
                if (r.MessageType == WebSocketMessageType.Close)
                {
                    Log.Write($"dashboard closed the link ({(int?)r.CloseStatus} {r.CloseStatusDescription})");
                    if ((int?)r.CloseStatus is 4401 or 4403) { Config.Set("Secret", null); Config.Set("DeviceId", null); }
                    return;
                }
                ms.Write(buf, 0, r.Count);
                if (ms.Length > 8 * 1024 * 1024) throw new InvalidDataException("message too large");
            } while (!r.EndOfMessage);
            JsonObject? m;
            try { m = JsonNode.Parse(Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length)) as JsonObject; } catch { continue; }
            if (m == null) continue;
            switch (m.Str("t"))
            {
                case "policy": _ = Task.Run(() => _onPolicy(m.Obj("body")), ct); break;
                case "req": _ = Task.Run(() => Answer(m, ct), ct); break;
            }
        }
    }

    async Task Answer(JsonObject m, CancellationToken ct)
    {
        var id = m.Long("id");
        JsonObject res;
        try { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = true, ["data"] = await _onRequest(m) }; }
        catch (OpError e) { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = e.Status, ["error"] = e.Message }; }
        catch (UnauthorizedAccessException) { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = 403, ["error"] = "Windows refused access to that item." }; }
        catch (FileNotFoundException) { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = 404, ["error"] = "Not found." }; }
        catch (DirectoryNotFoundException) { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = 404, ["error"] = "Folder not found." }; }
        catch (IOException e) { res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = 409, ["error"] = e.Message }; }
        catch (Exception e) { Log.Write($"request {m.Str("op")}: {e}"); res = new JsonObject { ["t"] = "res", ["id"] = id, ["ok"] = false, ["status"] = 500, ["error"] = "The PC hit an error." }; }
        try { await SendAsync(res, ct); } catch { }
    }

    public async Task SendAsync(JsonObject o, CancellationToken ct)
    {
        var ws = _ws;
        if (ws == null || ws.State != WebSocketState.Open) return;
        var b = Encoding.UTF8.GetBytes(o.ToJsonString());
        await _send.WaitAsync(ct);
        try { await ws.SendAsync(b, WebSocketMessageType.Text, true, ct); }
        finally { _send.Release(); }
    }

    public Task EventAsync(string kind, JsonObject detail) =>
        SendAsync(new JsonObject { ["t"] = "event", ["kind"] = kind, ["detail"] = detail }, CancellationToken.None);
}

sealed class OpError : Exception
{
    public int Status { get; }
    public OpError(int status, string msg) : base(msg) { Status = status; }
}
