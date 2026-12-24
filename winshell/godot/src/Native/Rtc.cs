// Calls: joins the same LiveKit rooms as the browser through LiveKit's own native library (livekit_ffi, Apache-2.0).
// Microphone, echo cancelling and the speaker run inside that library; camera and screen pictures are handed to it from here.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Google.Protobuf;
using LiveKit.Proto;

namespace Nexus.Shell.Native;

/// <summary>The newest picture of one video track, as three planes (Y, U, V). Written by the library's thread, read by the window.</summary>
public sealed class RtcFeed
{
    public readonly object Gate = new(); public byte[] Y = [], U = [], V = []; public int W, H, Turn; public long Count;
    static void Plane(IntPtr src, int stride, int w, int h, ref byte[] dst) { if (dst.Length != w * h) dst = new byte[w * h]; if (stride == w) Marshal.Copy(src, dst, 0, w * h); else for (int r = 0; r < h; r++) Marshal.Copy(src + r * stride, dst, r * w, w); }
    public void Put(VideoBufferInfo b, int turn)
    {
        int w = (int)b.Width, h = (int)b.Height, cw = (w + 1) / 2, ch = (h + 1) / 2; if (w < 2 || h < 2 || b.Components.Count < 3) return;
        lock (Gate) { var c = b.Components; Plane((IntPtr)(long)c[0].DataPtr, (int)c[0].Stride, w, h, ref Y); Plane((IntPtr)(long)c[1].DataPtr, (int)c[1].Stride, cw, ch, ref U); Plane((IntPtr)(long)c[2].DataPtr, (int)c[2].Stride, cw, ch, ref V); W = w; H = h; Turn = turn; Count++; }
    }
    /// <summary>Our own camera arrives as NV12: brightness, then U and V alternating.</summary>
    public void PutNv12(byte[] d, int w, int h)
    {
        int cw = w / 2, ch = h / 2; if (d.Length < w * h * 3 / 2) return;
        lock (Gate) { if (Y.Length != w * h) Y = new byte[w * h]; if (U.Length != cw * ch) { U = new byte[cw * ch]; V = new byte[cw * ch]; } Buffer.BlockCopy(d, 0, Y, 0, w * h); for (int i = 0, o = w * h; i < cw * ch; i++, o += 2) { U[i] = d[o]; V[i] = d[o + 1]; } W = w; H = h; Turn = 0; Count++; }
    }
}

public sealed class RtcPerson(string id, string name, bool me)
{
    public readonly string Id = id; public readonly bool Me = me; public string Name = name == "" ? id : name; public bool Speaking; public int Bars = -1;
    internal sealed class Pub { public TrackSource Source; public bool Muted; public ulong Track, Stream; public RtcFeed? Feed; }
    internal readonly Dictionary<string, Pub> Pubs = new();
    Pub? Of(TrackSource s) => Pubs.Values.FirstOrDefault(p => p.Source == s);
    public bool Mic => Of(TrackSource.SourceMicrophone) is { Muted: false };
    public RtcFeed? Camera => Of(TrackSource.SourceCamera) is { Muted: false } p ? p.Feed : null;
    public RtcFeed? Screen => Of(TrackSource.SourceScreenshare) is { Muted: false } p ? p.Feed : null;
}

public sealed class Rtc
{
    // ---------- the library ----------
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void Callback(UIntPtr data, UIntPtr len);
    static unsafe delegate* unmanaged[Cdecl]<IntPtr, byte> _drop; static unsafe delegate* unmanaged[Cdecl]<byte*, int, out byte*, out UIntPtr, IntPtr> _request;
    static readonly Callback Cb = OnEvent; static bool _tried, _ok; static long _id; static readonly ConcurrentDictionary<ulong, TaskCompletionSource<FfiEvent>> Waiting = new(); static readonly ConcurrentDictionary<ulong, RtcFeed> Streams = new(); static Rtc? _now;
    /// <summary>False when the call library is missing (then calls open in the browser).</summary>
    public static unsafe bool Ready
    {
        get
        {
            if (_tried) return _ok; _tried = true; var name = Env.Windows ? "livekit_ffi.dll" : "liblivekit_ffi.so";
            foreach (var d in new[] { System.IO.Path.GetDirectoryName(Environment.ProcessPath ?? "") ?? "", AppContext.BaseDirectory, Env.Preview ? "/work/livekit" : "" })
            {
                if (d == "" || !System.IO.Path.IsPathRooted(d)) continue; var p = System.IO.Path.Combine(d, name); if (!System.IO.File.Exists(p) || !NativeLibrary.TryLoad(p, out var h)) continue;
                try
                {
                    _drop = (delegate* unmanaged[Cdecl]<IntPtr, byte>)NativeLibrary.GetExport(h, "livekit_ffi_drop_handle"); _request = (delegate* unmanaged[Cdecl]<byte*, int, out byte*, out UIntPtr, IntPtr>)NativeLibrary.GetExport(h, "livekit_ffi_request");
                    var init = (delegate* unmanaged[Cdecl]<IntPtr, byte, byte*, byte*, IntPtr>)NativeLibrary.GetExport(h, "livekit_ffi_initialize"); fixed (byte* a = "nexus\0"u8, v = "2.0\0"u8) init(Marshal.GetFunctionPointerForDelegate(Cb), 0, a, v); return _ok = true;
                }
                catch (Exception e) { Log.I("calls: library not usable: " + e.Message); }
            }
            return false;
        }
    }
    static unsafe FfiResponse Send(FfiRequest r)
    {
        var b = r.ToByteArray(); fixed (byte* p = b) { var h = _request(p, b.Length, out var d, out var n); try { return FfiResponse.Parser.ParseFrom(new ReadOnlySpan<byte>(d, (int)n)); } finally { _drop(h); } }
    }
    static unsafe void Drop(ulong h) { if (h != 0) _drop((IntPtr)(long)h); }
    static ulong Id() => (ulong)Interlocked.Increment(ref _id);
    static async Task<FfiEvent?> Ask(ulong id, FfiRequest r, int seconds = 20)
    {
        var t = new TaskCompletionSource<FfiEvent>(TaskCreationOptions.RunContinuationsAsynchronously); Waiting[id] = t;
        try { Send(r); return await Task.WhenAny(t.Task, Task.Delay(seconds * 1000)) == t.Task ? t.Task.Result : null; } finally { Waiting.TryRemove(id, out _); }
    }
    static unsafe void OnEvent(UIntPtr data, UIntPtr len)
    {
        try
        {
            var e = FfiEvent.Parser.ParseFrom(new ReadOnlySpan<byte>((void*)data, (int)len)); ulong id = 0;
            switch (e.MessageCase)
            {
                case FfiEvent.MessageOneofCase.VideoStreamEvent:
                    if (e.VideoStreamEvent.FrameReceived is { } f) { try { if (Streams.TryGetValue(e.VideoStreamEvent.StreamHandle, out var feed)) feed.Put(f.Buffer.Info, (int)f.Rotation); } finally { Drop(f.Buffer.Handle.Id); } }
                    return;
                case FfiEvent.MessageOneofCase.RoomEvent: _now?._events.Enqueue(e.RoomEvent); return;
                case FfiEvent.MessageOneofCase.Connect: id = e.Connect.AsyncId; break;
                case FfiEvent.MessageOneofCase.Disconnect: id = e.Disconnect.AsyncId; break;
                case FfiEvent.MessageOneofCase.PublishTrack: id = e.PublishTrack.AsyncId; break;
                case FfiEvent.MessageOneofCase.UnpublishTrack: id = e.UnpublishTrack.AsyncId; break;
                case FfiEvent.MessageOneofCase.PublishData: id = e.PublishData.AsyncId; break;
            }
            if (id != 0 && Waiting.TryRemove(id, out var t)) t.TrySetResult(e);
        }
        catch (Exception x) { Log.I("calls: " + x.Message); }
    }

    // ---------- one call ----------
    readonly ConcurrentQueue<RoomEvent> _events = new(); readonly List<ulong> _keep = new(); ulong _room, _local, _audio, _micSource, _micTrack; bool _closed; RtcVideoOut? _cam, _screen;
    public readonly Dictionary<string, RtcPerson> People = new(); public RtcPerson Me { get; private set; } = new("", "", true); public string State { get; private set; } = "connecting"; public bool HadOthers { get; private set; }
    public event Action? Changed; public event Action<RtcPerson, string>? Data; public event Action? Left;
    public IEnumerable<RtcPerson> Others => People.Values.Where(p => !p.Me);
    ulong Own(FfiOwnedHandle h) { lock (_keep) _keep.Add(h.Id); return h.Id; }

    public async Task<string> Connect(string url, string token)
    {
        if (!Ready) return "The call library is missing."; _now = this; var id = Id();
        var e = await Ask(id, new FfiRequest { Connect = new ConnectRequest { Url = url, Token = token, RequestAsyncId = id, Options = new RoomOptions { AutoSubscribe = true, AdaptiveStream = false, Dynacast = true, JoinRetries = 3 } } }, 30);
        if (e == null) return "no answer from the call server."; if (e.Connect.HasError && e.Connect.Error != "") return e.Connect.Error;
        var r = e.Connect.Result; _room = Own(r.Room.Handle); _local = Own(r.LocalParticipant.Handle); Me = new RtcPerson(r.LocalParticipant.Info.Identity, r.LocalParticipant.Info.Name, true); People[Me.Id] = Me;
        foreach (var p in r.Participants) { var x = Add(p.Participant); foreach (var t in p.Publications) Publish(x, t); }
        State = "connected"; Send(new FfiRequest { ReadyForRoomEvent = new ReadyForRoomEventRequest { RoomHandle = _room } }); if (_closed) { Close(); return ""; }
        Changed?.Invoke(); return "";
    }
    RtcPerson Add(OwnedParticipant p) { Own(p.Handle); HadOthers = true; if (!People.TryGetValue(p.Info.Identity, out var x)) People[p.Info.Identity] = x = new RtcPerson(p.Info.Identity, p.Info.Name, false); return x; }
    void Publish(RtcPerson p, OwnedTrackPublication t) { Own(t.Handle); p.Pubs[t.Info.Sid] = new RtcPerson.Pub { Source = t.Info.Source, Muted = t.Info.Muted }; }

    /// <summary>Hands over what happened since the last frame. Call it from the window's own thread.</summary>
    public void Pump()
    {
        bool any = false; while (_events.TryDequeue(out var e)) { if (_closed || e.RoomHandle != _room) continue; any = true; try { Handle(e); } catch (Exception x) { Log.I("calls: event " + e.MessageCase + ": " + x.Message); } } if (any) Changed?.Invoke();
    }
    unsafe void Handle(RoomEvent e)
    {
        RtcPerson? P(string id) => People.GetValueOrDefault(id);
        switch (e.MessageCase)
        {
            case RoomEvent.MessageOneofCase.ParticipantConnected: Add(e.ParticipantConnected.Info); break;
            case RoomEvent.MessageOneofCase.ParticipantDisconnected: { if (People.Remove(e.ParticipantDisconnected.ParticipantIdentity, out var p)) { foreach (var x in p.Pubs.Values) Stop(x); if (!Others.Any()) Left?.Invoke(); } break; }
            case RoomEvent.MessageOneofCase.TrackPublished: if (P(e.TrackPublished.ParticipantIdentity) is { } tp) Publish(tp, e.TrackPublished.Publication); break;
            case RoomEvent.MessageOneofCase.TrackUnpublished: if (P(e.TrackUnpublished.ParticipantIdentity) is { } tu && tu.Pubs.Remove(e.TrackUnpublished.PublicationSid, out var gone)) Stop(gone); break;
            case RoomEvent.MessageOneofCase.TrackSubscribed: Subscribe(P(e.TrackSubscribed.ParticipantIdentity), e.TrackSubscribed.Track); break;
            case RoomEvent.MessageOneofCase.TrackUnsubscribed: if (P(e.TrackUnsubscribed.ParticipantIdentity)?.Pubs.GetValueOrDefault(e.TrackUnsubscribed.TrackSid) is { } us) Stop(us); break;
            case RoomEvent.MessageOneofCase.TrackMuted: Mute(P(e.TrackMuted.ParticipantIdentity), e.TrackMuted.TrackSid, true); break;
            case RoomEvent.MessageOneofCase.TrackUnmuted: Mute(P(e.TrackUnmuted.ParticipantIdentity), e.TrackUnmuted.TrackSid, false); break;
            case RoomEvent.MessageOneofCase.ActiveSpeakersChanged: foreach (var p in People.Values) p.Speaking = e.ActiveSpeakersChanged.ParticipantIdentities.Contains(p.Id); break;
            case RoomEvent.MessageOneofCase.ConnectionQualityChanged: if (P(e.ConnectionQualityChanged.ParticipantIdentity) is { } q) q.Bars = e.ConnectionQualityChanged.Quality switch { ConnectionQuality.QualityExcellent => 3, ConnectionQuality.QualityGood => 2, ConnectionQuality.QualityPoor => 1, _ => 0 }; break;
            case RoomEvent.MessageOneofCase.ParticipantNameChanged: if (P(e.ParticipantNameChanged.ParticipantIdentity) is { } n && e.ParticipantNameChanged.Name != "") n.Name = e.ParticipantNameChanged.Name; break;
            case RoomEvent.MessageOneofCase.ConnectionStateChanged: State = e.ConnectionStateChanged.State switch { ConnectionState.ConnConnected => "connected", ConnectionState.ConnReconnecting => "reconnecting", _ => "disconnected" }; break;
            case RoomEvent.MessageOneofCase.Reconnecting: State = "reconnecting"; break;
            case RoomEvent.MessageOneofCase.Reconnected: State = "connected"; break;
            case RoomEvent.MessageOneofCase.Disconnected: State = "disconnected"; break;
            case RoomEvent.MessageOneofCase.DataPacketReceived:
                if (e.DataPacketReceived.User?.Data is { } d) { var text = ""; if (d.Data.DataLen is > 0 and < 65536) text = System.Text.Encoding.UTF8.GetString((byte*)d.Data.DataPtr, (int)d.Data.DataLen); Drop(d.Handle.Id); if (text != "" && P(e.DataPacketReceived.ParticipantIdentity) is { } from) Data?.Invoke(from, text); }
                break;
        }
    }
    void Mute(RtcPerson? p, string sid, bool on) { if (p?.Pubs.GetValueOrDefault(sid) is { } x) x.Muted = on; }
    void Subscribe(RtcPerson? p, OwnedTrack t)
    {
        if (p == null) { Drop(t.Handle.Id); return; } if (!p.Pubs.TryGetValue(t.Info.Sid, out var x)) p.Pubs[t.Info.Sid] = x = new RtcPerson.Pub { Source = t.Info.Kind == TrackKind.KindVideo ? TrackSource.SourceCamera : TrackSource.SourceMicrophone, Muted = t.Info.Muted };
        Stop(x); x.Track = t.Handle.Id; if (t.Info.Kind != TrackKind.KindVideo) return; x.Feed = new RtcFeed();
        var s = Send(new FfiRequest { NewVideoStream = new NewVideoStreamRequest { TrackHandle = x.Track, Type = VideoStreamType.VideoStreamNative, Format = VideoBufferType.I420, NormalizeStride = true, QueueSizeFrames = 1 } }); x.Stream = s.NewVideoStream.Stream.Handle.Id; Streams[x.Stream] = x.Feed;
    }
    static void Stop(RtcPerson.Pub x) { if (x.Stream != 0) { Streams.TryRemove(x.Stream, out _); Drop(x.Stream); x.Stream = 0; } if (x.Track != 0) { Drop(x.Track); x.Track = 0; } x.Feed = null; }

    // ---------- what we send ----------
    async Task<string> PublishOwn(ulong track, TrackSource src, RtcFeed? feed, bool screen)
    {
        var o = new TrackPublishOptions { Source = src, Simulcast = src == TrackSource.SourceCamera }; if (src == TrackSource.SourceCamera) o.VideoEncoding = new VideoEncoding { MaxBitrate = 1_700_000, MaxFramerate = 30 }; if (screen) o.VideoEncoding = new VideoEncoding { MaxBitrate = 3_000_000, MaxFramerate = 15 };
        var id = Id(); var e = await Ask(id, new FfiRequest { PublishTrack = new PublishTrackRequest { LocalParticipantHandle = _local, TrackHandle = track, Options = o, RequestAsyncId = id } }); if (e == null) return "no answer"; if (e.PublishTrack.HasError && e.PublishTrack.Error != "") return e.PublishTrack.Error;
        var p = e.PublishTrack.Publication; Own(p.Handle); Me.Pubs[p.Info.Sid] = new RtcPerson.Pub { Source = src, Feed = feed }; Changed?.Invoke(); return "";
    }
    async Task Unpublish(TrackSource src)
    {
        foreach (var (sid, _) in Me.Pubs.Where(x => x.Value.Source == src).ToList()) { Me.Pubs.Remove(sid); var id = Id(); Changed?.Invoke(); await Ask(id, new FfiRequest { UnpublishTrack = new UnpublishTrackRequest { LocalParticipantHandle = _local, TrackSid = sid, StopOnUnpublish = true, RequestAsyncId = id } }, 5); }
    }
    /// <summary>Opens the speaker and microphone devices. The speaker plays the others by itself from here on.</summary>
    const string NoMic = "none found on this PC. You can still listen."; bool _noMic;
    string Audio()
    {
        if (_audio != 0) return _noMic ? NoMic : ""; var r = Send(new FfiRequest { NewPlatformAudio = new NewPlatformAudioRequest() }).NewPlatformAudio; if (r.MessageCase == NewPlatformAudioResponse.MessageOneofCase.Error) { Log.I("calls: " + r.Error); return "no sound device found on this PC."; } _audio = Own(r.PlatformAudio.Handle); _noMic = r.PlatformAudio.Info.RecordingDeviceCount == 0; return _noMic ? NoMic : "";
    }
    public async Task<string> SetMic(bool on)
    {
        if (_local == 0 || _closed) return "";
        if (_micTrack != 0) { Send(new FfiRequest { LocalTrackMute = new LocalTrackMuteRequest { TrackHandle = _micTrack, Mute = !on } }); foreach (var p in Me.Pubs.Values) if (p.Source == TrackSource.SourceMicrophone) p.Muted = !on; Changed?.Invoke(); return ""; }
        if (!on) return ""; var err = Audio(); if (err != "") return err;
        var rec = Send(new FfiRequest { StartRecording = new StartRecordingRequest { PlatformAudioHandle = _audio } }).StartRecording; if (rec.HasError && rec.Error != "") return "Windows does not give access to the microphone (Settings, Privacy, Microphone).";
        var s = Send(new FfiRequest { NewAudioSource = new NewAudioSourceRequest { Type = AudioSourceType.AudioSourcePlatform, NumChannels = 2, SampleRate = 48000, PlatformAudioHandle = _audio, Options = new AudioSourceOptions { EchoCancellation = true, NoiseSuppression = true, AutoGainControl = true } } }); _micSource = Own(s.NewAudioSource.Source.Handle);
        var t = Send(new FfiRequest { CreateAudioTrack = new CreateAudioTrackRequest { Name = "microphone", SourceHandle = _micSource } }); _micTrack = Own(t.CreateAudioTrack.Track.Handle); err = await PublishOwn(_micTrack, TrackSource.SourceMicrophone, null, false); if (err != "") _micTrack = 0; return err;
    }
    public (List<(string id, string name)> mics, List<(string id, string name)> speakers) Devices()
    {
        if (_closed || _audio == 0) return (new(), new()); var d = Send(new FfiRequest { GetAudioDevices = new GetAudioDevicesRequest { PlatformAudioHandle = _audio } }).GetAudioDevices; static List<(string, string)> L(IEnumerable<AudioDeviceInfo> l) => l.Select(x => (x.HasGuid ? x.Guid : "", x.Name)).ToList(); return (L(d.RecordingDevices), L(d.PlayoutDevices));
    }
    public string UseMic(string id) { if (_audio == 0) return ""; var r = Send(new FfiRequest { SetRecordingDevice = new SetRecordingDeviceRequest { PlatformAudioHandle = _audio, DeviceId = id } }).SetRecordingDevice; return r.HasError ? r.Error : ""; }
    public string UseSpeaker(string id) { if (_audio == 0) return ""; var r = Send(new FfiRequest { SetPlayoutDevice = new SetPlayoutDeviceRequest { PlatformAudioHandle = _audio, DeviceId = id } }).SetPlayoutDevice; return r.HasError ? r.Error : ""; }

    /// <summary>A picture source we feed ourselves. Frames may come from any thread.</summary>
    internal sealed class RtcVideoOut
    {
        public ulong Source, Track; public readonly RtcFeed Feed = new(); public Action? Stop; volatile bool _off; readonly object _gate = new(); readonly long _t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        public unsafe void Frame(byte[] d, int w, int h, VideoBufferType type, int stride)
        {
            lock (_gate)
            {
                if (_off) return; fixed (byte* p = d)
                {
                    var b = new VideoBufferInfo { Type = type, Width = (uint)w, Height = (uint)h, DataPtr = (ulong)p, Stride = (uint)stride };
                    if (type == VideoBufferType.Nv12) { b.Components.Add(new VideoBufferInfo.Types.ComponentInfo { DataPtr = (ulong)p, Stride = (uint)w, Size = (uint)(w * h) }); b.Components.Add(new VideoBufferInfo.Types.ComponentInfo { DataPtr = (ulong)p + (ulong)(w * h), Stride = (uint)w, Size = (uint)(w * h / 2) }); }
                    Send(new FfiRequest { CaptureVideoFrame = new CaptureVideoFrameRequest { SourceHandle = Source, Buffer = b, Rotation = VideoRotation._0, TimestampUs = (long)System.Diagnostics.Stopwatch.GetElapsedTime(_t0).TotalMicroseconds } });
                }
            }
            if (type == VideoBufferType.Nv12) Feed.PutNv12(d, w, h);
        }
        public void End() { lock (_gate) _off = true; try { Stop?.Invoke(); } catch { } }
    }
    RtcVideoOut Video(string name, int w, int h, bool screen)
    {
        var s = Send(new FfiRequest { NewVideoSource = new NewVideoSourceRequest { Type = VideoSourceType.VideoSourceNative, IsScreencast = screen, Resolution = new VideoSourceResolution { Width = (uint)w, Height = (uint)h } } }); var o = new RtcVideoOut { Source = Own(s.NewVideoSource.Source.Handle) };
        o.Track = Own(Send(new FfiRequest { CreateVideoTrack = new CreateVideoTrackRequest { Name = name, SourceHandle = o.Source } }).CreateVideoTrack.Track.Handle); return o;
    }
    public bool CameraOn => _cam != null; public bool ScreenOn => _screen != null;
    public async Task<string> SetCamera(bool on, string device = "")
    {
        if (_local == 0 || _closed) return ""; if (_cam != null) { var c = _cam; _cam = null; c.End(); await Unpublish(TrackSource.SourceCamera); } if (!on) return "";
        RtcVideoOut? o = null; var (w, h, stop, err) = await CameraIn.Open(device, (d, fw, fh) => o?.Frame(d, fw, fh, VideoBufferType.Nv12, fw)); if (err != "") return err; if (_closed) { stop?.Invoke(); return ""; }
        o = Video("camera", w, h, false); o.Stop = stop; _cam = o; err = await PublishOwn(o.Track, TrackSource.SourceCamera, o.Feed, false); if (err != "") { _cam = null; o.End(); } return err;
    }
    public async Task<string> SetScreen(bool on, Godot.Rect2I area = default)
    {
        if (_local == 0 || _closed) return ""; if (_screen != null) { var c = _screen; _screen = null; c.End(); await Unpublish(TrackSource.SourceScreenshare); } if (!on) return ""; if (!Env.Windows && !Env.Preview) return "not available";
        var (w, h) = ScreenGrab.Fit(area.Size.X, area.Size.Y, 1920); var o = Video("screen", w, h, true); var end = new CancellationTokenSource(); o.Stop = end.Cancel; _screen = o;
        var t = new Thread(() => { using var g = new ScreenGrab(area, w, h, true); while (!end.IsCancellationRequested) { var t0 = System.Diagnostics.Stopwatch.GetTimestamp(); if (g.Take() is { } px) o.Frame(px, w, h, VideoBufferType.Bgra, w * 4); var left = 80 - (int)System.Diagnostics.Stopwatch.GetElapsedTime(t0).TotalMilliseconds; end.Token.WaitHandle.WaitOne(Math.Max(5, left)); } }) { IsBackground = true, Name = "screen share", Priority = ThreadPriority.BelowNormal }; t.Start();
        var err = await PublishOwn(o.Track, TrackSource.SourceScreenshare, null, true); if (err != "") { _screen = null; o.End(); } return err;
    }
    public Task<bool> Tell(string json)
    {
        if (_local == 0 || _closed) return Task.FromResult(false); var b = System.Text.Encoding.UTF8.GetBytes(json); var m = Marshal.AllocHGlobal(b.Length); Marshal.Copy(b, 0, m, b.Length); var id = Id();
        var r = new FfiRequest { PublishData = new PublishDataRequest { LocalParticipantHandle = _local, DataPtr = (ulong)m, DataLen = (ulong)b.Length, Reliable = true, RequestAsyncId = id } }; return Done(Ask(id, r, 8), m);
        static async Task<bool> Done(Task<FfiEvent?> t, IntPtr m) { FfiEvent? e = null; try { e = await t; return e != null && !(e.PublishData.HasError && e.PublishData.Error != ""); } finally { if (e != null) Marshal.FreeHGlobal(m); }  /* no answer: LiveKit may still read it, a few bytes are left behind */ }
    }
    /// <summary>Leaves the room and lets go of microphone, camera and screen.</summary>
    public void Close()
    {
        bool first = !_closed; _closed = true; if (_room == 0) return; var room = _room; _room = 0; _cam?.End(); _screen?.End(); _cam = _screen = null; foreach (var p in People.Values) foreach (var x in p.Pubs.Values) if (!p.Me) Stop(x);
        if (_now == this) _now = null; ulong audio = _audio; _audio = 0; List<ulong> keep; lock (_keep) { keep = _keep.ToList(); _keep.Clear(); }
        _ = Task.Run(async () => { if (audio != 0) Send(new FfiRequest { StopRecording = new StopRecordingRequest { PlatformAudioHandle = audio } }); var id = Id(); await Ask(id, new FfiRequest { Disconnect = new DisconnectRequest { RoomHandle = room, RequestAsyncId = id } }, 6); foreach (var h in Enumerable.Reverse(keep)) Drop(h); });
    }
}
