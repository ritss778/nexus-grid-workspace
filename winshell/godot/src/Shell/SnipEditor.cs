// The snipping tool's editor: draw on the picture, cover private things, read its text, and send it on.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Shell;

public partial class SnipEditor : Window
{
    static Palette P => Tokens.P; readonly Markup _m; string _file; readonly HBoxContainer _tools = K.H(4), _foot = K.H(8); readonly Control _root = new(); readonly PanelContainer _side = new(); readonly Label _note = K.Text("", 13, P.Muted); Field1? _type; string _panel = "", _foundText = ""; List<Word> _words = new(); double _noteT; string _key = "";
    static readonly (string id, string icon, string tip, Key key)[] Tools = { ("move", "lucide:mouse-pointer-2", "Select and move (V)", Key.V), ("arrow", "lucide:move-up-right", "Arrow (A)", Key.A), ("line", "lucide:minus", "Line (L)", Key.L), ("box", "lucide:square", "Box (R)", Key.R), ("round", "lucide:circle", "Ellipse (E)", Key.E), ("pen", "lucide:pencil", "Pen (P)", Key.P), ("marker", "lucide:highlighter", "Highlighter (H)", Key.H), ("text", "lucide:type", "Text (T)", Key.T), ("step", "lucide:list-ordered", "Numbered steps (N)", Key.N), ("blur", "lucide:grid-3x3", "Blur (B)", Key.B), ("hide", "lucide:square-dashed-bottom", "Black out (X)", Key.X), ("crop", "lucide:crop", "Crop (C)", Key.C) };
    static readonly string[] Colours = { "#ff3b30", "#ff9500", "#ffd60a", "#30c85e", "#0a84ff", "#af52de", "#ffffff", "#111418" };

    public SnipEditor(Image pic, string file)
    {
        _file = file; Title = "Snip"; Transient = false; MinSize = new(760, 480); ContentScaleFactor = Snip.Scale; _m = new Markup(pic); _m.Col = Tokens.Hex(Local.Get("snip-colour", Colours[0])); _m.W = float.TryParse(Local.Get("snip-size"), out var w) ? Math.Clamp(w, 2, 12) : 4; _m.Tool = "arrow"; _m.Changed = () => Callable.From(Look).CallDeferred(); _m.Typing = Type;
        var bg = new ColorRect { Color = P.Bg }; bg.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(bg); _note.Ellipsis().Grow().Center(); _root.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); AddChild(_root); var v = K.V(0); v.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect); _root.AddChild(v); Control Strip(Control c, bool under) { var b = new StyleBoxFlat { BgColor = P.Bg2, BorderColor = P.Line, ContentMarginLeft = 12, ContentMarginRight = 12, ContentMarginTop = 8, ContentMarginBottom = 8 }; if (under) b.BorderWidthBottom = 1; else b.BorderWidthTop = 1; return K.Panel(b, c); }
        v.AddChild(Strip(_tools, true)); var mid = K.H(0); mid.SizeFlagsVertical = Control.SizeFlags.ExpandFill; _m.SizeFlagsHorizontal = _m.SizeFlagsVertical = Control.SizeFlags.ExpandFill; mid.AddChild(_m); _side.CustomMinimumSize = new(320, 0); _side.Visible = false; _side.AddThemeStyleboxOverride("panel", new StyleBoxFlat { BgColor = P.Bg2, BorderColor = P.Line, BorderWidthLeft = 1, ContentMarginLeft = 16, ContentMarginRight = 16, ContentMarginTop = 14, ContentMarginBottom = 14 }); mid.AddChild(_side); v.AddChild(mid); v.AddChild(Strip(_foot, false)); CloseRequested += QueueFree;
    }
    public void Start()
    {
        var a = Snap.Display(Snap.Mouse); float k = ContentScaleFactor; var want = new Vector2I(Math.Max((int)(1000 * k), _m.Pic.GetWidth() + (int)(90 * k)), Math.Max((int)(620 * k), _m.Pic.GetHeight() + (int)(190 * k))); var s = want.Min((Vector2I)((Vector2)a.Size * 0.88f)); Position = a.Position + (a.Size - s) / 2 + new Vector2I(0, Env.Windows ? 10 : 0); Size = s; Snip.Root.AddChild(this); Show(); Snap.Frame(this); if (Env.Windows) Programs.Front(DesktopWindow.Handle(this)); GrabFocus(); Look(); Callable.From(() => { _m.Fit(); _m.GrabFocus(); }).CallDeferred();
    }

    void Look()
    {
        if (!IsInstanceValid(_m)) return; var key = $"{_m.Tool}{_m.Col}{_m.W}{_m.CanUndo}{_m.CanRedo}{_m.CropBox}{_m.Picked}{_m.Zoom:0.000}{_m.Pic.GetSize()}{_panel}{_file}"; if (key == _key) return; _key = key; _note.GetParent()?.RemoveChild(_note); foreach (var b in new[] { _tools, _foot }) foreach (var c in b.GetChildren()) { b.RemoveChild(c); c.QueueFree(); }
        Hit T(string icon, string tip, bool on, Action act, bool can = true) { var h = new Hit { Normal = K.Box(on ? P.Accent : Colors.Transparent, 9), Hover = K.Box(on ? P.Accent : P.CardSoft, 9), Tip = tip, Click = can ? act : null, CustomMinimumSize = new(36, 36) }; h.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(Icons.Rect(icon, 17, on ? P.OnAccent : P.Text2))); if (!can) h.Modulate = new Color(1, 1, 1, 0.35f); return h; } void Gap(Control to) => to.AddChild(K.Pad(5, 7, 5, 7, new ColorRect { Color = P.Line, CustomMinimumSize = new(1, 20), MouseFilter = Control.MouseFilterEnum.Ignore }));
        foreach (var (id, icon, tip, _) in Tools) _tools.AddChild(T(icon, tip, _m.Tool == id, () => _m.Pick(id))); Gap(_tools);
        foreach (var c in Colours) { var col = Tokens.Hex(c); bool on = _m.Col.IsEqualApprox(col); var h = new Hit { CustomMinimumSize = new(24, 36), Tip = "Colour", Click = () => { Local.Set("snip-colour", c); _m.Recolour(col); } }; var d = new Panel { CustomMinimumSize = new(18, 18), MouseFilter = Control.MouseFilterEnum.Ignore }; d.AddThemeStyleboxOverride("panel", K.Box(col, 9, on ? P.Text : P.LineHi, on ? 2 : 1)); h.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(d)); _tools.AddChild(h); }
        Gap(_tools); foreach (var (w, n) in new[] { (2f, "Thin"), (4f, "Normal"), (8f, "Thick") }) { bool on = Math.Abs(_m.W - w) < 0.1f; var h = new Hit { Normal = K.Box(on ? P.CardSoft : Colors.Transparent, 9, on ? P.LineHi : Colors.Transparent), Hover = K.Box(P.CardSoft, 9), CustomMinimumSize = new(32, 36), Tip = n, Click = () => { Local.Set("snip-size", w.ToString()); _m.Resize(w); } }; var d = new Panel { CustomMinimumSize = new(5 + w, 5 + w), MouseFilter = Control.MouseFilterEnum.Ignore }; d.AddThemeStyleboxOverride("panel", K.Box(P.Text2, 9)); h.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(d)); _tools.AddChild(h); }
        _tools.AddChild(K.Spacer(0, 0, true)); if (_m.CropBox != null) _tools.AddChild(U.Primary("Crop", _m.Crop)); _tools.AddChild(T("lucide:undo-2", "Undo (Ctrl+Z)", false, _m.Undo, _m.CanUndo)); _tools.AddChild(T("lucide:redo-2", "Redo (Ctrl+Y)", false, _m.Redo, _m.CanRedo));
        _foot.AddChild(T("lucide:minus", "Smaller (Ctrl −)", false, () => _m.ZoomBy(1 / 1.2f))); var z = new Hit { Hover = K.Box(P.CardSoft, 8), Tip = "Fit to the window (Ctrl+0)", Click = _m.Fit, CustomMinimumSize = new(54, 32) }; z.AddChild(new CenterContainer { MouseFilter = Control.MouseFilterEnum.Ignore }.With(K.Text($"{Math.Round(_m.Zoom * ContentScaleFactor * 100)}%", 12.5f, P.Text2, 600))); _foot.AddChild(z.Center()); _foot.AddChild(T("lucide:plus", "Larger (Ctrl +)", false, () => _m.ZoomBy(1.2f))); _foot.AddChild(K.Text($"{_m.Pic.GetWidth()} × {_m.Pic.GetHeight()}", 12.5f, P.Muted).Center()); _foot.AddChild(_note);
        _foot.AddChild(U.Btn("Text", () => _ = Text(), "lucide:text-select")); _foot.AddChild(U.Btn("Pin", async () => { new SnipPin(await _m.Finished()).Start(); QueueFree(); }, "lucide:pin")); if (Api.SignedIn) _foot.AddChild(U.Btn("Send", () => Panel(_panel == "send" ? "" : "send"), "lucide:send")); _foot.AddChild(U.Btn("Save", () => _ = Save(), "lucide:save")); _foot.AddChild(U.Primary("Copy", () => _ = Copy()));
    }
    void Say(string t, bool bad = false) { _note.Text = t; _note.LabelSettings.FontColor = bad ? P.Crit : P.Ok; _noteT = 5; }
    public override void _Process(double d) { if (_noteT > 0 && (_noteT -= d) <= 0) _note.Text = ""; }
    public override void _ExitTree() { if (IsInstanceValid(_note) && _note.GetParent() == null) _note.QueueFree(); }

    async Task Copy() { var i = await _m.Finished(); Say(Snap.Copy(i) ? "Copied" : "Another program is using the clipboard. Try again.", false); }
    async Task Save()
    {
        try { var i = await _m.Finished(); if (_file == "" || !File.Exists(_file)) _file = Snap.Fresh(); if (i.SavePng(_file) != Error.Ok) { Say("The picture could not be saved.", true); return; } Say("Saved: " + Path.GetFileName(_file)); } catch (Exception e) { Log.W("snip: " + e.Message); Say("The picture could not be saved.", true); }
    }

    // ---- typing on the picture ----
    void Type(Vector2 at, Vector2 screen)
    {
        if (_type != null) { Enter(); return; } var f = Form.Box(new Field1("Type, then Enter", 15)); _type = f; f.CustomMinimumSize = new(240, 38); f.Position = _m.Position + screen.Min(_m.Size - new Vector2(250, 44)) + new Vector2(0, _tools.GetParent<Control>().Size.Y); _root.AddChild(f); f.GrabFocus(); _at = at; f.TextSubmitted += _ => Enter(); f.FocusExited += Enter; f.GuiInput += e => { if (e is InputEventKey { Pressed: true, Keycode: Key.Escape }) { f.Text = ""; Enter(); f.AcceptEvent(); } };
    }
    Vector2 _at; void Enter() { if (_type is not { } f) return; _type = null; _m.AddText(_at, f.Text); f.QueueFree(); _m.GrabFocus(); }

    // ---- the panel on the right ----
    void Panel(string what) { _panel = what; foreach (var c in _side.GetChildren()) { _side.RemoveChild(c); c.QueueFree(); } _side.Visible = what != ""; if (what != "text") _m.Found.Clear(); if (what == "text") TextPanel(); if (what == "send") SendPanel(); _key = ""; Look(); _m.QueueRedraw(); Callable.From(() => { if (IsInstanceValid(_m)) _m.Fit(); }).CallDeferred(); }
    VBoxContainer Head(string t) { var v = K.V(12); var h = K.H(8); h.AddChild(K.Text(t, 15, P.Text, 700).Grow().Center()); h.AddChild(Sidebar.IconButton("lucide:x", 14, "Close", () => Panel("")).Fixed(30, 30).Center()); v.AddChild(h); _side.AddChild(v); return v; }
    async Task Text() { if (_panel == "text") { Panel(""); return; } Say("Reading…"); var (w, err) = await Snap.Read(_m.Pic); if (!IsInstanceValid(this)) return; if (err != "" || w.Count == 0) { Say(err != "" ? err : "No text was found.", err != ""); return; } _note.Text = ""; _words = w; _foundText = Snip.Lines(w); Panel("text"); _m.Found = w.Select(x => x.At).ToList(); _m.QueueRedraw(); }
    static readonly Regex Private = new(@"^[^\s@]+@[^\s@]+\.[^\s@]+$|^\+?[\d()\-]{7,}$|^[A-Z]{2}\d{2}[A-Z0-9]{8,}$|^\d{4}([- ]?\d{4}){2,}", RegexOptions.Compiled);
    void TextPanel()
    {
        var v = Head("Text in the picture"); var t = new TextEdit { Text = _foundText, WrapMode = TextEdit.LineWrappingMode.Boundary, SizeFlagsVertical = Control.SizeFlags.ExpandFill, CustomMinimumSize = new(0, 200) }; Form.Style(t); v.AddChild(t); v.AddChild(U.Primary("Copy text", () => { DisplayServer.ClipboardSet(t.HasSelection() ? t.GetSelectedText() : t.Text); Say("Text copied"); }));
        var hide = _words.Where(w => Private.IsMatch(w.Text.Trim(',', ';', '.', ':', '<', '>', '(', ')'))).Select(w => w.At).ToList(); v.AddChild(U.Btn($"Black out e-mails and numbers ({hide.Count})", () => { if (hide.Count == 0) Say("None were found."); else { _m.Hide(hide); Say("Covered. Check the picture before you send it."); } }, "lucide:shield-check")); v.AddChild(U.Wrap("Read by Windows on this PC. Nothing is sent anywhere.", 12, P.Muted));
    }
    async void SendPanel()
    {
        var v = Head("Send"); var title = Form.Box(new Field1("What is it about?", 14)); title.CustomMinimumSize = new(0, 40); var body = new TextEdit { PlaceholderText = "Details (optional)", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new(0, 90) }; Form.Style(body); v.AddChild(K.Text("New ticket with this picture", 13, P.Muted, 600)); v.AddChild(title); v.AddChild(body);
        Hit? go = null; bool busy = false; go = U.Primary("Create ticket", async () =>
        {
            if (busy) return; if (title.Text.Trim() == "") { Say("Write what it is about first.", true); return; } busy = true; Say("Sending…"); var png = await Png(); var (d, err, _) = await Api.Call("POST", "/svc/tickets/api/new", new JsonObject { ["title"] = title.Text.Trim(), ["body"] = body.Text.Trim(), ["files"] = new JsonArray(new JsonObject { ["name"] = Named(), ["type"] = "image/png", ["data"] = png }) }); busy = false; if (!IsInstanceValid(this)) return; if (err != "") { Say(err, true); return; } Panel(""); Say($"Ticket #{d.Txt("number")} created");
        }); v.AddChild(go);
        if (Chat.Ready && !Chat.NotStaff)
        {
            v.AddChild(K.Pad(0, 6, 0, 0, K.Text("Send in chat", 13, P.Muted, 600))); var q = Form.Box(new Field1("Search conversations", 13.5f)); q.CustomMinimumSize = new(0, 38); v.AddChild(q); var l = K.V(2); v.AddChild(new Scroll(l));
            void Fill() { foreach (var c in l.GetChildren()) { l.RemoveChild(c); c.QueueFree(); } foreach (var r in Chat.Rooms.Values.Where(r => !r.Archived && r.Name.Contains(q.Text.Trim(), StringComparison.OrdinalIgnoreCase)).OrderByDescending(r => r.Last?.At ?? default).Take(40)) { var h = K.H(8); h.AddChild(Icons.Rect(r.Dm != "" ? "lucide:user" : "lucide:users", 14, P.Muted).Center()); h.AddChild(K.Text(r.Name, 13.5f, P.Text).Ellipsis().Grow()); l.AddChild(new Hit { Hover = K.Box(P.CardSoft, 8), Click = () => _ = To(r) }.With(K.Pad(10, 7, 10, 7, h))); } } q.TextChanged += _ => Fill(); Fill();
        }
        else v.AddChild(K.Spacer(0, 0)); await Task.CompletedTask;
        async Task To(ChatRoom r) { if (busy) return; busy = true; Say($"Sending to {r.Name}…"); var png = await Png(); var (_, err, _) = await Api.Call("POST", r.Path + "/file", new JsonObject { ["name"] = Named(), ["mime"] = "image/png", ["data"] = png }); busy = false; if (!IsInstanceValid(this)) return; if (err != "") { Say(err, true); return; } Panel(""); Say($"Sent to {r.Name}"); }
    }
    string Named() => _file != "" ? Path.GetFileName(_file) : $"Screenshot {DateTime.Now:yyyy-MM-dd HHmmss}.png";
    async Task<string> Png() => Convert.ToBase64String((await _m.Finished()).SavePngToBuffer());

    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (e is not InputEventKey { Pressed: true } k || GuiGetFocusOwner() is LineEdit or TextEdit) return; SetInputAsHandled(); if (k.CtrlPressed) { switch (k.Keycode) { case Key.Z: if (k.ShiftPressed) _m.Redo(); else _m.Undo(); break; case Key.Y: _m.Redo(); break; case Key.C: _ = Copy(); break; case Key.S: _ = Save(); break; case Key.Key0: _m.Fit(); break; case Key.Equal or Key.KpAdd or Key.Plus: _m.ZoomBy(1.2f); break; case Key.Minus or Key.KpSubtract: _m.ZoomBy(1 / 1.2f); break; case Key.W: QueueFree(); break; } return; }
        if (k.Keycode is Key.Delete or Key.Backspace) { _m.Delete(); return; } if (k.Keycode is Key.Enter or Key.KpEnter) { _m.Crop(); return; } if (k.Keycode == Key.Escape) { if (_m.CropBox != null || _m.Picked) _m.Pick(_m.Tool); else if (_panel != "") Panel(""); else if (!_m.CanUndo) QueueFree(); return; } foreach (var t in Tools) if (t.key == k.Keycode) { _m.Pick(t.id); return; }
    }
#if !WINDOWS
    /// <summary>Preview pictures only: some marks, and the finished picture written to a file.</summary>
    public async void Demo(string what) { _m.Marks.AddRange(new[] { new Mark { Kind = "arrow", Pts = { new(500, 420), new(330, 260) }, Col = Tokens.Hex("#ff3b30"), W = 4 }, new Mark { Kind = "box", Pts = { new(250, 330), new(760, 400) }, Col = Tokens.Hex("#0a84ff"), W = 4 }, new Mark { Kind = "step", Pts = { new(270, 200) }, N = 1, Col = Tokens.Hex("#ff3b30"), W = 4 }, new Mark { Kind = "step", Pts = { new(800, 360) }, N = 2, Col = Tokens.Hex("#ffd60a"), W = 4 }, new Mark { Kind = "text", Text = "Click here first", Pts = { new(520, 420) }, Col = Tokens.Hex("#ff3b30"), W = 4 }, new Mark { Kind = "marker", Pts = { new(300, 120), new(560, 122) }, Col = Tokens.Hex("#ffd60a"), W = 4 }, new Mark { Kind = "round", Pts = { new(880, 60), new(1000, 110) }, Col = Tokens.Hex("#30c85e"), W = 4 }, new Mark { Kind = "hide", Pts = { new(20, 560), new(150, 600) } }, new Mark { Kind = "pen", Pts = { new(700, 500), new(740, 540), new(790, 490), new(830, 545) }, Col = Tokens.Hex("#af52de"), W = 4 } }); _m.Pick("move"); if (what == "text") await Text(); if (what == "send") Panel("send"); (await _m.Finished()).SavePng("/work/run/snip-out.png"); }
#endif
}
