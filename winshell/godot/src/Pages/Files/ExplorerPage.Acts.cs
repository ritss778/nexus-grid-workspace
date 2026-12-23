// What the file manager does: keys, menus, copy and move with undo, archives, tags, bulk rename, comparing folders.
using System.IO;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Pages;

public partial class ExplorerPage
{
    static void Say(string s, bool bad = false) => Overlay.I.Toast(s, bad);
    /// <summary>Runs an action and says in one sentence what went wrong, if anything.</summary>
    async Task<bool> Try(Func<Task> act)
    {
        try { await act(); return true; } catch (OperationCanceledException) { Say("Stopped"); }
        catch (UnauthorizedAccessException e) { Say(e.Message.StartsWith("This folder") ? e.Message : "You are not allowed to change this.", true); } catch (IOException e) { Say(e.Message.Contains("being used") ? "It is open in another program. Close it and try again." : e.Message, true); }
        catch (Exception e) { Say(e.Message, true); } finally { Space.Clear(); if (IsInstanceValid(this) && IsInsideTree()) { Refresh(); Bar(); Status(); } } return false;
    }

    // ── undo ──
    sealed record Done(string Label, Func<Task> Back, Func<Task> Again); static readonly List<Done> Undone = new(), Redone = new();
    void Remember(string label, Func<Task> back, Func<Task> again) { Undone.Add(new(label, back, again)); if (Undone.Count > 40) Undone.RemoveAt(0); Redone.Clear(); }
    async Task Undo(bool back) { var (a, b) = back ? (Undone, Redone) : (Redone, Undone); if (a.Count == 0) return; var d = a[^1]; a.RemoveAt(a.Count - 1); if (await Try(back ? d.Back : d.Again)) { b.Add(d); Bar(); Say((back ? "Undone: " : "Done again: ") + d.Label); } }
    /// <summary>Takes items back out of the recycle bin by where they were.</summary>
    static async Task Unbin(IEnumerable<string> from) { var want = from.ToHashSet(StringComparer.OrdinalIgnoreCase); await FileOps.Restore((await FileOps.Bin()).Where(f => want.Contains(f.From)).DistinctBy(f => f.From.ToLowerInvariant()).ToList()); }
    static Task Bin(IEnumerable<string> p) => FileOps.Delete(p.Where(x => File.Exists(x) || Directory.Exists(x)).ToList(), false);

    // ── keys: the same as in Windows' own file manager ──
    bool Press(Pane p, InputEventKey k)
    {
        bool c = k.CtrlPressed, a = k.AltPressed, s = k.ShiftPressed; if (k.MetaPressed) return false; var v = p.V;
        if (c && !a && k.Keycode is >= Key.Key1 and <= Key.Key4) { Mode(Modes[(int)(k.Keycode - Key.Key1)].id); return true; } if (c && k.Keycode is Key.Equal or Key.Minus && c && !a) { int i = Array.FindIndex(Modes, m => m.id == p.Mode); Mode(Modes[Math.Clamp(i + (k.Keycode == Key.Equal ? 1 : -1), 0, 3)].id); return true; }
        switch (c, a, s, k.Keycode)
        {
            case (true, false, false, Key.C): Copy(p, false); return true; case (true, false, false, Key.X): Copy(p, true); return true; case (true, false, false, Key.V): Paste(p); return true;
            case (true, false, false, Key.Z): _ = Undo(true); return true; case (true, false, false, Key.Y): _ = Undo(false); return true; case (true, false, false, Key.A): v?.All(); return true; case (true, false, true, Key.A): v?.All(true); return true;
            case (true, false, true, Key.C): CopyPath(p); return true; case (true, false, true, Key.N): NewFolder(p); return true; case (true, false, false, Key.T): NewTab("home"); return true; case (true, false, false, Key.W): CloseTab(_at); return true; case (true, false, true, Key.T): Reopen(); return true;
            case (true, false, _, Key.Tab): _at = (_at + (s ? Tabs.Count - 1 : 1)) % Tabs.Count; All(); return true; case (true, false, false, Key.L) or (false, true, false, Key.D): EditPath(p); return true; case (true, false, false, Key.F) or (false, false, false, Key.F3): (p.Box?.FindChild("q", true, false) as LineEdit)?.GrabFocus(); return true;
            case (true, false, false, Key.H): Hidden(); return true; case (true, false, true, Key.P): Commands(); return true; case (false, true, false, Key.P): TogglePreview(); return true; case (false, true, false, Key.Left): Step(p, true); return true; case (false, true, false, Key.Right): Step(p, false); return true;
            case (false, true, false, Key.Up): GoUp(p); return true; case (false, false, false, Key.Backspace): GoUp(p); return true; case (false, true, false, Key.Enter): { var f = v?.Chosen.FirstOrDefault() ?? (IsDir(p.Loc) ? ItemAt(p.Loc) : null); if (f != null) Props(f); return true; }
            case (false, false, false, Key.F2): Rename(p); return true; case (false, false, false, Key.Delete): Delete(p, false); return true; case (false, false, true, Key.Delete): Delete(p, true); return true; case (false, false, false, Key.F5): Refresh(); return true;
            case (false, false, false, Key.F6): if (T.P.Count > 1) T.P[1 - T.At].V?.GrabFocus(); return true; case (false, false, true, Key.F2): _ = Compare(false); return true; case (false, false, false, Key.Space): if (v?.Sel.Count > 0) Look(); return true;
            case (false, false, false, Key.Menu) or (false, false, true, Key.F10): { var f = v?.Chosen.FirstOrDefault(); if (v != null) FileMenu(p, f, v.GetGlobalRect().Position + (f != null ? v.RectOf(f.Path).GetCenter() : new Vector2(40, 40))); return true; }
            case (false, false, false, Key.Escape): if (v?.Sel.Count > 0) { v.Sel.Clear(); v.SelChanged?.Invoke(); v.QueueRedraw(); return true; } if (FileOps.GetClip().cut) { FileOps.ClearClip(); foreach (var x in T.P) if (x.V != null) { x.V.Cut.Clear(); x.V.QueueRedraw(); } Bar(); return true; } return false;
        }
        return false;
    }
    void Commands()
    {
        var p = Cur; var sel = p.V?.Chosen.ToList() ?? new(); bool w = CanWrite(p.Loc), dir = IsDir(p.Loc); var l = new List<(string icon, string name, string keys, Action act)>();
        void A(bool on, string icon, string name, string keys, Action act) { if (on) l.Add((icon, name, keys, act)); }
        A(w, "lucide:folder-plus", "New folder", "Ctrl+Shift+N", () => NewFolder(p)); A(w && dir, "lucide:file-plus", "New file", "", () => NewFile(p)); A(sel.Count > 0, "lucide:eye", "Quick look", "Space", Look); A(sel.Count == 1 && w, "lucide:pencil", "Rename", "F2", () => Rename(p)); A(sel.Count > 1 && w, "lucide:pencil", "Rename several files", "F2", () => Rename(p));
        A(sel.Count > 0 && dir, "lucide:archive", "Compress", "", () => Compress(p, sel)); A(sel.Count > 0, "lucide:copy", "Copy", "Ctrl+C", () => Copy(p, false)); A(sel.Count > 0 && w && dir, "lucide:scissors", "Cut", "Ctrl+X", () => Copy(p, true)); A(w, "lucide:clipboard", "Paste", "Ctrl+V", () => Paste(p)); A(true, "lucide:link", "Copy path", "Ctrl+Shift+C", () => CopyPath(p));
        A(true, "lucide:type", "Go to a folder", "Ctrl+L", () => EditPath(p)); A(dir, "lucide:chart-pie", "What takes the space here", "", () => _ = Usage(p.Loc)); A(dir, "lucide:files", "Find files that are there twice", "", () => _ = Twice(p.Loc)); A(T.P.Count > 1, "lucide:git-compare", "Compare the two panes", "Shift+F2", () => _ = Compare(false)); A(T.P.Count > 1, "lucide:git-compare", "Compare the two panes, reading every file", "", () => _ = Compare(true));
        A(dir, "lucide:calculator", "Work out folder sizes", "", () => Sizes(p, sel.Any(f => f.Dir) ? sel : p.V!.Items)); A(true, "lucide:columns2", T.P.Count > 1 ? "Close the second pane" : "Two panes", "", Split); A(T.P.Count > 1, "lucide:arrow-left-right", "Go to the other pane", "F6", () => T.P[1 - T.At].V?.GrabFocus()); A(true, "lucide:panel-right", "Preview on or off", "Alt+P", TogglePreview); A(true, "lucide:eye-off", "Hidden files on or off", "Ctrl+H", Hidden);
        A(true, "lucide:plus", "New tab", "Ctrl+T", () => NewTab("home")); A(Closed.Count > 0, "lucide:history", "Reopen closed tab", "Ctrl+Shift+T", Reopen); A(dir, "lucide:star", "Add this folder to favourites", "", () => Fav(p.Loc, true)); A(true, "lucide:house", "Go to Home", "", () => To(p, "home")); A(true, "lucide:trash", "Go to the recycle bin", "", () => To(p, "bin")); A(true, "lucide:history", "Go to recent files", "", () => To(p, "recent"));
        A(Undone.Count > 0, "lucide:undo2", "Undo: " + (Undone.LastOrDefault()?.Label ?? ""), "Ctrl+Z", () => _ = Undo(true)); foreach (var x in Places.All()) A(true, x.Icon, "Go to " + x.Name, x.Group, () => To(p, x.Path)); foreach (var (id, label, icon) in Modes) A(true, icon, "Show as " + label.ToLowerInvariant(), "Ctrl+" + (Array.FindIndex(Modes, m => m.id == id) + 1), () => Mode(id));
        Overlay.Layer? ly = null; int at = 0; List<(string icon, string name, string keys, Action act)> now = l; var list = K.V(1); var e = new Field1("What do you want to do?", 15).Bare(); var v = K.V(0); var top = K.H(10); top.AddChild(Icons.Rect("lucide:command", 16, P.Muted)); top.AddChild(e); v.AddChild(K.Pad(16, 13, 16, 13, top)); v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new(0, 1) }); var sc = new Scroll(K.Pad(6, 6, 6, 6, list)); v.AddChild(sc);
        void Fill() { Clear(list); for (int i = 0; i < now.Count; i++) { var x = now[i]; var h = new Hit { Normal = i == at ? K.Box(P.CardSoft, 7) : K.Empty(), Hover = K.Box(P.CardSoft, 7), CustomMinimumSize = new(0, 34), FocusMode = FocusModeEnum.None, Click = () => { ly?.Close(); x.act(); } }; var r = K.H(10); r.AddChild(Icons.Rect(x.icon, 14, P.Muted)); r.AddChild(K.Text(x.name, 13, P.Text, 500).Ellipsis()); if (x.keys != "") r.AddChild(K.Text(x.keys, 11, P.Muted)); h.AddChild(K.Pad(10, 0, 10, 0, r)); list.AddChild(h); if (i == at) Callable.From(() => { if (IsInstanceValid(h) && IsInstanceValid(sc)) sc.EnsureControlVisible(h); }).CallDeferred(); } }
        e.TextChanged += t => { var q = t.Split(' ', StringSplitOptions.RemoveEmptyEntries); now = l.Where(x => q.All(w1 => x.name.Contains(w1, StringComparison.OrdinalIgnoreCase))).ToList(); at = 0; Fill(); }; e.TextSubmitted += _ => { if (at < now.Count) { var x = now[at]; ly?.Close(); x.act(); } };
        e.GuiInput += ev => { if (ev is InputEventKey { Pressed: true, Keycode: Key.Down or Key.Up } k) { at = Math.Clamp(at + (k.Keycode == Key.Down ? 1 : -1), 0, Math.Max(0, now.Count - 1)); Fill(); e.AcceptEvent(); } };
        Fill(); var z = Overlay.I.Size; var sz = new Vector2(Math.Min(560, z.X - 40), Math.Min(460, z.Y * 0.7f)); ly = Overlay.I.Show("commands", K.Panel(Overlay.SheetBox(14), v), new Rect2((z.X - sz.X) / 2, z.Y * 0.13f, sz.X, sz.Y), new Vector2(z.X / 2, z.Y * 0.13f), true, () => Cur.V?.GrabFocus()); e.GrabFocus();
    }

    // ── the right-click menu ──
    void FileMenu(Pane p, FItem? f, Vector2 at)
    {
        var v = p.V!; var sel = v.Chosen.ToList(); bool w = CanWrite(p.Loc), arc = p.Loc.StartsWith("arc:"), one = sel.Count == 1; var m = new List<(string, string, Action?, bool)>();
        void A(string icon, string label, Action? act, bool on = true, bool danger = false) { if (on) m.Add((icon, label, act, danger)); } void Line() { if (m.Count > 0 && m[^1].Item2 != "-") m.Add(("", "-", null, false)); }
        if (p.Loc == "bin") { if (sel.Count > 0) { A("lucide:undo2", "Put back", () => _ = Try(async () => { int n = await FileOps.Restore(sel); Say($"{Fmt.S(n, "item")} put back"); })); A("lucide:trash", "Delete for good", () => Overlay.I.Confirm("Delete for good?", $"{(one ? $"“{sel[0].Name}”" : Fmt.S(sel.Count, "item"))} can't be brought back after this.", "Delete", () => _ = Try(() => FileOps.Purge(sel))), danger: true); Line(); } A("lucide:trash", "Empty recycle bin", v.Items.Count > 0 ? EmptyBin : null, danger: true); }
        else if (f == null)
        {
            A("lucide:folder-plus", "New folder", () => NewFolder(p), w); A("lucide:file-plus", "New file…", () => NewFile(p), w && !arc); A("lucide:clipboard", "Paste", FileOps.GetClip().files.Count > 0 ? () => Paste(p) : null, w); Line(); A("lucide:check", "Select all", () => v.All()); A("lucide:refresh-cw", "Refresh", Refresh); Line();
            A("lucide:calculator", "Work out folder sizes", () => Sizes(p, v.Items), IsDir(p.Loc)); A("lucide:chart-pie", "What takes the space", () => _ = Usage(p.Loc), IsDir(p.Loc)); A("lucide:files", "Find files that are there twice", () => _ = Twice(p.Loc), IsDir(p.Loc)); A("lucide:star", "Add to favourites", () => Fav(p.Loc, true), IsDir(p.Loc)); A("lucide:info", "Properties", () => { var i = ItemAt(p.Loc); if (i != null) Props(i); }, IsDir(p.Loc));
        }
        else
        {
            bool isArc = !f.Dir && FileCore.IsArchive(f.Name), real = !arc; A(f.Dir ? "lucide:folder-open" : isArc ? "lucide:archive" : "lucide:external-link", isArc ? "Look inside" : "Open", () => Open(p, f), one); A("lucide:eye", sel.Count == 2 && sel.All(x => x.Kind == "text") ? "Compare the two texts" : "Quick look", Look); A("lucide:app-window", "Open with…", () => FileOps.OpenWith(f.Path), one && real && !f.Dir && !isArc);
            A("lucide:plus", "Open in new tab", () => NewTab(isArc ? ArcLoc(f.Path) : f.Path), one && (f.Dir || isArc)); A("lucide:folder-search", "Show in its folder", () => To(p, System.IO.Path.GetDirectoryName(f.Path)!, f.Path), one && real && f.From != ""); Line();
            A("lucide:scissors", "Cut", () => Copy(p, true), w && real); A("lucide:copy", "Copy", () => Copy(p, false), real); A("lucide:clipboard", "Paste into this folder", () => _ = PasteTo(p, f.Path), one && f.Dir && CanWrite(f.Path) && FileOps.GetClip().files.Count > 0); A("lucide:archive-restore", arc ? "Take out to…" : "Extract", () => { if (arc) TakeOut(p, sel); else _ = ExtractAll(f.Path); }, FileCore.Ready && (arc || one && isArc)); A("lucide:archive", "Compress…", () => Compress(p, sel), real && FileCore.Ready); Line();
            A("lucide:pencil", sel.Count > 1 ? "Rename several…" : "Rename", () => Rename(p), w); A("lucide:tag", "Tag…", () => TagMenu(sel, at), real); A("lucide:ellipsis", "More…", () => More(p, sel, at), real); Line(); A("lucide:trash", "Delete", () => Delete(p, false), w, true); A("lucide:info", "Properties", () => Props(f), one);
        }
        Overlay.I.Menu("files", v, m, 236, at: at);
    }
    void More(Pane p, List<FItem> sel, Vector2 at)
    {
        var f = sel[0]; bool one = sel.Count == 1; var m = new List<(string, string, Action?, bool)> { ("lucide:inbox", "Put on the shelf", () => { foreach (var x in sel) if (!Shelf.Contains(x.Path)) Shelf.Add(x.Path); SaveList("files.shelf", Shelf); _shelf = true; Bar(); RightUp(true); }, false), ("lucide:link", "Copy path", () => CopyPath(p), false) };
        if (T.P.Count > 1 && CanWrite(T.P[1 - T.At].Loc)) { var o = T.P[1 - T.At]; m.Add(("lucide:copy", "Copy to the other pane", () => _ = Transfer(sel.Select(x => x.Path).ToList(), o.Loc, false), false)); if (CanWrite(p.Loc)) m.Add(("lucide:arrow-left-right", "Move to the other pane", () => _ = Transfer(sel.Select(x => x.Path).ToList(), o.Loc, true), false)); }
        if (one && f.Dir) { m.Add(("lucide:star", "Add to favourites", () => Fav(f.Path, true), false)); m.Add(("lucide:columns2", "Open in the other pane", () => { if (T.P.Count == 1) Split(); To(T.P[1 - T.At], f.Path); }, false)); m.Add(("lucide:chart-pie", "What takes the space", () => _ = Usage(f.Path), false)); }
        if (sel.Any(x => x.Dir)) m.Add(("lucide:calculator", "Work out folder size", () => Sizes(p, sel), false)); if (CanWrite(p.Loc)) m.Add(("lucide:copy-plus", "Duplicate", () => _ = Transfer(sel.Select(x => x.Path).ToList(), p.Loc, false), false));
        if (one && f.Kind is "pdf" or "image" or "text") m.Add(("lucide:file-up", "Send to Documents…", () => _ = ToDocuments(f), false)); Overlay.I.Menu("more", p.V!, m, 236, at: at);
    }

    // ── making, naming, deleting ──
    void NewFolder(Pane p) { if (!CanWrite(p.Loc)) return; Form.Open("New folder", new[] { F.Text("n", "Name", "New folder").Req() }, "Create", async v => { var n = v.Txt("n").Trim(); var bad = FileOps.BadName(n); if (bad != "") return bad; try { if (p.Loc.StartsWith("arc:")) { var (a, i) = Arc(p.Loc); await Unlocked(a, pw => FileCore.MkdirIn(a, i, n, pw, new() { Title = "Changing archive" })); } else { var made = FileOps.NewFolder(p.Loc, n); p.Pick = made; Remember("new folder", () => Bin(new[] { made }), () => Unbin(new[] { made })); } } catch (Exception e) { return e.Message; } await Load(p, false); Bar(); return ""; }, 400, "lucide:folder-plus"); }
    void NewFile(Pane p) { if (!IsDir(p.Loc) || !CanWrite(p.Loc)) return; Form.Open("New file", new[] { F.Text("n", "Name", "New text file.txt").Req() }, "Create", async v => { try { var made = FileOps.NewFile(p.Loc, v.Txt("n").Trim()); p.Pick = made; Remember("new file", () => Bin(new[] { made }), () => Unbin(new[] { made })); } catch (Exception e) { return e.Message; } await Load(p, false); Bar(); return ""; }, 400, "lucide:file-plus"); }
    void Rename(Pane p)
    {
        var v = p.V; if (v == null || !CanWrite(p.Loc)) return; var sel = v.Chosen.ToList(); if (sel.Count == 0) return; if (sel.Count > 1) { if (IsDir(p.Loc)) Bulk(p, sel); return; } var f = sel[0]; if (Places.IsRoot(f.Path)) return; var r = v.RectOf(f.Path); if (r.Size.X < 1) return;
        var e = Form.Box(new Field1("", 13, f.Name)); e.CustomMinimumSize = Vector2.Zero; bool flat = p.Mode is "details" or "list"; e.Position = flat ? r.Position + new Vector2(24, 0) : new Vector2(r.Position.X, r.End.Y - 38); e.Size = new Vector2(flat ? Math.Clamp(r.Size.X - 30, 160, 420) : r.Size.X, 30); v.AddChild(e); bool done = false;
        void End() { if (done) return; done = true; if (IsInstanceValid(e)) e.QueueFree(); if (IsInstanceValid(v)) v.GrabFocus(); }
        async Task Go(string n)
        {
            if (done) return; n = n.Trim(); if (n == "" || n == f.Name) { End(); return; } var bad = FileOps.BadName(n); if (bad != "") { Say(bad, true); return; } End();
            await Try(async () => { if (f.Path.StartsWith("arc:")) { var (a, i) = Arc(f.Path); await Unlocked(a, pw => FileCore.RenameIn(a, i, n, pw, new() { Title = "Changing archive" })); return; } var to = await Task.Run(() => FileOps.Rename(f.Path, n)); Retag(f.Path, to); p.Pick = to; Remember("rename", () => Task.Run(() => FileOps.Rename(to, f.Name)), () => Task.Run(() => FileOps.Rename(f.Path, n))); });
        }
        e.TextSubmitted += t => _ = Go(t); e.FocusExited += () => _ = Go(e.Text); e.GuiInput += k => { if (k is InputEventKey { Pressed: true, Keycode: Key.Escape }) { e.AcceptEvent(); End(); } }; e.GrabFocus(); e.Select(0, f.Dir ? -1 : System.IO.Path.GetFileNameWithoutExtension(f.Name).Length); e.CaretColumn = e.GetSelectionToColumn();
    }
    void Delete(Pane p, bool forever)
    {
        var sel = p.V?.Chosen.ToList() ?? new(); if (sel.Count == 0) return; if (p.Loc == "bin") { Overlay.I.Confirm("Delete for good?", $"{Fmt.S(sel.Count, "item")} can't be brought back after this.", "Delete", () => _ = Try(() => FileOps.Purge(sel))); return; } if (!CanWrite(p.Loc) && !sel.All(f => CanWrite(System.IO.Path.GetDirectoryName(f.Path) ?? ""))) return;
        var what = sel.Count == 1 ? $"“{sel[0].Name}”" : Fmt.S(sel.Count, "item"); var paths = sel.Select(f => f.Path).ToList();
        if (p.Loc.StartsWith("arc:")) { var a = Arc(p.Loc).arc; Overlay.I.Confirm("Delete from the archive?", $"{what} is taken out of {System.IO.Path.GetFileName(a)} for good.", "Delete", () => _ = Try(() => Unlocked(a, pw => FileCore.Remove(a, paths.Select(x => Arc(x).inner), pw, new() { Title = "Changing archive" })))); return; }
        bool final = forever || paths.Any(x => !FileOps.HasBin(x)); async Task Go() { if (await Try(() => FileOps.Delete(paths, forever))) { if (!final) { Remember("delete", () => Unbin(paths), () => Bin(paths)); Bar(); Overlay.I.Toast($"{what} moved to the recycle bin", false, "Undo", () => _ = Undo(true)); } else Say($"{what} deleted"); } }
        if (final) Overlay.I.Confirm("Delete for good?", forever ? $"{what} will not go to the recycle bin and can't be brought back." : $"{what} is on a network folder or USB drive, which has no recycle bin. It can't be brought back here.", "Delete", () => _ = Go()); else _ = Go();
    }
    void EmptyBin() => Overlay.I.Confirm("Empty the recycle bin?", "Everything in it is deleted for good, on all drives of this PC.", "Empty", () => _ = Try(FileOps.EmptyBin));

    // ── copy, move, paste, drop ──
    void Copy(Pane p, bool cut)
    {
        var l = p.V?.Chosen.Select(f => f.Path).ToList() ?? new(); if (l.Count == 0 || p.Loc == "bin") return; if (l[0].StartsWith("arc:")) { TakeOut(p, p.V!.Chosen.ToList()); return; } if (cut && !CanWrite(p.Loc)) cut = false; FileOps.SetClip(l, cut);
        foreach (var x in T.P) if (x.V != null) { x.V.Cut = cut ? new(l, StringComparer.OrdinalIgnoreCase) : new(StringComparer.OrdinalIgnoreCase); x.V.QueueRedraw(); } Bar(); Say($"{Fmt.S(l.Count, "item")} {(cut ? "ready to move" : "copied")}");
    }
    void CopyPath(Pane p) { var l = p.V?.Chosen.Select(f => f.Path).ToList() ?? new(); if (l.Count == 0 && IsDir(p.Loc)) l.Add(p.Loc); if (l.Count == 0 || l[0].StartsWith("arc:")) return; DisplayServer.ClipboardSet(string.Join("\n", l)); Say("Path copied"); }
    void Paste(Pane p) => _ = PasteTo(p, p.Loc);
    async Task PasteTo(Pane p, string to) { var (l, cut) = FileOps.GetClip(); if (l.Count == 0 || !CanWrite(to)) return; if (to.StartsWith("arc:")) { await Put(p, l, to, true); return; } if (await Transfer(l, to, cut) && cut) { FileOps.ClearClip(); foreach (var x in T.P) x.V?.Cut.Clear(); Bar(); } }
    /// <summary>Files dropped on a folder, a tab, a place or an archive. As in Windows: same drive moves, another drive copies, Ctrl always copies.</summary>
    async Task Put(Pane p, List<string> files, string to, bool copy)
    {
        if (!CanWrite(to) || files.Count == 0) { if (files.Count > 0) Say("Files can't be put here.", true); return; }
        if (files[0].StartsWith("arc:")) { if (!IsDir(to)) return; var (a, _) = Arc(files[0]); await Try(() => Unlocked(a, pw => FileCore.Extract(a, to, files.Select(f => Arc(f).inner), true, pw, new() { Title = "Extracting" }))); return; }
        if (to.StartsWith("arc:")) { var (a, i) = Arc(to); if (await Try(() => Unlocked(a, pw => FileCore.Add(a, files, i, pw, new() { Title = "Adding to archive" })))) Say($"{Fmt.S(files.Count, "item")} added to {System.IO.Path.GetFileName(a)}"); return; }
        if (files.All(f => Same(System.IO.Path.GetDirectoryName(f) ?? "", to)) && !copy) return; await Transfer(files, to, !copy && files.All(f => string.Equals(System.IO.Path.GetPathRoot(f), System.IO.Path.GetPathRoot(to), StringComparison.OrdinalIgnoreCase) && CanWrite(System.IO.Path.GetDirectoryName(f) ?? "")));
    }
    async Task<bool> Transfer(List<string> src, string to, bool move)
    {
        src = src.Where(x => File.Exists(x) || Directory.Exists(x)).ToList(); if (src.Count == 0) { Say("These files are not there any more.", true); return false; } var clash = FileOps.Clash.Keep; var taken = FileOps.Clashes(src, to); if (taken.Count > 0) { var c = await AskClash(taken, move); if (c == null) return false; clash = c.Value; }
        List<(string from, string to)> made = new(); bool ok = await Try(async () => made = await FileOps.Transfer(src, to, move, clash, new() { Title = move ? "Moving" : "Copying" })); if (!ok || made.Count == 0) return ok; foreach (var m in made) if (move) Retag(m.from, m.to);
        if (clash != FileOps.Clash.Replace) { var made1 = made; Remember(move ? "move" : "copy", move ? () => FileOps.MoveBack(made1, new() { Title = "Moving back" }) : () => Bin(made1.Select(m => m.to)), move ? () => FileOps.Transfer(made1.Select(m => m.from).ToList(), to, true, FileOps.Clash.Keep, new() { Title = "Moving" }) : () => Unbin(made1.Select(m => m.to))); Bar(); }
        Say($"{Fmt.S(made.Count, "item")} {(move ? "moved" : "copied")} to {NameOf(to)}"); return true;
    }
    static Task<FileOps.Clash?> AskClash(List<string> taken, bool move)
    {
        var t = new TaskCompletionSource<FileOps.Clash?>(); Overlay.Layer? l = null; var v = K.V(8); v.AddChild(K.Text(taken.Count == 1 ? $"“{System.IO.Path.GetFileName(taken[0])}” is already there" : $"{taken.Count} names are already there", 17, P.Text, 700)); var s = K.Text(taken.Count == 1 ? "Which one do you want to keep?" : string.Join(", ", taken.Take(6).Select(System.IO.Path.GetFileName)) + (taken.Count > 6 ? $" and {taken.Count - 6} more" : ""), 13.5f, P.Text2); s.AutowrapMode = TextServer.AutowrapMode.WordSmart; s.CustomMinimumSize = new(400, 0); v.AddChild(s); v.AddChild(K.Spacer(0, 6));
        void B(string icon, string title, string sub, FileOps.Clash c) { var h = new Hit { Normal = K.Box(P.CardSoft, 10, P.Line), Hover = K.Box(P.CardSoft, 10, P.Accent), CustomMinimumSize = new(0, 54), Click = () => { t.TrySetResult(c); l?.Close(); } }; var r = K.H(12); r.AddChild(Icons.Rect(icon, 17, P.Muted)); var tx = K.V(1); tx.Grow(); tx.SizeFlagsVertical = SizeFlags.ShrinkCenter; tx.AddChild(K.Text(title, 14, P.Text, 600)); tx.AddChild(K.Text(sub, 12, P.Muted)); r.AddChild(tx); h.AddChild(K.Pad(14, 0, 14, 0, r)); v.AddChild(h); }
        B("lucide:copy-plus", "Keep both", "The new one gets a number behind its name", FileOps.Clash.Keep); B("lucide:replace", "Replace", "The one that is there now is overwritten", FileOps.Clash.Replace); B("lucide:skip-forward", "Skip", move ? "Leave these where they are" : "Don't copy these", FileOps.Clash.Skip);
        var row = K.H(0); row.Alignment = BoxContainer.AlignmentMode.End; row.AddChild(Parts.Btn("Cancel", null, () => l?.Close())); v.AddChild(K.Pad(0, 6, 0, 0, row)); var z = Overlay.I.Size; l = Overlay.I.Show("clash", K.Panel(Overlay.SheetBox(14, 20), v), new Rect2((z - new Vector2(440, 350)) / 2, new Vector2(440, 0)), z / 2, true, () => t.TrySetResult(null)); return t.Task;
    }

    // ── archives ──
    /// <summary>Runs something on an archive; asks for the password when it needs one, and remembers it until sign-out.</summary>
    async Task<T1> Unlocked<T1>(string arc, Func<string?, Task<T1>> act)
    {
        var pw = Keys_.GetValueOrDefault(arc);
        while (true) try { var r = await act(pw); if (pw != null) Keys_[arc] = pw; return r; }
            catch (FileCoreError e) when (e.Password != "") { Keys_.Remove(arc); var ask = new TaskCompletionSource<string?>(); Form.Open(e.Password == "wrong" ? "That password is not right" : "This archive has a password", new[] { F.Secret("p", "Password", System.IO.Path.GetFileName(arc)).Req() }, "Open", v => { ask.TrySetResult(v.Txt("p")); return Task.FromResult(""); }, 400, "lucide:lock"); void Watch() { if (ask.Task.IsCompleted) return; if (!Overlay.I.Any) { ask.TrySetResult(null); return; } GetTree().CreateTimer(0.25).Connect("timeout", Callable.From(Watch)); } Watch(); pw = await ask.Task ?? throw new OperationCanceledException(); }
    }
    async Task OpenInside(string arc, string inner) => await Try(async () => { var f = await Unlocked(arc, pw => FileCore.Peek(arc, inner, pw)); File.SetAttributes(f, FileAttributes.ReadOnly); var e = Programs.OpenFile(f); if (e != "") Say(e, true); else Say("Opened a copy. Extract the file first if you want to change it."); });
    async Task ExtractAll(string arc)
    {
        var to = System.IO.Path.GetDirectoryName(arc)!; if (!CanWrite(to)) { var doc = Places.All().FirstOrDefault(x => x.Name == "Downloads" && !x.ReadOnly) ?? Places.All().FirstOrDefault(x => !x.ReadOnly); if (doc == null) return; to = doc.Path; }
        await Try(async () => { var r = await Unlocked(arc, pw => FileCore.Extract(arc, to, null, false, pw, new() { Title = "Extracting" })); var at = r.Txt("to"); if (at != "" && !Same(at, to)) Remember("extract", () => Bin(new[] { at }), () => Unbin(new[] { at })); Overlay.I.Toast($"{Fmt.S(r.Num("files"), "file")} extracted", false, "Show", () => To(Cur, Directory.Exists(at) ? at : to)); });
    }
    void TakeOut(Pane p, List<FItem> sel)
    {
        var a = Arc(p.Loc).arc; var o = Places.All().Where(x => !x.ReadOnly).Select(x => (x.Path, x.Name)).ToList(); var beside = System.IO.Path.GetDirectoryName(a)!; if (CanWrite(beside)) o.Insert(0, (beside, "Next to the archive")); if (T.P.Count > 1 && IsDir(T.P[1 - T.At].Loc) && CanWrite(T.P[1 - T.At].Loc)) o.Insert(0, (T.P[1 - T.At].Loc, "The other pane: " + NameOf(T.P[1 - T.At].Loc)));
        Form.Open("Take out of the archive", new[] { F.Info(sel.Count == 1 ? sel[0].Name : Fmt.S(sel.Count, "item")), F.Select("to", "Put it in", o) }, "Extract", v => { var to = v.Txt("to"); _ = Try(async () => { await Unlocked(a, pw => FileCore.Extract(a, to, sel.Select(f => Arc(f.Path).inner), true, pw, new() { Title = "Extracting" })); Say($"{Fmt.S(sel.Count, "item")} taken out to {NameOf(to)}"); }); return Task.FromResult(""); }, 420, "lucide:archive-restore");
    }
    void Compress(Pane p, List<FItem> sel)
    {
        var dir = IsDir(p.Loc) && CanWrite(p.Loc) ? p.Loc : System.IO.Path.GetDirectoryName(sel[0].Path)!; if (!CanWrite(dir)) { Say("You can only read here. Copy the files to your own folder first.", true); return; } var name = sel.Count == 1 ? sel[0].Dir ? sel[0].Name : System.IO.Path.GetFileNameWithoutExtension(sel[0].Name) : NameOf(dir);
        Form.Open("Compress " + (sel.Count == 1 ? sel[0].Name : Fmt.S(sel.Count, "item")), new[] { F.Text("name", "Name", name).Req(), F.Row(F.Select("format", "Type", new[] { ("zip", "ZIP (opens everywhere)"), ("7z", "7z (smallest)"), ("tar.zst", "tar.zst (fastest)"), ("tar.gz", "tar.gz") }), F.Select("level", "Size", new[] { ("5", "Normal"), ("1", "Fast"), ("9", "Smallest") })), F.Secret("pw", "Password", "None").When(v => v.Txt("format") is "zip" or "7z"), F.Select("vol", "Split into parts", new[] { ("0", "Don't split"), ("10", "10 MB (e-mail)"), ("25", "25 MB"), ("100", "100 MB"), ("1024", "1 GB"), ("4095", "4 GB (USB stick)") }).When(v => v.Txt("format") is "zip" or "7z") }, "Compress", v =>
        {
            var n = v.Txt("name").Trim(); var fm = v.Txt("format"); if (n.EndsWith("." + fm, StringComparison.OrdinalIgnoreCase)) n = n[..^(fm.Length + 1)]; var bad = FileOps.BadName(n); if (bad != "") return Task.FromResult(bad); var to = FileOps.Free(System.IO.Path.Combine(dir, n + "." + fm)); long vol = fm is "zip" or "7z" ? long.Parse(v.Txt("vol", "0")) << 20 : 0; var pw = fm is "zip" or "7z" ? v.Txt("pw") : "";
            _ = Try(async () => { await FileCore.Create(sel.Select(f => f.Path).ToList(), to, fm, int.Parse(v.Txt("level", "5")), pw == "" ? null : pw, vol, new() { Title = "Compressing" }); if (vol == 0) { Remember("compress", () => Bin(new[] { to }), () => Unbin(new[] { to })); p.Pick = to; } Say($"{System.IO.Path.GetFileName(to)} made"); }); return Task.FromResult("");
        }, 460, "lucide:archive");
    }

    // ── tags and favourites (kept on this PC, by path) ──
    static Dictionary<string, string>? _tags; static Dictionary<string, string> TagsNow() => _tags ??= new((Read("files.tags") as JsonObject)?.Where(x => TagColours.Any(t => t.id == x.Value?.ToString())).Select(x => new KeyValuePair<string, string>(x.Key, x.Value!.ToString())) ?? Array.Empty<KeyValuePair<string, string>>(), StringComparer.OrdinalIgnoreCase);
    static void SaveTags() => Local.Set("files.tags", new JsonObject(TagsNow().Select(t => new KeyValuePair<string, JsonNode?>(t.Key, t.Value))).ToJsonString());
    static void Retag(string from, string to) { var t = TagsNow(); var l = t.Where(x => Same(x.Key, from) || x.Key.StartsWith(from.TrimEnd('\\', '/') + System.IO.Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)).ToList(); foreach (var x in l) { t.Remove(x.Key); t[to + x.Key[from.TrimEnd('\\', '/').Length..]] = x.Value; } if (l.Count > 0) SaveTags(); }
    void TagMenu(List<FItem> sel, Vector2 at) => Overlay.I.Menu("tags", Cur.V!, TagColours.Select(t => (TagsNow().GetValueOrDefault(sel[0].Path) == t.id ? "lucide:check" : "lucide:tag", t.label, (Action?)(() => Tag(sel, t.id)), false)).Append(("lucide:x", "No tag", () => Tag(sel, ""), false)), 170, at: at);
    void Tag(List<FItem> sel, string id) { foreach (var f in sel) if (id == "") TagsNow().Remove(f.Path); else TagsNow()[f.Path] = id; SaveTags(); Side(); RightUp(true); foreach (var p in T.P) { p.V?.QueueRedraw(); if (p.Loc.StartsWith("tag:")) _ = Load(p, false); } }
    void Fav(string path, bool on) { var l = ListOf("files.favs"); l.RemoveAll(x => Same(x, path)); if (on) l.Add(path); SaveList("files.favs", l); Side(); if (on) Say($"{NameOf(path)} added to favourites"); }

    // ── sizes, comparing, documents ──
    void Sizes(Pane p, IEnumerable<FItem> of) => _ = Try(async () => { var j = new FileJob { Title = "Measuring" }; var v = p.V; foreach (var f in of.Where(f => f.Dir).ToList()) { j.File = f.Name; var (s, _, _) = await FileOps.Run(j, () => FileOps.Measure(f.Path, j.Stop.Token).Result); if (v == null || !IsInstanceValid(v)) return; v.Sizes[f.Path] = s; v.QueueRedraw(); } if (v != null && v.Sort == "size") v.Resort(); });
    async Task Compare(bool contents)
    {
        if (T.P.Count < 2 || !IsDir(T.P[0].Loc) || !IsDir(T.P[1].Loc)) { Say("Open a folder in each of the two panes first."); return; } string a = T.P[0].Loc, b = T.P[1].Loc; if (Same(a, b)) { Say("Both panes show the same folder."); return; } JsonNode? r = null; if (!await Try(async () => r = await FileCore.Compare(a, b, contents, new() { Title = "Comparing" }))) return;
        if (r.IsOn("same")) { Say("Both folders have the same content."); return; } var rows = r.Rows("items"); static string Say1(JsonNode x) => (x.Txt("left"), x.Txt("right")) switch { ("only", _) => "Only on the left", (_, "only") => "Only on the right", ("newer", _) => "Newer on the left", (_, "newer") => "Newer on the right", ("kind", _) => "A folder and a file", ("content", _) => "Same size, other content", ("inside", _) => "Differs inside", _ => "Another size" };
        List<string> Pick(string side) => rows.Where(x => x.Txt(side) is "only" or "newer").Select(x => x.Txt("path").Replace('/', System.IO.Path.DirectorySeparatorChar)).ToList();
        async Task Bring(string from, string to, List<string> what) { await Try(async () => { foreach (var g in what.GroupBy(x => System.IO.Path.GetDirectoryName(x) ?? "")) { var into = System.IO.Path.Combine(to, g.Key); Directory.CreateDirectory(into); await FileOps.Transfer(g.Select(x => System.IO.Path.Combine(from, x)).ToList(), into, false, FileOps.Clash.Replace, new() { Title = "Copying" }); } Say($"{Fmt.S(what.Count, "item")} copied"); }); }
        Sheet("Compared: " + Fmt.S(r.Num("count"), "difference"), $"{NameOf(a)}  ↔  {NameOf(b)}", 760, 540, (u, close) =>
        {
            var l = Pick("left"); var rt = Pick("right"); u.Bar(U.Small($"Copy {l.Count} to the right", () => { close(); _ = Bring(a, b, l); }, "lucide:arrow-right", l.Count > 0 && CanWrite(b) ? "primary" : ""), U.Small($"Copy {rt.Count} to the left", () => { close(); _ = Bring(b, a, rt); }, "lucide:arrow-left", rt.Count > 0 && CanWrite(a) ? "primary" : ""));
            u.Table("cmp", rows, new[] { new Col("File or folder", x => x.Txt("path"), Flex: 3, Weight: 600), new Col("Difference", x => Say1(x), W: 200) }, null, "No differences."); if (r.Num("unreadable") > 0) u.Note($"{Fmt.S(r.Num("unreadable"), "folder")} could not be read.", "warn");
        });
    }
    async Task ToDocuments(FItem f)
    {
        if (f.Size > 30 << 20) { Say("Documents takes files up to 30 MB.", true); return; } var m = await Api.Get("/api/documents/meta"); var to = m.Rows("upload_to").Select(x => (x.Txt("key"), x.Txt("name"))).ToList(); if (to.Count == 0) { Say("You can't add documents.", true); return; } var mine = m.List("manages").Select(x => x?.ToString()).ToHashSet();
        Form.Open("Send to Documents", new[] { F.Text("title", "Title", System.IO.Path.GetFileNameWithoutExtension(f.Name)).Req(), F.Select("division", "Division", to), F.Depends("audience", "Who can see it", v => m.Rows("audiences").Select(x => (x.Txt("key"), x.Txt("name"))).Where(x => x.Item1 == "managers" ? v.Txt("division") != "everyone" : mine.Contains(v.Txt("division"))).ToList()), F.Select("type", "Type", m.Rows("types").Select(x => (x.Txt("id"), x.Txt("name"))).Prepend(("", "Not sure"))) }, "Send", async v =>
        {
            await using var s = File.OpenRead(f.Path); var q = $"/api/documents/upload?name={Uri.EscapeDataString(f.Name)}&division={v.Txt("division")}&audience={v.Txt("audience", "managers")}&title={Uri.EscapeDataString(v.Txt("title"))}" + (v.Txt("type") != "" ? "&type=" + v.Txt("type") : ""); var body = new System.Net.Http.StreamContent(s); body.Headers.ContentType = new("application/octet-stream"); var (d, e, _) = await Api.Call("POST", q, null, body); if (e != "") return e; Say(d.Txt("message", "Sent to Documents")); return "";
        }, 460, "lucide:file-up");
    }
}
