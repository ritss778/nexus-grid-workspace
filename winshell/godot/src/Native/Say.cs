// KILO's voice: Windows' own speech (offline, nothing leaves the PC). Says who is calling and which meeting starts.
using System;
using System.Threading.Tasks;
using Nexus.Shell.Data;

namespace Nexus.Shell.Native;

public static class Say
{
    /// <summary>"KILO says out loud who is calling" (Settings, Sounds); on unless the person switched it off.</summary>
    public static bool On { get => Local.Get("kilo-say-calls", "1") != "0"; set => Local.Set("kilo-say-calls", value ? "1" : "0"); }
    static int _n;
#if WINDOWS
    static Windows.Media.Core.MediaSource? _src; static Windows.Media.SpeechSynthesis.SpeechSynthesisStream? _said; static Windows.Media.Playback.MediaPlayer? _p; static Windows.Media.SpeechSynthesis.SpeechSynthesizer? _s;
    public static async Task Out(string text)
    {
        if (!On || text == "") return; int n = ++_n; try
        {
            _s ??= new Windows.Media.SpeechSynthesis.SpeechSynthesizer(); var a = await _s.SynthesizeTextToStreamAsync(text); if (n != _n) { a.Dispose(); return; }
            _p ??= new Windows.Media.Playback.MediaPlayer { AudioCategory = Windows.Media.Playback.MediaPlayerAudioCategory.Alerts }; _p.CommandManager.IsEnabled = false; var old = _src; var said = _said; _said = a; _p.Source = _src = Windows.Media.Core.MediaSource.CreateFromStream(a, a.ContentType); old?.Dispose(); said?.Dispose(); _p.Play();
        }
        catch (Exception e) { Log.W("speech: " + e.GetType().Name + " " + e.HResult.ToString("x")); }
    }
    public static void Stop() { _n++; try { _p?.Pause(); } catch (Exception) { } }
#else
    public static Task Out(string text) { _n++; if (On && text != "") Log.I("KILO says: " + text); return Task.CompletedTask; }
    public static void Stop() => _n++;
#endif
}
