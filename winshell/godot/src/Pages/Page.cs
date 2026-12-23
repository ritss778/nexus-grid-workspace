// A native page and the host that shows it under the top bar, with the family tabs the web shows above related pages.
using System;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public abstract partial class Page : VBoxContainer
{
    public string Path = "/";
    public Action<string>? Go;
    protected static Palette P => Tokens.P;
    public abstract void Build();
    /// <summary>True for pages that fill the window and scroll inside (app centre, chat, files).</summary>
    public virtual bool Fills => false;
    protected void Gap(float h) => AddChild(K.Spacer(0, h));
    public static void OpenWeb(string path) => Native.Launch.Web(path);
}

public partial class PageHost : ScrollContainer
{
    public const float ContentWidth = 962;
    VBoxContainer? _col;
    public Action<string>? Go;

    public PageHost()
    {
        HorizontalScrollMode = ScrollMode.Disabled; VerticalScrollMode = ScrollMode.Auto; FollowFocus = false;
        AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
        var bar = GetVScrollBar();
        bar.AddThemeStyleboxOverride("scroll", K.Box(Tokens.P.Dark ? Tokens.Hex("#17191c") : Tokens.Hex("#f1f1f1")));
        bar.AddThemeStyleboxOverride("scroll_focus", K.Box(Tokens.P.Dark ? Tokens.Hex("#17191c") : Tokens.Hex("#f1f1f1")));
        var g = Tokens.P.Dark ? Tokens.Hex("#4b4f55") : Tokens.Hex("#c1c1c1");
        bar.AddThemeStyleboxOverride("grabber", K.Box(g, 5));
        bar.AddThemeStyleboxOverride("grabber_highlight", K.Box(g.Lightened(0.15f), 5));
        bar.AddThemeStyleboxOverride("grabber_pressed", K.Box(g.Lightened(0.25f), 5));
        bar.CustomMinimumSize = new Vector2(10, 0);
    }

    public void Show(Page page, JsonNode? fam, string current)
    {
        foreach (var c in GetChildren()) if (c is not ScrollBar) c.QueueFree();
        var pad = K.Pad(28, 76, 38, 64 + Shell.Dock.Reserve - 24);        // 56 px top bar + 20: the page scrolls under the frosted bar, as on the web
        pad.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _col = K.V(0);
        _col.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        pad.AddChild(_col);
        AddChild(pad);
        if (fam != null) { _col.AddChild(FamTabs(fam, current)); _col.AddChild(K.Spacer(0, 20)); }
        page.Go = Go;
        page.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        page.AddThemeConstantOverride("separation", 0);
        _col.AddChild(page);
        if (page.Fills) { pad.SizeFlagsVertical = _col.SizeFlagsVertical = page.SizeFlagsVertical = SizeFlags.ExpandFill; pad.AddThemeConstantOverride("margin_bottom", Shell.Dock.Reserve + 4); }
        page.Build();
        ScrollVertical = 0;
    }

    Control FamTabs(JsonNode fam, string current)
    {
        var P = Tokens.P;
        var wrap = new Control { CustomMinimumSize = new Vector2(0, 45), MouseFilter = MouseFilterEnum.Pass };
        var line = new ColorRect { Color = P.Line, MouseFilter = MouseFilterEnum.Ignore };
        line.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomWide); line.OffsetTop = -1; wrap.AddChild(line);
        var row = K.H(18); row.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); row.OffsetBottom = -1;
        var name = K.H(7); name.AddChild(Icons.Rect(fam.Txt("icon", "circle"), 14, P.Muted)); name.AddChild(K.Text(fam.Txt("label"), 12.5f, P.Muted, 600));
        row.AddChild(name.Center());
        var tabs = K.H(0);
        foreach (var k in fam.List("kids"))
        {
            if (k == null) continue;
            var to = k.Txt("to");
            bool on = to == current;
            var h = new Hit { Normal = K.Empty(10, 0, 10, 0), Hover = K.Empty(10, 0, 10, 0) };
            var col = K.V(0);
            var lbl = K.Text(k.Txt("label"), 13, on ? P.Text : P.Muted, 600);
            lbl.SizeFlagsVertical = SizeFlags.ExpandFill;
            if (k["badge"] != null || k.IsOn("ext")) { var r = K.H(4); r.SizeFlagsVertical = SizeFlags.ExpandFill; r.AddChild(lbl); r.AddChild(k.IsOn("ext") ? Icons.Rect("external", 11, P.Muted) : K.Text(k["badge"]!.ToString(), 11, P.Muted, 600)); col.AddChild(r); } else col.AddChild(lbl);
            var u = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(0, 2) };
            u.AddThemeStyleboxOverride("panel", K.Box(on ? P.Text : Colors.Transparent, 2));
            col.AddChild(u);
            h.AddChild(col);
            h.CustomMinimumSize = new Vector2(0, 44);
            h.Click = () => Go?.Invoke(to);
            tabs.AddChild(h);
        }
        row.AddChild(tabs);
        wrap.AddChild(row);
        return wrap;
    }
}
