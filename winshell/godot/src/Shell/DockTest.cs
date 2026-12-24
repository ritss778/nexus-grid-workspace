#if !WINDOWS
// Checks the dock with made-up pointer events (preview build only): --click=docktest prints PASS or FAIL per line.
using System;
using System.Linq;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Data;
using Godot;

namespace Nexus.Shell.Shell;

public static class DockTest
{
    static Dock D => ShellView.I!.Dock!;
    static void Is(string what, bool ok) => GD.Print($"[dock] {(ok ? "PASS" : "FAIL")} {what}");
    static async Task Wait(double s) => await D.ToSignal(D.GetTree().CreateTimer(s), SceneTreeTimer.SignalName.Timeout);
    static void Move(Vector2 p, bool held = false) => Input.ParseInputEvent(new InputEventMouseMotion { Position = p, GlobalPosition = p, ButtonMask = held ? MouseButtonMask.Left : 0 });
    static void Button(Vector2 p, bool down, MouseButton b = MouseButton.Left) => Input.ParseInputEvent(new InputEventMouseButton { Position = p, GlobalPosition = p, ButtonIndex = b, Pressed = down, ButtonMask = down && b == MouseButton.Left ? MouseButtonMask.Left : 0 });
    static string[] Ids => DockPrefs.Apps().Select(a => a.Str("id")).ToArray();
    static Vector2 At(string id) { var r = D.Spot(id); return r.GetCenter(); }
    static async Task Drag(Vector2 a, Vector2 b) { Move(a); await Wait(0.3); Button(a, true); await Wait(0.05); for (int i = 1; i <= 12; i++) { Move(a.Lerp(b, i / 12f), true); await Wait(0.03); } Button(b, false); await Wait(0.4); }

    public static async void Run()
    {
        DockPrefs.Reset(); ShellView.I!.DockChanged(); await Wait(0.6); Is("starts at the bottom, always shown", DockPrefs.Edge == "bottom" && Dock.Reserve > 60 && !D.Gone);
        foreach (var edge in new[] { "bottom", "left", "right" })
        {
            DockPrefs.Reset(); DockPrefs.Edge = edge; ShellView.I.DockChanged(); await Wait(0.6); var r = D.PillRect; var z = D.Size; Is(edge + ": lies inside the screen, centred", new Rect2(Vector2.Zero, z).Encloses(r) && (edge == "bottom" ? Math.Abs(r.GetCenter().X - z.X / 2) < 2 : Math.Abs(r.GetCenter().Y - z.Y / 2) < 2));
            var was = Ids; string first = was[0], third = was[2]; await Drag(At(first), At(third)); Is(edge + ": dragging moves an icon", Ids[0] != first && Ids.Length == was.Length && Array.IndexOf(Ids, first) is 1 or 2); Is(edge + ": a drag does not open the app", ShellView.I.Path == "/");
            var n = Ids.Length; var inward = edge switch { "left" => new Vector2(260, 0), "right" => new Vector2(-260, 0), _ => new Vector2(0, -260) }; var gone = Ids[1]; await Drag(At(gone), At(gone) + inward); Is(edge + ": dragging off removes it", Ids.Length == n - 1 && !Ids.Contains(gone));
            DockPrefs.Restore(gone); D.Restyle(); await Wait(0.2); Is(edge + ": it can be put back", Ids.Contains(gone)); Move(z / 2); await Wait(0.3);
            DockPrefs.Show = "auto"; ShellView.I.DockChanged(); await Wait(1.4); Is(edge + ": hides by itself", D.Gone && Dock.InsetLeft + Dock.InsetRight == 0); var edgeAt = edge switch { "left" => new Vector2(1, z.Y / 2), "right" => new Vector2(z.X - 2, z.Y / 2), _ => new Vector2(z.X / 2, z.Y - 2) };
            Move(edgeAt); await Wait(0.8); Is(edge + ": comes back at the edge", !D.Gone && D.Hovering); Move(z / 2); await Wait(1.4); Is(edge + ": hides again", D.Gone);
            DockPrefs.Show = "off"; ShellView.I.DockChanged(); await Wait(0.3); Move(edgeAt); await Wait(0.3); Is(edge + ": off means off", !D.Visible && !D.Hovering); DockPrefs.Show = "always"; ShellView.I.DockChanged(); await Wait(0.4); Is(edge + ": and on again", D.Visible && !D.Gone);
            Move(At(Ids[0])); await Wait(0.3); Button(At(Ids[0]), true, MouseButton.Right); await Wait(0.3); Is(edge + ": right click opens its menu", Overlay.I.IsOpen("dock")); Overlay.I.CloseAll(); await Wait(0.5);
        }
        DockPrefs.Reset(); for (int i = 0; i < 40; i++) DockPrefs.PinPage($"/p{i}", $"Page {i}", "globe"); DockPrefs.Icon = 64; ShellView.I.DockChanged(); await Wait(0.6); Is("45 icons still fit on the screen", D.PillRect.Size.X <= D.Size.X);
        DockPrefs.Edge = "left"; ShellView.I.DockChanged(); await Wait(0.6); Is("also on the side", D.PillRect.Size.Y <= D.Size.Y);
        Local.Set("dock-pins", "[{\"id\":\"x\",\"kind\":\"exe\",\"target\":\"C:\\\\Windows\\\\System32\\\\cmd.exe\",\"name\":\"x\"},{\"id\":\"y\",\"kind\":\"url\",\"target\":\"https://evil.example/\",\"name\":\"y\"}]"); Is("a hand-made pin for a program or another site is refused", !Ids.Contains("x") && !Ids.Contains("y"));
        Local.Set("dock-pins", "{broken"); Local.Set("dock-icon", "9999"); Local.Set("dock-edge", "nowhere"); ShellView.I.DockChanged(); await Wait(0.4); Is("damaged settings fall back to normal", DockPrefs.Icon == 64 && DockPrefs.Edge == "bottom" && Ids.Length > 0);
        DockPrefs.Reset(); ShellView.I.DockChanged(); await Wait(0.4); var m0 = Mathf.RoundToInt(D.PillRect.Size.X); Is("reset brings the standard dock back", DockPrefs.Icon == 50 && m0 > 0); GD.Print("[dock] END");
    }
}
#endif
