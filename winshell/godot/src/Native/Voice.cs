// Voice messages: recording with Windows' own recorder (m4a) and playing them with Windows' own player, which knows the
// webm/opus notes the web chat makes. Everything stays in the person's temp folder and is removed after use.
using System;
using System.IO;
using System.Threading.Tasks;
using Nexus.Shell.Data;

namespace Nexus.Shell.Native;

public static class Voice
{
    public static string Dir { get { var d = Path.Combine(Path.GetTempPath(), "NexusChat"); Directory.CreateDirectory(d); return d; } }
    /// <summary>The note that plays now ("" = none), how far it is and how long it is, in seconds.</summary>
    public static string Playing { get; private set; } = ""; public static bool Recording { get; private set; }
#if WINDOWS
    static Windows.Media.Playback.MediaPlayer? _p; static Windows.Media.Capture.MediaCapture? _cap; static string _file = "";
    public static (double at, double len, bool on) Now { get { try { var s = _p?.PlaybackSession; return s == null ? (0, 0, false) : (s.Position.TotalSeconds, s.NaturalDuration.TotalSeconds, s.PlaybackState == Windows.Media.Playback.MediaPlaybackState.Playing); } catch (Exception) { return (0, 0, false); } } }
    static async Task Begin(string file)
    {
        var f = await Windows.Storage.StorageFile.GetFileFromPathAsync(file); _p ??= new Windows.Media.Playback.MediaPlayer { AudioCategory = Windows.Media.Playback.MediaPlayerAudioCategory.Communications };
        _p.CommandManager.IsEnabled = false; _p.Source = Windows.Media.Core.MediaSource.CreateFromStorageFile(f); _p.Play();
    }
    static void Halt() { if (_p != null) { _p.Pause(); _p.Source = null; } }
    static void Hold(bool pause) { if (pause) _p?.Pause(); else _p?.Play(); }
    public static void Seek(double s) { if (_p != null) _p.PlaybackSession.Position = TimeSpan.FromSeconds(s); }
    /// <summary>Starts recording the default microphone. "" or what is wrong.</summary>
    public static async Task<string> Record()
    {
        if (Recording) return ""; try
        {
            var cap = new Windows.Media.Capture.MediaCapture(); await cap.InitializeAsync(new Windows.Media.Capture.MediaCaptureInitializationSettings { StreamingCaptureMode = Windows.Media.Capture.StreamingCaptureMode.Audio, MediaCategory = Windows.Media.Capture.MediaCategory.Speech });
            var folder = await Windows.Storage.StorageFolder.GetFolderFromPathAsync(Dir); var f = await folder.CreateFileAsync($"voice-{DateTime.Now:HHmmss}.m4a", Windows.Storage.CreationCollisionOption.GenerateUniqueName);
            await cap.StartRecordToStorageFileAsync(Windows.Media.MediaProperties.MediaEncodingProfile.CreateM4a(Windows.Media.MediaProperties.AudioEncodingQuality.Medium), f); _cap = cap; _file = f.Path; Recording = true; return "";
        }
        catch (UnauthorizedAccessException) { return "The microphone is blocked. Allow desktop apps to use it in Windows' privacy settings."; }
        catch (Exception e) { Log.W("microphone: " + e.GetType().Name + " " + e.HResult.ToString("x")); return "No microphone was found, or another program is using it."; }
    }
    /// <summary>Stops and gives the recorded file, "" when it was cancelled.</summary>
    public static async Task<string> Stop(bool cancel)
    {
        if (!Recording || _cap == null) return ""; Recording = false; var f = _file; try { await _cap.StopRecordAsync(); } catch (Exception) { cancel = true; } _cap.Dispose(); _cap = null; if (cancel) { Drop(f); return ""; } return f;
    }
#else
    static DateTime _t;
    public static (double at, double len, bool on) Now => Playing == "" ? (0, 0, false) : ((DateTime.Now - _t).TotalSeconds % 12, 12, true);
    static Task Begin(string file) { _t = DateTime.Now; return Task.CompletedTask; }
    static void Halt() { }
    static void Hold(bool pause) { }
    public static void Seek(double s) { }
    public static Task<string> Record() => Task.FromResult("Recording works on the Windows desktop only.");
    public static Task<string> Stop(bool cancel) { Recording = false; return Task.FromResult(""); }
#endif
    public static void Drop(string f) { try { if (f.StartsWith(Dir)) File.Delete(f); } catch (Exception) { } }
    /// <summary>Plays or pauses a voice note of the chat. "" or what went wrong.</summary>
    public static async Task<string> Toggle(string url)
    {
        if (Playing == url) { Hold(Now.on); return ""; } Quiet();
        var ext = Path.GetExtension(url.Split('?')[^1]).ToLowerInvariant(); if (ext.Length is < 3 or > 5) ext = ".webm"; var b = await Api.Bytes(url); if (b == null) return "This voice message could not be loaded.";
        var f = Path.Combine(Dir, "play-" + Guid.NewGuid().ToString("n")[..8] + ext); await File.WriteAllBytesAsync(f, b); Playing = url; try { await Begin(f); return ""; } catch (Exception e) { Log.W("voice: " + e.GetType().Name); Playing = ""; return "This voice message could not be played."; }
    }
    public static void Quiet() { if (Playing == "") return; Playing = ""; Halt(); try { foreach (var f in Directory.GetFiles(Dir, "play-*")) File.Delete(f); } catch (Exception) { } }
}
