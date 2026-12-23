// Power manager (web: consoles/Power.tsx): Proxmox host, VMs, containers, TrueNAS and Windows PCs with exact confirmations.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    sealed record PAct(string Key, string Label, string Icon, string Tone, string What);
    static readonly Dictionary<string, PAct> PowerActs = new()
    {
        ["start"] = new("start", "Start", "play", "", "Boots the machine."),
        ["resume"] = new("resume", "Resume", "play", "", "Unfreezes it; programs carry on where they were."),
        ["wake"] = new("wake", "Wake up", "power", "", "Sends Wake-on-LAN through MeshCentral."),
        ["shutdown"] = new("shutdown", "Shut down", "power", "warn", "Asks the operating system to shut down cleanly (programs get to save). Up to 3 minutes."),
        ["freeze"] = new("freeze", "Freeze", "pause", "warn", "Pauses it instantly in memory. Nothing runs and nobody can reach it until you resume it."),
        ["reboot"] = new("reboot", "Reboot", "refresh", "warn", "Restarts it cleanly through the operating system."),
        ["reset"] = new("reset", "Hard reboot", "zap", "danger", "Restarts it immediately, like pressing the reset button. Unsaved work and open files can be lost."),
        ["stop"] = new("stop", "Hard stop", "square", "danger", "Cuts power immediately, like pulling the plug. Unsaved work and open files can be lost; databases may need recovery."),
    };

    static string PwrIcon(string k) => k switch { "host" => "server", "vm" => "monitor", "container" => "box", "nas" => "hard-drive", "pc" => "laptop", _ => "server" };
    static string PwrKindLabel(string k) => k switch { "host" => "Proxmox host", "vm" => "Virtual machine", "container" => "Container", "nas" => "Storage (TrueNAS)", "pc" => "Windows PC", _ => k };
    static string PwrUp(double s) => s <= 0 ? "—" : s > 86400 ? $"{Math.Floor(s / 86400)} d {Math.Floor((s % 86400) / 3600)} h" : $"{Math.Floor(s / 3600)} h {Math.Floor((s % 3600) / 60)} min";
    static string[] PowerActionsFor(JsonNode m)
    {
        var k = m.Txt("kind");
        if (k is "host" or "nas") return new[] { "reboot", "shutdown" };
        if (k == "pc") return m.Txt("status") == "running" ? new[] { "reboot", "shutdown", "freeze", "stop" } : new[] { "wake" };
        if (m.Txt("status") != "running") return new[] { "start" };
        if (m.IsOn("paused")) return new[] { "resume", "stop" };
        return new[] { "shutdown", "reboot", "freeze", "reset", "stop" };
    }

    bool _pwrLoaded;
    string _pwrErr = "", _pwrQ = "", _pwrFlt = "all";
    JsonNode? _pwrData;

    async Task LoadPower()
    {
        _pwrErr = "";
        var (d, err) = await ConsoleCall("GET", "overview");
        if (err != "") { _pwrErr = err; _pwrLoaded = true; Redraw(); return; }
        _pwrData = d;
        _pwrLoaded = true;
        Redraw();
    }

    void DrawPower(U u)
    {
        if (!_pwrLoaded) { _pwrLoaded = true; _ = LoadPower(); u.Faint("Loading machines…"); return; }
        if (_pwrErr != "") { u.Empty("Could not load machines", _pwrErr, "lucide:triangle-alert", U.Small("Try again", () => _ = LoadPower(), "lucide:refresh-cw")); return; }
        if (_pwrData == null) { u.Faint("Loading…"); return; }

        if (!_pwrData.IsOn("ready"))
            u.Note("Read-only for now. Power actions need a Proxmox token with power rights (pve-power.env), which hasn't been created yet. Containers and VMs are listed; PCs and TrueNAS already work.", "warn");

        var all = _pwrData.Rows("nodes").Concat(_pwrData.Rows("nas")).Concat(_pwrData.Rows("guests")).Concat(_pwrData.Rows("pcs")).ToList();
        var ql = _pwrQ.Trim().ToLowerInvariant();
        var shown = all.Where(m =>
            (_pwrFlt == "all" || (_pwrFlt == "running" ? m.Txt("status") == "running" && !m.IsOn("paused") : _pwrFlt == "stopped" ? m.Txt("status") != "running" : _pwrFlt == "frozen" ? m.IsOn("paused") : m.Txt("kind") == _pwrFlt))
            && (ql == "" || $"{m.Txt("name")} {m.Txt("vmid")} {m.Txt("ip")} {string.Join(" ", m.List("tags"))}".ToLowerInvariant().Contains(ql))).ToList();

        var tileDefs = new (string label, int val, string tone, string flt)[]
        {
            ("All", all.Count, "", "all"),
            ("Running", all.Count(m => m.Txt("status") == "running" && !m.IsOn("paused")), "ok", "running"),
            ("Stopped / offline", all.Count(m => m.Txt("status") != "running"), "", "stopped"),
            ("Frozen", all.Count(m => m.IsOn("paused")), "warn", "frozen"),
            ("VMs", all.Count(m => m.Txt("kind") == "vm"), "", "vm"),
            ("Containers", all.Count(m => m.Txt("kind") == "container"), "", "container"),
            ("PCs", all.Count(m => m.Txt("kind") == "pc"), "", "pc"),
        };
        u.Tiles(tileDefs.Select(t => U.Tile(t.label, t.val.ToString(), _pwrFlt == t.flt ? (t.tone != "" ? t.tone : "accent") : t.tone, "", () => { _pwrFlt = t.flt; Redraw(); })));

        u.Bar(
            u.Search("pwq", "Find a machine, ID, IP or tag…", _pwrQ, s => { _pwrQ = s; Redraw(); }, 300),
            U.M($"{shown.Count} of {all.Count}"),
            U.Icon("lucide:refresh-cw", "Refresh machines", () => _ = LoadPower(), 32));

        var groups = new (string label, List<JsonNode> list)[]
        {
            ("Host", shown.Where(m => m.Txt("kind") == "host").ToList()),
            ("Storage", shown.Where(m => m.Txt("kind") == "nas").ToList()),
            ("Virtual machines", shown.Where(m => m.Txt("kind") == "vm").ToList()),
            ("Containers", shown.Where(m => m.Txt("kind") == "container").ToList()),
            ("Windows PCs", shown.Where(m => m.Txt("kind") == "pc").ToList()),
        };

        foreach (var (g, list) in groups)
        {
            if (list.Count == 0) continue;
            u.H(g, $"{list.Count}");
            u.Grid(320, list.Select(m =>
            {
                var st = m.IsOn("paused") ? ("Frozen", "warn") : m.Txt("status") == "running" ? ("Running", "ok") : m.Txt("status") == "offline" ? ("Offline", "") : (m.Txt("status", "—"), "crit");
                var kind = m.Txt("kind");
                double? memPct = m.Dbl("maxmem") > 0 ? 100.0 * m.Dbl("mem") / m.Dbl("maxmem") : null;
                return u.Card(c =>
                {
                    var head = K.H(8);
                    head.AddChild(Icons.Rect($"lucide:{PwrIcon(kind)}", 18, m.IsOn("paused") ? P.Warn : m.Txt("status") == "running" ? P.Ok : P.Muted));
                    var tb = K.V(1); tb.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
                    tb.AddChild(K.Text(m.Txt("name"), 14, P.Text, 650).Ellipsis());
                    tb.AddChild(K.Text(Fmt.Join(PwrKindLabel(kind), m.Txt("vmid") != "" ? $"ID {m.Txt("vmid")}" : "", m.Txt("ip"), m.Txt("os")), 11.5f, P.Muted).Ellipsis());
                    head.AddChild(tb);
                    head.AddChild(U.Badge(st.Item1, st.Item2));
                    c.Add(head);

                    if (kind is "vm" or "container" or "host" && m.Txt("status") == "running")
                    {
                        c.Progress("", Math.Min(100, m.Dbl("cpu")), $"CPU {m.Txt("cpu")}%{(m.Num("cores") > 0 ? $" of {m.Num("cores")} cores" : "")}");
                        if (memPct != null) c.Progress("", memPct.Value, $"Memory {GbBin(m.Dbl("mem"))} of {GbBin(m.Dbl("maxmem"))}", memPct > 90 ? "crit" : "accent");
                    }

                    var kvs = new List<(string, string)>();
                    if (m.Dbl("uptime") > 0) kvs.Add(("Up for", PwrUp(m.Dbl("uptime"))));
                    if (kind == "host") kvs.Add(("Guests running", m.Txt("guests_running")));
                    if (kind == "pc") { kvs.Add(("Signed in", string.Join(", ", m.List("users")) is { Length: > 0 } u1 ? u1 : "—")); kvs.Add(("Group", m.Txt("group", "—"))); }
                    if (kind == "vm") kvs.Add(("Guest agent", m.IsOn("agent") ? "Yes" : "No"));
                    if (m.Txt("lock") != "") kvs.Add(("Locked", m.Txt("lock")));
                    if (m.Txt("version") != "") kvs.Add(("Version", m.Txt("version")));
                    if (m.List("tags").Count > 0) kvs.Add(("Tags", string.Join(", ", m.List("tags"))));
                    if (kvs.Count > 0) c.Kv(kvs.ToArray());

                    if (m.IsOn("quarantined")) c.Row(U.Badge("Quarantined", "crit"));

                    var acts = PowerActionsFor(m);
                    c.Row(acts.Select(k =>
                    {
                        var a = PowerActs[k];
                        var kindCls = a.Tone == "danger" ? "danger" : k is "start" or "resume" or "wake" ? "primary" : "";
                        return U.Small(a.Label, () => OpenPowerConfirm(m, a), $"lucide:{a.Icon}", kindCls);
                    }).ToArray());
                }, null, m.IsOn("quarantined") ? "crit" : "");
            }));
        }
    }

    void OpenPowerConfirm(JsonNode m, PAct a)
    {
        bool needsName = a.Key is not ("start" or "resume" or "wake");
        var name = m.Txt("name");
        var kind = m.Txt("kind");
        var fields = new List<FormField>
        {
            F.Info(a.What),
            F.Info(Fmt.Join($"Machine: {name}", $"Type: {PwrKindLabel(kind)}{(m.Txt("vmid") != "" ? $" · ID {m.Txt("vmid")}" : "")}", $"Now: {(m.IsOn("paused") ? "Frozen" : m.Txt("status"))}", m.Dbl("uptime") > 0 ? $"Up for: {PwrUp(m.Dbl("uptime"))}" : "", m.Txt("ip") != "" ? $"Address: {m.Txt("ip")}" : "", kind == "pc" ? $"Signed in: {(string.Join(", ", m.List("users")) is { Length: > 0 } u1 ? u1 : "nobody")}" : "")),
        };
        if (kind == "host") fields.Add(F.Info($"WARNING: This is the hypervisor: all {m.Txt("guests_running")} running VMs and containers (ERP servers, domain controller, this dashboard…) go down with it."));
        if (kind != "host" && Regex.IsMatch(name, "erp|dc|directory", RegexOptions.IgnoreCase)) fields.Add(F.Info("Note: This machine serves other people (ERP / sign-in). Expect them to be disconnected."));
        if (name == "debian") fields.Add(F.Info("Note: This container runs this dashboard — the page stops responding until it is back."));
        if (needsName) fields.Add(F.Text("confirm", $"Type {name} to confirm").Req());

        Form.Open($"{a.Label} · {name}", fields.ToArray(), a.Label, async v =>
        {
            var typed = v.Txt("confirm").Trim();
            if (needsName && !typed.Equals(name, StringComparison.OrdinalIgnoreCase)) return $"Please type “{name}” to confirm.";
            var (r, err) = await ConsoleCall("POST", "act", new JsonObject { ["id"] = m["id"]?.DeepClone(), ["action"] = a.Key, ["confirm"] = typed });
            if (err != "") return err;
            Overlay.I.Toast(r.Txt("message", "Done"));
            _ = DelayReloadPower();
            return "";
        }, 520, $"lucide:{a.Icon}", a.Tone == "danger");
    }

    async Task DelayReloadPower()
    {
        await Task.Delay(2500);
        if (IsInstanceValid(this)) await LoadPower();
    }
}
