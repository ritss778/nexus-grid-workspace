// A self-test of the file manager for the preview build: --page=/explorer --at=test. It works on real files in a folder of its own.
#if !WINDOWS
using System.IO;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;

namespace Nexus.Shell.Pages;

public partial class ExplorerPage
{
    async Task SelfTest()
    {
        int ok = 0, bad = 0; void Is(string what, bool good) { if (good) ok++; else { bad++; Log.I("TEST FAILED: " + what); } } string J(params string[] p) => System.IO.Path.Combine(p); async Task Wait(double s = 0.3) => await ToSignal(GetTree().CreateTimer(s), "timeout");
        try
        {
            await Wait(2); var root = J(Places.All()[0].Path, "self-test"); if (Directory.Exists(root)) Directory.Delete(root, true); await FileOps.EmptyBin(); Undone.Clear(); Redone.Clear(); string a = J(root, "a"), b = J(root, "b"); Directory.CreateDirectory(J(a, "sub")); Directory.CreateDirectory(b); File.WriteAllText(J(a, "one.txt"), "1"); File.WriteAllText(J(a, "two.txt"), "2"); File.WriteAllText(J(a, "sub", "three.txt"), "3"); File.WriteAllText(J(b, "one.txt"), "other");
            To(Cur, a); await Wait(); Is("list", Cur.V!.Items.Count == 3 && Cur.V.Items[0].Dir);
            var t = Transfer(new() { J(a, "two.txt"), J(a, "sub") }, b, false); await t; Is("copy", File.Exists(J(b, "two.txt")) && File.Exists(J(b, "sub", "three.txt")) && File.Exists(J(a, "two.txt"))); await Undo(true); Is("undo copy", !File.Exists(J(b, "two.txt")) && !Directory.Exists(J(b, "sub"))); await Undo(false); Is("redo copy", File.Exists(J(b, "two.txt")) && File.Exists(J(b, "sub", "three.txt")));
            t = Transfer(new() { J(a, "one.txt") }, b, false); await Wait(0.6); Is("asks when a name is taken", Overlay.I.IsOpen("clash")); Overlay.I.CloseAll(); Is("cancel keeps both files", !await t && File.ReadAllText(J(b, "one.txt")) == "other");
            await Transfer(new() { J(a, "two.txt") }, J(b, "sub"), true); Is("move", !File.Exists(J(a, "two.txt")) && File.Exists(J(b, "sub", "two.txt"))); await Undo(true); Is("undo move", File.Exists(J(a, "two.txt")) && !File.Exists(J(b, "sub", "two.txt")));
            Is("a folder can't go into itself", !await Transfer(new() { J(a, "sub") }, J(a, "sub"), false) || !Directory.Exists(J(a, "sub", "sub", "sub")));
            Refresh(); await Wait(); Cur.V!.Pick(J(a, "one.txt")); Delete(Cur, false); await Wait(0.8); Is("delete goes to the bin", !File.Exists(J(a, "one.txt")) && (await FileOps.Bin()).Any(f => f.From == J(a, "one.txt"))); await Undo(true); Is("undo delete", File.Exists(J(a, "one.txt")) && File.ReadAllText(J(a, "one.txt")) == "1");
            FileOps.SetClip(new[] { J(a, "one.txt") }, false); await PasteTo(Cur, a); Is("paste in the same folder makes a second one", File.Exists(J(a, "one (2).txt"))); FileOps.ClearClip();
            var z = J(root, "t.zip"); await FileCore.Create(new[] { a }, z, "zip", 5, "pä$$", null, new()); Is("zip", File.Exists(z)); string need = ""; try { await FileCore.Extract(z, J(root), null, false, null, new()); } catch (FileCoreError e) { need = e.Password; } Is("zip wants its password", need == "required"); Keys_[z] = "pä$$"; To(Cur, ArcLoc(z)); await Wait(0.6); Is("archive opens like a folder", Cur.V!.Items.Count == 1 && Cur.V.Items[0].Name == "a" && Cur.V.Items[0].Dir); To(Cur, ArcLoc(z, "a")); await Wait(0.6); Is("folder inside an archive", Cur.V!.Items.Count == 4);
            await Put(Cur, new() { J(b, "two.txt") }, ArcLoc(z, "a/new"), true); To(Cur, ArcLoc(z, "a/new")); await Wait(0.8); Is("add to an archive (" + string.Join(",", (await FileCore.ArcList(z, "pä$$")).Rows("entries").Select(x => x.Txt("path"))) + ")", Cur.V!.Items.Any(f => f.Name == "two.txt")); await Put(Cur, new() { ArcLoc(z, "a/sub") }, b, true); Is("drag out of an archive", Directory.EnumerateFiles(b, "three*.txt", SearchOption.AllDirectories).Count() >= 2 || Directory.Exists(J(b, "sub (2)")));
            GoUp(Cur); GoUp(Cur); GoUp(Cur); await Wait(); Is("up leaves the archive", Cur.Loc == root); Step(Cur, true); await Wait(); Is("back", Cur.Loc.StartsWith("arc:")); Step(Cur, false); await Wait(); Is("forward", Cur.Loc == root);
            NewTab(a); await Wait(); Is("new tab", Tabs.Count >= 2 && Cur.Loc == a); CloseTab(_at); Is("close tab", Cur.Loc == root); Reopen(); Is("reopen tab", Cur.Loc == a); CloseTab(_at); TagsNow()[J(a, "one.txt")] = "red"; Retag(a, J(root, "c")); Is("tags follow a renamed folder", TagsNow().GetValueOrDefault(J(root, "c", "one.txt")) == "red"); TagsNow().Clear(); SaveTags();
            var r = FileCore.Names(new[] { ItemAt(J(a, "one.txt"))!, ItemAt(J(a, "two.txt"))! }, new() { ["kind"] = "pattern", ["pattern"] = "x {n:3}", ["start"] = 7 }, false, Array.Empty<string>()); Is("bulk names", r.IsOn("ok") && r.Rows("names")[1].Txt("name") == "x 008.txt");
            var c = await FileCore.Compare(a, b, true, new()); Is("compare", !c.IsOn("same") && c.Num("count") > 0); await Find(Cur, "three"); Is("search", Cur.V!.Items.Count >= 2); string outside = ""; try { FileOps.NewFile("/etc", "x"); } catch (UnauthorizedAccessException) { outside = "no"; } Is("outside is refused", outside == "no"); try { outside = ""; await FileCore.ArcList("/etc/passwd"); } catch (UnauthorizedAccessException) { outside = "no"; } Is("engine refuses outside too", outside == "no");
            File.CreateSymbolicLink(J(a, "link"), "/etc"); Is("a link out is refused", !Places.Allowed(J(a, "link", "passwd"))); File.Delete(J(a, "link")); Directory.Delete(root, true); await FileOps.EmptyBin();
        }
        catch (Exception e) { bad++; Log.I("TEST FAILED: " + e.Message + " " + e.StackTrace?.Split('\n').FirstOrDefault(x => x.Contains("ExplorerPage"))); }
        Log.I($"TEST DONE: {ok} passed, {bad} failed");
    }
}
#endif
