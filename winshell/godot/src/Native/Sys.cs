// The PC's own state for the tray pill, quick settings and the "This PC" pages. On Windows it comes from the Win* files; the
// Linux preview build shows sample values so the layout can be checked without a Windows PC.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

namespace Nexus.Shell.Native;

public static partial class Sys
{
    static bool Demo => Env.Preview;
    public static event Action? Changed;            // on a background thread
    public static List<NetLink> Links { get; private set; } = new();
    public static List<WifiNet> Nets { get; private set; } = new();
    public static string WifiNote { get; private set; } = "";
    public static bool HasWifi { get; private set; }
    public static int Volume { get; private set; } = -1;
    public static bool Muted { get; private set; }
    public static int Brightness { get; private set; } = -1;
    public static Playing? Now { get; private set; }
    static bool _busy; static int _demoVol = 62, _demoBright = 80;

    /// <summary>Reads everything again, away from the drawing thread.</summary>
    public static async Task Refresh(bool slow = false)
    {
        if (_busy) return; _busy = true;
        try
        {
            await WinRadio.Refresh();
            if (Demo)
            {
                HasWifi = true; Volume = _demoVol; Brightness = _demoBright; Links = new() { new("Wi-Fi", "Wi-Fi", true, "192.168.1.84", "192.168.1.1", "192.168.1.20, 192.168.1.21", "00:11:22:33:44:55", 866_000_000), new("Ethernet", "Cable", false, "", "", "", "00:11:22:33:44:56", 0) };
                Nets = WinRadio.Wifi == true ? new() { new("Office", 88, true, true, true, 7, "Office"), new("NEXUS-GRID-Guests", 74, true, false, false, 7, ""), new("Warehouse", 51, true, false, true, 9, "Warehouse"), new("Cafe Free", 22, false, false, false, 1, "") } : new(); WifiNote = WinRadio.Wifi == true ? "" : "Wi-Fi is off.";
            }
            else await Task.Run(() =>
            {
                Links = WinNet.Links(); HasWifi = WinNet.HasWifi; var n = WinNet.Networks(out var err); Nets = n; WifiNote = err; Volume = WinAudio.Level; Muted = WinAudio.Mute; if (slow || Brightness < 0) Brightness = WinBright.Read();
            });
            Now = await WinRadio.NowPlaying();
        }
        catch (Exception e) { Data.Log.W("system state: " + e.Message); }
        finally { _busy = false; }
        Changed?.Invoke();
    }

    public static NetLink? Link => Links.FirstOrDefault(l => l.Up && l.Gateway != "") ?? Links.FirstOrDefault(l => l.Up);
    public static WifiNet? Net => Nets.FirstOrDefault(n => n.Connected);
    public static string WifiIcon => Link == null ? "lucide:wifi-off" : Link.Kind == "Cable" ? "lucide:ethernet-port" : Net?.Icon ?? "lucide:wifi";
    public static bool BluetoothOn => WinRadio.Bluetooth == true;
    public static string VolumeIcon => Volume < 0 || Muted || Volume == 0 ? "lucide:volume-x" : Volume < 34 ? "lucide:volume" : Volume < 67 ? "lucide:volume-1" : "lucide:volume-2";

    public static void SetVolume(int v) { var max = Nexus.Common.PipeProto.Int(Agent.Hw, "max_volume", 100); v = Math.Clamp(v, 0, max); Volume = v; Muted = v == 0; if (Demo) _demoVol = v; else WinAudio.Level = v; }
    public static void SetMuted(bool on) { Muted = on; if (!Demo) WinAudio.Mute = on; }
    public static Task<string> SetBrightness(int v) { Brightness = v; if (Demo) { _demoBright = v; return Task.FromResult(""); } return WinBright.Write(v); }

    [StructLayout(LayoutKind.Sequential)] struct SPS { public byte ac, flag, pct, saver; public int life, full; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SPS s);
    /// <summary>Charge in percent and whether it charges; null on a desktop PC.</summary>
    public static (int pct, bool charging)? Battery { get { if (Demo) return (84, false); if (!Env.Windows || !GetSystemPowerStatus(out var s) || (s.flag & 128) != 0 || s.pct == 255) return null; return (s.pct, s.ac == 1); } }

    public static List<PrinterInfo> Printers() => Demo ? new() { new("Brother HL-L2350DW", "192.168.1.41", "Brother", "", "Accounts, 1st floor", 0, 0, 0, true), new("HP LaserJet MFP", "192.168.1.42", "HP", "", "Reception", 0, 0, 2, false), new("Epson L6270", "192.168.1.43", "Epson", "", "", 0x80, 0, 0, false) } : WinPrint.All();
    public static List<AudioDevice> Speakers(bool mic = false) => Demo ? mic ? new() { new("m", "Microphone array", true) } : new() { new("a", "Speakers", true), new("b", "Headset", false) } : WinAudio.Devices(mic);
    public static List<BtDevice> SampleBt(bool search) { var l = new List<BtDevice> { new("1", "Logitech M650 mouse", true, true, "Input"), new("2", "Jabra Evolve2 headset", true, false, "Audio") }; if (search) { l.Add(new("3", "Galaxy Tab A9", false, false, "")); l.Add(new("4", "Keyboard K380", false, false, "Input")); } return l; }
}
