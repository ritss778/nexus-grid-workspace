// NEXUS Shell <-> NEXUS Agent: one JSON object per line over a local named pipe (never over the network).
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace Nexus.Common;

public static class PipeProto
{
    public const string Name = "NexusShellAgent";
    public const int MaxLine = 256 * 1024;
    public static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public static async Task<JsonObject?> ReadAsync(Stream s, CancellationToken ct)
    {
        var buf = new List<byte>(512);
        var one = new byte[1];
        while (true)
        {
            int n = await s.ReadAsync(one.AsMemory(0, 1), ct).ConfigureAwait(false);
            if (n == 0) return null;
            if (one[0] == (byte)'\n') break;
            buf.Add(one[0]);
            if (buf.Count > MaxLine) throw new InvalidDataException("line too long");
        }
        try { return JsonNode.Parse(Encoding.UTF8.GetString(buf.ToArray())) as JsonObject; }
        catch (JsonException) { return new JsonObject(); }
    }

    public static async Task WriteAsync(Stream s, JsonObject o, CancellationToken ct)
    {
        var b = Encoding.UTF8.GetBytes(o.ToJsonString() + "\n");
        await s.WriteAsync(b, ct).ConfigureAwait(false);
        await s.FlushAsync(ct).ConfigureAwait(false);
    }

    public static string Str(this JsonNode? n, string key, string dflt = "") =>
        n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonValue jv && jv.TryGetValue<string>(out var s) ? s : dflt;
    public static bool Bool(this JsonNode? n, string key, bool dflt = false) =>
        n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonValue jv && jv.TryGetValue<bool>(out var b) ? b : dflt;
    public static int Int(this JsonNode? n, string key, int dflt = 0)
    {
        if (n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonValue jv)
        {
            if (jv.TryGetValue<int>(out var i)) return i;
            if (jv.TryGetValue<long>(out var l)) return (int)Math.Clamp(l, int.MinValue, int.MaxValue);
            if (jv.TryGetValue<double>(out var d)) return (int)d;
        }
        return dflt;
    }
    public static long Long(this JsonNode? n, string key, long dflt = 0)
    {
        if (n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonValue jv)
        {
            if (jv.TryGetValue<long>(out var l)) return l;
            if (jv.TryGetValue<double>(out var d)) return (long)d;
        }
        return dflt;
    }
    public static JsonObject Obj(this JsonNode? n, string key) =>
        n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonObject jo ? jo : new JsonObject();
    public static JsonArray Arr(this JsonNode? n, string key) =>
        n is JsonObject o && o.TryGetPropertyValue(key, out var v) && v is JsonArray ja ? ja : new JsonArray();
}
