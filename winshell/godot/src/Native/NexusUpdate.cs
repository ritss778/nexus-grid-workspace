// New versions of KILO-Shell itself: the agent downloads and checks them; this side only shows it and passes on "install now".
using System;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Native;

public static class NexusUpdate
{
    static DateTime _next = DateTime.UtcNow.AddMinutes(3); static string _told = "";
    public static JsonObject State { get; private set; } = new();
    public static string Ready => State.Str("ready");
    /// <summary>Now and then: is a new version waiting? The person is told once per version; it installs by itself when the PC is locked or free.</summary>
    public static void Look()
    {
        if (!Env.Windows || DateTime.UtcNow < _next) return; _next = DateTime.UtcNow.AddMinutes(20);
        _ = Task.Run(async () =>
        {
            await Read(false); if (Ready == "" || Ready == _told) return; _told = Ready;
            Callable.From(() => Overlay.I?.Toast($"KILO-Shell {Ready} is ready. It installs by itself while this PC is locked or nobody is signed in", false, "Install now", Install)).CallDeferred();
        });
    }
    public static async Task Read(bool check) { var r = await Agent.Call(new JsonObject { ["op"] = "nexus_update", ["check"] = check }, check ? 900000 : 8000); if (r != null && r.Bool("ok")) State = r; }
    public static void Install() => Overlay.I?.Confirm("Install the new KILO-Shell now?", "The desktop closes and comes back by itself after about a minute. Your open programs stay open, but save your work first.", "Install", () => _ = Agent.Call(new JsonObject { ["op"] = "nexus_update_now" }, 60000));
}
