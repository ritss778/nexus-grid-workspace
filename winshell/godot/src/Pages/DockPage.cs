// "This PC" > Dock: where the dock is, how big, when it hides, and which apps are on it (Data/DockPrefs.cs).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Common;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/pc/dock")] public partial class PcDock : PcPage
{
    static void Apply(Action a) { a(); ShellView.I?.DockChanged(); }
    Control Slide(int min, int max, int value, Func<int, string> text, Action<int> live, Action done)
    {
        var P = Tokens.P; var r = K.H(10); var t = K.Text(text(value), 13, P.Text2, 600); t.HorizontalAlignment = HorizontalAlignment.Right; t.CustomMinimumSize = new Vector2(48, 0);
        r.AddChild(new GSlider(min, max, value, v => { t.Text = text((int)v); live((int)v); ShellView.I?.Dock?.Restyle(); }, _ => done()).Fixed(210, 24).Center()); r.AddChild(t.Center()); return r;
    }
    public override void Build()
    {
        var P = Tokens.P; Top("Dock", "Your own arrangement on this PC", "lucide:panel-bottom"); void Whole() => ShellView.I?.DockChanged();
        AddChild(Parts.Group("Place and size",
            Parts.SetRow("lucide:move", "Side of the screen", "Maximised programs make room for it", Parts.Seg(new List<(string, string, string?)> { ("left", "Left", null), ("bottom", "Bottom", null), ("right", "Right", null) }, DockPrefs.Edge, v => Apply(() => DockPrefs.Edge = v))),
            Parts.SetRow("lucide:scaling", "Icon size", "", Slide(DockPrefs.MinIcon, DockPrefs.MaxIcon, DockPrefs.Icon, v => $"{v} px", v => DockPrefs.Icon = v, Whole)),
            Parts.SetRow("lucide:zoom-in", "Grow under the pointer", Look.Effects == "light" ? "Off while the animation level is Light" : "", Slide(0, DockPrefs.MaxZoom, DockPrefs.Zoom, v => v == 0 ? "Off" : $"{v}%", v => DockPrefs.Zoom = v, Whole)))); Gap(16);
        var how = DockPrefs.Show switch { "auto" => "It slides away. Touch its edge of the screen to bring it back", "off" => "Not shown. The Windows key still opens all apps", _ => "Always in view, except over full-screen programs" };
        AddChild(Parts.Group("Hiding", Parts.SetRow("lucide:eye-off", "Show the dock", how, Parts.Seg(new List<(string, string, string?)> { ("always", "Always", null), ("auto", "Hide by itself", null), ("off", "Off", null) }, DockPrefs.Show, v => Apply(() => DockPrefs.Show = v))))); Gap(16);

        var apps = DockPrefs.Apps(); var rows = new List<Control>();
        for (int i = 0; i < apps.Count; i++)
        {
            int at = i; var a = apps[i]; var id = a.Str("id"); var h = K.H(4);
            h.AddChild(U.Icon("lucide:chevron-up", "Move forward", () => { if (at > 0) Move(at, -1); }, 32)); h.AddChild(U.Icon("lucide:chevron-down", "Move back", () => { if (at < apps.Count - 1) Move(at, 1); }, 32)); h.AddChild(U.Icon("lucide:x", "Remove from the dock", () => Apply(() => DockPrefs.Remove(id)), 32));
            rows.Add(Parts.SetRow(a.Str("kind") switch { "exe" => "lucide:app-window", "rdp" => "lucide:server", "url" => "lucide:globe", _ => "lucide:layout-grid" }, a.Str("name"), DockPrefs.IsPin(id) ? "Added by you" : "From IT", h.Center()));
        }
        if (rows.Count == 0) rows.Add(Parts.SetRow("lucide:layout-grid", "No apps on the dock", "Add some below, or put IT's apps back", null));
        AddChild(Parts.Group("On the dock", rows.ToArray())); Gap(12); var bar = K.H(8); bar.AddChild(U.Primary("Add a page", AddPage)); bar.AddChild(U.Btn("Standard dock", () => Overlay.I.Confirm("Standard dock", "Put the dock back at the bottom, in its normal size, with IT's apps only?", "Reset", () => Apply(DockPrefs.Reset)))); AddChild(bar); Gap(16);

        var off = Agent.DockApps.Where(a => DockPrefs.Hidden.Contains(a.Str("id"))).ToList();
        if (off.Count > 0) { AddChild(Parts.Group("Taken off", off.Select(a => Parts.SetRow("lucide:eye-off", a.Str("name"), "From IT", Parts.Btn("Put back", null, () => Apply(() => DockPrefs.Restore(a.Str("id")))))).ToArray())); Gap(16); }
        var t = K.Text("You can also drag icons along the dock, drag them off it, or right-click it. New programs are added by IT.", 12.5f, P.Muted); t.AutowrapMode = TextServer.AutowrapMode.WordSmart; AddChild(t);
    }
    static void Move(int at, int by) { var ids = DockPrefs.Apps().Select(a => a.Str("id")).ToList(); (ids[at], ids[at + by]) = (ids[at + by], ids[at]); Apply(() => DockPrefs.Order = ids); }

    /// <summary>The pages this person can open, from the dashboard's own search list.</summary>
    static void AddPage()
    {
        var P = Tokens.P; Overlay.Layer? layer = null; var all = Nav.Search.OfType<JsonObject>().Where(x => x.Txt("to").StartsWith("/") && !x.IsOn("external") && x.Txt("kind") is "Page" or "Console").GroupBy(x => x.Txt("to")).Select(g => g.First()).Where(x => !DockPrefs.IsPin("page:" + x.Txt("to"))).ToList();
        var v = K.V(10); v.AddChild(K.Text("Add a page to the dock", 16, P.Text, 700)); var find = new Field1("Search pages…"); v.AddChild(find.Boxed()); var list = K.V(0); v.AddChild(new Scroll(list).Fixed(0, 360));
        void Fill()
        {
            foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); } var q = find.Text.Trim(); var hits = all.Where(x => q == "" || x.Txt("label").Contains(q, StringComparison.OrdinalIgnoreCase) || x.Txt("cat").Contains(q, StringComparison.OrdinalIgnoreCase)).Take(60).ToList(); if (hits.Count == 0) list.AddChild(K.Text("No page with that name.", 13, P.Muted));
            foreach (var x in hits) { var h = new Hit { Normal = K.Box(Colors.Transparent, 8), Hover = K.Box(P.CardSoft, 8), CustomMinimumSize = new Vector2(0, 40), Click = () => { layer?.Close(); Apply(() => DockPrefs.PinPage(x.Txt("to"), x.Txt("label"), x.Txt("icon"))); } }; var r = K.H(12); r.AddChild(Icons.Rect(x.Txt("icon", "globe"), 17, P.Muted)); r.AddChild(K.Text(x.Txt("label"), 13.5f, P.Text, 600).Grow()); r.AddChild(K.Text(x.Txt("cat"), 12, P.Muted)); h.AddChild(K.Pad(10, 0, 10, 0, r)); list.AddChild(h); }
        }
        find.TextChanged += _ => Fill(); Fill(); var o = Overlay.I; float w = Math.Min(480, o.Size.X - 32); layer = o.Show("dock-add", K.Panel(Overlay.SheetBox(16, 20), v), new Rect2((o.Size.X - w) / 2, Math.Max(16, (o.Size.Y - 500) / 2), w, 0), o.Size / 2, true); find.CallDeferred(Control.MethodName.GrabFocus);
    }
}
