// Sound through Windows Core Audio: volume and mute of the speakers and microphone, the list of devices and the default one.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Nexus.Shell.Native;

public sealed record AudioDevice(string Id, string Name, bool Default);

public static class WinAudio
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class EnumeratorCom { }
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection c); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice dev); }
    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IMMDeviceCollection { [PreserveSig] int GetCount(out int n); [PreserveSig] int Item(int i, out IMMDevice d); }
    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore s); [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
    [StructLayout(LayoutKind.Sequential)] struct PROPERTYKEY { public Guid fmt; public int pid; }
    [StructLayout(LayoutKind.Explicit, Size = 24)] struct PROPVARIANT { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; }
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IPropertyStore { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetAt(int i, out PROPERTYKEY k); [PreserveSig] int GetValue(ref PROPERTYKEY k, out PROPVARIANT v); }
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr p); [PreserveSig] int UnregisterControlChangeNotify(IntPtr p); [PreserveSig] int GetChannelCount(out int c);
        [PreserveSig] int SetMasterVolumeLevel(float l, ref Guid g); [PreserveSig] int SetMasterVolumeLevelScalar(float l, ref Guid g);
        [PreserveSig] int GetMasterVolumeLevel(out float l); [PreserveSig] int GetMasterVolumeLevelScalar(out float l);
        [PreserveSig] int SetChannelVolumeLevel(uint c, float l, ref Guid g); [PreserveSig] int SetChannelVolumeLevelScalar(uint c, float l, ref Guid g);
        [PreserveSig] int GetChannelVolumeLevel(uint c, out float l); [PreserveSig] int GetChannelVolumeLevelScalar(uint c, out float l);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid g); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
    }
    // the interface behind Windows' own sound settings: it sets the default device
    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PolicyConfigCom { }
    [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComImport]
    interface IPolicyConfig { void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j(); [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT v);

    static IAudioEndpointVolume? Vol(int flow)
    {
        if (!Env.Windows) return null;
        try
        {
            if (((IMMDeviceEnumerator)new EnumeratorCom()).GetDefaultAudioEndpoint(flow, 1, out var dev) != 0) return null;
            var iid = typeof(IAudioEndpointVolume).GUID; return dev.Activate(ref iid, 23, IntPtr.Zero, out var o) == 0 ? (IAudioEndpointVolume)o : null;
        }
        catch { return null; }
    }
    static int Read(int flow) { var e = Vol(flow); if (e == null) return -1; e.GetMasterVolumeLevelScalar(out var v); return (int)Math.Round(v * 100); }
    static bool Muted(int flow) { var e = Vol(flow); if (e == null) return false; e.GetMute(out var m); return m; }
    static void Write(int flow, int level) { var e = Vol(flow); if (e == null) return; var g = Guid.Empty; e.SetMasterVolumeLevelScalar(Math.Clamp(level, 0, 100) / 100f, ref g); if (level > 0) e.SetMute(false, ref g); }
    static void SetMute(int flow, bool on) { var e = Vol(flow); if (e == null) return; var g = Guid.Empty; e.SetMute(on, ref g); }

    /// <summary>Speaker volume 0–100; -1 when the PC has no speakers.</summary>
    public static int Level { get => Read(0); set => Write(0, value); }
    public static bool Mute { get => Muted(0); set => SetMute(0, value); }
    /// <summary>Microphone level 0–100; -1 without a microphone.</summary>
    public static int MicLevel { get => Read(1); set => Write(1, value); }
    public static bool MicMute { get => Muted(1); set => SetMute(1, value); }

    public static List<AudioDevice> Devices(bool mic = false)
    {
        var list = new List<AudioDevice>(); if (!Env.Windows) return list; int flow = mic ? 1 : 0;
        try
        {
            var en = (IMMDeviceEnumerator)new EnumeratorCom(); var def = ""; if (en.GetDefaultAudioEndpoint(flow, 1, out var dd) == 0) dd.GetId(out def);
            if (en.EnumAudioEndpoints(flow, 1, out var col) != 0) return list; col.GetCount(out var n);
            for (int i = 0; i < n; i++)
            {
                if (col.Item(i, out var d) != 0) continue; d.GetId(out var id); var name = "Sound device";
                if (d.OpenPropertyStore(0, out var ps) == 0) { var k = new PROPERTYKEY { fmt = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 }; if (ps.GetValue(ref k, out var v) == 0) { if (v.vt == 31) name = Marshal.PtrToStringUni(v.p) ?? name; PropVariantClear(ref v); } }
                list.Add(new AudioDevice(id, name, id == def));
            }
        }
        catch (Exception e) { Data.Log.W("audio devices: " + e.Message); }
        return list;
    }
    public static bool Use(string id) { try { var p = (IPolicyConfig)new PolicyConfigCom(); int r = 0; for (int role = 0; role < 3; role++) r |= p.SetDefaultEndpoint(id, role); return r == 0; } catch (Exception e) { Data.Log.W("audio default: " + e.Message); return false; } }
}
