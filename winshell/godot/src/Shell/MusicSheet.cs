// The Music panel, header pill and Home card.
using System;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Shell;

public static class MusicUi
{
    static Palette P => Tokens.P; static byte[]? _raw; static Texture2D? _art;
    static Texture2D? Art { get { var b = Sys.Now?.Cover; if (!ReferenceEquals(b, _raw)) { _raw = b; _art = U.Decode(b); } return _art; } }
    static Control Cover(float size, float radius)
    {
        var h = new Panel { ClipChildren = CanvasItem.ClipChildrenMode.AndDraw, CustomMinimumSize = new(size, size), MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; h.AddThemeStyleboxOverride("panel", K.Box(Tokens.Mix(P.CardSoft, P.Accent, 0.16f), radius)); Control c = Art is { } t ? new TextureRect { Texture = t, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = Control.MouseFilterEnum.Ignore } : new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore };
        if (Art == null) c.AddChild(Icons.Rect("lucide:music", (int)(size * 0.46f), P.Accent)); c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); h.AddChild(c); return h;
    }
    static async void Act(string a) { await WinRadio.Media(a); await System.Threading.Tasks.Task.Delay(350); await Sys.Refresh(); }
    static Hit Key(string icon, string tip, string act, int size, int px, bool main = false) { var h = new Hit { Normal = main ? K.Box(P.Accent, size / 2f) : K.Empty(0, 0, 0, 0), Hover = K.Box(main ? P.Accent.Lightened(0.08f) : P.CardSoft, size / 2f), Tip = tip, Click = () => Act(act), CustomMinimumSize = new(size, size) }; h.AddChild(Icons.Rect(icon, px, main ? P.OnAccent : P.Text2).Center()); return h; }
    static HBoxContainer Keys(int size, int px, int main) { bool on = Sys.Now?.IsPlaying == true; var r = K.H(main > size ? 8 : 2); r.AddChild(Key("lucide:skip-back", "Previous track", "prev", size, px).Center()); r.AddChild(Key(on ? "lucide:pause" : "lucide:play", on ? "Pause" : "Play", "play", main, px + (main > size ? 2 : 0), true).Center()); r.AddChild(Key("lucide:skip-forward", "Next track", "next", size, px).Center()); return r; }
    public static string State => $"{Data.Music.Allowed}|{Sys.Now?.Title}|{Sys.Now?.Artist}|{Sys.Now?.IsPlaying}|{Sys.Now?.Cover?.Length}";

    /// <summary>Header pill (.st-yt-pill).</summary>
    public static Control Pill(bool narrow)
    {
        var n = Sys.Now; bool on = n?.IsPlaying == true; var r = K.H(8); r.AddChild(Cover(26, 13)); if (!narrow) { var t = K.V(0); t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; t.CustomMinimumSize = new(Math.Min(104, 60 + (n?.Title.Length ?? 0) * 4), 0); t.AddChild(K.Text(n?.Title ?? "Music", 11.5f, P.Text, 700).Ellipsis()); t.AddChild(K.Text(n?.Artist is { Length: > 0 } a ? a : on ? "Playing" : "YouTube", 10, P.Muted).Ellipsis()); r.AddChild(t); }
        r.AddChild(Keys(26, 13, 26)); return new Hit { Normal = K.Box(P.CardSoft, 17, on ? Tokens.With(P.Accent, 0.45f) : P.Line), Hover = K.Box(P.CardSoft, 17, P.LineHi), Tip = "Now playing. Opens the player", Click = Open }.With(K.Pad(4, 3, 6, 3, r)).Center();
    }

    /// <summary>What plays now, with its buttons: the Home card and the top of the panel.</summary>
    public static Control Now(float art = 76)
    {
        var n = Sys.Now; var r = K.H(14); r.AddChild(Cover(art, 14)); var t = K.V(3); t.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter; t.AddChild(K.Text(n?.Title ?? "Nothing playing", 14.5f, P.Text, 700).Ellipsis()); t.AddChild(n == null ? U.Wrap("Open the player to paste a YouTube or YouTube Music link", 12, P.Muted) : K.Text(n.Artist, 12, P.Muted).Ellipsis()); var k = Keys(32, 14, 40); t.AddChild(K.Pad(0, 6, 0, 0, k)); r.AddChild(t.Grow()); return K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 12, 12), r);
    }

    public static void Open()
    {
        var o = Overlay.I; Overlay.Layer? l = null; float w = Math.Min(420, o.Size.X - 24); var v = K.V(14); var h = K.H(10); h.AddChild(K.Panel(K.Box(Tokens.Hex("#ef4444"), 10, null, 0, 8, 8), Icons.Rect("lucide:music", 16, Colors.White)).Center()); h.AddChild(K.Text("Music", 16, P.Text, 700).Grow().Center()); h.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => l?.Close()).Fixed(32, 32).Center()); v.AddChild(h);
        var top = K.V(0); v.AddChild(top); string was = ""; void Top() { if (!GodotObject.IsInstanceValid(top)) { Sys.Changed -= Later; return; } if (was == State) return; was = State; foreach (var c in top.GetChildren()) { top.RemoveChild(c); c.QueueFree(); } top.AddChild(Now(64)); } void Later() => Callable.From(Top).CallDeferred(); Top(); Sys.Changed += Later;
        var add = K.H(8); var f = Form.Box(new Field1("Paste a YouTube or YouTube Music link", 13.5f)); f.CustomMinimumSize = new(0, 38); add.AddChild(f.Grow()); var list = K.V(4); void Go() { var s = Data.Music.Parse(f.Text); if (s == null) { o.Toast("That is not a YouTube link.", true); return; } f.Text = ""; Data.Music.Play(s); Rows(); } f.TextSubmitted += _ => Go(); add.AddChild(U.Primary("Play", Go)); v.AddChild(add); v.AddChild(list);
        void Rows()
        {
            foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); } var all = Data.Music.Saved; if (all.Count > 0) list.AddChild(K.Text("Saved", 12, P.Muted, 650));
            foreach (var s in all) { var r = K.H(10); r.AddChild(Icons.Rect(s.Type == "playlist" ? "lucide:list" : "lucide:music", 15, P.Muted).Center()); r.AddChild(K.Text(s.Title != "" ? s.Title : s.Id, 13, P.Text, 600).Ellipsis().Grow().Center()); r.AddChild(Sidebar.IconButton("lucide:x", 13, "Remove", () => { Data.Music.Forget(s.Id); Rows(); }).Fixed(28, 28).Center()); list.AddChild(new Hit { Normal = K.Box(P.CardSoft, 10), Hover = K.Box(Tokens.Mix(P.CardSoft, P.Accent, 0.1f), 10), Click = () => { Data.Music.Play(s); Rows(); } }.With(K.Pad(10, 4, 4, 4, r))); }
        }
        Rows(); v.AddChild(U.Wrap("Music plays in its own Brave window with your YouTube sign-in. These buttons, and the ones in Quick settings, control it.", 12, P.Muted)); l = o.Show("music", K.Panel(Overlay.SheetBox(18, 16), v), new Rect2(o.Size.X - w - 16, 64, w, 0), new Vector2(o.Size.X - 200, 40), false, () => Sys.Changed -= Later);
    }
}
