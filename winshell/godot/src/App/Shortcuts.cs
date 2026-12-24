// Every keyboard shortcut of the desktop, in one table. Rules:
//  - shortcuts work only while the desktop window has the focus; programs in front of it keep all their keys;
//  - nothing here may use a combination Windows owns (Reserved), so Windows behaves as people know it;
//  - Windows-key combinations that Explorer normally answers are answered with the SAME meaning (Win+E = Files, Win+D = desktop).
using System;
using System.Collections.Generic;
using System.Linq;

namespace Nexus.Shell;

public static class Shortcuts
{
    public static readonly Dictionary<string, string> Desktop = new()
    {
        ["Ctrl+K"] = "search", ["/"] = "page-search", ["["] = "sidebar", ["]"] = "overview", ["Shift+M"] = "mute", ["Shift+D"] = "dock", ["Shift+C"] = "calendar", ["Esc"] = "close", ["Alt+Left"] = "back", ["Alt+Right"] = "forward", ["F5"] = "refresh",
    };
    /// <summary>Explorer is not running under this shell, so these would do nothing; they keep their Windows meaning.</summary>
    public static readonly Dictionary<string, string> WindowsKey = new()
    {
        ["Win"] = "launcher", ["Win+E"] = "files", ["Win+D"] = "desktop", ["Win+S"] = "search", ["Win+Q"] = "search", ["Win+I"] = "quick", ["Win+A"] = "quick", ["Win+N"] = "notifications", ["Win+X"] = "power",
    };
    /// <summary>The snipping tool answers the keys of Windows' own one (which is not installed here), with the same meaning.</summary>
    public static readonly Dictionary<string, string> Snip = new()
    {
        ["PrintScreen"] = "snip", ["Win+Shift+S"] = "snip", ["Alt+PrintScreen"] = "snip-window", ["Win+PrintScreen"] = "snip-screen", ["Win+Shift+R"] = "snip-record", ["Win+Shift+T"] = "snip-text", ["Esc"] = "snip-esc",
    };
    /// <summary>Set by IT for recovery (asks for the emergency PIN).</summary>
    public const string Emergency = "Ctrl+Alt+Shift+E";

    public static readonly HashSet<string> Reserved = new()
    {
        "Alt+Tab", "Alt+Shift+Tab", "Ctrl+Alt+Tab", "Alt+Esc", "Alt+F4", "Alt+Space", "Alt+Enter", "Ctrl+Esc", "Ctrl+Shift+Esc", "Ctrl+Alt+Delete", "Alt+PrintScreen", "PrintScreen",
        "Ctrl+Shift", "Alt+Shift", "Ctrl+Space", "Shift+Space", "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Z", "Ctrl+Y", "Ctrl+A", "Ctrl+Insert", "Shift+Insert", "Shift+Delete", "F1", "F10", "Shift+F10", "F11",
        "Win+L", "Win+P", "Win+R", "Win+K", "Win+H", "Win+V", "Win+M", "Win+T", "Win+U", "Win+W", "Win+Tab", "Win+Space", "Win+Shift+S", "Win+Left", "Win+Right", "Win+Up", "Win+Down", "Win+Plus", "Win+Minus", "Win+Period", "Win+Ctrl+Enter", "Win+PrintScreen",
        "Ctrl+Alt+Shift+Win", "Ctrl+Win+Left", "Ctrl+Win+Right", "Ctrl+Win+D", "Ctrl+Win+F4",
    };
    public static IEnumerable<string> Clashes() => Desktop.Keys.Concat(WindowsKey.Keys).Append(Emergency).Where(Reserved.Contains);

    public static string Name(Godot.InputEventKey k)
    {
        var s = k.Keycode switch
        {
            Godot.Key.Escape => "Esc", Godot.Key.Slash => "/", Godot.Key.Bracketleft => "[", Godot.Key.Bracketright => "]",
            _ => k.Keycode.ToString(),
        };
        return (k.CtrlPressed ? "Ctrl+" : "") + (k.AltPressed ? "Alt+" : "") + (k.ShiftPressed ? "Shift+" : "") + (k.MetaPressed ? "Win+" : "") + s;
    }
}
