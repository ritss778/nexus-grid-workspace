// Entry point: window set-up, scaling, services, then the desktop.
using System;
using System.Collections.Generic;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell;

public partial class Main : Control
{
    double _t;
    bool _shot;

    static System.Threading.Mutex? _only;                // held for as long as the shell runs

    public override void _Ready()
    {
        Env.Parse();
        if (Env.Windows)
        {
            _only = new System.Threading.Mutex(true, @"Local\NexusShellDesktop", out bool first);
            if (!first) try { first = _only.WaitOne(4000); } catch (System.Threading.AbandonedMutexException) { first = true; }      // the old one may still be closing
            if (!first) { Log.I("the desktop is already running in this session"); GetTree().Quit(); return; }
        }
        var win = GetWindow();
        win.Title = "NEXUS Shell";
        if (Env.Windows)
        {
            Displays.UndoLeftover();
            Screens.Fit(win, DisplayServer.GetPrimaryScreen());
        }
        else if (Env.Args.TryGetValue("size", out var sz))
        {
            var p = sz.Split('x');
            win.Size = new Vector2I(int.Parse(p[0]), int.Parse(p[1]));
            if (float.TryParse(Env.Args.GetValueOrDefault("scale", "1"), System.Globalization.CultureInfo.InvariantCulture, out var sc)) win.ContentScaleFactor = sc;
        }
        Icons.Scale = win.ContentScaleFactor;
        var (b, r, i, s) = Env.Server();
        Api.Configure(b, r, i, s);
        var shell = new ShellView(); AddChild(shell);
        AddChild(new Screens(shell));
    }

    double _tr; int _fd; ulong _fp; TimeSpan _cpu;       // --trace: how often the desktop is drawn
    public override void _Process(double delta)
    {
        if (Env.Args.ContainsKey("trace")) { _tr += delta; if (_tr > 5) { Log.I($"drawn {(Engine.GetFramesDrawn() - _fd) / _tr:0.0}/s, loops {(Engine.GetProcessFrames() - _fp) / _tr:0.0}/s, cpu {(System.Diagnostics.Process.GetCurrentProcess().TotalProcessorTime - _cpu).TotalSeconds / _tr:0.00} cores"); _tr = 0; _fd = Engine.GetFramesDrawn(); _fp = Engine.GetProcessFrames(); _cpu = System.Diagnostics.Process.GetCurrentProcess().TotalProcessorTime; } }
        if (Env.Shot == "" || _shot) return;
        _t += delta;
        if (!Env.Args.ContainsKey("trace")) OS.LowProcessorUsageMode = false;
        if (_t < Env.ShotDelay) return;
        _shot = true;
        GetViewport().GetTexture().GetImage().SavePng(Env.Shot);
        int n = 1; foreach (var c in GetTree().Root.FindChildren("*", "Window", true, false)) if (c is Window w && c is (SideScreen or SnipEditor or SnipCard or SnipStage or SnipBar or SnipPin)) w.GetViewport().GetTexture().GetImage().SavePng(Env.Shot.Replace(".png", $"-{n++}.png"));
        var sb = new System.Text.StringBuilder(); void Walk(Node x) { if (x is Control { Visible: false }) return; var t = x switch { Label l => l.Text, RichTextLabel r => r.GetParsedText(), LineEdit e => "⌨ " + e.PlaceholderText + "\n" + e.Text, TextEdit e => "⌨ " + e.PlaceholderText + "\n" + e.Text, Button b => b.Text, _ => "" }; if (t.Trim() != "") sb.AppendLine(t.Trim()); foreach (var c in x.GetChildren()) Walk(c); }
        foreach (var h in GetTree().Root.FindChildren("*", "ScrollContainer", true, false)) if (h is Pages.PageHost) Walk(h);
        System.IO.File.WriteAllText(Env.Shot.Replace(".png", ".txt"), sb.ToString());        // the page's words, to compare with the web page
        Log.I($"shot saved, {Engine.GetFramesPerSecond()} fps");
        GetTree().Quit();
    }
}
