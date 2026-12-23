// Camera pictures for calls (Windows Media Capture, NV12). The Linux preview draws a moving test picture instead.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Nexus.Shell.Native;

public static class CameraIn
{
#if WINDOWS
    public static async Task<List<(string id, string name)>> List() { try { return (await Windows.Devices.Enumeration.DeviceInformation.FindAllAsync(Windows.Devices.Enumeration.DeviceClass.VideoCapture)).Select(d => (d.Id, d.Name)).ToList(); } catch { return new(); } }
    public static async Task<(int w, int h, Action? stop, string err)> Open(string device, Action<byte[], int, int> frame)
    {
        if ((await List()).Count == 0) return (0, 0, null, "No camera found."); var cap = new Windows.Media.Capture.MediaCapture();
        try
        {
            var set = new Windows.Media.Capture.MediaCaptureInitializationSettings { StreamingCaptureMode = Windows.Media.Capture.StreamingCaptureMode.Video, MemoryPreference = Windows.Media.Capture.MediaCaptureMemoryPreference.Cpu }; if (device != "") set.VideoDeviceId = device; await cap.InitializeAsync(set);
            var src = cap.FrameSources.Values.Where(s => s.Info.SourceKind == Windows.Media.Capture.Frames.MediaFrameSourceKind.Color).OrderBy(s => s.Info.MediaStreamType == Windows.Media.Capture.MediaStreamType.VideoPreview ? 0 : 1).FirstOrDefault(); if (src == null) { cap.Dispose(); return (0, 0, null, "This camera gives no picture."); }
            static double Fps(Windows.Media.Capture.Frames.MediaFrameFormat f) => f.FrameRate.Denominator == 0 ? 0 : (double)f.FrameRate.Numerator / f.FrameRate.Denominator;
            var fmt = src.SupportedFormats.Where(f => f.VideoFormat.Width is >= 320 and <= 1280 && Fps(f) >= 14).OrderByDescending(f => f.VideoFormat.Width * f.VideoFormat.Height).ThenBy(f => Math.Abs(Fps(f) - 30)).FirstOrDefault(); if (fmt != null) await src.SetFormatAsync(fmt);
            int w = (int)src.CurrentFormat.VideoFormat.Width & ~1, h = (int)src.CurrentFormat.VideoFormat.Height & ~1; var rd = await cap.CreateFrameReaderAsync(src, Windows.Media.MediaProperties.MediaEncodingSubtypes.Nv12); rd.AcquisitionMode = Windows.Media.Capture.Frames.MediaFrameReaderAcquisitionMode.Realtime; byte[] buf = [];
            rd.FrameArrived += (r, _) =>
            {
                try
                {
                    using var f = r.TryAcquireLatestFrame(); using var b = f?.VideoMediaFrame?.SoftwareBitmap; if (b == null) return; int fw = b.PixelWidth, fh = b.PixelHeight; if (buf.Length != fw * fh * 3 / 2) buf = new byte[fw * fh * 3 / 2];
                    b.CopyToBuffer(System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions.AsBuffer(buf)); frame(buf, fw, fh);
                }
                catch (Exception e) { Log.I("camera: " + e.Message); }
            };
            var st = await rd.StartAsync(); if (st != Windows.Media.Capture.Frames.MediaFrameReaderStartStatus.Success) { rd.Dispose(); cap.Dispose(); return (0, 0, null, "The camera could not start. Another program may be using it."); }
            return (w, h, () => _ = Task.Run(async () => { try { await rd.StopAsync(); } catch { } rd.Dispose(); cap.Dispose(); }), "");
        }
        catch (UnauthorizedAccessException) { cap.Dispose(); return (0, 0, null, "Windows does not give access to the camera (Settings, Privacy, Camera)."); }
        catch (Exception e) { cap.Dispose(); Log.I("camera: " + e.Message); return (0, 0, null, "The camera could not start."); }
    }
#else
    public static Task<List<(string id, string name)>> List() => Task.FromResult(new List<(string, string)> { ("test", "Test picture") });
    public static Task<(int w, int h, Action? stop, string err)> Open(string device, Action<byte[], int, int> frame)
    {
        const int w = 640, h = 360; var end = new CancellationTokenSource(); new Thread(() =>
        {
            var b = new byte[w * h * 3 / 2]; int n = 0; while (!end.IsCancellationRequested)
            {
                n++; for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int dx = x - w / 2 - (int)(80 * Math.Sin(n * .06)), dy = y - h / 2; b[y * w + x] = (byte)(dx * dx + dy * dy < 4900 ? 220 : 60 + 60 * y / h); }
                for (int y = 0; y < h / 2; y++) for (int x = 0; x < w; x += 2) { b[w * h + y * w + x] = (byte)(100 + 100 * x / w); b[w * h + y * w + x + 1] = (byte)(170 - 90 * x / w); }
                frame(b, w, h); end.Token.WaitHandle.WaitOne(60);
            }
        }) { IsBackground = true }.Start();
        return Task.FromResult<(int, int, Action?, string)>((w, h, end.Cancel, ""));
    }
#endif
}
