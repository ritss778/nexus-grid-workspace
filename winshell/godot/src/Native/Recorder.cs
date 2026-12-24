// Records a part of the screen as MP4 (H.264), with the PC's sound and/or the microphone. Windows does the encoding, on the
// graphics chip where it has an encoder.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Godot;

namespace Nexus.Shell.Native;

public sealed class Recorder
{
    public string File = "", Error = ""; readonly Stopwatch _clock = new(); volatile bool _stop; Task? _run;
    public double Seconds => _clock.Elapsed.TotalSeconds; public bool Paused => !_clock.IsRunning; public Action? Ended;
    public void Pause(bool on) { if (on) _clock.Stop(); else _clock.Start(); }
    public Task Stop() { _stop = true; return _run ?? Task.CompletedTask; }
#if WINDOWS
    const int Fps = 30; ScreenGrab? _grab; SoundTap? _pc, _mic; long _frame, _sound;
    /// <summary>"" or why it cannot start.</summary>
    public async Task<string> Start(Rect2I area, bool pcSound, bool mic)
    {
        try
        {
            var (w, h) = ScreenGrab.Fit(area.Size.X, area.Size.Y, 1920); if (w < 64 || h < 64) return "Choose a larger part of the screen."; _grab = new ScreenGrab(area, w, h, true);
            if (pcSound) _pc = SoundTap.Open(true); if (mic) { _mic = SoundTap.Open(false); if (_mic == null) Error = "No microphone was found; recording without it."; } bool snd = _pc != null || _mic != null;
            var vp = Windows.Media.MediaProperties.VideoEncodingProperties.CreateUncompressed(Windows.Media.MediaProperties.MediaEncodingSubtypes.Bgra8, (uint)w, (uint)h); vp.FrameRate.Numerator = Fps; vp.FrameRate.Denominator = 1; vp.Properties[new Guid("644b4e48-1e02-4516-b0eb-c01ca9d49ac6")] = (uint)(w * 4);       // MF_MT_DEFAULT_STRIDE: the first row is the top one
            var video = new Windows.Media.Core.VideoStreamDescriptor(vp); var audio = snd ? new Windows.Media.Core.AudioStreamDescriptor(Windows.Media.MediaProperties.AudioEncodingProperties.CreatePcm(48000, 2, 16)) : null;
            var src = audio != null ? new Windows.Media.Core.MediaStreamSource(video, audio) : new Windows.Media.Core.MediaStreamSource(video); src.BufferTime = TimeSpan.Zero; src.CanSeek = false; src.Starting += (_, a) => a.Request.SetActualStartPosition(TimeSpan.Zero); src.SampleRequested += Sample;
            var p = Windows.Media.MediaProperties.MediaEncodingProfile.CreateMp4(Windows.Media.MediaProperties.VideoEncodingQuality.HD1080p); p.Video.Width = (uint)w; p.Video.Height = (uint)h; p.Video.FrameRate.Numerator = Fps; p.Video.FrameRate.Denominator = 1; p.Video.Bitrate = (uint)Math.Clamp(w * (long)h * 4, 1_500_000, 10_000_000); if (!snd) p.Audio = null;
            File = Snap.Fresh(true); var folder = await Windows.Storage.StorageFolder.GetFolderFromPathAsync(System.IO.Path.GetDirectoryName(File)); var f = await folder.CreateFileAsync(System.IO.Path.GetFileName(File), Windows.Storage.CreationCollisionOption.ReplaceExisting); var o = await f.OpenAsync(Windows.Storage.FileAccessMode.ReadWrite);
            var t = new Windows.Media.Transcoding.MediaTranscoder { HardwareAccelerationEnabled = true, VideoProcessingAlgorithm = Windows.Media.Transcoding.MediaVideoProcessingAlgorithm.Default }; var ready = await t.PrepareMediaStreamSourceTranscodeAsync(src, o, p); if (!ready.CanTranscode) { o.Dispose(); Clean(); return $"Windows cannot record on this PC ({ready.FailureReason})."; }
            _clock.Start(); _run = Task.Run(async () => { try { await ready.TranscodeAsync(); } catch (Exception e) { Error = "The recording ended unexpectedly."; Data.Log.W($"recording: {e.HResult:x} {e.Message}"); } finally { try { o.Dispose(); } catch { } _clock.Stop(); Clean(); Ended?.Invoke(); } }); return "";
        }
        catch (Exception e) { Clean(); Data.Log.W($"recording: {e.HResult:x} {e.Message}"); return "The recording could not start."; }
    }
    readonly object _g = new();          // a picture may still be taken while the recording ends
    void Clean() { lock (_g) { _grab?.Dispose(); _grab = null; } _pc?.Dispose(); _mic?.Dispose(); _pc = _mic = null; }
    void Sample(Windows.Media.Core.MediaStreamSource s, Windows.Media.Core.MediaStreamSourceSampleRequestedEventArgs a)
    {
        var r = a.Request; var d = r.GetDeferral(); bool video = r.StreamDescriptor is Windows.Media.Core.VideoStreamDescriptor; _ = Task.Run(() =>
        {
            try
            {
                double at = video ? _frame / (double)Fps : _sound / 48000.0 + 0.02; while (!_stop && Seconds < at) Thread.Sleep(Math.Clamp((int)((at - Seconds) * 1000), 1, 20)); if (_stop) { r.Sample = null; return; }
                if (video)
                {
                    long now = Math.Max(_frame, (long)(Seconds * Fps)); byte[]? c; lock (_g) c = (byte[]?)_grab?.Take()?.Clone(); if (c == null) { r.Sample = null; return; } var m = Windows.Media.Core.MediaStreamSample.CreateFromBuffer(System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions.AsBuffer(c), TimeSpan.FromSeconds(now / (double)Fps)); m.Duration = TimeSpan.FromSeconds(1.0 / Fps); r.Sample = m; _frame = now + 1;        // a slow PC skips pictures, the time stays right
                }
                else
                {
                    const int n = 960; var mix = new int[n * 2]; _pc?.Add(mix); _mic?.Add(mix); var b = new byte[n * 4]; for (int i = 0; i < mix.Length; i++) BitConverter.TryWriteBytes(b.AsSpan(i * 2), (short)Math.Clamp(mix[i], short.MinValue, short.MaxValue));
                    var m = Windows.Media.Core.MediaStreamSample.CreateFromBuffer(System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions.AsBuffer(b), TimeSpan.FromSeconds(_sound / 48000.0)); m.Duration = TimeSpan.FromSeconds(n / 48000.0); r.Sample = m; _sound += n;
                }
            }
            catch (Exception e) { Data.Log.W("recording: " + e.Message); r.Sample = null; }
            finally { d.Complete(); }
        });
    }

    /// <summary>Sound as 48 kHz stereo: what the speakers play, or the microphone.</summary>
    sealed class SoundTap : IDisposable
    {
        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnum { [PreserveSig] int EnumAudioEndpoints(int f, int m, out IntPtr c); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice d); }
        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
        [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IClient
        {
            [PreserveSig] int Initialize(int mode, uint flags, long dur, long per, ref WAVE f, IntPtr s); [PreserveSig] int GetBufferSize(out uint n); [PreserveSig] int GetStreamLatency(out long l); [PreserveSig] int GetCurrentPadding(out uint n); [PreserveSig] int IsFormatSupported(int m, ref WAVE f, out IntPtr c);
            [PreserveSig] int GetMixFormat(out IntPtr f); [PreserveSig] int GetDevicePeriod(out long d, out long m); [PreserveSig] int Start(); [PreserveSig] int Stop(); [PreserveSig] int Reset(); [PreserveSig] int SetEventHandle(IntPtr h); [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
        }
        [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICapture { [PreserveSig] int GetBuffer(out IntPtr d, out uint n, out uint flags, IntPtr p, IntPtr q); [PreserveSig] int ReleaseBuffer(uint n); [PreserveSig] int GetNextPacketSize(out uint n); }
        [StructLayout(LayoutKind.Sequential, Pack = 2)] struct WAVE { public ushort tag, ch; public uint rate, bytes; public ushort align, bits, extra; }
        IClient? _c; ICapture? _r; readonly System.Collections.Generic.Queue<short> _q = new(); volatile bool _end;
        public static SoundTap? Open(bool speakers)
        {
            try
            {
                var e = (IEnum)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"))!)!; if (e.GetDefaultAudioEndpoint(speakers ? 0 : 1, 0, out var d) != 0) return null; var id = typeof(IClient).GUID; if (d.Activate(ref id, 23, IntPtr.Zero, out var o) != 0) return null; var c = (IClient)o; var f = new WAVE { tag = 1, ch = 2, rate = 48000, bytes = 192000, align = 4, bits = 16 };
                if (c.Initialize(0, (speakers ? 0x00020000u : 0) | 0x80000000 | 0x08000000, 2_000_000, 0, ref f, IntPtr.Zero) != 0) return null; var ic = typeof(ICapture).GUID; if (c.GetService(ref ic, out var r) != 0 || c.Start() != 0) return null; var t = new SoundTap { _c = c, _r = (ICapture)r }; new Thread(t.Pump) { IsBackground = true, Name = "NEXUS-GRID sound tap" }.Start(); return t;
            }
            catch (Exception e) { Data.Log.W("sound: " + e.Message); return null; }
        }
        void Pump()
        {
            var b = new short[48000]; while (!_end) { try { while (_r!.GetNextPacketSize(out var n) == 0 && n > 0) { if (_r.GetBuffer(out var p, out n, out var fl, IntPtr.Zero, IntPtr.Zero) != 0) break; int k = Math.Min((int)n * 2, b.Length); if ((fl & 2) != 0) Array.Clear(b, 0, k); else Marshal.Copy(p, b, 0, k); _r.ReleaseBuffer(n); lock (_q) { for (int i = 0; i < k; i++) _q.Enqueue(b[i]); while (_q.Count > 48000) _q.Dequeue(); } } } catch { break; } Thread.Sleep(8); }
            try { _c!.Stop(); } catch { }
        }
        public void Add(int[] mix) { lock (_q) for (int i = 0; i < mix.Length && _q.Count > 0; i++) mix[i] += _q.Dequeue(); }
        public void Dispose() => _end = true;
    }
#else
    public Task<string> Start(Rect2I area, bool pcSound, bool mic) { _clock.Start(); File = "preview.mp4"; return Task.FromResult(""); }
#endif
}
