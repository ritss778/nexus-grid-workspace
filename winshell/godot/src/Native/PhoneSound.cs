// The sound side of phone calls: nexus_phone.dll (phonecore/, built on libdatachannel), microphone, speakers, encryption, G.711.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

namespace Nexus.Shell.Native;

public static class PhoneSound
{
    static unsafe delegate* unmanaged<byte*, int> _open; static unsafe delegate* unmanaged<int, byte*, int, int> _local; static unsafe delegate* unmanaged<int, byte*, int> _answer; static unsafe delegate* unmanaged<int, int, void> _mute, _hold, _key; static unsafe delegate* unmanaged<int, int*, float*, int> _stats; static unsafe delegate* unmanaged<int> _trouble; static unsafe delegate* unmanaged<int, void> _close; static bool _tried;
    public static unsafe bool Ready { get { Load(); return _open != null; } }
    static unsafe void Load()
    {
        if (_tried) return; _tried = true; var name = Env.Windows ? "nexus_phone.dll" : "libnexus_phone.so"; var dirs = new[] { System.IO.Path.GetDirectoryName(Env.Exe) ?? "", AppContext.BaseDirectory, Env.Preview ? "/work/phone/b-lin" : "" };
        foreach (var d in dirs) if (d != "" && System.IO.File.Exists(System.IO.Path.Combine(d, name)) && NativeLibrary.TryLoad(System.IO.Path.Combine(d, name), out var h))
            {
                try
                {
                    IntPtr F(string f) => NativeLibrary.GetExport(h, f); _local = (delegate* unmanaged<int, byte*, int, int>)F("gp_local"); _answer = (delegate* unmanaged<int, byte*, int>)F("gp_answer"); _mute = (delegate* unmanaged<int, int, void>)F("gp_mute"); _hold = (delegate* unmanaged<int, int, void>)F("gp_hold"); _key = (delegate* unmanaged<int, int, void>)F("gp_key");
                    _stats = (delegate* unmanaged<int, int*, float*, int>)F("gp_stats"); _trouble = (delegate* unmanaged<int>)F("gp_trouble"); _close = (delegate* unmanaged<int, void>)F("gp_close"); _open = (delegate* unmanaged<byte*, int>)F("gp_open"); return;
                }
                catch (EntryPointNotFoundException e) { Data.Log.W("phone: " + e.Message); }
            }
        Data.Log.W("phone: " + name + " is missing");
    }
    /// <summary>Opens a call: "" makes an offer, otherwise it answers the given one. The number of the call and our own session description, or -1.</summary>
    public static async Task<(int id, string sdp)> Open(string offer)
    {
        if (!Ready) return (-1, ""); int id = await Task.Run(() => New(offer)); if (id < 0) return (-1, "");
        for (int i = 0; i < 80; i++) { var s = Local(id); if (s == null) break; if (s != "") return (id, s); await Task.Delay(40); }
        Close(id); return (-1, "");
    }
    static unsafe string? Local(int id) { var b = new byte[16384]; int n; fixed (byte* p = b) n = _local(id, p, b.Length); return n < 0 ? null : Encoding.UTF8.GetString(b, 0, n); }
    static unsafe int New(string offer) { fixed (byte* p = Z(offer)) return _open(p); }
    static byte[] Z(string s) => Encoding.UTF8.GetBytes(s + "\0");
    public static unsafe bool Answer(int id, string sdp) { if (!Ready) return false; fixed (byte* p = Z(sdp)) return _answer(id, p) == 0; }
    public static unsafe void Mute(int id, bool on) { if (id > 0) _mute(id, on ? 1 : 0); }
    public static unsafe void Hold(int id, bool on) { if (id > 0) _hold(id, on ? 1 : 0); }
    public static unsafe void Key(int id, char k) { if (id > 0) _key(id, k); }
    /// <summary>state: 2 connected, 3 failed; sound: packets sent, received, lost.</summary>
    public static unsafe (int state, int sent, int got, int lost, float mine, float theirs) Stats(int id) { if (id <= 0 || !Ready) return default; int* n = stackalloc int[4]; float* v = stackalloc float[2]; int s = _stats(id, n, v); return (s, n[0], n[1], n[2], v[0], v[1]); }
    /// <summary>1 no microphone, 2 microphone blocked, 4 no speakers.</summary>
    public static unsafe int Trouble => Ready ? _trouble() : 0;
    public static unsafe void Close(int id) { if (id > 0 && Ready) Task.Run(() => _close(id)); }
}
