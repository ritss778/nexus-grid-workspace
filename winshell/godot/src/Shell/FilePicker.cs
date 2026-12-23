// Chooses a file for an upload. It shows the person's own folders and the network drives they already have; the system drive
// itself is not listed, and nothing above those folders can be reached.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public static class FilePicker
{
    static Palette P => Tokens.P;
    public static void Open(string title, string[] ext, string start, Action<string> pick)
    {
        var places = Places.All(); Overlay.Layer? layer = null; string cur = "", chosen = "";
        var list = K.V(2); var side = K.V(2); var crumb = K.Text("", 13, P.Muted).Ellipsis(); var choose = Parts.Btn("Choose", null, () => { if (chosen == "" || !Places.Allowed(chosen)) return; layer?.Close(); pick(chosen); }, true);
        choose.Modulate = new Color(1, 1, 1, 0.45f);
        void Go(string dir)
        {
            if (!Places.Allowed(dir)) return;
            cur = dir; chosen = ""; choose.Modulate = new Color(1, 1, 1, 0.45f);
            var root = Places.Of(dir)!;
            crumb.Text = root.Name + dir[root.Path.Length..].Replace(Path.DirectorySeparatorChar.ToString(), "  /  ");
            foreach (var c in side.GetChildren()) c.QueueFree(); foreach (var c in list.GetChildren()) c.QueueFree();
            foreach (var gr in places.GroupBy(p => p.Group)) { side.AddChild(K.Pad(10, 8, 4, 4, K.Text(gr.Key, 11, P.Muted, 700))); foreach (var p in gr) side.AddChild(Row(p.Icon, p.Name, "", p == root, () => Go(p.Path))); }
            try
            {
                var di = new DirectoryInfo(dir);
                if (dir.TrimEnd('\\', '/') != root.Path.TrimEnd('\\', '/') && di.Parent != null) list.AddChild(Row("lucide:arrow-up", "Up one folder", "", false, () => Go(di.Parent.FullName)));
                var opt = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System };
                foreach (var d in di.EnumerateDirectories("*", opt).OrderBy(d => d.Name, StringComparer.CurrentCultureIgnoreCase).Take(500)) list.AddChild(Row("lucide:folder", d.Name, "", false, () => Go(d.FullName)));
                int n = 0;
                foreach (var f in di.EnumerateFiles("*", opt).Where(f => ext.Length == 0 || ext.Contains(f.Extension.TrimStart('.').ToLowerInvariant())).OrderByDescending(f => f.LastWriteTimeUtc).Take(500))
                {
                    n++; bool vid = Nexus.Shell.Ui.WallView.IsVideo(f.Name) || f.Extension.ToLowerInvariant() is ".avi" or ".wmv"; Hit? h = null;
                    h = Row(vid ? "lucide:file-video" : f.Extension.ToLowerInvariant() is ".png" or ".jpg" or ".jpeg" or ".webp" or ".gif" or ".bmp" or ".svg" ? "lucide:file-image" : "lucide:file", f.Name, Size(f.Length), false, () =>
                    {
                        chosen = f.FullName; choose.Modulate = Colors.White;
                        foreach (var x in list.GetChildren().OfType<Hit>()) { x.Normal = K.Box(Colors.Transparent, 8); x.Restyle(); }
                        h!.Normal = K.Box(P.Card.Lerp(P.Accent, 0.16f), 8, P.Accent); h.Restyle();
                    }, () => { chosen = f.FullName; choose.Click?.Invoke(); });
                    list.AddChild(h);
                }
                if (n == 0) list.AddChild(K.Pad(10, 10, 10, 10, K.Text("No matching files here.", 13, P.Muted)));
            }
            catch (Exception) { list.AddChild(K.Pad(10, 10, 10, 10, K.Text("This folder can't be opened.", 13, P.Muted))); }
        }
        var v = K.V(0); var hd = K.H(10); var tt = K.V(2); tt.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill; tt.AddChild(K.Text(title, 17, P.Text, 700)); tt.AddChild(crumb); hd.AddChild(tt); hd.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => layer?.Close()).Fixed(34, 34).Center());
        v.AddChild(K.Pad(16, 14, 14, 12, hd)); v.AddChild(Line());
        var mid = K.H(0); mid.SizeFlagsVertical = Control.SizeFlags.ExpandFill; var sb = K.Panel(K.Box(P.Bg2, 0), new Scroll(K.Pad(8, 4, 8, 8, side))); sb.CustomMinimumSize = new Vector2(212, 0); mid.AddChild(sb); mid.AddChild(new Scroll(K.Pad(8, 8, 8, 8, list))); v.AddChild(mid); v.AddChild(Line());
        var ft = K.H(8); ft.Alignment = BoxContainer.AlignmentMode.End; ft.AddChild(Parts.Btn("Cancel", null, () => layer?.Close())); ft.AddChild(choose); v.AddChild(K.Pad(14, 12, 14, 12, ft));
        var size = new Vector2(Mathf.Min(720, Overlay.I.Size.X - 40), Mathf.Min(520, Overlay.I.Size.Y - 60));
        layer = Overlay.I.Show("picker", K.Panel(Overlay.SheetBox(14), v), new Rect2((Overlay.I.Size - size) / 2, size), Overlay.I.Size / 2, true);
        var s0 = places.FirstOrDefault(p => p.Name == start) ?? places.FirstOrDefault();
        if (s0 != null) Go(s0.Path); else list.AddChild(K.Text("No folders available on this PC.", 13, P.Muted));
    }
    static ColorRect Line() => new() { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore };
    public static string Size(long b) => b < 1024 ? $"{b} B" : b < 1 << 20 ? $"{b / 1024.0:0} KB" : b < 1 << 30 ? $"{b / 1048576.0:0.0} MB" : $"{b / 1073741824.0:0.00} GB";
    static Hit Row(string icon, string name, string right, bool on, Action act, Action? dbl = null)
    {
        var h = new Hit { Normal = on ? K.Box(P.Card, 8, P.Line) : K.Box(Colors.Transparent, 8), Hover = K.Box(P.CardSoft, 8), Click = act };
        var r = K.H(10); r.AddChild(Icons.Rect(icon, 16, on ? P.Accent : P.Muted)); r.AddChild(K.Text(name, 13, P.Text, on ? 600 : 400).Ellipsis()); if (right != "") r.AddChild(K.Text(right, 12, P.Muted));
        h.AddChild(K.Pad(10, 0, 10, 0, r)); h.CustomMinimumSize = new Vector2(0, 34);
        if (dbl != null) h.GuiInput += e => { if (e is InputEventMouseButton { DoubleClick: true }) dbl(); };
        return h;
    }
}
