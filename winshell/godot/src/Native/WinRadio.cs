// Radios (Wi-Fi and Bluetooth on or off), Bluetooth devices and pairing, and what is playing, through Windows' own APIs.
// Only the Windows build has them; the Linux preview shows sample data (Native/Sys.cs).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
#if WINDOWS
using Windows.Devices.Bluetooth;
using Windows.Devices.Enumeration;
using Windows.Devices.Radios;
using Windows.Media.Control;
#endif

namespace Nexus.Shell.Native;

public sealed record BtDevice(string Id, string Name, bool Paired, bool Connected, string Kind);
public sealed record Playing(string Title, string Artist, string App, bool IsPlaying, byte[]? Cover);

public static class WinRadio
{
    /// <summary>null = the PC has no such radio.</summary>
    public static bool? Wifi { get; private set; }
    public static bool? Bluetooth { get; private set; }
    public static bool BluetoothOn() => Bluetooth == true;

#if WINDOWS
    public static async Task Refresh()
    {
        try { var all = await Radio.GetRadiosAsync(); bool? On(RadioKind k) { var r = all.FirstOrDefault(x => x.Kind == k); return r == null ? null : r.State == RadioState.On; } Wifi = On(RadioKind.WiFi); Bluetooth = On(RadioKind.Bluetooth); }
        catch (Exception e) { Data.Log.W("radios: " + e.Message); }
    }
    public static async Task<bool> Set(bool bluetooth, bool on)
    {
        try
        {
            if (await Radio.RequestAccessAsync() == RadioAccessStatus.Allowed) { var r = (await Radio.GetRadiosAsync()).FirstOrDefault(x => x.Kind == (bluetooth ? RadioKind.Bluetooth : RadioKind.WiFi)); if (r != null && await r.SetStateAsync(on ? RadioState.On : RadioState.Off) == RadioAccessStatus.Allowed) { await Refresh(); return true; } }
        }
        catch (Exception e) { Data.Log.W("radio: " + e.Message); }
        if (bluetooth) return false; var a = await Agent.Call(new System.Text.Json.Nodes.JsonObject { ["op"] = "wifi", ["on"] = on }); await Refresh(); return Nexus.Common.PipeProto.Bool(a, "ok");
    }

    static readonly string[] Props = { "System.Devices.Aep.IsConnected", "System.Devices.Aep.IsPaired", "System.Devices.Aep.Category" };
    static BtDevice Of(DeviceInformation d) { bool Has(string k) => d.Properties.TryGetValue(k, out var v) && v is true; var cat = d.Properties.TryGetValue("System.Devices.Aep.Category", out var c) && c is string[] s ? string.Join(" ", s) : ""; return new BtDevice(d.Id, d.Name, d.Pairing.IsPaired, Has("System.Devices.Aep.IsConnected"), cat); }
    /// <summary>Paired devices and, with <paramref name="search"/>, everything in range that can be paired. <paramref name="found"/> runs for every change.</summary>
    public static IDisposable Watch(bool search, Action<List<BtDevice>> found)
    {
        var all = new Dictionary<string, DeviceInformation>(); var ws = new List<DeviceWatcher>(); bool stop = false;
        void Say() { if (!stop) lock (all) found(all.Values.Where(d => d.Name != "").Select(Of).OrderByDescending(d => d.Connected).ThenByDescending(d => d.Paired).ThenBy(d => d.Name).ToList()); }
        foreach (var sel in search ? new[] { BluetoothDevice.GetDeviceSelectorFromPairingState(true), BluetoothDevice.GetDeviceSelectorFromPairingState(false), BluetoothLEDevice.GetDeviceSelectorFromPairingState(true), BluetoothLEDevice.GetDeviceSelectorFromPairingState(false) } : new[] { BluetoothDevice.GetDeviceSelectorFromPairingState(true), BluetoothLEDevice.GetDeviceSelectorFromPairingState(true) })
            try
            {
                var w = DeviceInformation.CreateWatcher(sel, Props, DeviceInformationKind.AssociationEndpoint);
                w.Added += (_, d) => { lock (all) all[d.Id] = d; Say(); }; w.Updated += (_, u) => { lock (all) if (all.TryGetValue(u.Id, out var d)) d.Update(u); Say(); }; w.Removed += (_, u) => { lock (all) all.Remove(u.Id); Say(); };
                w.EnumerationCompleted += (_, _) => Say(); w.Start(); ws.Add(w);
            }
            catch (Exception e) { Data.Log.W("bluetooth: " + e.Message); }
        return new Stop(() => { stop = true; foreach (var w in ws) try { if (w.Status is DeviceWatcherStatus.Started or DeviceWatcherStatus.EnumerationCompleted) w.Stop(); } catch { } });
    }
    /// <summary>Pairs a device. <paramref name="ask"/> is called with a code to compare, or "" when a code must be typed; it answers null to cancel.</summary>
    public static async Task<string> Pair(string id, Func<string, bool, Task<string?>> ask)
    {
        try
        {
            var d = await DeviceInformation.CreateFromIdAsync(id, Props, DeviceInformationKind.AssociationEndpoint); if (d.Pairing.IsPaired) return "";
            var p = d.Pairing.Custom;
            async void On(DeviceInformationCustomPairing s, DevicePairingRequestedEventArgs a)
            {
                var wait = a.GetDeferral();
                try
                {
                    if (a.PairingKind == DevicePairingKinds.ConfirmOnly) a.Accept();
                    else if (a.PairingKind == DevicePairingKinds.ProvidePin) { var pin = await ask("", true); if (!string.IsNullOrEmpty(pin)) a.Accept(pin); }
                    else { var ok = await ask(a.Pin, false); if (ok != null) a.Accept(); }
                }
                catch (Exception e) { Data.Log.W("pairing: " + e.Message); }
                finally { wait.Complete(); }
            }
            p.PairingRequested += On;
            try { var r = await p.PairAsync(DevicePairingKinds.ConfirmOnly | DevicePairingKinds.DisplayPin | DevicePairingKinds.ConfirmPinMatch | DevicePairingKinds.ProvidePin); return r.Status is DevicePairingResultStatus.Paired or DevicePairingResultStatus.AlreadyPaired ? "" : r.Status == DevicePairingResultStatus.RejectedByHandler ? "Pairing was cancelled." : "It didn't pair. Put the device in pairing mode and try again."; }
            finally { p.PairingRequested -= On; }
        }
        catch (Exception e) { Data.Log.W("pair: " + e.Message); return "It didn't pair. Put the device in pairing mode and try again."; }
    }
    public static async Task<bool> Unpair(string id) { try { var d = await DeviceInformation.CreateFromIdAsync(id, Props, DeviceInformationKind.AssociationEndpoint); return (await d.Pairing.UnpairAsync()).Status is DeviceUnpairingResultStatus.Unpaired or DeviceUnpairingResultStatus.AlreadyUnpaired; } catch (Exception e) { Data.Log.W("unpair: " + e.Message); return false; } }

    // ---- now playing (any player on the PC: Edge, Spotify, Media Player) ----
    static GlobalSystemMediaTransportControlsSessionManager? _media; static string _coverKey = ""; static byte[]? _cover;
    public static async Task<Playing?> NowPlaying()
    {
        try
        {
            _media ??= await GlobalSystemMediaTransportControlsSessionManager.RequestAsync(); var s = _media.GetCurrentSession(); if (s == null) return null; var i = await s.TryGetMediaPropertiesAsync(); if (i == null || i.Title == "") return null;
            var key = i.Title + "|" + i.Artist; if (key != _coverKey) { _coverKey = key; _cover = null; if (i.Thumbnail != null) try { using var st = await i.Thumbnail.OpenReadAsync(); if (st.Size is > 0 and < 8_000_000) { using var ms = new System.IO.MemoryStream(); await System.IO.WindowsRuntimeStreamExtensions.AsStreamForRead(st).CopyToAsync(ms); _cover = ms.ToArray(); } } catch { } }
            return new Playing(i.Title, i.Artist, s.SourceAppUserModelId, s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing, _cover);
        }
        catch { _media = null; return null; }
    }
    public static async Task Media(string act) { try { var s = _media?.GetCurrentSession(); if (s == null) return; if (act == "next") await s.TrySkipNextAsync(); else if (act == "prev") await s.TrySkipPreviousAsync(); else await s.TryTogglePlayPauseAsync(); } catch { } }
#else
    public static Task Refresh() { if (Env.Preview) { Wifi ??= true; Bluetooth ??= true; } return Task.CompletedTask; }
    public static Task<bool> Set(bool bluetooth, bool on) { if (bluetooth) Bluetooth = on; else Wifi = on; return Task.FromResult(true); }
    public static IDisposable Watch(bool search, Action<List<BtDevice>> found) { found(Sys.SampleBt(search)); return new Stop(() => { }); }
    public static Task<string> Pair(string id, Func<string, bool, Task<string?>> ask) => Task.FromResult("");
    public static Task<bool> Unpair(string id) => Task.FromResult(true);
    public static Task<Playing?> NowPlaying() => Task.FromResult(Env.Args.ContainsKey("music") ? new Playing("Blinding Lights", "The Weeknd", "brave", true, null) : null);
    public static Task Media(string act) => Task.CompletedTask;
#endif
    sealed class Stop : IDisposable { Action? _a; public Stop(Action a) => _a = a; public void Dispose() => Interlocked.Exchange(ref _a, null)?.Invoke(); }
}
