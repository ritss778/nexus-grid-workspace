// A camera's live picture (motion JPEG), read and decoded beside the desktop's own thread. Only the newest picture is kept; the
// stream stops while nobody can see it.
using System;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Ui;

public partial class LiveCam : TextureRect
{
    readonly string _path; readonly double _gap; CancellationTokenSource? _run; Image? _next; ImageTexture? _tex; double _t = 9, _wait; volatile bool _busy; public bool Playing => _tex != null; public Action? Started;
    public LiveCam(string path, double fps) { _path = path; _gap = 1 / fps; ExpandMode = ExpandModeEnum.IgnoreSize; StretchMode = StretchModeEnum.KeepAspectCovered; MouseFilter = MouseFilterEnum.Ignore; TextureFilter = TextureFilterEnum.Linear; }
    public override void _ExitTree() => Halt();
    void Halt() { _run?.Cancel(); _run = null; }
    public override void _Process(double d)
    {
        bool see = IsVisibleInTree() && !ShellView.Covered && !Native.Idle.Still && GetGlobalRect().Intersects(GetViewportRect()); if (!see) { Halt(); return; }
        if (_run == null) { if ((_wait -= d) > 0) return; _wait = 5; _run = new(); _ = Task.Run(() => Read(_run.Token)); } if ((_t += d) < _gap) return; var i = Interlocked.Exchange(ref _next, null); if (i == null) return; _t = 0;
        if (_tex == null || _tex.GetWidth() != i.GetWidth() || _tex.GetHeight() != i.GetHeight()) { bool first = _tex == null; Texture = _tex = ImageTexture.CreateFromImage(i); if (first) Started?.Invoke(); } else _tex.Update(i);
    }
    async Task Read(CancellationToken ct)
    {
        try
        {
            await using var s = await Api.Stream(_path, ct); if (s == null) return; var b = new byte[1 << 20]; int n = 0, from = 0; while (!ct.IsCancellationRequested)
            {
                int r = await s.ReadAsync(b.AsMemory(n), ct); if (r <= 0) break; n += r; while (true)
                {
                    int a = Find(b, from, n, 0xD8), z = a < 0 ? -1 : Find(b, Math.Max(a + 2, from), n, 0xD9); if (z < 0) { from = a < 0 ? Math.Max(0, n - 1) : Math.Max(a + 2, n - 1); if (a > 0) { Buffer.BlockCopy(b, a, b, 0, n - a); n -= a; from = Math.Max(2, from - a); } else if (a < 0) { b[0] = n > 0 ? b[n - 1] : (byte)0; n = Math.Min(n, 1); from = 0; } break; }
                    if (!_busy && _next == null) { var f = b.AsSpan(a, z + 2 - a).ToArray(); _busy = true; _ = Task.Run(() => { try { var i = new Image(); if (i.LoadJpgFromBuffer(f) == Error.Ok) Interlocked.Exchange(ref _next, i); } finally { _busy = false; } }, CancellationToken.None); }
                    Buffer.BlockCopy(b, z + 2, b, 0, n - z - 2); n -= z + 2; from = 0;
                }
                if (n == b.Length) { n = 0; from = 0; }
            }
        }
        catch (Exception e) when (e is OperationCanceledException or System.IO.IOException or System.Net.Http.HttpRequestException) { }
    }
    static int Find(byte[] b, int from, int to, byte what) { for (int i = from; i + 1 < to; i++) if (b[i] == 0xFF && b[i + 1] == what) return i; return -1; }
}
