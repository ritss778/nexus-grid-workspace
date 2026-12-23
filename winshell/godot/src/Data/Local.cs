// What a page remembers on this PC only (the web's localStorage): the chosen site, cards or list, the translation language.
using System;
using System.Text.Json.Nodes;

namespace Nexus.Shell.Data;

public static class Local
{
    static JsonObject? _d; static string File => Godot.ProjectSettings.GlobalizePath("user://pages.json");
    static JsonObject D { get { if (_d != null) return _d; try { _d = JsonNode.Parse(System.IO.File.ReadAllText(File)) as JsonObject; } catch { } return _d ??= new JsonObject(); } }
    public static string Get(string key, string dflt = "") => D.Txt(key, dflt);
    public static void Set(string key, string value) { if (D.Txt(key) == value) return; D[key] = value; try { System.IO.File.WriteAllText(File, D.ToJsonString()); } catch (Exception e) { Log.W("local: " + e.Message); } }
}
