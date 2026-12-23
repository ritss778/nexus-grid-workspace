// The snipping tool. PrtScn or Win+Shift+S freezes the screen: drag an area, or click a window. The picture is copied and saved at
// once and a small card offers the editor. It also takes pages longer than the screen, reads text, and records the screen.
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Shell;

public static class Snip
{
    static SnipStage? _stage; public static SnipBar? Bar; static bool _busy;
    public static int Delay { get => int.TryParse(Local.Get("snip-delay"), out var d) ? d : 0; set => Local.Set("snip-delay", value.ToString()); }
    public static bool Pointer { get => Local.Get("snip-pointer") == "1"; set => Local.Set("snip-pointer", value ? "1" : "0"); }
    public static bool AutoSave { get => Local.Get("snip-save", "1") == "1"; set => Local.Set("snip-save", value ? "1" : "0"); }
    public static bool PcSound { get => Local.Get("snip-pcsound", "1") == "1"; set => Local.Set("snip-pcsound", value ? "1" : "0"); }
    public static bool Mic { get => Local.Get("snip-mic") == "1"; set => Local.Set("snip-mic", value ? "1" : "0"); }
    public static Node Root => ShellView.I!.GetTree().Root;

    /// <summary>What a shortcut asks for: snip, snip-window, snip-screen, snip-record, snip-text.</summary>
    public static async void Do(string act)
    {
        if (act == "snip-esc") { _stage?.Close(); return; }         if (_stage != null) { _stage.Close(); return; } if (Bar != null) { if (act == "snip-record") Bar.Finish(); return; }
        if (act == "snip-window") { var r = Snap.Active() ?? Snap.Display(Snap.Mouse); Done(Snap.Shoot(r, Pointer)); return; } if (act == "snip-screen") { Done(Snap.Shoot(Snap.Display(Snap.Mouse), Pointer), true); return; }
        await Open(act switch { "snip-record" => "record", "snip-text" => "text", _ => "area" }, 0);
    }
    public static async Task Open(string mode, int wait)
    {
        if (_busy) return; _busy = true; try
        {
            if (wait > 0) { using var c = new SnipCount(wait); Root.AddChild(c); await c.Wait(); await ShellView.I!.ToSignal(ShellView.I.GetTree().CreateTimer(0.12), SceneTreeTimer.SignalName.Timeout); }
            var all = Snap.All; var pic = Snap.Shoot(all, Pointer && wait > 0); if (pic == null) { Overlay.I.Toast("Windows does not allow a picture of the screen right now.", true); return; }
            _stage = new SnipStage(pic, all, mode); _stage.TreeExited += () => { _stage = null; Keys.Modal = false; }; Keys.Modal = true; Root.AddChild(_stage); _stage.Start();
        }
        finally { _busy = false; }
    }
    /// <summary>Copies and saves a new picture, then shows the card.</summary>
    public static void Done(Image? pic, bool save = false)
    {
        if (pic == null) { Overlay.I.Toast("Windows does not allow a picture of the screen right now.", true); return; } bool copied = Snap.Copy(pic); string file = ""; if (AutoSave || save) try { file = Snap.Fresh(); if (pic.SavePng(file) != Error.Ok) file = ""; } catch (Exception e) { Log.W("snip: " + e.Message); file = ""; }
        Tone.Play("snap"); new SnipCard(pic, file, "", copied ? file != "" ? "Copied and saved" : "Copied" : file != "" ? "Saved. Another program is using the clipboard" : "Could not be copied").Show_();
    }
    public static async void Text(Image pic) { var (w, err) = await Snap.Read(pic); if (err != "") { Overlay.I.Toast(err, true); return; } var t = Lines(w); if (t == "") { Overlay.I.Toast("No text was found there."); return; } DisplayServer.ClipboardSet(t); Overlay.I.Toast("Text copied: " + (t.Length > 70 ? t[..70].Replace('\n', ' ') + "…" : t.Replace('\n', ' '))); }
    public static string Lines(IEnumerable<Word> w) => string.Join("\n", w.GroupBy(x => x.Line).Select(g => string.Join(" ", g.Select(x => x.Text))));
    public static void Place(Window w, Rect2I r) { w.Position = r.Position; w.Size = r.Size; }
    public static float Scale => ShellView.I!.GetWindow().ContentScaleFactor;
    /// <summary>One small window of the tool: no frame, over everything.</summary>
    public static T Bare<T>(T w) where T : Window { w.Borderless = true; w.Unresizable = true; w.AlwaysOnTop = true; w.Transparent = true; w.TransparentBg = true; w.Transient = false; w.ContentScaleFactor = Scale; return w; }

    // ---- a page longer than the screen ----
    public static async void Long(Rect2I area)
    {
        var old = Snap.Mouse; var mid = area.Position + area.Size / 2; var pics = new List<Image>(); async Task Wait(double s) => await ShellView.I!.ToSignal(ShellView.I.GetTree().CreateTimer(s), SceneTreeTimer.SignalName.Timeout); var note = new SnipNote("Scrolling… move the mouse or press Esc to stop"); Root.AddChild(note); note.Start(area); await Wait(0.35); Snap.MoveMouse(mid); await Wait(0.1); int height = area.Size.Y;
        async Task<Image?> Still() { Image? was = null; for (int t = 0; t < 14; t++) { var p = Snap.Shoot(area); if (p == null || was != null && p.GetData().AsSpan().SequenceEqual(was.GetData())) return p; was = p; await Wait(0.09); } return was; }        // smooth scrolling has come to rest
        for (int i = 0; i < 80 && height < 16000; i++) { var p = await Still(); if (p == null) break; if (pics.Count > 0) { var (m, _, _) = Snap.Moved(pics[^1], p); if (m == 0) break; height += m; } pics.Add(p); if (Snap.Mouse.DistanceTo(mid) > 12 || note.Stopped) break; Snap.Wheel(mid, area.Size.Y > 700 ? 3 : area.Size.Y > 350 ? 2 : 1); await Wait(0.14); }
        note.QueueFree(); Snap.MoveMouse(old); if (pics.Count == 0) { Overlay.I.Toast("Nothing could be captured.", true); return; } var all = await Task.Run(() => Snap.Join(pics)); if (pics.Count == 1) Overlay.I.Toast("That part did not scroll, so it is a normal snip."); Done(all);
    }
}

/// <summary>The frozen screen with its bar: choose what becomes the picture.</summary>
public partial class SnipStage : Window
{
    static Palette P => Tokens.P; readonly Image _img; readonly Texture2D _pic; readonly Rect2I _all; readonly List<SnapWin> _wins; string _mode; readonly Stage _c; Control? _bar; bool _over;
    static readonly (string id, string icon, string name)[] Modes = { ("area", "lucide:scan", "Area or window"), ("free", "lucide:pencil", "Freehand shape"), ("screen", "lucide:monitor", "Whole display"), ("long", "lucide:scroll-text", "Long page (scrolls by itself)"), ("text", "lucide:text-select", "Copy text"), ("record", "lucide:video", "Record the screen") };
    public SnipStage(Image img, Rect2I all, string mode)
    {
        _img = img; _pic = ImageTexture.CreateFromImage(img); _all = all; _mode = mode; _wins = Snap.Wins(); Title = "Snip"; Snip.Bare(this); Transparent = TransparentBg = false; Snip.Place(this, all); _c = new Stage(this); _c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(_c); Build();
    }
    public void Start() { Show(); Snip.Place(this, _all); DesktopWindow.Tool(this, true); Snip.Place(this, _all); if (Env.Windows) Programs.Front(DesktopWindow.Handle(this)); GrabFocus(); _c.GrabFocus(); }
    public void Close() { if (_over) return; _over = true; Hide(); QueueFree(); }
    void Build()
    {
        _bar?.QueueFree(); var r = K.H(4); foreach (var (id, icon, name) in Modes) { bool on = _mode == id; var h = new Hit { Normal = K.Box(on ? P.Accent : Colors.Transparent, 10), Hover = K.Box(on ? P.Accent : P.CardSoft, 10), Tip = name, CustomMinimumSize = new(40, 38), Click = () => { _mode = id; Build(); _c.Reset(); } }; h.AddChild(Icons.Rect(icon, 18, on ? P.OnAccent : P.Text2).Center()); r.AddChild(h); }
        void Line() => r.AddChild(K.Pad(5, 8, 5, 8, new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 22), MouseFilter = Control.MouseFilterEnum.Ignore })); Hit Flip(string icon, string tip, bool on, Action act) { var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.18f) : Colors.Transparent, 10, on ? P.Accent : Colors.Transparent), Hover = K.Box(P.CardSoft, 10), Tip = tip, CustomMinimumSize = new(40, 38), Click = () => { act(); Build(); } }; h.AddChild(Icons.Rect(icon, 17, on ? P.Accent : P.Text2).Center()); return h; }
        Line(); if (_mode == "record") { r.AddChild(Flip("lucide:volume-2", Snip.PcSound ? "PC sound: recorded" : "PC sound: not recorded", Snip.PcSound, () => Snip.PcSound = !Snip.PcSound)); r.AddChild(Flip("lucide:mic", Snip.Mic ? "Microphone: recorded" : "Microphone: not recorded", Snip.Mic, () => Snip.Mic = !Snip.Mic)); }
        else { foreach (var s in new[] { 3, 5, 10 }) { var h = new Hit { Hover = K.Box(P.CardSoft, 10), Tip = $"Start again in {s} seconds, for menus and hover texts", CustomMinimumSize = new(38, 38), Click = () => { Close(); _ = Snip.Open(_mode, s); } }; h.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(K.Text(s + " s", 12.5f, P.Text2, 650))); r.AddChild(h); } r.AddChild(Flip("lucide:mouse-pointer-2", "Show the mouse pointer in delayed snips", Snip.Pointer, () => Snip.Pointer = !Snip.Pointer)); }
        Line(); var x = new Hit { Hover = K.Box(P.CardSoft, 10), Tip = "Close (Esc)", CustomMinimumSize = new(40, 38), Click = Close }; x.AddChild(Icons.Rect("lucide:x", 17, P.Text2).Center()); r.AddChild(x);
        var box = K.Box(Tokens.With(P.Card, 0.97f), 16, P.Line, 1, 8, 7); box.ShadowColor = new Color(0, 0, 0, 0.35f); box.ShadowSize = 18; var p = K.Panel(box, r); p.MouseFilter = Control.MouseFilterEnum.Stop; var c = new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }; c.AddChild(p); var main = Env.Windows ? new Rect2I(DisplayServer.ScreenGetPosition(DisplayServer.GetPrimaryScreen()), DisplayServer.ScreenGetSize(DisplayServer.GetPrimaryScreen())) : _all; float k = ContentScaleFactor; var o = (Vector2)(main.Position - _all.Position) / k; c.Position = o + new Vector2(0, 18); c.Size = new(main.Size.X / k, 60); _bar = c; AddChild(c);
    }
    void Finish(Rect2I r, Vector2[]? shape = null)
    {
        if (r.Size.X < 1 || r.Size.Y < 1) return; var mode = _mode; var img = _img; var real = new Rect2I(r.Position + _all.Position, r.Size); Close(); if (mode == "long") { Snip.Long(real); return; } if (mode == "record") { SnipBar.Begin(real); return; }
        var p = img.GetRegion(r); if (mode == "text") { Snip.Text(p); return; } if (shape != null) Cut(p, shape.Select(v => v - (Vector2)r.Position).ToArray()); Snip.Done(p);
    }
    /// <summary>Clears everything outside a freehand shape.</summary>
    static void Cut(Image p, Vector2[] s)
    {
        int w = p.GetWidth(), h = p.GetHeight(); var d = p.GetData(); var xs = new List<float>(); for (int y = 0; y < h; y++) { xs.Clear(); float cy = y + 0.5f; for (int i = 0, j = s.Length - 1; i < s.Length; j = i++) if (s[i].Y > cy != s[j].Y > cy) xs.Add(s[i].X + (cy - s[i].Y) / (s[j].Y - s[i].Y) * (s[j].X - s[i].X)); xs.Sort(); int at = 0; for (int x = 0; x < w; x++) { while (at < xs.Count && xs[at] <= x + 0.5f) at++; if (at % 2 == 0) d[(y * w + x) * 4 + 3] = 0; } } p.SetData(w, h, false, Image.Format.Rgba8, d);
    }

    sealed partial class Stage : Control
    {
        readonly SnipStage _s; Vector2 _m, _a; bool _down, _drag; readonly List<Vector2> _free = new(); Rect2I _hover; readonly Lens _lens;
        public Stage(SnipStage s) { _s = s; FocusMode = FocusModeEnum.All; MouseDefaultCursorShape = CursorShape.Cross; TextureFilter = TextureFilterEnum.Nearest; _lens = new Lens(this); AddChild(_lens); }
        float Kf => _s.ContentScaleFactor; public Vector2I Px(Vector2 p) => ((Vector2I)(p * Kf).Floor()).Clamp(Vector2I.Zero, _s._all.Size - Vector2I.One);
        public void Reset() { _down = _drag = false; _free.Clear(); Aim(); GrabFocus(); }
        public override void _Ready() { _m = Env.Windows ? (Vector2)(Snap.Mouse - _s._all.Position) / Kf : new(620, 380); Aim(); }
        void Aim()
        {
            var at = Px(_m) + _s._all.Position; Rect2I r = Snap.Display(at); if (_s._mode is not ("screen" or "free")) foreach (var w in _s._wins) if (w.At.HasPoint(at)) { r = w.At; break; } _hover = new(r.Position - _s._all.Position, r.Size); QueueRedraw(); _lens.Move(_m);
        }
        Rect2I Sel { get { var a = Px(_a); var b = Px(_m); var p = a.Min(b); return new(p, (a - b).Abs() + Vector2I.One); } }
        public override void _GuiInput(InputEvent e)
        {
            if (e is InputEventMouseMotion m) { _m = m.Position; if (_down && _s._mode != "screen") { if (!_drag && _m.DistanceTo(_a) > 4) _drag = true; if (_drag && _s._mode == "free" && (_free.Count == 0 || _free[^1].DistanceTo(_m) > 2)) _free.Add(_m); } Aim(); AcceptEvent(); return; }
            if (e is InputEventMouseButton { ButtonIndex: MouseButton.Right, Pressed: true }) { if (_down) Reset(); else _s.Close(); AcceptEvent(); return; } if (e is not InputEventMouseButton { ButtonIndex: MouseButton.Left } b) return; AcceptEvent(); _m = b.Position;
            if (b.Pressed) { _a = _m; _down = true; _drag = false; _free.Clear(); return; } if (!_down) return; _down = false; if (!_drag) { _s.Finish(_hover); return; }
            if (_s._mode == "free") { if (_free.Count < 3) { Reset(); return; } var pts = _free.Select(p => p * Kf).ToArray(); var lo = pts.Aggregate((x, y) => x.Min(y)); var hi = pts.Aggregate((x, y) => x.Max(y)); _s.Finish(new Rect2I((Vector2I)lo.Floor(), (Vector2I)(hi - lo).Ceil() + Vector2I.One).Intersection(new(Vector2I.Zero, _s._all.Size)), pts); return; }
            _s.Finish(Sel);
        }
        public override void _UnhandledKeyInput(InputEvent e)
        {
            if (e is not InputEventKey { Pressed: true } k) return; GetViewport().SetInputAsHandled(); int step = k.ShiftPressed ? 10 : 1; Vector2I d = k.Keycode switch { Key.Left => new(-step, 0), Key.Right => new(step, 0), Key.Up => new(0, -step), Key.Down => new(0, step), _ => Vector2I.Zero };
            if (d != Vector2I.Zero) { if (Env.Windows) Snap.MoveMouse(Snap.Mouse + d); else { _m += d; Aim(); } return; } switch (k.Keycode)
            {
                case Key.Escape: _s.Close(); break; case Key.Enter or Key.KpEnter: _s.Finish(_down && _drag && _s._mode != "free" ? Sel : _hover); break;
                case Key.C: { var hex = "#" + _s._img.GetPixelv(Px(_m)).ToHtml(false).ToUpperInvariant(); _s.Close(); DisplayServer.ClipboardSet(hex); Overlay.I.Toast($"Colour {hex} copied"); break; }
            }
        }
        public override void _Draw()
        {
            DrawTextureRect(_s._pic, new(Vector2.Zero, (Vector2)_s._all.Size / Kf), false); var dim = new Color(0.02f, 0.03f, 0.05f, 0.5f); var full = new Rect2(Vector2.Zero, Size); if (_s._mode == "free" && _drag) { DrawRect(full, dim); if (_free.Count > 1) { DrawPolyline(_free.ToArray(), Colors.White, 3, true); DrawPolyline(_free.ToArray(), P.Accent, 1.6f, true); } return; }
            var px = _drag ? Sel : _hover; var r = new Rect2((Vector2)px.Position / Kf, (Vector2)px.Size / Kf); DrawRect(new(0, 0, Size.X, r.Position.Y), dim); DrawRect(new(0, r.End.Y, Size.X, Math.Max(0, Size.Y - r.End.Y)), dim); DrawRect(new(0, r.Position.Y, r.Position.X, r.Size.Y), dim); DrawRect(new(r.End.X, r.Position.Y, Math.Max(0, Size.X - r.End.X), r.Size.Y), dim); DrawRect(r, _s._mode == "record" ? Tokens.Hex("#ff3b30") : P.Accent, false, 2);
            if (!_drag) { var g = new Color(1, 1, 1, 0.4f); DrawLine(new(_m.X, 0), new(_m.X, Size.Y), g, 1); DrawLine(new(0, _m.Y), new(Size.X, _m.Y), g, 1); }
            var t = $"{px.Size.X} × {px.Size.Y}"; var f = Fonts.Get(650); var z = f.GetStringSize(t, HorizontalAlignment.Left, -1, 13) + new Vector2(16, 8); var at = new Vector2(Mathf.Clamp(r.Position.X, 6, Size.X - z.X - 6), r.Position.Y - z.Y - 6 > 6 ? r.Position.Y - z.Y - 6 : r.Position.Y + 8); DrawStyleBox(K.Box(new Color(0.05f, 0.06f, 0.08f, 0.88f), 7), new(at, z)); DrawString(f, at + new Vector2(8, 4 + f.GetAscent(13)), t, HorizontalAlignment.Left, -1, 13, Colors.White);
        }
        /// <summary>A magnifier beside the pointer with the colour under it.</summary>
        sealed partial class Lens : Control
        {
            readonly Stage _s; Vector2I _p; const int N = 15, Z = 8; public Lens(Stage s) { _s = s; MouseFilter = MouseFilterEnum.Ignore; TextureFilter = TextureFilterEnum.Nearest; Size = new(N * Z, N * Z + 26); }
            public void Move(Vector2 m) { _p = _s.Px(m); var o = new Vector2(22, 22); if (m.X + o.X + Size.X > _s.Size.X) o.X = -22 - Size.X; if (m.Y + o.Y + Size.Y > _s.Size.Y) o.Y = -22 - Size.Y; Position = m + o; QueueRedraw(); }
            public override void _Draw()
            {
                float w = N * Z; var c = _s._s._img.GetPixelv(_p); DrawStyleBox(K.Box(new Color(0.05f, 0.06f, 0.08f, 0.94f), 10, new Color(1, 1, 1, 0.5f), 1), new(-3, -3, w + 6, Size.Y + 6)); DrawTextureRectRegion(_s._s._pic, new(0, 0, w, w), new((Vector2)_p - Vector2.One * (N / 2), Vector2.One * N)); DrawRect(new(N / 2 * Z, N / 2 * Z, Z, Z), c.Luminance > 0.5f ? Colors.Black : Colors.White, false, 1);
                DrawRect(new(6, w + 7, 12, 12), c); DrawRect(new(6, w + 7, 12, 12), new Color(1, 1, 1, 0.6f), false, 1); DrawString(Fonts.MonoFont, new(24, w + 18), "#" + c.ToHtml(false).ToUpperInvariant() + "  C", HorizontalAlignment.Left, -1, 12, Colors.White);
            }
        }
    }
}

/// <summary>The seconds before a delayed snip.</summary>
public partial class SnipCount : Window
{
    readonly int _s; readonly Label _l; public SnipCount(int s) { _s = s; Title = "Snip timer"; Snip.Bare(this); Unfocusable = true; MousePassthrough = true; _l = K.Text(s.ToString(), 44, Colors.White, 700); var c = new CenterContainer(); c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); c.AddChild(_l); var bg = new Panel(); bg.AddThemeStyleboxOverride("panel", K.Box(new Color(0.05f, 0.06f, 0.08f, 0.85f), 24)); bg.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(bg); AddChild(c); var d = Snap.Display(Snap.Mouse); int n = (int)(96 * Snip.Scale); Snip.Place(this, new(d.Position + new Vector2I((d.Size.X - n) / 2, (int)(28 * Snip.Scale)), new(n, n))); }
    public async Task Wait() { DesktopWindow.Tool(this, false); for (int i = _s; i > 0; i--) { _l.Text = i.ToString(); await ToSignal(GetTree().CreateTimer(1), SceneTreeTimer.SignalName.Timeout); } Hide(); }
}

/// <summary>A line of text and a frame around the part that is being scrolled or recorded.</summary>
public partial class SnipNote : Window
{
    public bool Stopped; readonly string _t; public SnipNote(string t) { _t = t; Title = "Snip"; Snip.Bare(this); Unfocusable = true; MousePassthrough = true; }
    public void Start(Rect2I a)
    {
        var l = K.Panel(K.Box(new Color(0.05f, 0.06f, 0.08f, 0.9f), 12, null, 0, 14, 9), K.Text(_t, 13.5f, Colors.White, 600)); AddChild(l); var z = (Vector2I)(l.GetCombinedMinimumSize() * Snip.Scale).Ceil(); var d = Snap.Display(a.Position + a.Size / 2); int y = a.Position.Y - z.Y - 10; if (y < d.Position.Y) y = a.End.Y + 10; if (y + z.Y > d.End.Y) y = d.Position.Y + 10; Snip.Place(this, new(new(a.Position.X + (a.Size.X - z.X) / 2, y), z)); DesktopWindow.Tool(this, false); Snap.Unseen(this);
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    public override void _Process(double d) { if (Env.Windows && (GetAsyncKeyState(0x1B) & 0x8000) != 0) Stopped = true; }
}

/// <summary>The card after a snip or a recording: a small picture and what can be done with it.</summary>
public partial class SnipCard : Window
{
    static Palette P => Tokens.P; static SnipCard? _last; readonly Image? _pic; readonly string _file, _video; double _t; bool _in;
    public SnipCard(Image? pic, string file, string video, string text)
    {
        _pic = pic; _file = file; _video = video; Title = "New snip"; Snip.Bare(this); Unfocusable = true; _last?.QueueFree(); _last = this; TreeExited += () => { if (_last == this) _last = null; }; var v = K.V(10); var h = K.H(8); h.AddChild(Icons.Rect(video != "" ? "lucide:video" : "lucide:check", 15, P.Accent).Center()); h.AddChild(K.Text(text, 13, P.Text, 650).Ellipsis().Grow()); h.AddChild(Sidebar.IconButton("lucide:x", 13, "Close", QueueFree).Fixed(26, 26).Center()); v.AddChild(h);
        if (pic != null) { var small = (Image)pic.Duplicate(); float k = Math.Min(1, Math.Min(560f / small.GetWidth(), 300f / small.GetHeight())); if (k < 1) small.Resize(Math.Max(1, (int)(small.GetWidth() * k)), Math.Max(1, (int)(small.GetHeight() * k)), Image.Interpolation.Lanczos); var t = new TextureRect { Texture = ImageTexture.CreateFromImage(small), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new(280, 150) }; v.AddChild(new Hit { Normal = K.Box(P.Bg2, 10, P.Line, 1, 4, 4), Hover = K.Box(P.CardSoft, 10, P.LineHi, 1, 4, 4), Tip = "Open in the editor", Click = Edit }.With(t)); }
        var r = K.H(6); if (pic != null) { r.AddChild(U.Primary("Edit", Edit)); r.AddChild(U.Btn("Pin", () => { new SnipPin(pic).Start(); QueueFree(); }, "lucide:pin")); r.AddChild(U.Btn("Text", () => { Snip.Text(pic); QueueFree(); }, "lucide:text-select")); } else { r.AddChild(U.Primary("Play", () => { Programs.OpenFile(_video); QueueFree(); })); r.AddChild(U.Btn("Show in Files", () => { ShellView.I?.Navigate("/explorer?path=" + Uri.EscapeDataString(Path.GetDirectoryName(_video) ?? "")); QueueFree(); }, "lucide:folder")); }
        r.AddChild(K.Spacer(0, 0, true)); if (file != "" || video != "") r.AddChild(Sidebar.IconButton("lucide:trash-2", 15, "Delete the file", () => { try { File.Delete(_video != "" ? _video : _file); Overlay.I.Toast("Deleted"); } catch (Exception) { Overlay.I.Toast("The file could not be deleted.", true); } QueueFree(); }).Fixed(34, 34).Center()); v.AddChild(r);
        var box = Overlay.SheetBox(16, 12); var p = K.Panel(box, v); p.MouseFilter = Control.MouseFilterEnum.Pass; p.Position = new(16, 16); p.CustomMinimumSize = new(312, 0); AddChild(p); MouseEntered += () => _in = true; MouseExited += () => _in = false; _p = p;
    }
    readonly Control _p; void Edit() { if (_pic != null) new SnipEditor(_pic, _file).Start(); QueueFree(); }
    public void Show_()
    {
        Snip.Root.AddChild(this); float k = Snip.Scale; var z = _p.GetCombinedMinimumSize() + new Vector2(32, 32); int sc = DisplayServer.GetPrimaryScreen(); var d = Env.Windows ? new Rect2I(DisplayServer.ScreenGetPosition(sc), DisplayServer.ScreenGetSize(sc)) : Snap.All; var s = (Vector2I)(z * k).Ceil(); Snip.Place(this, new(d.End - s - new Vector2I((int)(4 * k), (int)(90 * k)), s)); DesktopWindow.Tool(this, false); Snap.Unseen(this);
    }
    public override void _Process(double d) { if (_in) { _t = 0; return; } if ((_t += d) > 7) QueueFree(); }
}

/// <summary>A picture that stays on top of all programs. Drag moves it, the wheel changes its size, double-click closes it.</summary>
public partial class SnipPin : Window
{
    readonly Vector2 _real; float _z = 1; bool _drag; Vector2I _from;
    public SnipPin(Image pic)
    {
        _real = pic.GetSize(); Title = "Pinned snip"; Snip.Bare(this); Transparent = TransparentBg = false; ContentScaleFactor = 1; var a = Snap.Display(Snap.Mouse); _z = Math.Min(1, Math.Min(a.Size.X * 0.6f / _real.X, a.Size.Y * 0.6f / _real.Y)); var t = new TextureRect { Texture = ImageTexture.CreateFromImage(pic), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.Scale, TextureFilter = CanvasItem.TextureFilterEnum.LinearWithMipmaps, TooltipText = "Drag to move, wheel to resize, double-click to close" }; t.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(t); var ring = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore }; ring.AddThemeStyleboxOverride("panel", K.Box(Colors.Transparent, 0, Tokens.P.Accent, 2)); ring.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(ring); var s = (Vector2I)(_real * _z).Ceil(); Snip.Place(this, new(a.Position + (a.Size - s) / 2, s));
        t.GuiInput += e => { if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } b) { if (b.DoubleClick) { QueueFree(); return; } _drag = b.Pressed; _from = Snap.Mouse - Position; } else if (e is InputEventMouseMotion && _drag) Position = Snap.Mouse - _from; else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.WheelUp or MouseButton.WheelDown } w) { _z = Mathf.Clamp(_z * (w.ButtonIndex == MouseButton.WheelUp ? 1.1f : 1 / 1.1f), Math.Min(1, 60 / Math.Min(_real.X, _real.Y)), 4); var c = Position + Size / 2; Size = (Vector2I)(_real * _z).Ceil(); Position = c - Size / 2; } };
    }
    public void Start() { Snip.Root.AddChild(this); DesktopWindow.Tool(this, true); }
    public override void _UnhandledKeyInput(InputEvent e) { if (e is InputEventKey { Pressed: true, Keycode: Key.Escape }) QueueFree(); }
}

/// <summary>While recording: a frame around the area and a small bar with the time, pause and stop. Neither is in the recording.</summary>
public partial class SnipBar : Window
{
    static Palette P => Tokens.P; readonly Recorder _r = new(); readonly Label _time; readonly Hit _hold; readonly List<Window> _edge = new(); bool _done;
    SnipBar()
    {
        Title = "Recording"; Snip.Bare(this); Unfocusable = true; var h = K.H(8); var dot = new Panel { CustomMinimumSize = new(10, 10), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter }; dot.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex("#ff3b30"), 5)); h.AddChild(dot); _time = K.Text("0:00", 14, P.Text, 650); _time.CustomMinimumSize = new(52, 0); _time.LabelSettings.Font = Fonts.MonoBold; h.AddChild(_time.Center()); _hold = Sidebar.IconButton("lucide:pause", 16, "Pause or go on", () => { _r.Pause(!_r.Paused); Look(); }); h.AddChild(_hold.Fixed(36, 34).Center());
        h.AddChild(new Hit { Normal = K.Box(Tokens.Hex("#ff3b30"), 10, null, 0, 12, 7), Hover = K.Box(Tokens.Hex("#ff5147"), 10, null, 0, 12, 7), Tip = "Stop and save (Win+Shift+R)", Click = Finish }.With(K.Text("Stop", 13.5f, Colors.White, 650)).Center()); var p = K.Panel(K.Box(P.Card, 14, P.Line, 1, 12, 8), h); p.Name = "Body"; AddChild(p);
    }
    void Look() { foreach (var c in _hold.GetChildren()) c.QueueFree(); _hold.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(Icons.Rect(_r.Paused ? "lucide:play" : "lucide:pause", 16, P.Text2))); }
    public static async void Begin(Rect2I a)
    {
        var b = new SnipBar(); Snip.Bar = b; Snip.Root.AddChild(b); float k = Snip.Scale; var z = (Vector2I)(b.GetNode<Control>("Body").GetCombinedMinimumSize() * k).Ceil(); var d = Snap.Display(a.Position + a.Size / 2); int y = a.End.Y + 12; if (y + z.Y > d.End.Y) y = a.Position.Y - z.Y - 12; if (y < d.Position.Y) y = d.End.Y - z.Y - (int)(100 * k); Snip.Place(b, new(new(Math.Clamp(a.Position.X + (a.Size.X - z.X) / 2, d.Position.X + 8, d.End.X - z.X - 8), y), z)); DesktopWindow.Tool(b, false); Snap.Unseen(b);
        foreach (var r in new Rect2I[] { new(a.Position - Vector2I.One * 3, new(a.Size.X + 6, 3)), new(new(a.Position.X - 3, a.End.Y), new(a.Size.X + 6, 3)), new(new(a.Position.X - 3, a.Position.Y), new(3, a.Size.Y)), new(new(a.End.X, a.Position.Y), new(3, a.Size.Y)) }) { var w = Snip.Bare(new Window { Title = "Recording frame", Unfocusable = true, MousePassthrough = true, Position = r.Position, Size = r.Size, MinSize = Vector2I.One }); w.Transparent = w.TransparentBg = false; w.ContentScaleFactor = 1; var c = new ColorRect { Color = Tokens.Hex("#ff3b30") }; c.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); w.AddChild(c); b._edge.Add(w); Snip.Root.AddChild(w); DesktopWindow.Tool(w, false); Snap.Unseen(w); }
        b._r.Ended = () => Callable.From(b.Saved).CallDeferred(); var err = await b._r.Start(a, Snip.PcSound, Snip.Mic); if (err != "") { b.Drop(); Overlay.I.Toast(err, true); return; } if (b._r.Error != "") { Overlay.I.Toast(b._r.Error); b._r.Error = ""; }
    }
    public async void Finish() { if (_done) return; _time.Text = "Saving"; await _r.Stop(); if (!Env.Windows) Saved(); }
    void Drop() { foreach (var w in _edge) w.QueueFree(); _edge.Clear(); if (Snip.Bar == this) Snip.Bar = null; QueueFree(); }
    void Saved()
    {
        if (_done) return; _done = true; Drop(); long n = 0; try { n = new FileInfo(_r.File).Length; } catch (Exception) { } if (_r.Error != "" || n < 1000 && Env.Windows) { Overlay.I.Toast(_r.Error != "" ? _r.Error : "The recording could not be saved.", true); return; } new SnipCard(null, "", _r.File, "Recording saved").Show_();
    }
    public override void _Process(double d) { if (_done || _time.Text == "Saving") return; int s = (int)_r.Seconds; var t = $"{s / 60}:{s % 60:00}"; if (_time.Text != t) _time.Text = t; if (s >= 4 * 3600) Finish(); }
}
