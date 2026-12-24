// Emergency exit (Ctrl+Alt+Shift+E): IT types the emergency PIN; KILO-Shell Agent checks it against the salted hash it holds
// (5 tries, then 15 minutes locked), tells the dashboard, and lifts the restrictions for 15 minutes. The shell never sees the
// hash, keeps the PIN only while it is being typed, and works without the network.
using System;
using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class Emergency : PanelContainer
{
    static Palette P => Tokens.P; VBoxContainer _v = null!; Label _msg = null!; Field1 _pin = null!; bool _busy; public Action? Close; static Timer? _relock;
    public Emergency() { AddThemeStyleboxOverride("panel", Overlay.SheetBox(18, 24)); }
    public static void Open()
    {
        if (Overlay.I.IsOpen("emergency")) return; Overlay.I.CloseAll(); Overlay.Layer? l = null; var e = new Emergency { Close = () => l?.Close() }; var s = Overlay.I.Size;
        l = Overlay.I.Show("emergency", e, new Rect2((s - new Vector2(440, 280)) / 2, new Vector2(440, 0)), s / 2, true); Callable.From(() => { if (IsInstanceValid(e._pin)) e._pin.GrabFocus(); }).CallDeferred();
    }
    Label Wrap(string t, float size, Color c) { var l = K.Text(t, size, c); l.AutowrapMode = TextServer.AutowrapMode.WordSmart; return l; }
    public override void _Ready()
    {
        _v = K.V(14); AddChild(_v); Title("lucide:triangle-alert", P.Warn, "Emergency exit"); _v.AddChild(Wrap("For IT only. Every use is recorded in the dashboard.", 13, P.Muted));
        _pin = new Field1("Emergency PIN", 15, "", true).Boxed(); _pin.MaxLength = 64; _pin.TextSubmitted += _ => Go(); _v.AddChild(_pin); _msg = Wrap("", 13, P.Crit); _msg.Visible = false; _v.AddChild(_msg);
        var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.End; r.AddChild(Parts.Btn("Cancel", null, () => Close?.Invoke())); r.AddChild(Parts.Btn("Unlock", null, Go, true)); _v.AddChild(r);
    }
    void Title(string icon, Color c, string text) { var r = K.H(10); r.AddChild(Icons.Rect(icon, 22, c).Center()); r.AddChild(K.Text(text, 19, P.Text, 700)); _v.AddChild(r); }
    void Say(string t) { _msg.Text = t; _msg.Visible = t != ""; }
    void Go() => _ = Unlock();
    async Task Unlock()
    {
        if (_busy || _pin.Text == "") return; _busy = true; var pin = _pin.Text; _pin.Text = ""; Say("");
        try
        {
            var r = await Agent.Call(new JsonObject { ["op"] = "breakglass", ["pin"] = pin }, 15000); if (!IsInstanceValid(this)) return;
            if (r == null) { Say("KILO-Shell Agent isn't answering. Restart the PC, or ask IT to sign in with an admin account."); return; } if (!r.Bool("ok")) { Say(r.Str("error", "Wrong PIN.")); _pin.GrabFocus(); return; } Tools(r.Int("minutes", 15));
        }
        finally { _busy = false; }
    }
    void Tools(int minutes)
    {
        Keys.Locked = false; foreach (var c in _v.GetChildren()) { _v.RemoveChild(c); c.QueueFree(); } Title("lucide:lock-open", P.Ok, $"Unlocked for {minutes} minutes"); var g = new GridContainer { Columns = 2 }; g.AddThemeConstantOverride("h_separation", 8); g.AddThemeConstantOverride("v_separation", 8); _v.AddChild(g);
        void Add(string icon, string label, string action, Action run) { var b = Parts.Btn(label, icon, () => _ = Do(action, run)); b.SizeFlagsHorizontal = SizeFlags.ExpandFill; b.CustomMinimumSize = new Vector2(190, 38); g.AddChild(b); }
        static void Start(string exe, string verb = "") => Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, Verb = verb });
        Add("lucide:folder-open", "File Explorer", "explorer", () => Start("explorer.exe")); Add("lucide:activity", "Task Manager", "taskmgr", () => Start("taskmgr.exe")); Add("lucide:terminal", "Admin PowerShell", "admin-powershell", () => Start("powershell.exe", "runas"));
        Add("lucide:rotate-ccw", "Restart KILO-Shell", "restart-shell", Power.RestartShell); Add("lucide:log-out", "Sign out", "signout", Power.SignOut); Add("lucide:x", "Close", "close", () => Close?.Invoke());
        _v.AddChild(Wrap("Admin PowerShell asks for an IT administrator's password (Windows UAC).", 12, P.Muted)); _msg = Wrap("", 13, P.Crit); _msg.Visible = false; _v.AddChild(_msg);
        if (IsInstanceValid(_relock)) _relock!.QueueFree(); _relock = new Timer { OneShot = true, WaitTime = minutes * 60, Autostart = true }; _relock.Timeout += () => { Keys.Locked = !Agent.Exempt; Overlay.I.Toast("The emergency window has ended"); }; GetTree().Root.AddChild(_relock);        // a second unlock starts the time again
    }
    async Task Do(string action, Action run) { var r = await Agent.Call(new JsonObject { ["op"] = "breakglass_action", ["action"] = action }); if (r != null && !r.Bool("ok")) { Say(r.Str("error")); return; } try { run(); if (action != "close" && action != "restart-shell") Close?.Invoke(); } catch (Exception e) { Say(e.Message); } }
}
