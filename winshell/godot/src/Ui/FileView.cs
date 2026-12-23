// The list of files in the file manager: details, tiles, a compact list or photos, optionally in groups. Only the visible rows are
// drawn, so a folder with twenty thousand files scrolls as smoothly as an empty one. Selection works as in Windows: click,
// Ctrl+click, Shift+click, a rubber band, arrow keys, typing the first letters; files can be dragged to folders, panes and places.
using System.IO;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Ui;

public partial class FileView : Control
{
    public Func<FItem, Color?>? Dot; public string Mode = "details", Group = "none", Sort = "name"; public bool Desc, Bin; public List<FItem> Items = new(); public readonly HashSet<string> Sel = new(StringComparer.OrdinalIgnoreCase); public HashSet<string> Cut = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, long> Sizes = new(StringComparer.OrdinalIgnoreCase); public string Note = "", NoteIcon = "lucide:folder-open"; public bool NoteBad;
    public Action<FItem>? Open; public Action? SelChanged, Focused; public Action<Vector2, FItem?>? Menu; public Func<InputEventKey, bool>? Keys; public Action<string>? SortBy; public Action<List<string>, string?, bool>? Dropped;
    sealed record Slot(Rect2 R, int I, string Head);
    readonly List<Slot> _s = new(); float _h, _y, _to; int _cur = -1, _anchor = -1, _hover = -1; bool _press, _band, _defer; Vector2 _p0, _p1; double _held = -1; string _type = ""; double _typeAt; string? _drop; HashSet<string> _was = new(); VScrollBar _bar = null!; int _cols = 1;
    static readonly Dictionary<string, Texture2D?> Thumbs = new(); static readonly Queue<string> Order = new(); static int _loading; static readonly Dictionary<(string, int, int), string> Cuts = new();
    static Palette P => Tokens.P; const float HeadH = 30, RowH = 32;

    public override void _Ready()
    {
        ClipContents = true; FocusMode = FocusModeEnum.All; MouseFilter = MouseFilterEnum.Stop; SizeFlagsHorizontal = SizeFlagsVertical = SizeFlags.ExpandFill; _bar = new VScrollBar { CustomMinimumSize = new(8, 0) }; Scroll.Style(_bar); AddChild(_bar); _bar.SetAnchorsAndOffsetsPreset(LayoutPreset.RightWide); _bar.OffsetLeft = -10; _bar.OffsetRight = -2; _bar.ValueChanged += v => { if (Math.Abs(v - _y) > 0.5) { _y = _to = (float)v; QueueRedraw(); } };
        Resized += Lay; MouseExited += () => { _hover = -1; QueueRedraw(); }; FocusEntered += () => { Focused?.Invoke(); QueueRedraw(); }; FocusExited += QueueRedraw; Lay();
    }
    public void Show(List<FItem> items, bool top) { Items = Sorted(items); Sel.RemoveWhere(p => !Items.Any(i => i.Path.Equals(p, StringComparison.OrdinalIgnoreCase))); if (top) { _y = _to = 0; _cur = _anchor = -1; } Lay(); }
    public void Resort() => Show(Items.ToList(), false);
    public IEnumerable<FItem> Chosen => Items.Where(i => Sel.Contains(i.Path));
    public void Pick(string path) { Sel.Clear(); Sel.Add(path); _cur = _anchor = Items.FindIndex(i => i.Path.Equals(path, StringComparison.OrdinalIgnoreCase)); See(_cur); SelChanged?.Invoke(); QueueRedraw(); }
    public void All(bool invert = false) { foreach (var i in Items) if (invert && Sel.Contains(i.Path)) Sel.Remove(i.Path); else Sel.Add(i.Path); SelChanged?.Invoke(); QueueRedraw(); }
    public Rect2 RectOf(string path) { var i = Items.FindIndex(x => x.Path.Equals(path, StringComparison.OrdinalIgnoreCase)); var s = _s.Find(x => x.I == i && x.Head == ""); return s == null ? new() : new(s.R.Position + new Vector2(0, Top - _y), s.R.Size); }

    sealed class Natural : IComparer<string> { public static readonly Natural I = new(); static readonly System.Globalization.CompareInfo C = System.Globalization.CultureInfo.CurrentCulture.CompareInfo;
        public int Compare(string? a, string? b) { a ??= ""; b ??= ""; int i = 0, j = 0; while (i < a.Length && j < b.Length) { if (char.IsDigit(a[i]) && char.IsDigit(b[j])) { int x = i, y = j; while (x < a.Length && char.IsDigit(a[x])) x++; while (y < b.Length && char.IsDigit(b[y])) y++; var m = a[i..x].TrimStart('0'); var n = b[j..y].TrimStart('0'); int c = m.Length != n.Length ? m.Length.CompareTo(n.Length) : string.CompareOrdinal(m, n); if (c != 0) return c; i = x; j = y; } else { int c = C.Compare(a, i, 1, b, j, 1, System.Globalization.CompareOptions.IgnoreCase); if (c != 0) return c; i++; j++; } } return (a.Length - i).CompareTo(b.Length - j); } }
    List<FItem> Sorted(List<FItem> l)
    {
        long Sz(FItem f) => f.Dir ? Sizes.GetValueOrDefault(f.Path, -1) : f.Size; var o = l.OrderBy(f => Group is "none" ? 0 : Rank(f)).ThenBy(f => Bin ? 0 : f.Dir ? 0 : 1); var q = Sort switch { "size" => Desc ? o.ThenByDescending(Sz) : o.ThenBy(Sz), "date" => Desc ? o.ThenByDescending(f => f.Mod) : o.ThenBy(f => f.Mod), "type" => Desc ? o.ThenByDescending(f => f.Ext) : o.ThenBy(f => f.Ext), _ => Desc ? o.ThenByDescending(f => f.Name, Natural.I) : o.ThenBy(f => f.Name, Natural.I) }; return q.ThenBy(f => f.Name, Natural.I).ToList();
    }
    static readonly string[] KindOrder = { "folder", "image", "video", "audio", "pdf", "word", "sheet", "slides", "text", "archive", "cad", "app", "font", "file" };
    int Rank(FItem f) => Group switch { "type" => Array.IndexOf(KindOrder, f.Kind), "size" => f.Dir ? 0 : f.Size > 1L << 30 ? 1 : f.Size > 100 << 20 ? 2 : f.Size > 10 << 20 ? 3 : f.Size > 1 << 20 ? 4 : 5, "date" => (DateTime.Today - f.Mod.Date).Days switch { <= 0 => 0, 1 => 1, <= 7 => 2, <= 31 => 3, _ => 4 + (DateTime.Today.Year - f.Mod.Year) }, "month" => (DateTime.Today.Year - f.Mod.Year) * 12 + DateTime.Today.Month - f.Mod.Month, _ => 0 };
    string Title(FItem f) => Group switch { "type" => f.Kind switch { "folder" => "Folders", "image" => "Pictures", "video" => "Videos", "audio" => "Music", "pdf" => "PDF documents", "word" => "Documents", "sheet" => "Spreadsheets", "slides" => "Presentations", "text" => "Text files", "archive" => "Archives", "cad" => "Drawings", "app" => "Programs", "font" => "Fonts", _ => "Other" }, "size" => Rank(f) switch { 0 => "Folders", 1 => "Over 1 GB", 2 => "100 MB to 1 GB", 3 => "10 to 100 MB", 4 => "1 to 10 MB", _ => "Under 1 MB" }, "date" => Rank(f) switch { 0 => "Today", 1 => "Yesterday", 2 => "Last 7 days", 3 => "Last month", 4 => "Earlier this year", _ => f.Mod.Year.ToString() }, _ => f.Mod.ToString("MMMM yyyy", Fmt.C) };

    float Top => Mode == "details" ? HeadH : 0;
    public void Lay()
    {
        if (!IsInsideTree()) return; _s.Clear(); float w = Size.X - 12, y = Mode == "details" ? 0 : 8; var (cw, ch) = Mode switch { "grid" => (112f, 122f), "photos" => (184f, 148f), "list" => (236f, 28f), _ => (w, RowH) }; _cols = Mode == "details" ? 1 : Math.Max(1, (int)((w - 8) / cw)); float cell = Mode == "details" ? w : (w - 8) / _cols; int col = 0; string head = "\0";
        for (int i = 0; i < Items.Count; i++)
        {
            if (Group != "none") { var t = Title(Items[i]); if (t != head) { if (col > 0) { col = 0; y += ch; } head = t; _s.Add(new(new(0, y, w, 32), i, t)); y += 32; } }
            _s.Add(new(new((Mode == "details" ? 0 : 8) + col * cell, y, cell, ch), i, "")); if (++col >= _cols) { col = 0; y += ch; }
        }
        if (col > 0) y += ch; _h = y + 10; float view = Size.Y - Top; _to = Math.Clamp(_to, 0, Math.Max(0, _h - view)); _y = Math.Clamp(_y, 0, Math.Max(0, _h - view)); _bar.OffsetTop = Top + 2; _bar.MaxValue = _h; _bar.Page = view; _bar.Visible = _h > view; _bar.SetValueNoSignal(_y); QueueRedraw();
    }
    int First(float y) { int a = 0, b = _s.Count; while (a < b) { int m = (a + b) / 2; if (_s[m].R.End.Y < y) a = m + 1; else b = m; } return a; }
    int At(Vector2 p) { if (p.Y < Top || p.X > Size.X - 12) return -1; var q = new Vector2(p.X, p.Y - Top + _y); for (int k = First(q.Y); k < _s.Count && _s[k].R.Position.Y <= q.Y; k++) if (_s[k].Head == "" && _s[k].R.HasPoint(q) && (Mode != "details" || true)) return _s[k].I; return -1; }
    void See(int i) { var s = _s.Find(x => x.I == i && x.Head == ""); if (s == null) return; float v = Size.Y - Top; if (s.R.Position.Y < _to) Go(s.R.Position.Y - 4); else if (s.R.End.Y > _to + v) Go(s.R.End.Y - v + 4); }
    void Go(float y) { _to = Math.Clamp(y, 0, Math.Max(0, _h - (Size.Y - Top))); if (Look.Effects == "light") { _y = _to; _bar.SetValueNoSignal(_y); QueueRedraw(); } }
    public override void _Process(double d)
    {
        if (Math.Abs(_to - _y) > 0.4f) { _y = Mathf.Lerp(_y, _to, 1 - Mathf.Exp((float)-d * 22)); if (Math.Abs(_to - _y) <= 0.4f) _y = _to; _bar.SetValueNoSignal(_y); QueueRedraw(); }
        if (_held >= 0) { _held += d; if (_held > 0.55) { _held = -1; var i = At(_p0); if (DisplayServer.IsTouchscreenAvailable() && !_band) { if (i >= 0 && !Sel.Contains(Items[i].Path)) Pick(Items[i].Path); Menu?.Invoke(_p0, i < 0 ? null : Items[i]); } } }
        if (_band) { if (_p1.Y > Size.Y - 20) Go(_to + (float)d * 900); else if (_p1.Y < Top + 20) Go(_to - (float)d * 900); }
    }

    // ── drawing ──
    public static (string icon, Color c) Face(string kind) => kind switch { "folder" => ("lucide:folder", Tokens.Hex("#f0b33e")), "image" => ("lucide:image", Tokens.Hex("#22a06b")), "video" => ("lucide:film", Tokens.Hex("#d9488b")), "audio" => ("lucide:music", Tokens.Hex("#a259ff")), "pdf" => ("lucide:file-text", Tokens.Hex("#e5484d")), "word" => ("lucide:file-text", Tokens.Hex("#3b82f6")), "sheet" => ("lucide:file-spreadsheet", Tokens.Hex("#16a34a")), "slides" => ("lucide:presentation", Tokens.Hex("#f97316")), "text" => ("lucide:file-code", Tokens.Hex("#64a0c8")), "archive" => ("lucide:file-archive", Tokens.Hex("#b7791f")), "cad" => ("lucide:ruler", Tokens.Hex("#0ea5e9")), "app" => ("lucide:app-window", Tokens.Hex("#7c8aa0")), "font" => ("lucide:type", Tokens.Hex("#7c8aa0")), _ => ("lucide:file", P.Muted) };
    static string Fit(string s, float w, int size, int weight) { var k = (s, (int)w, size * 1000 + weight); if (Cuts.TryGetValue(k, out var r)) return r; if (Cuts.Count > 6000) Cuts.Clear(); var f = Fonts.Get(weight); float W(string x) => f.GetStringSize(x, HorizontalAlignment.Left, -1, size).X; if (W(s) <= w) r = s; else { int a = 0, b = s.Length; while (a < b) { int m = (a + b + 1) / 2; if (W(s[..m] + "…") <= w) a = m; else b = m - 1; } r = s[..a].TrimEnd() + "…"; } return Cuts[k] = r; }
    void Txt(string s, float x, float mid, float w, int size, Color c, int weight = 400, HorizontalAlignment al = HorizontalAlignment.Left) { if (w <= 4 || s == "") return; var f = Fonts.Get(weight); s = Fit(s, w, size, weight); float tw = f.GetStringSize(s, HorizontalAlignment.Left, -1, size).X; DrawString(f, new(Mathf.Round(al == HorizontalAlignment.Center ? x + (w - tw) / 2 : al == HorizontalAlignment.Right ? x + w - tw : x), Mathf.Round(mid + (f.GetAscent(size) - f.GetDescent(size)) / 2)), s, HorizontalAlignment.Left, -1, size, c); }
    void Ic(string name, Vector2 at, int px, Color c) { var t = Icons.Tex(name, px, c); DrawTextureRect(t, new(at, new Vector2(px, px)), false); }
    public static (string id, string label, float w)[] Columns(bool bin, bool found) => bin ? new[] { ("name", "Name", 0f), ("from", "Was in", 220f), ("size", "Size", 86f), ("date", "Deleted", 140f) } : found ? new[] { ("name", "Name", 0f), ("from", "Folder", 220f), ("size", "Size", 86f), ("date", "Modified", 140f) } : new[] { ("name", "Name", 0f), ("type", "Type", 130f), ("size", "Size", 86f), ("date", "Modified", 140f) };
    IEnumerable<(string id, string label, float x, float w)> Cols() { var c = Columns(Bin, Items.Any(i => i.From != "")); float w = Size.X - 14, fix = c.Sum(x => x.w); if (w - fix < 180) { c = c.Where(x => x.id is not ("type" or "from")).ToArray(); fix = c.Sum(x => x.w); if (w - fix < 150) { c = c.Where(x => x.id != "size").ToArray(); fix = c.Sum(x => x.w); } } float at = 6; foreach (var (id, label, cw) in c) { float k = cw == 0 ? w - fix - 6 : cw; yield return (id, label, at, k); at += k; } }
    string Cell(FItem f, string id) => id switch { "type" => FileOps.KindName(f), "from" => Where(f), "size" => f.Dir ? Sizes.TryGetValue(f.Path, out var s) ? FileOps.Size(s) : "" : FileOps.Size(f.Size), "date" => f.Mod.ToString(f.Mod.Year == DateTime.Now.Year ? "d MMM, HH:mm" : "d MMM yyyy", Fmt.C), _ => f.Name };
    static string Where(FItem f) { var d = Path.GetFullPath(f.From); if (Path.GetFileName(d) == f.Name) d = Path.GetDirectoryName(d) ?? d; var pl = Data.Places.Of(d); if (pl == null) return ""; var rel = Path.GetRelativePath(pl.Path, d); return rel == "." ? pl.Name : pl.Name + " › " + rel.Replace(Path.DirectorySeparatorChar.ToString(), " › "); }

    public override void _Draw()
    {
        float view = Size.Y - Top; Color sel = Tokens.With(P.Accent, P.Dark ? 0.22f : 0.16f), hov = Tokens.With(P.Text, 0.055f); var focus = HasFocus();
        if (Items.Count == 0 && Note != "") { var c = new Vector2(Size.X / 2, Top + view / 2 - 20); Ic(NoteIcon, c - new Vector2(17, 40), 34, NoteBad ? P.Crit : P.Muted); Txt(Note, 20, c.Y + 14, Size.X - 40, 13, NoteBad ? P.Crit : P.Muted, 500, HorizontalAlignment.Center); }
        for (int k = First(_y); k < _s.Count && _s[k].R.Position.Y < _y + view; k++)
        {
            var s = _s[k]; var r = new Rect2(s.R.Position + new Vector2(0, Top - _y), s.R.Size); if (s.Head != "") { Txt(s.Head, 12, r.Position.Y + 18, r.Size.X - 24, 12, P.Muted, 700); continue; }
            var f = Items[s.I]; bool on = Sel.Contains(f.Path), cut = Cut.Contains(f.Path) || f.Hidden; var (ico, col) = Face(f.Kind); var ink = Tokens.With(P.Text, cut ? 0.5f : 1); if (cut) col.A = 0.5f; bool drop = _drop == f.Path;
            if (Mode == "details")
            {
                if (on || s.I == _hover || drop) DrawRect(r, drop ? Tokens.With(P.Accent, 0.3f) : on ? sel : hov); if (on) DrawRect(new(r.Position, new Vector2(2, r.Size.Y)), P.Accent); DrawRect(new(r.Position.X, r.End.Y - 1, r.Size.X, 1), Tokens.With(P.Line, 0.45f)); float mid = r.GetCenter().Y;
                foreach (var (id, _, x, w) in Cols()) if (id == "name") { Ic(ico, new(x + 8, mid - 8), 16, col); var dot = Dot?.Invoke(f); Txt(f.Name, x + 31, mid, w - (dot == null ? 38 : 54), 13, ink, 500); if (dot is Color dc) DrawCircle(new(x + w - 14, mid), 4, dc, true, -1, true); } else Txt(Cell(f, id), x + 8, mid, w - 14, 12, Tokens.With(P.Muted, cut ? 0.6f : 1));
            }
            else if (Mode == "list")
            {
                var b = r.Grow(-1); if (on || s.I == _hover || drop) DrawStyleBox(K.Box(drop ? Tokens.With(P.Accent, 0.3f) : on ? sel : hov, 5, on ? Tokens.With(P.Accent, 0.45f) : null), b); Ic(ico, new(b.Position.X + 8, b.GetCenter().Y - 8), 16, col); Txt(f.Name, b.Position.X + 31, b.GetCenter().Y, b.Size.X - 38, 13, ink);
            }
            else
            {
                bool big = Mode == "photos"; var b = r.Grow(-3); if (on || s.I == _hover || drop) DrawStyleBox(K.Box(drop ? Tokens.With(P.Accent, 0.3f) : on ? sel : hov, 8, on ? Tokens.With(P.Accent, 0.5f) : null), b);
                var box = big ? new Rect2(b.Position + new Vector2(4, 4), b.Size - new Vector2(8, 30)) : new Rect2(b.GetCenter().X - 36, b.Position.Y + 9, 72, 60); var t = f.Kind is "image" or "video" or "pdf" or "app" ? Thumb(f, big ? 320 : 144) : null;
                if (t != null) { var ts = t.GetSize(); if (big) { float z = Math.Max(box.Size.X / ts.X, box.Size.Y / ts.Y); var part = box.Size / z; DrawTextureRectRegion(t, box, new((ts - part) / 2, part), cut ? new(1, 1, 1, 0.5f) : Colors.White); } else { float z = Math.Min(1, Math.Min(box.Size.X / ts.X, box.Size.Y / ts.Y)); var d = ts * z; DrawTextureRect(t, new(box.Position + (box.Size - d) / 2, d), false, cut ? new(1, 1, 1, 0.5f) : Colors.White); } }
                else { int px = big ? 44 : 46; Ic(ico, box.GetCenter() - new Vector2(px / 2f, px / 2f), px, col); if (!f.Dir && f.Ext is { Length: > 0 and < 6 } x) { float w = Fonts.Get(800).GetStringSize(x.ToUpperInvariant(), HorizontalAlignment.Left, -1, 9).X + 8; var tag = new Rect2(box.End.X - w - (big ? 2 : 4), box.End.Y - 14, w, 14); DrawStyleBox(K.Box(P.Card, 4, P.Line), tag); Txt(x.ToUpperInvariant(), tag.Position.X + 4, tag.GetCenter().Y, w, 9, P.Text, 800); } }
                if (f.Kind == "video") { var c = box.GetCenter(); if (t != null) { DrawCircle(c, 15, new(0, 0, 0, 0.55f)); Ic("lucide:play", c - new Vector2(7, 8), 16, Colors.White); } }
                if (big) Txt(f.Name, b.Position.X + 6, b.End.Y - 13, b.Size.X - 12, 12, ink, 500, HorizontalAlignment.Center); else { var (l1, l2) = Two(f.Name, b.Size.X - 8); Txt(l1, b.Position.X + 4, b.Position.Y + 84, b.Size.X - 8, 12, ink, 450, HorizontalAlignment.Center); Txt(l2, b.Position.X + 4, b.Position.Y + 100, b.Size.X - 8, 12, ink, 450, HorizontalAlignment.Center); }
            }
            if (Mode != "details" && Dot?.Invoke(f) is Color tc) DrawCircle(new(r.End.X - 14, r.Position.Y + 14), 4.5f, tc, true, -1, true);
            if (focus && s.I == _cur && !on) DrawStyleBox(K.Box(Colors.Transparent, Mode == "details" ? 2 : 6, Tokens.With(P.Accent, 0.7f)), r.Grow(-1));
        }
        if (Mode == "details")
        {
            DrawRect(new(0, 0, Size.X, HeadH), P.Card); DrawRect(new(0, HeadH - 1, Size.X, 1), P.Line);
            foreach (var (id, label, x, w) in Cols()) { bool on = Sort == id; var t = label.ToUpperInvariant(); Txt(t, x + 8, HeadH / 2, w - 20, 11, on ? P.AccentInk : P.Muted, 700); if (on) Ic(Desc ? "lucide:chevron-down" : "lucide:chevron-up", new(x + 11 + Fonts.Get(700).GetStringSize(t, HorizontalAlignment.Left, -1, 11).X, HeadH / 2 - 6), 12, P.AccentInk); }
        }
        if (_band) { var r = Band(); DrawRect(r, Tokens.With(P.Accent, 0.16f)); DrawRect(r, Tokens.With(P.Accent, 0.8f), false, 1); }
        if (_drop == "") DrawStyleBox(K.Box(Tokens.With(P.Accent, 0.08f), 8, P.Accent, 2), new Rect2(4, Top + 4, Size.X - 8, view - 8));
    }
    static (string, string) Two(string n, float w) { var f = Fonts.Get(450); if (f.GetStringSize(n, HorizontalAlignment.Left, -1, 12).X <= w) return (n, ""); int a = 1; while (a < n.Length && f.GetStringSize(n[..(a + 1)], HorizontalAlignment.Left, -1, 12).X <= w) a++; int sp = n.LastIndexOfAny(new[] { ' ', '-', '_', '.' }, a - 1); if (sp > a / 2) a = sp + 1; return (n[..a], n[a..]); }
    Rect2 Band() { var a = _p0 + new Vector2(0, _bandY - _y); return new Rect2(a, _p1 - a).Abs(); } float _bandY;

    // ── pictures ──
    Texture2D? Thumb(FItem f, int px)
    {
        var k = $"{f.Path}|{f.Mod.Ticks}|{px}"; if (Thumbs.TryGetValue(k, out var t)) return t; if (_loading >= 4) { Callable.From(() => { if (IsInstanceValid(this)) GetTree()?.CreateTimer(0.08).Connect("timeout", Callable.From(() => { if (IsInstanceValid(this)) QueueRedraw(); })); }).CallDeferred(); return null; }
        Thumbs[k] = null; Order.Enqueue(k); if (Order.Count > 600) Thumbs.Remove(Order.Dequeue()); _loading++; _ = Load(); return null;
        async Task Load() { try { var i = await Picture(f, px); if (i != null) Thumbs[k] = ImageTexture.CreateFromImage(i); } catch { } finally { _loading--; if (IsInstanceValid(this)) QueueRedraw(); } }
    }
    /// <summary>A small picture of a file, from Windows' own preview handlers.</summary>
    public static async Task<Image?> Picture(FItem f, int px)
    {
        if (f.Path.StartsWith("arc:")) return null;                        // inside an archive: shown by its kind
        if (Env.Windows) return await Programs.Picture(f.Path, px, true); if (f.Kind != "image") return null;
        return await Task.Run(() => { var i = Image.LoadFromFile(f.Path); if (i == null) return null; float z = Math.Min(1, px / (float)Math.Max(i.GetWidth(), i.GetHeight())); if (z < 1) i.Resize(Math.Max(1, (int)(i.GetWidth() * z)), Math.Max(1, (int)(i.GetHeight() * z)), Image.Interpolation.Lanczos); return i; });
    }

    // ── mouse and keys ──
    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.WheelUp or MouseButton.WheelDown } wh) { if (wh.CtrlPressed) { Keys?.Invoke(new InputEventKey { Keycode = wh.ButtonIndex == MouseButton.WheelUp ? Key.Equal : Key.Minus, CtrlPressed = true, Pressed = true }); } else Go(_to + (wh.ButtonIndex == MouseButton.WheelUp ? -1 : 1) * 96 * Math.Max(0.4f, wh.Factor)); AcceptEvent(); return; }
        if (e is InputEventPanGesture pan) { Go(_to + pan.Delta.Y * 60); AcceptEvent(); return; }
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Xbutton1 or MouseButton.Xbutton2, Pressed: true } xb) { Keys?.Invoke(new InputEventKey { Keycode = xb.ButtonIndex == MouseButton.Xbutton1 ? Key.Left : Key.Right, AltPressed = true, Pressed = true }); AcceptEvent(); return; }
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left or MouseButton.Right } mb)
        {
            GrabFocus(); AcceptEvent(); var p = mb.Position;
            if (mb.Pressed)
            {
                if (Mode == "details" && p.Y < HeadH) { if (mb.ButtonIndex == MouseButton.Left) foreach (var (id, _, x, w) in Cols()) if (p.X >= x && p.X < x + w && id != "from") { SortBy?.Invoke(id); return; } return; }
                int i = At(p); _p0 = _p1 = p; _bandY = _y; _defer = false;
                if (mb.ButtonIndex == MouseButton.Right) { if (i >= 0 && !Sel.Contains(Items[i].Path)) { Sel.Clear(); Sel.Add(Items[i].Path); _cur = _anchor = i; SelChanged?.Invoke(); } else if (i < 0) { Sel.Clear(); SelChanged?.Invoke(); } QueueRedraw(); Menu?.Invoke(p, i < 0 ? null : Items[i]); return; }
                if (mb.DoubleClick && i >= 0) { _press = false; Open?.Invoke(Items[i]); return; }
                _press = true; _held = 0;
                if (i < 0) { if (!mb.CtrlPressed && !mb.ShiftPressed && Sel.Count > 0) { Sel.Clear(); SelChanged?.Invoke(); } _was = new(Sel, StringComparer.OrdinalIgnoreCase); }
                else if (mb.ShiftPressed && _anchor >= 0) Range(_anchor, i, mb.CtrlPressed); else if (mb.CtrlPressed) { if (!Sel.Remove(Items[i].Path)) Sel.Add(Items[i].Path); _cur = _anchor = i; SelChanged?.Invoke(); }
                else if (Sel.Contains(Items[i].Path)) { _defer = true; _cur = i; } else { Sel.Clear(); Sel.Add(Items[i].Path); _cur = _anchor = i; SelChanged?.Invoke(); }
                QueueRedraw();
            }
            else if (mb.ButtonIndex == MouseButton.Left) { if (_defer && !_band) { int i = At(p); if (i >= 0) { Sel.Clear(); Sel.Add(Items[i].Path); _anchor = i; SelChanged?.Invoke(); } } _press = _band = _defer = false; _held = -1; QueueRedraw(); }
            return;
        }
        if (e is InputEventMouseMotion mm)
        {
            if (_press) { _p1 = mm.Position; if (!_band && At(_p0) < 0 && _p0.DistanceTo(_p1) > 5) _band = true; if (_p0.DistanceTo(_p1) > 8) _held = -1; if (_band) { var r = Band(); Sel.Clear(); foreach (var x in _was) Sel.Add(x); foreach (var s in _s) if (s.Head == "" && new Rect2(s.R.Position + new Vector2(0, Top - _y), s.R.Size).Intersects(r)) Sel.Add(Items[s.I].Path); SelChanged?.Invoke(); QueueRedraw(); } }
            int h = At(mm.Position); if (h != _hover) { _hover = h; TooltipText = h >= 0 && Mode != "details" ? Items[h].Name : ""; QueueRedraw(); } return;
        }
        if (e is InputEventKey { Pressed: true } k)
        {
            if (Keys?.Invoke(k) == true) { AcceptEvent(); return; } if (Items.Count == 0) return; int step = 0; int page = Math.Max(1, (int)((Size.Y - Top) / (Mode == "details" ? RowH : Mode == "list" ? 28 : 122))) * _cols;
            switch (k.Keycode) { case Key.Down: step = _cols; break; case Key.Up: step = -_cols; break; case Key.Left when _cols > 1: step = -1; break; case Key.Right when _cols > 1: step = 1; break; case Key.Pagedown: step = page; break; case Key.Pageup: step = -page; break; case Key.Home: step = -Items.Count; break; case Key.End: step = Items.Count; break;
                case Key.Enter or Key.KpEnter: if (_cur >= 0 && _cur < Items.Count && Sel.Count <= 1) Open?.Invoke(Items[_cur]); else foreach (var c in Chosen.Take(12).ToList()) Open?.Invoke(c); AcceptEvent(); return; case Key.Space when _cur >= 0 && k.CtrlPressed: if (!Sel.Remove(Items[_cur].Path)) Sel.Add(Items[_cur].Path); SelChanged?.Invoke(); QueueRedraw(); AcceptEvent(); return; }
            if (step != 0) { int n = Math.Clamp((_cur < 0 ? step > 0 ? -1 : 1 : _cur) + (_cur < 0 ? Math.Sign(step) : step), 0, Items.Count - 1); _cur = n; if (k.ShiftPressed) Range(_anchor < 0 ? 0 : _anchor, n, false); else if (!k.CtrlPressed) { Sel.Clear(); Sel.Add(Items[n].Path); _anchor = n; SelChanged?.Invoke(); } See(n); QueueRedraw(); AcceptEvent(); return; }
            if (k.Unicode > 32 && !k.CtrlPressed && !k.AltPressed && !k.MetaPressed) { var now = Time.GetTicksMsec() / 1000.0; var ch = char.ConvertFromUtf32((int)k.Unicode); _type = now - _typeAt > 0.9 ? ch : _type + ch; _typeAt = now; int from = _type.Length == 1 ? _cur + 1 : Math.Max(0, _cur); for (int j = 0; j < Items.Count; j++) { int q = (from + j) % Items.Count; if (Items[q].Name.StartsWith(_type, StringComparison.CurrentCultureIgnoreCase)) { Pick(Items[q].Path); break; } } AcceptEvent(); }
        }
    }
    void Range(int a, int b, bool add) { if (!add) Sel.Clear(); for (int i = Math.Min(a, b); i <= Math.Max(a, b) && i < Items.Count; i++) if (i >= 0) Sel.Add(Items[i].Path); _cur = b; SelChanged?.Invoke(); }

    // ── drag and drop inside the shell ──
    public override Variant _GetDragData(Vector2 at)
    {
        if (Bin || At(_p0) < 0 || Sel.Count == 0) return default; _press = _band = _defer = false; _held = -1; var l = Chosen.ToList(); if (l.Count == 0) return default; var r = K.H(8); var (i, c) = Face(l[0].Kind); r.AddChild(Icons.Rect(i, 16, c)); r.AddChild(K.Text(l.Count == 1 ? l[0].Name : $"{l.Count} items", 13, P.Text, 600)); var b = K.Box(P.Card, 10, P.Accent, 1, 12, 8); b.ShadowColor = new(0, 0, 0, 0.3f); b.ShadowSize = 10; SetDragPreview(K.Panel(b, r)); return new Godot.Collections.Dictionary { ["files"] = l.Select(x => x.Path).ToArray() };
    }
    public static List<string> Files(Variant d) { if (d.VariantType != Variant.Type.Dictionary) return new(); var m = d.AsGodotDictionary(); return m.ContainsKey("files") ? m["files"].AsStringArray().ToList() : new(); }
    public override bool _CanDropData(Vector2 at, Variant data) { var f = Files(data); if (f.Count == 0 || Dropped == null) return false; int i = At(at); var t = i >= 0 && Items[i].Dir && !f.Contains(Items[i].Path) ? Items[i].Path : ""; if (t != _drop) { _drop = t; QueueRedraw(); } return true; }
    public override void _DropData(Vector2 at, Variant data) { var t = _drop; _drop = null; QueueRedraw(); Dropped?.Invoke(Files(data), t == "" ? null : t, Input.IsKeyPressed(Key.Ctrl)); }
    public override void _Notification(int what) { if (what == NotificationDragEnd || what == NotificationMouseExit) if (_drop != null) { _drop = null; QueueRedraw(); } }
}
