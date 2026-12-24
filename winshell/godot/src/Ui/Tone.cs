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
    /// <summary>Settings of this PC: all sounds on or off, how loud (0–100), which kind, and the tone for critical alerts.</summary>
    public static bool On { get => Data.Local.Get("ga-sound-on", "1") != "0"; set => Data.Local.Set("ga-sound-on", value ? "1" : "0"); }
    public static double Volume { get => double.TryParse(Data.Local.Get("ga-sound-vol"), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) ? Math.Clamp(v, 0, 100) : 70; set => Data.Local.Set("ga-sound-vol", value.ToString(System.Globalization.CultureInfo.InvariantCulture)); }
    public static string Style { get => Data.Local.Get("ga-sound-style", "chime"); set => Data.Local.Set("ga-sound-style", value); }
    public static bool Chime { get => Data.Local.Get("ga-notify-sound", "1") != "0"; set => Data.Local.Set("ga-notify-sound", value ? "1" : "0"); }

    /// <summary>One short sound: "message", "alert", "hand", "snap", "key" or one from the Settings page.</summary>
    public static void Play(string id)
    {
        if (!On || Volume <= 0) return;
        if (id is "hand" or "snap" or "key") { var p = Player(id); if (p != null) { p.VolumeDb = (float)Mathf.LinearToDb(Volume / 70); p.Finished += p.QueueFree; } return; }
        Cue(id);
    }
    /// <summary>The sound itself, also when sounds are off (the Test buttons).</summary>
    public static void Cue(string id)
    {
        if (Engine.GetMainLoop() is not SceneTree tree) return;
        const int rate = 44100;
        double f1 = id switch
        {
            "alert" => 880, "success" => 523.25, "toggle" => 440,
            "kilo" => 659.25, "message" => 587.33, _ => 523.25,
        };
        double f2 = id switch
        {
            "alert" => 659.25, "success" => 783.99, "toggle" => 440,
            "kilo" => 987.77, "message" => 880, _ => 659.25,
        };
        double pitchMul = Style switch { "bell" => 1.2, "minimal" => 0.85, _ => 1.0 };
        int ms = Style == "minimal" ? 65 : id == "toggle" ? 45 : 135;
        int samples = Math.Max(1, rate * ms / 1000);
        var pcm = new byte[samples * 2];
        double amp = Volume / 100 * (Style == "minimal" ? 0.18 : 0.28);
        int half = samples / 2;

        for (int i = 0; i < samples; i++)
        {
            double t = (double)i / rate;
            double freq = (i < half ? f1 : f2) * pitchMul;
            double env = Math.Sin(Math.PI * i / samples);
            double wave = Style == "bell"
                ? (Math.Sin(2 * Math.PI * freq * t) + 0.35 * Math.Sin(4 * Math.PI * freq * t)) * 0.75
                : Math.Sin(2 * Math.PI * freq * t);
            short s = (short)Math.Clamp(wave * env * amp * 32767.0, short.MinValue, short.MaxValue);
            pcm[i * 2] = (byte)(s & 0xff);
            pcm[i * 2 + 1] = (byte)((s >> 8) & 0xff);
        }

        var wav = new AudioStreamWav
        {
            Format = AudioStreamWav.FormatEnum.Format16Bits,
            MixRate = rate,
            Stereo = false,
            LoopMode = AudioStreamWav.LoopModeEnum.Disabled,
            Data = pcm,
        };
        var player = new AudioStreamPlayer { Stream = wav }; player.Finished += player.QueueFree; tree.Root.AddChild(player); player.Play();
    }
    /// <summary>The ringing goes quiet while KILO speaks.</summary>
    public static void Duck(bool on) { if (GodotObject.IsInstanceValid(_ring)) _ring!.VolumeDb = on ? -20 : 0; }
    /// <summary>The tone that goes on until it is replaced: "ring", "back" or "" for silence.</summary>
    public static void Ring(string what)
    {
        if (what == _what) return; _what = what; if (GodotObject.IsInstanceValid(_ring)) _ring!.QueueFree(); _ring = what == "" ? null : Player(what);
    }
}
