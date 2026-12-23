// The desktop's own short sounds, made here instead of shipped as files: a soft two-note "new message", the ring of an
// incoming call and the waiting tone of an outgoing one (web: ChatStore blip, lib/tone.ts).
using System;
using System.Collections.Generic;
using Godot;

namespace Nexus.Shell.Ui;

public static class Tone
{
    const int Rate = 44100; static readonly Dictionary<string, AudioStreamWav> Made = new(); static AudioStreamPlayer? _ring; static string _what = "";

    static AudioStreamWav Wave(double secs, bool loop, params (double at, double len, double hz, double vol)[] notes)
    {
        int n = (int)(secs * Rate); var f = new double[n];
        foreach (var (at, len, hz, vol) in notes) { int a = (int)(at * Rate), c = (int)(len * Rate); for (int i = 0; i < c && a + i < n; i++) { double t = i / (double)Rate, env = Math.Min(1, t / 0.015) * Math.Min(1, (len - t) / 0.08); f[a + i] += Math.Sin(2 * Math.PI * hz * t) * vol * env; } }
        var b = new byte[n * 2]; for (int i = 0; i < n; i++) { short s = (short)(Math.Clamp(f[i], -1, 1) * 32767); b[i * 2] = (byte)s; b[i * 2 + 1] = (byte)(s >> 8); }
        return new AudioStreamWav { Format = AudioStreamWav.FormatEnum.Format16Bits, MixRate = Rate, Data = b, LoopMode = loop ? AudioStreamWav.LoopModeEnum.Forward : AudioStreamWav.LoopModeEnum.Disabled, LoopEnd = n };
    }
    static AudioStreamWav Get(string id)
    {
        if (Made.TryGetValue(id, out var s)) return s;
        return Made[id] = id switch
        {
            "ring" => Wave(3, true, (0, 0.38, 523.25, 0.16), (0, 0.38, 659.25, 0.12), (0.42, 0.38, 659.25, 0.16), (0.42, 0.38, 783.99, 0.12), (0.84, 0.5, 783.99, 0.16), (0.84, 0.5, 1046.5, 0.1)),
            "back" => Wave(4, true, (0, 1.0, 425, 0.1)),
            "snap" => Wave(0.16, false, (0, 0.03, 2400, 0.07), (0.05, 0.05, 1500, 0.06)),
            "key" => Wave(0.12, false, (0, 0.09, 880, 0.05)),
            "hand" => Wave(0.5, false, (0, 0.16, 784, 0.12), (0.12, 0.26, 1175, 0.1)),
            _ => Wave(0.3, false, (0, 0.17, 660, 0.09), (0.09, 0.17, 990, 0.09)),
        };
    }
    static AudioStreamPlayer? Player(string id)
    {
        if (Engine.GetMainLoop() is not SceneTree t) return null; var p = new AudioStreamPlayer { Stream = Get(id) }; t.Root.AddChild(p); p.Play(); return p;
    }
    /// <summary>One short sound: "message" or "hand".</summary>
    public static void Play(string id) { var p = Player(id); if (p != null) p.Finished += p.QueueFree; }
    /// <summary>The tone that goes on until it is replaced: "ring", "back" or "" for silence.</summary>
    public static void Ring(string what)
    {
        if (what == _what) return; _what = what; if (GodotObject.IsInstanceValid(_ring)) _ring!.QueueFree(); _ring = what == "" ? null : Player(what);
    }
}
