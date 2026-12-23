// "This PC": the settings of the computer itself, as pages. The panels are the ones quick settings uses (Shell/PcPanels.cs).
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public abstract partial class PcPage : Page
{
    protected void Top(string title, string sub, string icon) { AddChild(Parts.PageHeader(title, sub, icon, () => Go?.Invoke("/pc/settings"), System.Array.Empty<Control>(), () => Go?.Invoke("/"))); Gap(20); }
    protected void Glass(Control c, float w = 620) { var p = K.Panel(Parts.GlassBox(12, 12, 12), c); p.CustomMinimumSize = new Vector2(w, 0); p.SizeFlagsHorizontal = SizeFlags.ShrinkBegin; AddChild(p); }
}
[Route("/pc/network")] public partial class PcNetwork : PcPage
{
    public override void Build()
    {
        Top("Network", "Wi-Fi, cable and VPN connections of this PC", "lucide:wifi"); Glass(new WifiPanel()); Gap(16); var P = Tokens.P;
        foreach (var l in Sys.Links) if (l.Up && l.Ip != "") { AddChild(Parts.Group(l.Name, Parts.SetRow("lucide:network", "Address", l.Kind, K.Text(l.Ip, 13, P.Text2, 600).Center()), Parts.SetRow("lucide:router", "Gateway", "The way out to the internet", K.Text(l.Gateway == "" ? "–" : l.Gateway, 13, P.Text2, 600).Center()), Parts.SetRow("lucide:globe", "Name servers", "", K.Text(l.Dns == "" ? "–" : l.Dns, 13, P.Text2, 600).Center()), Parts.SetRow("lucide:fingerprint", "Hardware address", "IT may ask for this", K.Text(l.Mac, 13, P.Text2, 600).Center()))); Gap(12); }
    }
}
[Route("/pc/bluetooth")] public partial class PcBluetooth : PcPage { public override void Build() { Top("Bluetooth", "Headsets, mice, keyboards and phones", "lucide:bluetooth"); Glass(new BluetoothPanel()); } }
[Route("/pc/sound")] public partial class PcSound : PcPage { public override void Build() { Top("Sound", "Volume, speakers and microphone", "lucide:volume-2"); Glass(new SoundPanel()); } }
[Route("/pc/printers")] public partial class PcPrinters : PcPage { public override void Build() { Top("Printers", "Printers of this PC and their queues", "lucide:printer"); Glass(new PrinterPanel()); } }
[Route("/pc/settings")] public partial class PcSettings : PcPage
{
    public override void Build()
    {
        var P = Tokens.P; Top("This PC", $"Settings of {Agent.Host}", "lucide:monitor"); Control Arrow(string to) => Parts.Btn("Open", null, () => Go?.Invoke(to));
        AddChild(Parts.Group("Devices",
            Parts.SetRow("lucide:monitor", "Displays", "Resolution, refresh rate, main display, night light", Arrow("/pc/displays")), Parts.SetRow("lucide:volume-2", "Sound", "Volume, speakers and microphone", Arrow("/pc/sound")),
            Parts.SetRow("lucide:wifi", "Network", Sys.Link is { } l ? $"{l.Kind}, {l.Ip}" : "Not connected", Arrow("/pc/network")), Parts.SetRow("lucide:bluetooth", "Bluetooth", "Headsets, mice and keyboards", Arrow("/pc/bluetooth")), Parts.SetRow("lucide:printer", "Printers", "Default printer, test page and queue", Arrow("/pc/printers")))); Gap(16);
        AddChild(Parts.Group("Desktop", Parts.SetRow("lucide:palette", "Appearance", "Theme, colours, wallpapers and motion", Parts.Btn("Open", null, () => ShellView.I?.Run("appearance"))), Parts.SetRow("lucide:bell", "Notifications and account", "The same settings as on the web dashboard", Arrow("/settings")), Parts.SetRow("lucide:folder", "Files", "Your folders, the company shares and connected drives", Arrow("/explorer")), Parts.SetRow("lucide:scissors", "Snipping tool", "Pictures and recordings of the screen", Arrow("/pc/snipping")), Parts.SetRow("lucide:keyboard", "Keyboard shortcuts", "All keys of the desktop", Arrow("/pc/shortcuts")))); Gap(16);
        { AddChild(Parts.Group("Graphics", Parts.SetRow("lucide:cpu", "Draw the desktop with", RenderingServer.GetVideoAdapterName() + ". A change applies at the next sign-in", Parts.Seg(new (string, string, string?)[] { ("", "Save power", null), ("auto", "Windows decides", null), ("fast", "Fast chip", null) }, Gpu.Choice, v => Gpu.Choice = v)))); Gap(16); }
        AddChild(Parts.Group("About",
            Parts.SetRow("lucide:cpu", "Computer", System.Runtime.InteropServices.RuntimeInformation.OSDescription, K.Text(Agent.Host, 13, P.Text2, 600).Center()), Parts.SetRow("lucide:shield-check", "Managed by NEXUS-GRIDS", Agent.Reachable ? Agent.Online ? "NEXUS Agent is running and connected" : "NEXUS Agent is running, not connected to the dashboard" : "NEXUS Agent is not answering", Parts.Badge(Agent.Reachable ? Agent.Online ? "Connected" : "Offline" : "Not running", Agent.Reachable && Agent.Online ? "ok" : "warn")),
            Parts.SetRow("lucide:info", "NEXUS Shell", "Version of this desktop", K.Text(Env.Version, 13, P.Text2, 600).Center())));
    }
}

[Route("/pc/snipping")] public partial class PcSnipping : PcPage
{
    public override void Build()
    {
        Top("Snipping tool", "Pictures and recordings of the screen", "lucide:scissors"); Control Key(string k) => PcShortcuts.Keys(k).Center();
        AddChild(Parts.Group("Take one", Parts.SetRow("lucide:scan", "Area, window, long page or text", "Drag an area, or click a window", Key("Win+Shift+S")), Parts.SetRow("lucide:app-window", "The window in front", "Copied and saved at once", Key("Alt+PrintScreen")), Parts.SetRow("lucide:monitor", "The whole display", "Copied and saved at once", Key("Win+PrintScreen")), Parts.SetRow("lucide:text-select", "Copy text from the screen", "Read on this PC, nothing is sent anywhere", Key("Win+Shift+T")), Parts.SetRow("lucide:video", "Record the screen", "The same keys stop the recording", Key("Win+Shift+R")))); Gap(16);
        AddChild(Parts.Group("How it works", Parts.SetRow("lucide:save", "Save every picture", "In Pictures, Screenshots", new Toggle(Snip.AutoSave, v => Snip.AutoSave = v).Center()), Parts.SetRow("lucide:mouse-pointer-2", "Show the mouse pointer", "In delayed and window pictures", new Toggle(Snip.Pointer, v => Snip.Pointer = v).Center()), Parts.SetRow("lucide:volume-2", "Record the PC's sound", "", new Toggle(Snip.PcSound, v => Snip.PcSound = v).Center()), Parts.SetRow("lucide:mic", "Record the microphone", "", new Toggle(Snip.Mic, v => Snip.Mic = v).Center()))); Gap(16);
        var r = K.H(8); r.AddChild(U.Primary("New snip", () => Snip.Do("snip"))); r.AddChild(U.Btn("Record", () => Snip.Do("snip-record"), "lucide:video")); AddChild(r);
    }
}
[Route("/pc/shortcuts")] public partial class PcShortcuts : PcPage
{
    static readonly Dictionary<string, (string icon, string name)> Names = new() { ["search"] = ("search", "Search everything"), ["page-search"] = ("text-search", "Search on this page"), ["sidebar"] = ("panel-left", "Show or hide the menu"), ["overview"] = ("panel-right", "Side overview"), ["mute"] = ("bell-off", "Sounds on or off"), ["close"] = ("x", "Close what is open"), ["back"] = ("arrow-left", "Back"), ["forward"] = ("arrow-right", "Forward"), ["refresh"] = ("refresh-cw", "Load the page again"), ["launcher"] = ("grid", "All apps"), ["files"] = ("folder", "Files"), ["desktop"] = ("monitor", "Show the desktop"), ["quick"] = ("sliders", "Quick settings"), ["notifications"] = ("bell", "Notifications"), ["power"] = ("power", "Lock, sign out or shut down"), ["snip"] = ("scissors", "Snipping tool"), ["snip-window"] = ("app-window", "Picture of the window in front"), ["snip-screen"] = ("monitor", "Picture of the whole display"), ["snip-record"] = ("video", "Record the screen, or stop"), ["snip-text"] = ("text-select", "Copy text from the screen") };
    public static HBoxContainer Keys(string k) { var h = K.H(4); foreach (var x in k.Split('+')) h.AddChild(Sidebar.Kbd(x == "PrintScreen" ? "PrtScn" : x)); return h; }
    public override void Build()
    {
        Top("Keyboard shortcuts", "Windows keys keep their usual meaning; programs keep all of theirs", "lucide:keyboard"); void Block(string t, Dictionary<string, string> d) { AddChild(Parts.Group(t, d.GroupBy(x => x.Value).Where(g => Names.ContainsKey(g.Key)).Select(g => { var h = K.H(10); foreach (var x in g) h.AddChild(Keys(x.Key)); return Parts.SetRow("lucide:" + Names[g.Key].icon, Names[g.Key].name, "", h.Center()); }).ToArray())); Gap(16); }
        Block("Anywhere", Shortcuts.WindowsKey); Block("Snipping tool", Shortcuts.Snip); Block("On the desktop", Shortcuts.Desktop);
        AddChild(Parts.Group("Windows itself", Parts.SetRow("lucide:keyboard", "Alt+Tab, Win+L, Win+P, Win+V, Win+arrows, Ctrl+Alt+Del", "Always answered by Windows", null)));
    }
}
/// <summary>The PC's own pages and tools, for search and the launcher.</summary>
public static class PcList
{
    public static readonly (string label, string hint, string icon, string to)[] All = { ("Drivers & updates", "Windows updates and hardware drivers", "download", "/pc/updates"), ("This PC", "Settings of this computer", "monitor", "/pc/settings"), ("Displays", "Resolution, refresh rate, main display", "monitor", "/pc/displays"), ("Network", "Wi-Fi, cable and VPN of this PC", "wifi", "/pc/network"), ("Bluetooth", "Headsets, mice and keyboards", "bluetooth", "/pc/bluetooth"), ("Sound", "Volume, speakers and microphone", "volume-2", "/pc/sound"), ("Printers", "Default printer, test page, queue", "printer", "/pc/printers"), ("Keyboard shortcuts", "All keys of the desktop", "keyboard", "/pc/shortcuts"), ("Snipping tool", "Picture of the screen, mark-up, text", "scissors", "snip"), ("Record the screen", "Video with sound", "video", "snip-record"), ("Snipping tool settings", "Saving, pointer, sound", "scissors", "/pc/snipping") };
}
