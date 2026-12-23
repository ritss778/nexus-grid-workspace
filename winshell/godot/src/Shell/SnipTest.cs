#if !WINDOWS
// Checks of the snipping tool that need no screen (preview build only): joining a scrolled page, and marks in the finished picture.
using System;
using System.Collections.Generic;
using Nexus.Shell.Native;
using Godot;

namespace Nexus.Shell.Shell;

static class SnipTest
{
    static int _bad; static void Ok(bool v, string what) { if (!v) _bad++; GD.Print($"[snip] {(v ? "ok  " : "FAIL")} {what}"); }
    public static async void Run()
    {
        var rnd = new Random(7); int w = 500, page = 2600, view = 600, head = 60, foot = 40; var all = Image.CreateEmpty(w, page, false, Image.Format.Rgba8); all.Fill(Colors.White); for (int y = 8; y < page; y += 22) { if (y % 330 < 40) continue; int x = 30; while (x < 420) { int n = rnd.Next(12, 60); all.FillRect(new Rect2I(x, y, n, 9), new Color(0.1f, 0.1f, (float)rnd.NextDouble() * 0.6f)); x += n + 8; } }
        Image View(int at) { var i = Image.CreateEmpty(w, view, false, Image.Format.Rgba8); i.Fill(Tokens.Hex("#224466")); i.FillRect(new(20, 20, 200, 12), Colors.White); i.FillRect(new(60, view - 25, 90, 8), Colors.Yellow); i.BlitRect(all, new Rect2I(0, at, w, view - head - foot), new Vector2I(0, head)); i.FillRect(new Rect2I(w - 14, head + at * 400 / page, 10, 80), Colors.Gray); return i; }
        var l = new List<Image>(); int max = page - (view - head - foot); for (int at = 0; ; at = Math.Min(max, at + 233)) { l.Add(View(at)); if (at == max) break; } l.Add(View(max)); var (m, t, b) = Snap.Moved(l[0], l[1]); Ok(m == 233, $"moved {m}"); Ok(t == head && b == foot, $"still rows {t}/{b}"); Ok(Snap.Moved(l[^2], l[^1]).move == 0, "the end is seen");
        var j = Snap.Join(l); Ok(j.GetHeight() == page + head + foot, $"joined height {j.GetHeight()} of {page + head + foot}"); int wrong = 0; if (j.GetHeight() >= page + head) for (int y = 0; y < page; y += 7) for (int x = 0; x < 440; x += 11) if (!j.GetPixel(x, y + head).IsEqualApprox(all.GetPixel(x, y))) wrong++; Ok(wrong == 0, $"wrong points {wrong}"); Ok(Snap.Join(new() { View(0), View(0) }).GetHeight() == view, "a still page stays as it is");
        var st = View(0); var su = View(233); foreach (var q in new[] { st, su }) q.FillRect(new(20, 200, 34, 34), Colors.Orange); Ok(Snap.Moved(st, su).move == 233, "a floating button does not disturb"); var a = View(0); var c = Image.CreateEmpty(w, view, false, Image.Format.Rgba8); c.Fill(Colors.Red); Ok(Snap.Moved(a, c).move == 0, "different pages are not joined");
        var mk = new Markup(all.GetRegion(new(0, 0, 400, 300))); ShellView.I!.AddChild(mk); mk.Marks.Add(new Mark { Kind = "hide", Pts = { new(100, 100), new(200, 150) } }); var f = await mk.Finished(); Ok(f.GetSize() == new Vector2I(400, 300), "size kept"); Ok(f.GetPixel(150, 120).IsEqualApprox(Tokens.Hex("#111418")), "covered"); Ok(f.GetPixel(390, 290).IsEqualApprox(all.GetPixel(390, 290)), "rest unchanged"); mk.AddText(new(10, 10), "Hi"); mk.Undo(); Ok(mk.Marks.Count == 1, "undo"); mk.Redo(); Ok(mk.Marks.Count == 2, "redo"); mk.QueueFree(); GD.Print(_bad == 0 ? "[snip] ALL OK" : $"[snip] {_bad} FAILED");
    }
}
#endif
