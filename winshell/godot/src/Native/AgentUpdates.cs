// Pipe helpers for Windows updates and drivers, kept separate so Native/Agent.cs does not need to be edited.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;

namespace Nexus.Shell.Native;

public static class AgentUpdates
{
    public static async Task<JsonObject> GetStateAsync()
    {
        if (!Env.Windows) return PreviewState();
        var res = await Agent.Call(new JsonObject { ["op"] = "updates_state" }, 15000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "KILO-Shell Agent is not answering right now." };
    }

    public static async Task<JsonObject> CheckUpdatesAsync()
    {
        if (!Env.Windows) return PreviewState();
        var res = await Agent.Call(new JsonObject { ["op"] = "updates_list" }, 120000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "KILO-Shell Agent did not finish checking for updates." };
    }

    public static async Task<JsonObject> InstallUpdatesAsync(IEnumerable<string> ids)
    {
        var arr = new JsonArray(ids.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => (JsonNode)JsonValue.Create(s)!).ToArray());
        if (!Env.Windows)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = "Installing updates only works on Windows.",
            };
        }
        var res = await Agent.Call(new JsonObject { ["op"] = "updates_install", ["ids"] = arr }, 600000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "KILO-Shell Agent did not finish installing updates." };
    }

    public static async Task<JsonObject> ListDriversAsync()
    {
        if (!Env.Windows) return PreviewDrivers();
        var res = await Agent.Call(new JsonObject { ["op"] = "drivers_list" }, 60000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "Could not read installed drivers from KILO-Shell Agent." };
    }

    public static async Task<JsonObject> InstallDriversAsync()
    {
        if (!Env.Windows)
        {
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = "Installing drivers only works on Windows.",
            };
        }
        var res = await Agent.Call(new JsonObject { ["op"] = "drivers_install" }, 900000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "Could not start the driver update." };
    }

    public static async Task<JsonObject> PostponeRestartAsync(int minutes = 60)
    {
        if (!Env.Windows)
            return new JsonObject { ["ok"] = true, ["postponed_until"] = DateTime.UtcNow.AddMinutes(minutes).ToString("o") };
        var res = await Agent.Call(new JsonObject { ["op"] = "updates_restart_postpone", ["minutes"] = minutes }, 10000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "Could not postpone the restart." };
    }

    public static async Task<JsonObject> RestartNowAsync()
    {
        if (!Env.Windows)
            return new JsonObject { ["ok"] = false, ["error"] = "Restart is only available on Windows." };
        var res = await Agent.Call(new JsonObject { ["op"] = "updates_restart_now" }, 10000);
        return res ?? new JsonObject { ["ok"] = false, ["error"] = "Could not restart this PC." };
    }

    static JsonObject PreviewState() => new()
    {
        ["ok"] = true,
        ["preview"] = true,
        ["busy"] = false,
        ["phase"] = "idle",
        ["message"] = "Preview mode on Linux.",
        ["percent"] = 0,
        ["pending_restart"] = false,
        ["last_search"] = "",
        ["updates"] = new JsonArray(),
        ["history"] = new JsonArray(),
    };

    static JsonObject PreviewDrivers() => new()
    {
        ["ok"] = true,
        ["preview"] = true,
        ["devices"] = new JsonArray(),
        ["problems"] = new JsonArray(),
        ["device_count"] = 0,
        ["problem_count"] = 0,
        ["sdio"] = new JsonObject
        {
            ["status"] = "not_installed",
            ["message"] = "Preview mode on Linux. Driver checks run on Windows.",
        },
    };
}
