// Choose the picture of one app (web: icons/IconMenu.tsx IconPicker): its product's logo, a 3D picture or a line icon.
using Godot;

namespace Nexus.Shell.Shell;

public static class IconPicker
{
    static Palette P => Tokens.P;
    public static void Open(string id, string label, string icon, Color hue, Action done)
    {
        var o = Overlay.I; Overlay.Layer? layer = null; string tab = "suggested", q = ""; var native = (Nav.Model?["tiles"]?[id]).Txt("brand"); var cur = AppTile.Own[id]; var brands = Nav.Icons?["brands"] as JsonObject; var d3 = Nav.Icons?["d3"] as JsonObject;
        var v = K.V(12); var head = K.H(12); head.AddChild(AppTile.Make(icon, hue, 44, id)); var t = K.V(2); t.AddChild(K.Text(label, 15, P.Text, 700).Ellipsis()); t.AddChild(K.Text(cur != null ? "Custom icon" : native != "" ? $"Default: {(brands?[native]).Txt("title")} logo" : "Default: icon pack", 12.5f, P.Muted)); head.AddChild(t.Grow().Center()); head.AddChild(U.Icon("lucide:x", "Close", () => layer?.Close())); v.AddChild(head);
        var tabs = K.H(0); v.AddChild(tabs); var find = new Field1("Search icons…").Boxed(); find.Visible = false; v.AddChild(find); var body = new HFlowContainer(); body.AddThemeConstantOverride("h_separation", 8); body.AddThemeConstantOverride("v_separation", 8); v.AddChild(new Scroll(body));
        void Pick(JsonObject? c) { AppTile.Choose(id, c); layer?.Close(); done(); }
        IEnumerable<(JsonObject c, string t)> List()
        {
            bool F(string s) => q == "" || s.Contains(q, StringComparison.OrdinalIgnoreCase);
            if (tab == "logos") return (brands ?? new()).Where(b => F(b.Key) || F(b.Value.Txt("title"))).Select(b => (new JsonObject { ["kind"] = "brand", ["key"] = b.Key }, b.Value.Txt("title")));
            if (tab == "3d") return (d3 ?? new()).Where(b => F(b.Key) || F(b.Value?.ToString() ?? "")).Select(b => (new JsonObject { ["kind"] = "3d", ["name"] = b.Key }, (b.Value?.ToString() ?? "").Replace('-', ' ')));
            if (tab == "line") return Icons.Names.Where(F).Select(n => (new JsonObject { ["kind"] = "line", ["name"] = n }, n.Replace('-', ' ')));
            var s = new List<(JsonObject, string)>(); if (native != "") { s.Add((new JsonObject { ["kind"] = "brand", ["key"] = native }, $"{(brands?[native]).Txt("title")} logo")); if ((brands?[native]).Txt("color") != "") s.Add((new JsonObject { ["kind"] = "brand", ["key"] = native, ["colour"] = true }, "Logo, brand colours")); }
            if (d3?[icon] != null) s.Add((new JsonObject { ["kind"] = "3d", ["name"] = icon }, "3D")); s.Add((new JsonObject { ["kind"] = "line", ["name"] = icon }, "Line")); return s;
        }
        void Fill()
        {
            foreach (var c in tabs.GetChildren()) c.QueueFree(); tabs.AddChild(U.Seg(tab, x => { tab = x; q = ""; find.Text = ""; find.Visible = x != "suggested"; Fill(); }, ("suggested", "Suggested"), ("logos", "Logos"), ("3d", "3D"), ("line", "Line")));
            foreach (var c in body.GetChildren()) { body.RemoveChild(c); c.QueueFree(); } bool big = tab == "suggested"; var now = cur?.ToJsonString(); int n = 0;
            foreach (var (c, title) in List())
            {
                bool on = c.ToJsonString() == now; var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : P.CardSoft, 14, on ? P.Accent : P.Line), Hover = K.Box(P.CardSoft, 14, P.LineHi), Tip = title, Click = () => Pick(c) }; var x = K.V(8); x.AddChild(AppTile.Make(icon, hue, big ? 52 : 40, id, c)); if (big) { var l = K.Text(title, 12, P.Text2).Ellipsis(); l.HorizontalAlignment = HorizontalAlignment.Center; l.CustomMinimumSize = new Vector2(104, 0); x.AddChild(l); } h.AddChild(K.Pad(8, 8, 8, 8, x)); body.AddChild(h); n++;
            }
            if (n == 0) body.AddChild(K.Text($"Nothing matches “{q}”.", 13, P.Muted));
        }
        find.TextChanged += s => { q = s.Trim(); Fill(); };
        var foot = K.H(8); foot.Alignment = BoxContainer.AlignmentMode.End; foot.AddChild(U.Btn("Back to default", () => Pick(null), "", "", cur != null)); foot.AddChild(U.Primary("Done", () => layer?.Close())); v.AddChild(foot);
        Fill(); var size = new Vector2(Math.Min(560, o.Size.X - 32), Math.Min(560, o.Size.Y - 32)); layer = o.Show("icon", K.Panel(Overlay.SheetBox(18, 16), v), new Rect2((o.Size - size) / 2, size), o.Size / 2, true);
    }
}
