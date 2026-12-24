// How the desktop looks for this person. Colour, wallpaper and motion live in the dashboard profile (prefs.theme), so web and
// PC stay the same; a department design set by IT (layout.theme) applies underneath, and wins when it is locked.
// Light/dark, dimming and panel opacity belong to the device, as in the browser, and are kept in this Windows profile.
using System.Text.Json.Nodes;
using Godot;

namespace Nexus.Shell.Data;

public static class Look
{
    /// <summary>Raised when the wallpaper, dimming or colours change, for the windows on the other displays.</summary>
    public static event System.Action? Changed;
    public static void Notify() => Changed?.Invoke();
    const string File = "user://look.json";
    public static bool Dark = true;
    public static float Bright = 1, Dim = 0, GlassA = 0.78f;
    /// <summary>Text and controls larger or smaller than Windows' own scale (1 = the same).</summary>
    public static float Size = 1;
    public static bool Locked => Api.Me?["layout"]?["theme"].IsOn("lock") ?? false;

    static JsonNode? Theme(string key)
    {
        var dept = Api.Me?["layout"]?["theme"]?[key];
        return Locked ? dept : Api.Me?["prefs"]?["theme"]?[key] ?? dept;
    }
    static string? Str(string key) { var v = Theme(key)?.ToString(); return string.IsNullOrEmpty(v) ? null : v; }
    public static string? Accent => Colour(Str("accent"));
    public static string? Accent2 => Colour(Str("accent2"));
    public static bool HasOwnAccent => Api.Me?["prefs"]?["theme"].Txt("accent") is { Length: > 0 };
    public static string Wallpaper { get { var w = Str("wallpaper") ?? "off"; return w == "media:undefined" ? "off" : w; } }
    public static string Effects => Str("effects") ?? "full";
    static string? Colour(string? c) => c != null && System.Text.RegularExpressions.Regex.IsMatch(c, "^#[0-9a-fA-F]{6}$") ? c : null;

    /// <summary>Changes keys of prefs.theme in the person's dashboard profile.</summary>
    public static void Set(params (string key, JsonNode? value)[] changes)
    {
        _ = Api.EditPrefs(prefs =>
        {
            if (prefs["theme"] is not JsonObject th) prefs["theme"] = th = new JsonObject();
            foreach (var (k, v) in changes) { th.Remove(k); if (v != null) th[k] = v.DeepClone(); }
        });
    }

    public static void Load()
    {
        if (Env.Preview) { Dark = Env.Mode != "light"; return; }
        if (!FileAccess.FileExists(File)) return;
        try
        {
            var j = JsonNode.Parse(FileAccess.GetFileAsString(File));
            Dark = j.Txt("mode", "dark") != "light";
            Bright = Mathf.Clamp((float)j.Dbl("bright", 1), 0.35f, 1); Dim = Mathf.Clamp((float)j.Dbl("dim"), 0, 0.8f); GlassA = Mathf.Clamp((float)j.Dbl("glass", 0.78), 0.25f, 0.95f); Size = Mathf.Clamp((float)j.Dbl("size", 1), 0.9f, 1.3f);
        }
        catch (System.Exception e) { Log.W("look: " + e.Message); }
    }
    public static void Save()
    {
        using var f = FileAccess.Open(File, FileAccess.ModeFlags.Write);
        f?.StoreString(new JsonObject { ["mode"] = Dark ? "dark" : "light", ["bright"] = Bright, ["dim"] = Dim, ["glass"] = GlassA, ["size"] = Size }.ToJsonString());
    }
}
