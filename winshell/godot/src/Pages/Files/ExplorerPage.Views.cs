// The other surfaces of the file manager: sidebar, home, preview, shelf, quick look, properties, bulk rename, disk usage, duplicates.
using System.IO;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Pages;

/// <summary>Where the space goes: every rectangle is a folder or file, as large as its share. A click opens a folder.</summary>
public partial class TreeMapView : Control
{
    public List<JsonNode> Rows = new(); public float W, H; public Action<JsonNode>? Open; int _hover = -1; static Palette P => Tokens.P;
    static readonly string[] Hues = { "#5b8def", "#22a06b", "#e0823d", "#a27bff", "#d9488b", "#2fb7c4", "#c9a227", "#7d8898" };
    Rect2 R(int i) { var r = Rows[i].List("r"); float k = Size.X / W, q = Size.Y / H; return new Rect2((float)r[0]! * k, (float)r[1]! * q, (float)r[2]! * k, (float)r[3]! * q).Grow(-1); }
    int At(Vector2 p) { for (int i = 0; i < Rows.Count; i++) if (R(i).HasPoint(p)) return i; return -1; }
    public override void _Ready() { MouseExited += () => { _hover = -1; QueueRedraw(); }; Resized += QueueRedraw; }
    public override void _GuiInput(InputEvent e) { if (e is InputEventMouseMotion m) { int h = At(m.Position); if (h != _hover) { _hover = h; TooltipText = h < 0 ? "" : $"{Rows[h].Txt("name")} · {FileOps.Size((long)Rows[h].Dbl("size"))}"; MouseDefaultCursorShape = h >= 0 && Rows[h].IsOn("dir") ? CursorShape.PointingHand : CursorShape.Arrow; QueueRedraw(); } } else if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left } b) { int h = At(b.Position); if (h >= 0) Open?.Invoke(Rows[h]); } }
    public override void _Draw()
    {
        for (int i = 0; i < Rows.Count; i++)
        {
            var r = R(i); if (r.Size.X < 1 || r.Size.Y < 1) continue; var c = Tokens.Hex(Hues[i % Hues.Length]); if (!Rows[i].IsOn("dir")) c = c.Lerp(P.Muted, 0.45f); DrawStyleBox(K.Box(Tokens.With(c, i == _hover ? 0.95f : 0.78f), Math.Min(6, r.Size.Y / 4)), r); if (r.Size.X < 54 || r.Size.Y < 24) continue; var ink = Tokens.Contrast(c, Colors.White) > 3.4 ? Colors.White : Tokens.Hex("#0b1220"); var f = Fonts.Get(650);
            DrawString(f, r.Position + new Vector2(8, 17), Rows[i].Txt("name"), HorizontalAlignment.Left, r.Size.X - 14, 12, ink); if (r.Size.Y > 42) DrawString(Fonts.Get(500), r.Position + new Vector2(8, 33), FileOps.Size((long)Rows[i].Dbl("size")), HorizontalAlignment.Left, r.Size.X - 14, 11, Tokens.With(ink, 0.8f));
        }
    }
}

public partial class ExplorerPage
{
    /// <summary>A large panel over the page, drawn with the page helpers.</summary>
    void Sheet(string title, string sub, float w, float h, Action<U, Action> draw)
    {
        Overlay.Layer? l = null; void Close() => l?.Close(); var z = Overlay.I.Size; w = Math.Min(w, z.X - 40); h = Math.Min(h, z.Y - 60); var v = K.V(0); var head = K.H(10); var t = K.V(2); t.Grow(); t.AddChild(K.Text(title, 17, P.Text, 700).Ellipsis()); if (sub != "") t.AddChild(K.Text(sub, 12.5f, P.Muted).Ellipsis()); head.AddChild(t); head.AddChild(Parts.IconBtn("lucide:x", "Close (Esc)", Close, 32)); v.AddChild(K.Pad(20, 16, 14, 12, head));
        var col = K.V(12); var u = new U(col, null); draw(u, Close); v.AddChild(new Scroll(K.Pad(20, 0, 20, 20, col))); l = Overlay.I.Show("sheet", K.Panel(Overlay.SheetBox(14), v), new Rect2((z - new Vector2(w, h)) / 2, new Vector2(w, h)), z / 2, true, () => Cur.V?.GrabFocus());
    }

    // ── sidebar ──
    void Side()
    {
        if (!IsInstanceValid(_side)) return; Clear(_side); var here = Cur.Loc;
        void Sec(string s, Control? right = null) { var r = K.H(4); var t = K.Text(s.ToUpperInvariant(), 10.5f, P.Muted, 700); t.Grow(); r.AddChild(t); if (right != null) r.AddChild(right); var p = K.Pad(8, _side.GetChildCount() > 0 ? 10 : 2, 2, 3, r); p.CustomMinimumSize = new(0, 24); _side.AddChild(p); }
        DropHit Row(string icon, string name, string loc, string small = "", Action? remove = null, Color? tint = null)
        {
            bool on = IsDir(loc) ? IsDir(here) && Same(here, loc) : here == loc; var h = new DropHit { Normal = K.Box(on ? Tokens.With(P.Accent, P.Dark ? 0.18f : 0.14f) : Colors.Transparent, 6), Hover = K.Box(on ? Tokens.With(P.Accent, 0.24f) : Tokens.With(P.Text, 0.06f), 6), CustomMinimumSize = new(0, 29), Click = () => To(Cur, loc), Middle = () => NewTab(loc), Tip = IsDir(loc) ? loc : "", FocusMode = FocusModeEnum.None };
            if (IsDir(loc) && CanWrite(loc)) h.Drop = (f, c) => _ = Put(Cur, f, loc, c); var r = K.H(8); r.AddChild(Icons.Rect(icon, 14, tint ?? (on ? P.AccentInk : P.Muted))); r.AddChild(K.Text(name, 12.5f, on ? P.Text : P.Text2, on ? 600 : 500).Ellipsis()); if (small != "") r.AddChild(K.Text(small, 10.5f, P.Muted)); if (remove != null) r.AddChild(Ib("lucide:x", "Remove", remove, size: 18)); h.AddChild(K.Pad(8, 0, 6, 0, r)); _side.AddChild(h); return h;
        }
        Row("lucide:house", "Home", "home"); var fav = ListOf("files.favs").Where(Places.Allowed).ToList(); Sec("Favourites", IsDir(here) && !fav.Any(x => Same(x, here)) ? Ib("lucide:plus", "Add this folder", () => Fav(here, true), size: 20) : null); foreach (var f in fav) Row("lucide:star", NameOf(f), f, "", () => Fav(f, false)); if (fav.Count == 0) _side.AddChild(K.Pad(8, 0, 8, 2, K.Text("Press + to add a folder", 11.5f, P.Muted)));
        foreach (var g in new[] { Places.Pc, Places.Net, Places.Drv })
        {
            var l = Places.All().Where(p => p.Group == g).ToList(); if (l.Count == 0) continue; Sec(g); foreach (var p in l)
            {
                Row(p.Icon, p.Name, p.Path, p.ReadOnly ? "read" : ""); if (g == Places.Drv && Free(p.Path) is { total: > 0 } s) { float part = 1 - (float)s.free / s.total; var b = new ProgressBar { ShowPercentage = false, MaxValue = 1, Value = part, CustomMinimumSize = new(0, 4), TooltipText = $"{FileOps.Size(s.free)} free of {FileOps.Size(s.total)}" }; b.AddThemeStyleboxOverride("background", K.Box(Tokens.With(P.Text, 0.1f), 2)); b.AddThemeStyleboxOverride("fill", K.Box(part > 0.92 ? P.Crit : part > 0.8 ? P.Warn : P.Accent, 2)); _side.AddChild(K.Pad(30, 0, 10, 4, b)); }
            }
        }
        Sec("Collections"); Row("lucide:history", "Recent", "recent"); Row("lucide:trash", "Recycle bin", "bin"); Row("lucide:tag", "Tags", "tag:", TagsNow().Count > 0 ? TagsNow().Count.ToString() : ""); var dots = K.H(6);
        foreach (var (id, label, hex) in TagColours) { bool on = here == "tag:" + id; var d = new Hit { Normal = K.Box(Tokens.Hex(hex), 8, on ? P.Text : null, 2), Hover = K.Box(Tokens.Hex(hex).Lightened(0.15f), 8, P.Text), CustomMinimumSize = new(16, 16), Tip = label, Click = () => To(Cur, "tag:" + id) }; dots.AddChild(d); } _side.AddChild(K.Pad(10, 4, 8, 4, dots));
    }

    // ── home ──
    void Home(Pane p)
    {
        if (p.Home != null && IsInstanceValid(p.Home)) { p.Box!.RemoveChild(p.Home); p.Home.QueueFree(); } p.V!.Visible = false; p.V.Items.Clear(); var col = K.V(10); var u = new U(col, null); var all = Places.All();
        Control Tile(Place x) { var h = new DropHit { Normal = K.Box(Tokens.With(P.Text, 0.035f), 10, P.Line), Hover = K.Box(Tokens.With(P.Text, 0.07f), 10, P.LineHi), CustomMinimumSize = new(0, 58), Click = () => To(p, x.Path), Middle = () => NewTab(x.Path) }; if (!x.ReadOnly) h.Drop = (f, c) => _ = Put(p, f, x.Path, c); var r = K.H(11); r.AddChild(Icons.Rect(x.Icon, 20, P.AccentInk)); var t = K.V(3); t.Grow(); t.SizeFlagsVertical = SizeFlags.ShrinkCenter; t.AddChild(K.Text(x.Name, 13, P.Text, 600).Ellipsis()); if (x.Group == Places.Drv && Free(x.Path) is { total: > 0 } s) { float part = 1 - (float)s.free / s.total; var b = new ProgressBar { ShowPercentage = false, MaxValue = 1, Value = part, CustomMinimumSize = new(0, 5) }; b.AddThemeStyleboxOverride("background", K.Box(Tokens.With(P.Text, 0.1f), 3)); b.AddThemeStyleboxOverride("fill", K.Box(part > 0.92 ? P.Crit : part > 0.8 ? P.Warn : P.Accent, 3)); t.AddChild(b); t.AddChild(K.Text($"{FileOps.Size(s.free)} free of {FileOps.Size(s.total)}", 11, P.Muted).Ellipsis()); } else if (x.ReadOnly) t.AddChild(K.Text("Read only", 11, P.Muted)); r.AddChild(t); h.AddChild(K.Pad(13, 8, 12, 8, r)); return h; }
        foreach (var g in new[] { Places.Pc, Places.Drv, Places.Net }) { var l = all.Where(x => x.Group == g).ToList(); if (l.Count == 0) continue; u.H(g); u.Grid(172, l.Select(Tile)); }
        var rec = ListOf("files.recent").Where(Places.Allowed).Take(10).Select(ItemAt).OfType<FItem>().ToList(); if (rec.Count > 0) { u.H("Recent"); var rl = K.V(0); u.Add(rl); foreach (var f in rec) { var (ic, c) = FileView.Face(f.Kind); var h = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.05f), 6), CustomMinimumSize = new(0, 32), Click = () => Open(p, f) }; var r = K.H(10); r.AddChild(Icons.Rect(ic, 15, c)); r.AddChild(K.Text(f.Name, 13, P.Text, 500).Ellipsis()); r.AddChild(K.Text(NameOf(f.From), 12, P.Muted)); r.AddChild(K.Text(When(f.Mod), 12, P.Muted)); h.AddChild(K.Pad(8, 0, 8, 0, r)); rl.AddChild(h); } }
        if (all.Count == 0) u.Empty("No folders yet", "Your folders show up here as soon as they are ready.", "lucide:folder-open"); p.Home = new Scroll(K.Pad(16, 6, 16, 16, col)); p.Box!.AddChild(p.Home); if (p == Cur) { Status(); RightUp(); }
    }

    // ── preview and shelf ──
    void RightUp(bool force = false)
    {
        if (!IsInsideTree()) return; bool show = _preview || _shelf; if (!show) { if (_right != null) { _right.QueueFree(); _right = null; } _rightFor = ""; return; }
        var sel = Cur.V?.Chosen.ToList() ?? new(); var key = string.Join("|", sel.Select(f => f.Path + f.Mod.Ticks)); if (!force && _right != null && key == _rightFor) return; _rightFor = key; if (_right == null) { _right = K.Panel(new StyleBoxFlat { BgColor = Tokens.With(P.Text, 0.02f), BorderColor = P.Line, BorderWidthLeft = 1 }); _right.CustomMinimumSize = new(268, 0); _body.AddChild(_right); }
        Clear(_right); var v = K.V(10); _right.AddChild(new Scroll(K.Pad(14, 12, 14, 14, v))); if (_shelf) ShelfUp(v); if (_preview) PreviewUp(v, sel);
    }
    void ShelfUp(VBoxContainer v)
    {
        var h = K.H(6); var t = K.Text("Shelf", 13, P.Text, 700); t.Grow(); h.AddChild(t); if (Shelf.Count > 0) h.AddChild(Ib("lucide:trash", "Clear the shelf", () => { Shelf.Clear(); SaveList("files.shelf", Shelf); RightUp(true); }, size: 22)); v.AddChild(h);
        var drop = new DropHit { Normal = K.Box(Tokens.With(P.Text, 0.03f), 10, P.Line), Drop = (f, _) => { foreach (var x in f) if (!x.StartsWith("arc:") && !Shelf.Contains(x)) Shelf.Add(x); SaveList("files.shelf", Shelf); RightUp(true); } }; var l = K.V(2); foreach (var s in Shelf.ToList()) { var r = K.H(7); var (ic, c) = FileView.Face(FileOps.KindOf(s, Directory.Exists(s))); r.AddChild(Icons.Rect(ic, 14, c)); r.AddChild(K.Text(System.IO.Path.GetFileName(s), 12, P.Text2, 500).Ellipsis()); r.AddChild(Ib("lucide:x", "Take off", () => { Shelf.Remove(s); SaveList("files.shelf", Shelf); RightUp(true); }, size: 18)); l.AddChild(r); }
        if (Shelf.Count == 0) { var e = K.Text("Drop files here to collect them from several folders, then copy or move them all at once.", 12, P.Muted); e.AutowrapMode = TextServer.AutowrapMode.WordSmart; l.AddChild(e); } drop.AddChild(K.Pad(10, 9, 8, 9, l)); v.AddChild(drop);
        if (Shelf.Count > 0) { var r = K.H(6); bool w = IsDir(Cur.Loc) && CanWrite(Cur.Loc); async Task Go(bool move) { if (await Transfer(Shelf.ToList(), Cur.Loc, move) && move) { Shelf.Clear(); SaveList("files.shelf", Shelf); RightUp(true); } } r.AddChild(U.Btn("Copy here", () => _ = Go(false), "lucide:copy", "sm", w)); r.AddChild(U.Btn("Move here", () => _ = Go(true), "lucide:arrow-right", "sm", w)); v.AddChild(r); }
        if (_preview) v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(0, 1) });
    }
    void PreviewUp(VBoxContainer v, List<FItem> sel)
    {
        if (sel.Count != 1) { var c = K.V(8); c.AddChild(K.Spacer(0, 24)); c.AddChild(Icons.Rect(sel.Count == 0 ? "lucide:mouse-pointer-click" : "lucide:files", 26, P.Muted).ShrinkH()); c.AddChild(K.Text(sel.Count == 0 ? "Select a file to see it here" : $"{sel.Count} items selected", 12.5f, P.Muted).ShrinkH()); if (sel.Count > 1) c.AddChild(K.Text(FileOps.Size(sel.Where(f => !f.Dir).Sum(f => f.Size)), 12.5f, P.Text2, 600).ShrinkH()); v.AddChild(c); return; }
        var f = sel[0]; var pic = new Control { CustomMinimumSize = new(0, 170), ClipContents = true }; pic.AddChild(Big(f, 480)); ((Control)pic.GetChild(0)).SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); v.AddChild(pic); var n = K.Text(f.Name, 14, P.Text, 650); n.AutowrapMode = TextServer.AutowrapMode.Arbitrary; v.AddChild(n);
        void Kv(string a, string b) { if (b == "") return; var r = K.H(8); var l = K.Text(a, 12, P.Muted); l.CustomMinimumSize = new(72, 0); r.AddChild(l); r.AddChild(K.Text(b, 12, P.Text2, 500).Ellipsis()); v.AddChild(r); }
        Kv("Type", FileOps.KindName(f)); Kv("Size", f.Dir ? Cur.V!.Sizes.TryGetValue(f.Path, out var sz) ? FileOps.Size(sz) : "" : FileOps.Size(f.Size)); Kv("Changed", When(f.Mod)); if (f.From != "") Kv("In", NameOf(f.From)); if (TagsNow().TryGetValue(f.Path, out var tg)) Kv("Tag", TagColours.First(t => t.id == tg).label);
        var b = new HFlowContainer(); b.AddThemeConstantOverride("h_separation", 6); b.AddThemeConstantOverride("v_separation", 6); if (Cur.Loc != "bin") { b.AddChild(U.Small("Open", () => Open(Cur, f), "lucide:external-link")); b.AddChild(U.Small("Quick look", Look, "lucide:eye")); if (f.Dir && !f.Path.StartsWith("arc:")) b.AddChild(U.Small("Size", () => Sizes(Cur, sel), "lucide:calculator")); } b.AddChild(U.Small("Properties", () => Props(f), "lucide:info")); v.AddChild(b);
        if (f.Kind == "text" && f.Size < 4 << 20 && !f.Path.StartsWith("arc:")) { var t = new Label { Text = Head(f.Path, 2400), AutowrapMode = TextServer.AutowrapMode.Arbitrary, LabelSettings = new() { Font = Fonts.MonoFont, FontSize = 11, FontColor = P.Text2 } }; v.AddChild(K.Panel(K.Box(Tokens.With(P.Text, 0.04f), 8, null, 0, 10, 8), t)); }
    }
    static string Head(string path, int max) { try { if (!Places.Allowed(path)) return ""; using var r = new StreamReader(new FileStream(path, FileMode.Open, System.IO.FileAccess.Read, FileShare.ReadWrite), detectEncodingFromByteOrderMarks: true); var b = new char[max]; int n = r.ReadBlock(b, 0, max); return new string(b, 0, n).Replace('\0', ' '); } catch { return ""; } }
    /// <summary>A file's picture, or its kind's icon until (or unless) there is one.</summary>
    static Control Big(FItem f, int px)
    {
        var c = new Control { MouseFilter = MouseFilterEnum.Ignore }; var (ic, col) = FileView.Face(f.Kind); var mid = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; mid.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); mid.AddChild(Icons.Rect(ic, 64, col)); c.AddChild(mid); if (f.Dir) return c;
        async void Load() { try { var i = await FileView.Picture(f, px); if (i == null || !IsInstanceValid(c)) return; mid.Visible = false; var t = new TextureRect { Texture = ImageTexture.CreateFromImage(i), ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = i.GetWidth() < 200 && i.GetHeight() < 160 ? TextureRect.StretchModeEnum.KeepCentered : TextureRect.StretchModeEnum.KeepAspectCentered, MouseFilter = MouseFilterEnum.Ignore }; t.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); c.AddChild(t); } catch { } } Load(); return c;
    }

    // ── quick look ──
    /// <summary>The selected file large, over the page. Arrow keys go through the folder; Space or Esc closes. Two texts are compared.</summary>
    void Look()
    {
        var p = Cur; var v = p.V; if (v == null || v.Sel.Count == 0 || Overlay.I.IsOpen("look")) return; var two = v.Chosen.ToList(); if (two.Count == 2 && two.All(f => f.Kind == "text" && !f.Path.StartsWith("arc:"))) { _ = Texts(two[0], two[1]); return; }
        var list = two.Count > 1 ? two : v.Items; int at = Math.Max(0, list.FindIndex(f => v.Sel.Contains(f.Path))); Overlay.Layer? l = null; var box = K.V(0); var z = Overlay.I.Size; var sz = new Vector2(Math.Min(1100, z.X * 0.8f), z.Y * 0.8f); var panel = new LookPanel { FocusMode = FocusModeEnum.All }; panel.AddThemeStyleboxOverride("panel", Overlay.SheetBox(16)); panel.AddChild(box); int page = 0;
        async void Fill()
        {
            var f = list[at]; Clear(box); var head = K.H(8); var t = K.V(1); t.Grow(); t.AddChild(K.Text(f.Name, 15, P.Text, 650).Ellipsis()); t.AddChild(K.Text(Fmt.Join(FileOps.KindName(f), FileOps.Size(f.Size), When(f.Mod)), 12, P.Muted).Ellipsis()); head.AddChild(t); if (list.Count > 1) head.AddChild(K.Text($"{at + 1} of {list.Count}", 12, P.Muted));
            head.AddChild(Ib("lucide:chevron-left", "Previous (Left)", () => Move(-1), enabled: at > 0, size: 30)); head.AddChild(Ib("lucide:chevron-right", "Next (Right)", () => Move(1), enabled: at < list.Count - 1, size: 30)); if (p.Loc != "bin") head.AddChild(U.Small("Open", () => { l?.Close(); Open(p, f); }, "lucide:external-link")); head.AddChild(Ib("lucide:x", "Close (Space)", () => l?.Close(), size: 30)); box.AddChild(K.Pad(18, 12, 12, 12, head)); box.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(0, 1) });
            var body = K.V(0); body.SizeFlagsVertical = SizeFlags.ExpandFill; box.AddChild(body); var real = f; if (f.Path.StartsWith("arc:") && !f.Dir && f.Kind is "image" or "text" or "pdf") { try { var (a, i) = Arc(f.Path); var got = await Unlocked(a, pw => FileCore.Peek(a, i, pw)); real = f with { Path = got }; } catch { } if (!IsInstanceValid(body) || list[at] != f) return; }
            if (real.Dir) { var col = K.V(0); var u = new U(col, null); u.Faint("Folder"); try { foreach (var x in await FileOps.List(real.Path, false)) { var r = K.H(9); var (ic, c) = FileView.Face(x.Kind); r.AddChild(Icons.Rect(ic, 15, c)); r.AddChild(K.Text(x.Name, 13, P.Text2, 500).Ellipsis()); r.AddChild(K.Text(FileOps.Size(x.Size), 12, P.Muted)); u.Add(K.Pad(0, 4, 0, 4, r)); if (col.GetChildCount() > 60) break; } } catch { } if (IsInstanceValid(body)) body.AddChild(new Scroll(K.Pad(20, 12, 20, 20, col))); }
            else if (!f.Path.StartsWith("arc:") && FileCore.Ready && FileCore.IsArchive(f.Name)) { var col = K.V(0); var u = new U(col, null); try { var d = await Unlocked(f.Path, pw => FileCore.ArcList(f.Path, pw)); u.Faint($"{Fmt.S(d.Num("count"), "file")} inside · {FileOps.Size((long)d.Dbl("size"))} unpacked"); foreach (var x in d.Rows("entries").Take(200)) { var r = K.H(9); r.AddChild(Icons.Rect(x.IsOn("dir") ? "lucide:folder" : "lucide:file", 14, P.Muted)); r.AddChild(K.Text(x.Txt("path"), 12.5f, P.Text2, 500).Ellipsis()); if (!x.IsOn("dir")) r.AddChild(K.Text(FileOps.Size((long)x.Dbl("size")), 12, P.Muted)); u.Add(K.Pad(0, 3, 0, 3, r)); } } catch (OperationCanceledException) { u.Faint("This archive has a password."); } catch (Exception e) { u.Note(e.Message, "warn"); } if (IsInstanceValid(body)) body.AddChild(new Scroll(K.Pad(20, 12, 20, 20, col))); }
            else if (real.Kind == "text") { var te = new TextEdit { Text = real.Path == f.Path ? Head(real.Path, 400000) : Peeked(real.Path), Editable = false, SizeFlagsVertical = SizeFlags.ExpandFill }; Form.Style(te); te.AddThemeFontOverride("font", Fonts.MonoFont); te.AddThemeFontSizeOverride("font_size", 13); te.GuiInput += Key1; body.AddChild(te); }
            else if (real.Kind == "pdf" && Env.Windows) { var im = new TextureRect { ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered, SizeFlagsVertical = SizeFlags.ExpandFill, SizeFlagsHorizontal = SizeFlags.ExpandFill }; body.AddChild(K.Pad(16, 14, 16, 8, im)); ((Control)body.GetChild(0)).SizeFlagsVertical = SizeFlags.ExpandFill; var (i, pages) = await PdfLook.Page(real.Path, page, 1400); if (!IsInstanceValid(im)) return; if (i != null) { im.Texture = ImageTexture.CreateFromImage(i); var r = K.H(8); r.Alignment = BoxContainer.AlignmentMode.Center; r.AddChild(Ib("lucide:chevron-up", "Page before", () => { page--; Fill(); }, enabled: page > 0)); r.AddChild(K.Text($"Page {page + 1} of {pages}", 12, P.Muted)); r.AddChild(Ib("lucide:chevron-down", "Next page", () => { page++; Fill(); }, enabled: page < pages - 1)); body.AddChild(K.Pad(0, 0, 0, 10, r)); } else { Clear(body); var b = Big(real, 900); b.SizeFlagsVertical = SizeFlags.ExpandFill; body.AddChild(b); } }
            else if (real.Kind == "audio" && real.Ext is "mp3" or "wav" or "ogg" && real.Path == f.Path) Play(real, body);
            else { var b = Big(real, 1400); b.SizeFlagsVertical = SizeFlags.ExpandFill; b.CustomMinimumSize = new(0, 100); body.AddChild(b); if (real.Kind == "video") body.AddChild(K.Pad(0, 6, 0, 14, U.Primary("Play in VLC", () => { l?.Close(); Open(p, f); }, "lucide:play").ShrinkH())); }
        }
        void Move(int d) { int n = Math.Clamp(at + d, 0, list.Count - 1); if (n == at) return; at = n; page = 0; if (two.Count <= 1) v.Pick(list[at].Path); Fill(); panel.GrabFocus(); }
        void Key1(InputEvent e) { if (e is not InputEventKey { Pressed: true } k) return; switch (k.Keycode) { case Key.Space: l?.Close(); break; case Key.Left or Key.Up: Move(-1); break; case Key.Right or Key.Down: Move(1); break; case Key.Pagedown: page++; Fill(); break; case Key.Pageup: page = Math.Max(0, page - 1); Fill(); break; case Key.Enter: l?.Close(); Open(p, list[at]); break; default: return; } panel.AcceptEvent(); }
        panel.GuiInput += Key1; Fill(); l = Overlay.I.Show("look", panel, new Rect2((z - sz) / 2, sz), v.GetGlobalRect().Position + v.RectOf(list[at].Path).GetCenter(), true, () => { if (IsInstanceValid(v)) v.GrabFocus(); }); panel.GrabFocus();
    }
    sealed partial class LookPanel : PanelContainer { }
    static string Peeked(string p) { try { var s = File.ReadAllText(p); return s.Length > 400000 ? s[..400000] : s; } catch { return ""; } }
    static void Play(FItem f, VBoxContainer body)
    {
        AudioStream? s = f.Ext switch { "mp3" => AudioStreamMP3.LoadFromFile(f.Path), "ogg" => AudioStreamOggVorbis.LoadFromFile(f.Path), _ => AudioStreamWav.LoadFromFile(f.Path) }; var pl = new AudioStreamPlayer { Stream = s }; body.AddChild(pl); body.AddChild(Big(f, 600)); ((Control)body.GetChild(1)).SizeFlagsVertical = SizeFlags.ExpandFill; if (s == null) return; pl.Play();
        double len = Math.Max(0.1, s.GetLength()); static string T(double x) => $"{(int)x / 60}:{(int)x % 60:00}"; var r = K.H(12); Hit b = null!; b = Parts.IconBtn("lucide:pause", "Play or pause", () => { pl.StreamPaused = !pl.StreamPaused; }, 38); r.AddChild(b); var now = K.Text("0:00", 12, P.Muted); r.AddChild(now); var g = new GSlider(0, (float)len, 0, null, x => pl.Seek(x)) { CustomMinimumSize = new(0, 20) }; g.Grow(); r.AddChild(g); r.AddChild(K.Text(T(len), 12, P.Muted)); body.AddChild(K.Pad(24, 6, 24, 18, r));
        var t = new Godot.Timer { WaitTime = 0.25, Autostart = true }; t.Timeout += () => { if (!pl.Playing) return; g.Value = (float)pl.GetPlaybackPosition(); g.QueueRedraw(); now.Text = T(g.Value); }; body.AddChild(t);
    }
    async Task Texts(FItem a, FItem b)
    {
        string x = Head(a.Path, 2_000_000), y = Head(b.Path, 2_000_000); JsonNode? d = null; if (!await Try(async () => d = await FileCore.Diff(x, y))) return; if (d.IsOn("same")) { Say("The two texts are the same."); return; } var la = x.Split('\n'); var lb = y.Split('\n');
        Sheet($"{d.Num("removed")} removed, {d.Num("added")} added", $"{a.Name}  ↔  {b.Name}", 1000, 640, (u, _) =>
        {
            var rows = d.List("rows"); var keep = new HashSet<int>(); for (int i = 0; i < rows.Count; i++) if (rows[i]![0]!.ToString() != "=") for (int j = i - 3; j <= i + 3; j++) keep.Add(j); int shown = 0; bool gap = false; var v = K.V(0);
            for (int i = 0; i < rows.Count && shown < 900; i++)
            {
                if (!keep.Contains(i)) { if (!gap) { gap = true; v.AddChild(K.Pad(0, 3, 0, 3, K.Text("⋯", 12, P.Muted).ShrinkH())); } continue; } gap = false; shown++; var r = rows[i]!; var k = r[0]!.ToString(); var row = K.H(1);
                void Half(JsonNode? n, string[] from, bool changed, Color c) { int? i1 = n == null ? null : (int)n; var h = K.H(8); var no = new Label { Text = i1 == null ? "" : (i1 + 1).ToString()!, CustomMinimumSize = new(38, 0), HorizontalAlignment = HorizontalAlignment.Right, LabelSettings = new() { Font = Fonts.MonoFont, FontSize = 11, FontColor = P.Muted } }; h.AddChild(no); var tx = new Label { Text = i1 is int q && q < from.Length ? from[q].TrimEnd('\r').Replace("\t", "    ") : "", ClipText = true, LabelSettings = new() { Font = Fonts.MonoFont, FontSize = 12, FontColor = P.Text } }; tx.Grow(); h.AddChild(tx); var pn = K.Panel(K.Box(changed ? Tokens.With(c, 0.16f) : Colors.Transparent, 0, null, 0, 4, 1), h); pn.Grow(); pn.SizeFlagsStretchRatio = 1; pn.CustomMinimumSize = new(100, 20); row.AddChild(pn); }
                Half(r[1], la, k is "-" or "~", P.Crit); Half(r[2], lb, k is "+" or "~", P.Ok); v.AddChild(row);
            }
            u.Add(K.Panel(K.Box(Tokens.With(P.Text, 0.03f), 8, P.Line), v));
        });
    }

    // ── properties ──
    void Props(FItem f) => Sheet(f.Name, FileOps.KindName(f), 480, 520, (u, close) =>
    {
        if (f.Path.StartsWith("arc:")) { var (a, i) = Arc(f.Path); u.Kv(("In archive", System.IO.Path.GetFileName(a)), ("Folder", i.Contains('/') ? i[..i.LastIndexOf('/')] : "Top"), ("Size", FileOps.Size(f.Size)), ("Changed", f.Mod.ToString("d MMM yyyy, HH:mm"))); return; }
        var info = f.Dir ? (FileSystemInfo)new DirectoryInfo(f.Path) : new FileInfo(f.Path); var size = K.Text(f.Dir ? "Counting…" : $"{FileOps.Size(f.Size)} ({f.Size:N0} bytes)", 13, P.Text, 500); u.Kv((Cur.Loc == "bin" ? "Was in" : "Where", Cur.Loc == "bin" ? f.From : System.IO.Path.GetDirectoryName(f.Path) ?? f.Path), ("Changed", f.Mod.ToString("d MMM yyyy, HH:mm")), ("Made", info.CreationTime.ToString("d MMM yyyy, HH:mm")), ("Protected", (info.Attributes & FileAttributes.ReadOnly) != 0 && !f.Dir ? "Read only" : "No"));
        u.Row(K.Text("Size", 13, P.Muted), size); if (f.Dir && Cur.Loc != "bin") _ = Task.Run(async () => { try { var (s, n, d) = await FileOps.Measure(f.Path, default); Callable.From(() => { if (IsInstanceValid(size)) size.Text = $"{FileOps.Size(s)} in {Fmt.S(n, "file")} and {Fmt.S(d, "folder")}"; }).CallDeferred(); } catch { } });
        if (!f.Dir && Cur.Loc != "bin") { var sum = K.Text("", 12, P.Text2); sum.AutowrapMode = TextServer.AutowrapMode.Arbitrary; u.Row(U.Small("Checksum (SHA-256)", () => { sum.Text = "Working…"; _ = Task.Run(async () => { string s; try { s = await FileOps.Sha256(f.Path, default); } catch (Exception e) { s = e.Message; } Callable.From(() => { if (IsInstanceValid(sum)) sum.Text = s; }).CallDeferred(); }); }, "lucide:fingerprint"), U.Small("Copy it", () => { if (sum.Text.Length == 64) { DisplayServer.ClipboardSet(sum.Text); Say("Checksum copied"); } }, "lucide:copy")); u.Add(sum); }
        if (!f.Dir && CanWrite(System.IO.Path.GetDirectoryName(f.Path) ?? "")) u.Setting("lucide:lock", "Read only", "Programs can open the file but not change it", U.Switch((info.Attributes & FileAttributes.ReadOnly) != 0, on => { try { if (!Places.Allowed(f.Path)) return; File.SetAttributes(f.Path, on ? info.Attributes | FileAttributes.ReadOnly : info.Attributes & ~FileAttributes.ReadOnly); } catch (Exception e) { Say(e.Message, true); } }));
    });

    // ── bulk rename ──
    void Bulk(Pane p, List<FItem> sel)
    {
        var st = new JsonObject { ["kind"] = "replace", ["find"] = "", ["with"] = "", ["pattern"] = "{name} {n:3}", ["before"] = "", ["after"] = "", ["start"] = 1, ["regex"] = false, ["ignore"] = true, ["ext"] = false }; var others = p.V!.Items.Where(f => !sel.Contains(f)).Select(f => f.Name).ToList(); Overlay.Layer? l = null; var opts = K.V(10); var prev = K.V(0); JsonNode? r = null; Hit go = null!; var sum = K.Text("", 12.5f, P.Muted);
        void Calc()
        {
            Clear(prev); try { JsonObject how = st.Txt("kind") switch { "replace" => new() { ["kind"] = "replace", ["find"] = st.Txt("find"), ["with"] = st.Txt("with"), ["ignore_case"] = st.IsOn("ignore"), ["regex"] = st.IsOn("regex") }, "pattern" => new() { ["kind"] = "pattern", ["pattern"] = st.Txt("pattern"), ["start"] = st.Num("start") }, "around" => new() { ["kind"] = "around", ["before"] = st.Txt("before"), ["after"] = st.Txt("after") }, var k => new() { ["kind"] = k } }; r = FileCore.Names(sel, how, st.IsOn("ext"), others); } catch (Exception e) { r = null; sum.Text = e.Message; return; }
            var n = r.Rows("names"); int ch = 0, bad = 0; for (int i = 0; i < sel.Count; i++) { var err = n[i].Txt("error"); var to = n[i].Txt("name"); if (err != "") bad++; else if (to != sel[i].Name) ch++; if (i >= 200) continue; var row = K.H(8); var a = K.Text(sel[i].Name, 12, P.Muted).Ellipsis(); var b = K.Text(err != "" ? err : to, 12, err != "" ? P.Crit : to != sel[i].Name ? P.Text : P.Muted, 600).Ellipsis(); row.AddChild(a); row.AddChild(Icons.Rect("lucide:arrow-right", 11, P.Muted)); row.AddChild(b); prev.AddChild(K.Pad(10, 4, 10, 4, row)); } sum.Text = bad > 0 ? $"{Fmt.S(bad, "name")} can't be used" : $"{Fmt.S(ch, "name")} will change"; go.Modulate = new(1, 1, 1, bad == 0 && ch > 0 ? 1 : 0.45f);
        }
        Control Box(string key, string hint) { var e = Form.Box(new Field1(hint, 13, st.Txt(key))); e.TextChanged += t => { st[key] = t; Calc(); }; return e; } Control Tick(string key, string label) { var h = K.H(8); h.AddChild(U.Switch(st.IsOn(key), v => { st[key] = v; Calc(); })); h.AddChild(K.Text(label, 12.5f, P.Text2)); return h; }
        void Opts() { Clear(opts); opts.AddChild(Parts.Seg(new (string, string, string?)[] { ("replace", "Find and replace", null), ("pattern", "Pattern", null), ("around", "Before / after", null), ("lower", "abc", null), ("upper", "ABC", null), ("title", "Abc", null) }, st.Txt("kind"), k => { st["kind"] = k; Opts(); Calc(); })); var a = K.H(8); switch (st.Txt("kind")) { case "replace": a.AddChild(Box("find", "Find")); a.AddChild(Box("with", "Replace with")); opts.AddChild(a); var o = K.H(18); o.AddChild(Tick("ignore", "Ignore capitals")); o.AddChild(Tick("regex", "Regular expression")); opts.AddChild(o); break; case "pattern": opts.AddChild(Box("pattern", "{name} {n:3}")); var h = K.Text("{name} old name · {n} number, {n:3} gives 001 · {date} day it was changed · {today} today · {ext} ending", 12, P.Muted); h.AutowrapMode = TextServer.AutowrapMode.WordSmart; opts.AddChild(h); break; case "around": a.AddChild(Box("before", "Put before")); a.AddChild(Box("after", "Put after")); opts.AddChild(a); break; } opts.AddChild(Tick("ext", "Change the ending too (.jpg, .pdf)")); }
        async Task Go() { if (r?.IsOn("ok") != true) return; var steps = r.List("steps").Select(x => (a: x![0]!.ToString(), b: x[1]!.ToString())).ToList(); if (steps.Count == 0) return; l?.Close(); var dir = p.Loc; if (sel.Any(f => !Same(System.IO.Path.GetDirectoryName(f.Path) ?? "", dir))) { Say("These files are in different folders.", true); return; } static Task Run(string dir, List<(string a, string b)> s) => Task.Run(() => { int i = 0; try { for (; i < s.Count; i++) FileOps.Rename(System.IO.Path.Combine(dir, s[i].a), s[i].b); } catch { for (i--; i >= 0; i--) try { FileOps.Rename(System.IO.Path.Combine(dir, s[i].b), s[i].a); } catch { } throw; } }); var back = Enumerable.Reverse(steps).Select(x => (a: x.b, b: x.a)).ToList(); if (await Try(() => Run(dir, steps))) { Remember("rename " + Fmt.S(sel.Count, "file"), () => Run(dir, back), () => Run(dir, steps)); Bar(); Say($"{Fmt.S(sel.Count, "file")} renamed"); } }
        var v = K.V(12); v.AddChild(K.Text($"Rename {sel.Count} items", 17, P.Text, 700)); Opts(); v.AddChild(opts); var sc = K.Panel(K.Box(Tokens.With(P.Text, 0.03f), 10, P.Line, 1, 0, 4), new Scroll(prev)); sc.SizeFlagsVertical = SizeFlags.ExpandFill; v.AddChild(sc); var foot = K.H(8); sum.Grow(); sum.SizeFlagsVertical = SizeFlags.ShrinkCenter; foot.AddChild(sum); foot.AddChild(Parts.Btn("Cancel", null, () => l?.Close())); go = Parts.Btn("Rename", "lucide:pencil", () => _ = Go(), true); foot.AddChild(go); v.AddChild(foot); Calc(); var z = Overlay.I.Size; var sz = new Vector2(Math.Min(640, z.X - 40), Math.Min(560, z.Y - 60)); l = Overlay.I.Show("bulk", K.Panel(Overlay.SheetBox(14, 20), v), new Rect2((z - sz) / 2, sz), z / 2, true, () => Cur.V?.GrabFocus());
    }

    // ── disk usage and duplicates ──
    async Task Usage(string dir)
    {
        JsonNode? d = null; if (!await Try(async () => d = await FileCore.Usage(dir, 720, 300, new() { Title = "Measuring" }))) return; Overlay.I.CloseAll(); var items = d.Rows("items"); double all = Math.Max(1, d.Dbl("size"));
        Sheet($"{NameOf(dir)}: {FileOps.Size((long)d.Dbl("size"))}", $"{Fmt.S(d.Num("files"), "file")} · click a folder to look inside", 780, 640, (u, close) =>
        {
            var up = System.IO.Path.GetDirectoryName(dir.TrimEnd('\\', '/')); u.Bar(U.Btn("Up", () => { if (up != null) _ = Usage(up); }, "lucide:arrow-up", "sm", up != null && !Places.IsRoot(dir) && Places.Allowed(up)), U.Small("Open this folder", () => { close(); To(Cur, dir); }, "lucide:folder-open"), U.Small("Find files that are there twice", () => { close(); _ = Twice(dir); }, "lucide:files")); if (items.Count == 0) { u.Empty("Nothing in here", "", "lucide:folder-open"); return; }
            u.Add(new TreeMapView { Rows = items, W = 720, H = 300, CustomMinimumSize = new(0, 300), Open = x => { if (x.IsOn("dir")) _ = Usage(System.IO.Path.Combine(dir, x.Txt("name"))); } }); var ul = K.V(0); u.Add(ul); foreach (var x in items.Take(40)) { var h = new Hit { Normal = K.Empty(), Hover = K.Box(Tokens.With(P.Text, 0.05f), 6), CustomMinimumSize = new(0, 32), Click = () => { var full = System.IO.Path.Combine(dir, x.Txt("name")); if (x.IsOn("dir")) _ = Usage(full); else { close(); To(Cur, dir, full); } } }; var r = K.H(10); r.AddChild(Icons.Rect(x.IsOn("dir") ? "lucide:folder" : "lucide:file", 14, P.Muted)); r.AddChild(K.Text(x.Txt("name"), 13, P.Text, 500).Ellipsis()); var b = new ProgressBar { ShowPercentage = false, MaxValue = 1, Value = x.Dbl("size") / all, CustomMinimumSize = new(160, 6), SizeFlagsVertical = SizeFlags.ShrinkCenter }; b.AddThemeStyleboxOverride("background", K.Box(Tokens.With(P.Text, 0.08f), 3)); b.AddThemeStyleboxOverride("fill", K.Box(P.Accent, 3)); r.AddChild(b); var s = K.Text(FileOps.Size((long)x.Dbl("size")), 12.5f, P.Text2, 600); s.CustomMinimumSize = new(76, 0); s.HorizontalAlignment = HorizontalAlignment.Right; r.AddChild(s); h.AddChild(K.Pad(8, 0, 8, 0, r)); ul.AddChild(h); }
        });
    }
    async Task Twice(string dir)
    {
        JsonNode? d = null; if (!await Try(async () => d = await FileCore.Duplicates(dir, new() { Title = "Looking for duplicates" }))) return; var g = d.Rows("groups"); if (g.Count == 0) { Say("No file is there twice."); return; } var off = new HashSet<string>(); bool w = CanWrite(dir);
        Sheet($"{FileOps.Size((long)d.Dbl("waste"))} could be freed", $"{Fmt.S(g.Count, "group")} of files with exactly the same content in {NameOf(dir)}. Ticked files go to the recycle bin; one of each always stays.", 760, 620, (u, close) =>
        {
            var btn = U.Btn("Delete ticked files", () => { if (off.Count == 0) return; var l = off.ToList(); bool final = l.Any(x => !FileOps.HasBin(x)); void Go() { close(); _ = Try(async () => { await FileOps.Delete(l, false); if (!final) Remember("delete duplicates", () => Unbin(l), () => Bin(l)); Say($"{Fmt.S(l.Count, "file")} deleted"); }); } if (final) Overlay.I.Confirm("Delete for good?", $"{Fmt.S(l.Count, "file")} on a network folder or USB drive can't be brought back.", "Delete", Go); else Go(); }, "lucide:trash", "danger", w); u.Bar(btn);
            foreach (var x in g.Take(120)) u.Panel(System.IO.Path.GetFileName(x.List("paths")[0]!.ToString()), $"{FileOps.Size((long)x.Dbl("size"))} each", p => { var ps = x.List("paths").Select(y => y!.ToString()).ToList(); for (int i = 0; i < ps.Count; i++) { var f = ps[i]; if (i > 0 && w) off.Add(f); var r = K.H(10); if (w) r.AddChild(U.Switch(i > 0, on => { if (on && ps.Count(q => !off.Contains(q)) <= 1) { Say("One of each has to stay.", true); return; } if (on) off.Add(f); else off.Remove(f); })); r.AddChild(K.Text(System.IO.Path.GetRelativePath(dir, f), 12.5f, P.Text2, 500).Ellipsis()); r.AddChild(Ib("lucide:folder-search", "Show in its folder", () => { close(); To(Cur, System.IO.Path.GetDirectoryName(f)!, f); }, size: 24)); p.Add(r); } });
        });
    }

    // pictures for the preview build only
    void Preview(string what)
    {
        var root = Places.All().FirstOrDefault()?.Path ?? ""; var parts = what.Split(','); if (parts.Length > 1 && parts[1] != "") Cur.Mode = parts[1]; Cur.Loc = parts[0] is "" or "home" ? "home" : parts[0].StartsWith('/') ? parts[0] : root; _preview = parts.Contains("preview"); _shelf = parts.Contains("shelf"); if (parts.Contains("two")) T.P.Add(new Pane { Loc = root, Mode = "grid" }); All();
        GetTree().CreateTimer(4).Connect("timeout", Callable.From(() => { var v = Cur.V; if (v == null) return; if (parts.Contains("sel") && v.Items.Count > 0) v.Pick(v.Items[Math.Min(v.Items.Count - 1, 1)].Path); if (parts.Contains("menu")) FileMenu(Cur, v.Chosen.FirstOrDefault(), v.GetGlobalRect().Position + new Vector2(160, 60)); if (parts.Contains("look")) Look(); if (parts.Contains("bulk")) { v.All(); Rename(Cur); } if (parts.Contains("usage")) _ = Usage(Cur.Loc); if (parts.Contains("twice")) _ = Twice(Cur.Loc); if (parts.Contains("cmd")) Commands(); if (parts.Contains("zip")) Compress(Cur, v.Chosen.ToList()); if (parts.Contains("props")) Props(v.Chosen.First()); }));
    }
}
