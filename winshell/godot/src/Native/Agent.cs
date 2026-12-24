// Talks to KILO-Shell Agent (the SYSTEM service) over the local pipe: IT policy, emergency exit, brightness, Wi-Fi switch, metrics.
// The policy decides which apps the dock offers and which hardware switches a person may use; the agent enforces it again.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Common;

namespace Nexus.Shell.Native;

public static class Agent
{
    static NamedPipeClientStream? _pipe;
    static readonly SemaphoreSlim Gate = new(1, 1);
    public static JsonObject Policy { get; private set; } = Fallback();
    public static bool Exempt { get; private set; }
    public static bool Online { get; private set; }
    public static bool PinSet { get; private set; }
    public static bool Reachable { get; private set; }
    public static string Host { get; private set; } = Environment.MachineName;
    /// <summary>Raised on a background thread after every refresh.</summary>
    public static event Action? Changed;

    /// <summary>Used only until the agent answers (or if it is missing): the Office template, everything else locked down.</summary>
    static JsonObject Fallback() => (JsonObject)JsonNode.Parse("""
    {"dock":{"allow_unlisted":false,"apps":[
      {"id":"files","name":"Files","kind":"shell","target":"files","icon":"folder"},
      {"id":"snip","name":"Snipping tool","kind":"shell","target":"snip","icon":"scissors"},
      {"id":"brave","name":"Brave","kind":"exe","target":"%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe","icon":"globe"},
      {"id":"dashboard","name":"NEXUS-GRID","kind":"url","target":"DASHBOARD","icon":"home"},
      {"id":"settings","name":"Settings","kind":"shell","target":"settings","icon":"sliders"}]},
     "hardware":{"max_volume":100,"mute_lock":false,"wifi":"user","bluetooth":"user","brightness":"user"},
     "software":{"kiosk":"standard","allow_power":["lock","signout","sleep","restart","shutdown"]}}
    """.Replace("DASHBOARD", Env.Dashboard + "/"))!;

    public static async Task<JsonObject?> Call(JsonObject req, int timeoutMs = 8000)
    {
        if (!Env.Windows) return null;
        await Gate.WaitAsync();
        try
        {
            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    if (_pipe == null || !_pipe.IsConnected)
                    {
                        _pipe?.Dispose();
                        _pipe = new NamedPipeClientStream(".", PipeProto.Name, PipeDirection.InOut, PipeOptions.Asynchronous);
                        await _pipe.ConnectAsync(1500);
                    }
                    using var cts = new CancellationTokenSource(timeoutMs);
                    await PipeProto.WriteAsync(_pipe, req, cts.Token);
                    var res = await PipeProto.ReadAsync(_pipe, cts.Token);
                    Reachable = res != null;
                    return res;
                }
                catch (Exception) { _pipe?.Dispose(); _pipe = null; Reachable = false; }
            }
            return null;
        }
        finally { Gate.Release(); }
    }

    public static async Task Refresh()
    {
        var r = await Task.Run(() => Call(new JsonObject { ["op"] = "hello" }));
        if (r != null && r.Bool("ok"))
        {
            var pol = r.Obj("policy"); if (pol.Count > 0) Policy = pol;
            Exempt = r.Bool("exempt"); Online = r.Bool("online"); PinSet = r.Bool("pin_set"); StoreApps = r.Arr("store_apps").OfType<JsonObject>().ToList(); Host = r.Str("host", Host);
        }
        Changed?.Invoke();
    }

    static JsonObject Shop() => new() { ["id"] = "page:/store", ["name"] = "KILO Store", ["kind"] = "url", ["target"] = Env.App("home") + "/store", ["icon"] = "kilo-store" };
    /// <summary>Programs installed from KILO Store that this person can open: they join the dock.</summary>
    public static List<JsonObject> StoreApps { get; private set; } = new();
    public static JsonObject Hw => Policy.Obj("hardware");
    public static JsonObject Sw => Policy.Obj("software");
    public static HashSet<string> Power { get { var a = Sw.Arr("allow_power").Select(n => n?.ToString() ?? "").ToHashSet(); return a.Count > 0 ? a : new() { "lock", "signout", "sleep", "restart", "shutdown" }; } }
    /// <summary>The policy's dock apps that this PC can really open (a program whose file is missing is left out).</summary>
    public static List<JsonObject> DockApps => Policy.Obj("dock").Arr("apps").OfType<JsonObject>().Append(Shop()).Concat(StoreApps).Where(a => a.Str("kind") != "exe" || !Env.Windows || File.Exists(Programs.ExePath(a))).ToList();
}
