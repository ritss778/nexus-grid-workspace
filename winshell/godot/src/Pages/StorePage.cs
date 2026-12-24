// KILO Store for Windows: the company's own programs from the repository folder. KILO-Shell Agent downloads, checks and installs them,
// so nobody needs an administrator password. Backend: appstore.py /api/store; the PC's side: NexusAgent/Store.cs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Common;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/store")]
public partial class StorePage : Live
{
    protected override string Title => "KILO Store"; protected override string HeadIcon => "lucide:package"; protected override double Every => _now != 0 ? 1 : 30;
    JsonObject _pc = new(); int _now; string _q = "", _tab = "all"; int _rounds;

    protected override async Task Load()
    {
        if (_rounds++ % (_now != 0 ? 20 : 1) == 0 || D["d"] == null) await Get("d", "/api/store?platform=windows");       // while something installs only this PC is asked, every second
        int was = _now; _pc = await Pc(); _now = _pc.Int("busy");
        if (was != 0 && _now == 0) Ended(was);
    }
    static async Task<JsonObject> Pc()
    {
        if (!Env.Windows) return (JsonObject)JsonNode.Parse(Env.Args.ContainsKey("store-demo") ? """{"ok":true,"busy":6,"step":"Downloading","percent":42,"errors":{},"items":[{"id":3,"name":"Inno Setup","version":"6.4.1","open":"x","here":true,"removable":true},{"id":4,"name":"Notepad++","version":"8.7","open":"x","here":true,"removable":true},{"id":90,"name":"Old tool","version":"1.0","open":"x","here":true,"removable":true}]}""" : """{"ok":true,"items":[]}""")!;
        return await Agent.Call(new JsonObject { ["op"] = "store_state" }) ?? new JsonObject { ["ok"] = false };
    }
    void Ended(int id)
    {
        var err = _pc.Obj("errors").Str(id.ToString()); var name = D["d"].Rows("items").FirstOrDefault(a => a.Int("id") == id).Txt("name", "The app"); bool here = Mine(id) != null;
        Overlay.I?.Toast(err != "" ? $"{name}: {err}" : here ? $"{name} is installed. It is on your dock." : $"{name} is removed.", err != "");
        _ = Agent.Refresh();
    }
    JsonNode? Mine(int id) => _pc.Rows("items").FirstOrDefault(x => x.Int("id") == id && x.IsOn("here"));

    protected override void View(U u)
    {
        var d = D["d"]; var all = d.Rows("items").ToList(); bool ok = _pc.IsOn("ok");
        var hero = K.H(18); hero.AddChild(AppTile.Pic("/app/icons/brand/kilo-store.webp", 92)); var words = K.V(4); words.SizeFlagsHorizontal = SizeFlags.ExpandFill; words.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        words.AddChild(K.Text("KILO Store", 28, P.Text, 750)); words.AddChild(U.Wrap("Our company programs, checked and kept by IT. Press Install: no administrator password is needed.", 14, P.Muted)); hero.AddChild(words);
        hero.AddChild(u.Search("q", "Find an app…", _q, s => { _q = s; Redraw(); }, 240).Center()); u.Add(hero); u.Gap(6);
        if (!ok) u.Note("KILO-Shell Agent is not answering, so nothing can be installed right now. Try again in a moment.", "warn");
        if (d.IsOn("owner")) u.Note($"New programs: copy the .msi or .exe file to {d.Txt("folder")}. Names, silent switches and who sees an app are set on the KILO Store page in the browser.", "info",
            U.Small("Open in browser", () => Launch.External(Env.App("home") + "/store"), "lucide:external-link"));
        u.Row(U.Seg(_tab, t => { _tab = t; Redraw(); }, ("all", "All"), ("mine", "On this PC")));
        var rows = all.Where(a => (_q == "" || $"{a.Txt("name")} {a.Txt("publisher")} {a.Txt("about")}".Contains(_q, StringComparison.OrdinalIgnoreCase)) && (_tab == "all" || Mine(a.Int("id")) != null)).ToList();
        // installed, but IT no longer offers it: it stays usable and can still be removed
        var gone = _pc.Rows("items").Where(x => x.IsOn("here") && all.All(a => a.Int("id") != x.Int("id")) && (_q == "" || x.Txt("name").Contains(_q, StringComparison.OrdinalIgnoreCase))).ToList();
        if (rows.Count + gone.Count == 0) { u.Panel("", "", p => p.Empty(_q != "" ? "Nothing matches." : _tab == "mine" ? "Nothing from the store is on this PC yet." : "No programs here yet.", _q != "" ? "Try a shorter word." : _tab == "mine" ? "" : "Need one? Ask IT with a ticket.", "lucide:package")); return; }
        u.Grid(330, rows.Select(a => App(u, a, Mine(a.Int("id")), ok)).Concat(gone.Select(x => App(u, x, x, ok))));
    }

    Control App(U u, JsonNode a, JsonNode? have, bool ok)
    {
        int id = a.Int("id"); bool offered = a.Txt("size") != "", newer = offered && have != null && have.Txt("version") != a.Txt("version"), busy = _now == id; string err = _pc.Obj("errors").Str(id.ToString()), name = a.Txt("name");
        return u.Card(c =>
        {
            var h = K.H(14); h.AddChild(a.Txt("icon") != "" ? AppTile.Pic("/app" + a.Txt("icon"), 56) : AppTile.Make("lucide:package", P.Accent, 56)); var v = K.V(2); v.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            v.AddChild(K.Text(name, 15, P.Text, 680).Ellipsis()); if (a.Txt("publisher") != "") v.AddChild(K.Text(a.Txt("publisher"), 12.5f, P.Muted).Ellipsis());
            v.AddChild(K.Text(!offered ? $"{a.Txt("version")} · no longer in the store" : newer ? $"{have.Txt("version")} on this PC · {a.Txt("version")} is new" : $"{a.Txt("version")} · {Size(a.Dbl("size"))}", 12.5f, P.Muted).Ellipsis()); h.AddChild(v); c.Add(h);
            if (a.Txt("about") != "") c.Faint(a.Txt("about"));
            if (busy) { c.Progress(_pc.Txt("step") + "…", _pc.Int("percent") > 0 ? _pc.Int("percent") : 100, _pc.Int("percent") > 0 ? _pc.Int("percent") + "%" : ""); return; }
            if (err != "") c.Text(err, 13);
            bool free = ok && _now == 0;
            c.Row(have == null ? U.Btn("Install", () => _ = Do("store_install", id, name), "lucide:download", "sm primary", free) : null,
                newer ? U.Btn("Update", () => _ = Do("store_install", id, name), "lucide:download", "sm primary", free) : null,
                have != null && have.Txt("open") != "" ? U.Btn("Open", () => Open(id), "", newer ? "sm" : "sm primary") : null,
                have != null && have.IsOn("removable") ? U.Btn("Remove", () => Overlay.I?.Confirm($"Remove {name}?", "It is taken off this PC for everyone who uses it. You can install it again from KILO Store.", "Remove", () => _ = Do("store_remove", id, name)), "", "sm", free) : null);
        });
    }
    static string Size(double n) => n < 1e6 ? "under 1 MB" : $"{n / 1e6:0} MB";

    async Task Do(string op, int id, string name)
    {
        var r = await Agent.Call(new JsonObject { ["op"] = op, ["id"] = id }); if (!IsInstanceValid(this) || !IsInsideTree()) return; if (r == null || !r.Bool("ok")) { Overlay.I?.Toast(r.Str("error", "KILO-Shell Agent is not answering right now."), true); return; }
        _pc = r; _now = id; Unkeep("q"); GetViewport().GuiReleaseFocus(); Redraw(); Reload();
    }
    void Open(int id)
    {
        var x = Agent.StoreApps.FirstOrDefault(s => s.Str("id") == "store:" + id); if (x == null) { _ = Agent.Refresh(); Overlay.I?.Toast("One moment, then press Open again."); return; }
        var err = Programs.Start(x, _ => { }); if (err != "") Overlay.I?.Toast(err, true);
    }
}
