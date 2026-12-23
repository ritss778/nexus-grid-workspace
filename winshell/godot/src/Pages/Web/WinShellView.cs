// Windows Shell & Device Control view (web: pages/WinShell.tsx): PCs, policies, enrolment tokens, installer & emergency PIN.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public sealed class WinShellView
{
    static Dictionary<string, string> Div => Site.Names;

    static readonly (string key, string label, string[] opts)[] HwFields =
    {
        ("wifi", "Wi-Fi", new[] { "user", "on", "off" }),
        ("bluetooth", "Bluetooth", new[] { "user", "on", "off" }),
        ("bluetooth_pairing", "Bluetooth pairing", new[] { "allowed", "locked" }),
        ("usb_storage", "USB drives", new[] { "allowed", "readonly", "blocked" }),
        ("camera", "Camera", new[] { "allowed", "blocked" }),
        ("microphone", "Microphone", new[] { "allowed", "blocked" }),
        ("printers", "Printing", new[] { "allowed", "blocked" }),
        ("brightness", "Brightness", new[] { "user", "fixed" }),
    };

    static readonly (string key, string label, int min, int max)[] HwNum =
    {
        ("max_volume", "Highest volume %", 0, 100),
        ("brightness_value", "Fixed brightness %", 10, 100),
        ("sleep_minutes", "Sleep after (min, 0 = never)", 0, 600),
        ("screen_off_minutes", "Screen off after (min)", 0, 600),
    };

    static readonly (string key, string label, string[] opts)[] SwFields =
    {
        ("kiosk", "Kiosk level", new[] { "off", "standard", "strict" }),
        ("update_ring", "Windows updates", new[] { "default", "fast", "deferred-30", "deferred-90", "paused" }),
    };

    static readonly (string key, string label)[] SwBool =
    {
        ("hide_os_drive", "Hide the C: drive"),
        ("block_task_manager", "Block Task Manager"),
        ("block_run", "Block Run (Win+R)"),
        ("block_cmd", "Block Command Prompt & PowerShell"),
        ("block_registry", "Block Registry Editor"),
        ("block_settings", "Block Settings & Control Panel"),
    };

    static readonly Dictionary<string, string> OptLabel = new()
    {
        ["user"] = "Person decides",
        ["on"] = "Always on",
        ["off"] = "Always off",
        ["allowed"] = "Allowed",
        ["readonly"] = "Read only",
        ["blocked"] = "Blocked",
        ["locked"] = "Locked",
        ["fixed"] = "Fixed",
        ["standard"] = "Standard",
        ["strict"] = "Strict",
        ["default"] = "Normal",
        ["fast"] = "Early",
        ["deferred-30"] = "30 days late",
        ["deferred-90"] = "90 days late",
        ["paused"] = "Paused",
    };

    static readonly string[] HwNowKeys = { "wifi", "bluetooth", "usb_storage", "camera", "microphone", "printing", "brightness" };

    string _tab = "pcs", _q = "", _fail = "";
    JsonNode? _o, _pol, _tokens, _dl;
    bool _loading, _loaded, _polLoading, _tokLoading, _dlLoading, _saving;
    string _scope = "", _key = "";
    JsonObject _body = new();
    string _loadedScopeKey = "\0";
    readonly JsonObject _enrolForm = new();
    readonly JsonObject _pinForm = new();
    readonly JsonObject _msgForm = new();
    string _shownToken = "", _busyCmd = "";
    List<JsonNode>? _procs;
    string _procsFor = "";
    Live? _host;

    static string DivName(string k) => Div.TryGetValue(k, out var v) ? v : k;
    static string Lbl(string k) => OptLabel.TryGetValue(k, out var v) ? v : k;
    static string Ago(string iso) => string.IsNullOrEmpty(iso) ? "never" : Fmt.Ago(iso);

    public void Reset()
    {
        _loaded = false;
        _fail = "";
        _pol = null;
        _tokens = null;
        _dl = null;
    }

    async Task LoadOverview()
    {
        if (_loading) return;
        _loading = true;
        _fail = "";
        var (d, err, _) = await Api.Call("GET", "/api/winctl");
        _loading = false;
        if (err != "") { _fail = err; _host?.Redraw(); return; }
        _o = d;
        _loaded = true;
        if (_scope == "")
        {
            bool top = _o.IsOn("top_admin");
            _scope = top ? "default" : "division";
            _key = top ? "" : FirstDivision(_o);
        }
        _host?.Redraw();
    }

    static string FirstDivision(JsonNode? o)
    {
        var arr = o.List("divisions");
        return arr.Count > 0 ? arr[0]?.ToString() ?? "" : "";
    }

    async Task LoadPolicies()
    {
        if (_polLoading) return;
        _polLoading = true;
        var (d, err, _) = await Api.Call("GET", "/api/winctl/policies");
        _polLoading = false;
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _pol = d;
        _loadedScopeKey = "\0";
        SyncPolicyBody();
        _host?.Redraw();
    }

    void SyncPolicyBody()
    {
        var sk = $"{_scope}\n{_key}";
        if (_loadedScopeKey == sk) return;
        _loadedScopeKey = sk;
        var row = _pol.Rows("policies").FirstOrDefault(r => r.Txt("scope") == _scope && r.Txt("key") == _key);
        _body = row?["body"]?.DeepClone() as JsonObject ?? new JsonObject();
    }

    async Task LoadTokens()
    {
        if (_tokLoading) return;
        _tokLoading = true;
        var (d, err, _) = await Api.Call("GET", "/api/winctl/enroll-tokens");
        _tokLoading = false;
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _tokens = d;
        _host?.Redraw();
    }

    async Task LoadDownloads()
    {
        if (_dlLoading) return;
        _dlLoading = true;
        var (d, err, _) = await Api.Call("GET", "/api/winctl/downloads");
        _dlLoading = false;
        _dl = err == "" ? d : new JsonObject { ["msi"] = new JsonObject(), ["url"] = "", ["sysvol"] = "", ["install"] = "" };
        _host?.Redraw();
    }

    public void Draw(U u)
    {
        _host = u.Pg;
        if (_fail != "" && !_loaded) { u.Note(_fail, "warn", U.Small("Try again", () => _ = LoadOverview())); return; }
        if (!_loaded) { u.Faint("Loading Windows Shell…"); _ = LoadOverview(); return; }

        bool mayEdit = _o.IsOn("may_edit");
        var tabs = new List<(string id, string label, string? icon)>
        {
            ("pcs", "PCs", "lucide:monitor"),
            ("policies", "Policies", "lucide:sliders-horizontal"),
        };
        if (mayEdit) tabs.Add(("enrol", "Enrolment", "lucide:key"));
        tabs.Add(("setup", "Installer & emergency PIN", "lucide:download"));

        if (_tab == "enrol" && !mayEdit) _tab = "pcs";
        u.Tabs(_tab, k => { _tab = k; _host?.Redraw(); }, tabs.ToArray());

        switch (_tab)
        {
            case "policies": DrawPolicies(u); break;
            case "enrol": if (mayEdit) DrawEnrolment(u); break;
            case "setup": DrawSetup(u); break;
            default: DrawPcs(u); break;
        }
    }

    // ---------------------------------------------------------------- PCs
    void DrawPcs(U u)
    {
        var devs = _o.Rows("devices");
        var ql = _q.Trim().ToLowerInvariant();
        var shown = devs.Where(d => ql == "" || $"{d.Txt("hostname")} {d.Txt("user")} {d.Txt("model")} {d.Txt("ip")}".ToLowerInvariant().Contains(ql)).ToList();
        int running = devs.Count(d => d.IsOn("online") && d["hw"].IsOn("shell_running"));
        int attention = devs.Count(d => d.IsOn("online") && ((d.Txt("user") != "" && !d["hw"].IsOn("shell_running") && !d["hw"].IsOn("user_exempt")) || d["hw"].IsOn("breakglass")));

        u.Tiles(
            ("PCs enrolled", devs.Count.ToString(), "", ""),
            ("Online now", _o.Num("online").ToString(), _o.Num("online") > 0 ? "ok" : "", ""),
            ("NEXUS Shell running", running.ToString(), "info", ""),
            ("Need a look", attention.ToString(), attention > 0 ? "warn" : "", "NEXUS Shell is not running for a signed-in person, or the emergency exit is open")
        );

        if (devs.Count == 0)
        {
            u.Empty("No PCs yet", "Install NEXUS Shell with an enrolment token and the PC appears here within a minute. See Installer & emergency PIN.", "lucide:monitor");
            return;
        }

        u.Panel("", "", p =>
        {
            p.Bar(
                p.Search("ws-q", "Search PCs, people, models", _q, s => { _q = s; _host?.Redraw(); }, 300),
                U.Small("Refresh", () => _ = LoadOverview(), "lucide:refresh-cw"));
            p.Table("ws-pcs", shown, new[]
            {
                new Col("PC", r =>
                {
                    var box = K.H(8);
                    box.AddChild(U.Dot(r.IsOn("online") ? "ok" : ""));
                    var v = K.V(1);
                    v.AddChild(U.T(r.Txt("hostname"), 13, 600));
                    var sub = r.Txt("model") != "" ? r.Txt("model") : r.Txt("os");
                    if (sub != "") v.AddChild(U.M(sub, 11.5f));
                    box.AddChild(v);
                    return box;
                }, Sort: r => r.Txt("hostname"), Flex: 2.2f),
                new Col("Division", r => DivName(r.Txt("division")), Flex: 1.1f),
                new Col("Signed in", r =>
                {
                    var usr = r.Txt("user");
                    var box = K.H(6);
                    box.AddChild(usr != "" ? U.T(usr, 13) : U.M("nobody", 13));
                    if (r["hw"].IsOn("user_exempt")) box.AddChild(U.Badge("IT", "info"));
                    return box;
                }, Sort: r => r.Txt("user"), Flex: 1.3f),
                new Col("NEXUS Shell", r =>
                {
                    if (!r.IsOn("online")) return U.M("offline", 12);
                    if (r["hw"].IsOn("breakglass")) return U.Badge("Emergency exit open", "crit");
                    if (r["hw"].IsOn("shell_running")) return U.Badge("Running", "ok");
                    return r.Txt("user") != "" ? U.Badge("Not running", "warn") : U.M("—", 12);
                }, Flex: 1.2f),
                new Col("Version", r => r.Txt("shell_ver") is { Length: > 0 } sv ? sv : r.Txt("agent_ver") is { Length: > 0 } av ? av : "—", Flex: 0.9f, Muted: true),
                new Col("Last seen", r => Ago(r.Txt("last_seen")), Flex: 1f, Muted: true),
            }, r => OpenDevice(r.Txt("device_id")), "No matching PCs.");
        });
    }

    async void OpenDevice(string id)
    {
        if (_host == null) return;
        JsonNode? dev = null;
        string loadErr = "";
        Action? redraw = null;

        async Task ReloadDev()
        {
            var (d, err, _) = await Api.Call("GET", $"/api/winctl/devices/{Uri.EscapeDataString(id)}");
            if (err != "") { loadErr = err; Overlay.I.Toast(err, true); }
            else { dev = d; loadErr = ""; }
            redraw?.Invoke();
        }

        async Task RunCmd(string kind, JsonObject? extra = null, string done = "")
        {
            _busyCmd = kind;
            redraw?.Invoke();
            var body = new JsonObject { ["kind"] = kind };
            if (extra != null) foreach (var kv in extra) body[kv.Key] = kv.Value?.DeepClone();
            var (r, err, _) = await Api.Call("POST", $"/api/winctl/devices/{Uri.EscapeDataString(id)}/command", body);
            _busyCmd = "";
            if (err != "") Overlay.I.Toast(err, true);
            else
            {
                if (kind == "processes") { _procs = r?["data"].Rows("items") ?? new List<JsonNode>(); _procsFor = id; }
                if (done != "") Overlay.I.Toast(done);
                if (kind == "kill") await RunCmd("processes");
            }
            redraw?.Invoke();
        }

        redraw = _host.Drawer("PC", "", u =>
        {
            if (loadErr != "" && dev == null) { u.Note(loadErr, "crit"); return; }
            if (dev == null) { u.Faint("Loading PC details…"); return; }

            var info = dev["info"];
            var hw = dev["hw"];
            bool online = dev.IsOn("online");
            bool mayEdit = _o.IsOn("may_edit");
            bool topAdmin = _o.IsOn("top_admin");
            var hostName = dev.Txt("hostname");
            var usr = dev.Txt("user");
            var div = dev.Txt("division");

            u.H(hostName, $"{DivName(div)} · {(online ? "online" : "offline, last seen " + Ago(dev.Txt("last_seen")))}");

            u.Panel("This PC", "", p =>
            {
                var ips = info.List("ips").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                var ipStr = ips.Count > 0 ? string.Join(", ", ips) : dev.Txt("ip", "—");
                p.Kv(
                    ("Model", Fmt.Join(info.Txt("manufacturer"), info.Txt("model")).Replace(" · ", " ")),
                    ("Serial", info.Txt("serial", "—")),
                    ("Windows", dev.Txt("os")),
                    ("Processor", info.Txt("cpu", "—")),
                    ("Memory", info.Dbl("ram_gb") > 0 ? $"{info.Txt("ram_gb")} GB" : "—"),
                    ("Address", ipStr),
                    ("Signed in", (usr != "" ? usr : "nobody") + (hw.IsOn("user_exempt") ? " (IT, not restricted)" : "")),
                    ("Versions", $"Agent {dev.Txt("agent_ver", "—")} · Shell {dev.Txt("shell_ver", "—")}")
                );
            });

            u.Panel("Files", "", p =>
            {
                if (online && usr != "")
                {
                    p.Faint($"Desktop, Documents, Downloads, Pictures, Music and Videos of {usr} on this PC. The C: drive and system folders are never shown.");
                    p.Add(U.Primary("Browse files", () => Page.OpenWeb($"/explorer?device={Uri.EscapeDataString(id)}"), "lucide:folder"));
                }
                else
                    p.Faint(!online ? "The PC is offline, so its files can't be opened now." : "Nobody is signed in to this PC, so there are no folders to open.");
            });

            u.Panel("Hardware now", "", p =>
            {
                var chips = new List<Control?>();
                foreach (var k in HwNowKeys)
                    if (hw?[k] != null) chips.Add(U.Badge($"{k}: {hw[k]}"));
                if (hw?["battery"] != null) chips.Add(U.Badge($"battery: {hw["battery"]}%"));
                if (chips.Count == 0) p.Faint("No hardware data reported.");
                else p.Row(chips.ToArray());
            });

            u.Panel("Dock on this PC", "", p =>
            {
                var apps = dev?["policy"]?["dock"].Rows("apps") ?? new List<JsonNode>();
                if (apps.Count == 0) p.Faint("No dock apps.");
                else p.Row(apps.Select(a => (Control?)U.Badge(a.Txt("name"))).ToArray());
            });

            u.Panel("Actions", "", p =>
            {
                p.Row(
                    U.Small("Running programs", () => _ = RunCmd("processes"), "lucide:activity"),
                    U.Small("Refresh", () => _ = RunCmd("refresh", null, "Asked the PC to report in."), "lucide:refresh-cw"),
                    mayEdit && online && _busyCmd == "" ? U.Small("Re-send policy", () => _ = RunCmd("apply", null, "Policy sent again."), "lucide:sliders-horizontal") : null,
                    mayEdit && online && usr != "" && _busyCmd == "" ? U.Small("Lock screen", () => _ = RunCmd("lock", null, "Screen locked."), "lucide:lock") : null
                );
                if (mayEdit && online && usr != "")
                {
                    p.Fields(_msgForm, F.Text("text", $"Message to {usr}", "", "Max 300 characters"));
                    p.Add(U.Primary("Send", () =>
                    {
                        var txt = _msgForm.Txt("text").Trim();
                        if (txt == "") return;
                        if (txt.Length > 300) txt = txt[..300];
                        _msgForm["text"] = "";
                        _ = RunCmd("message", new JsonObject { ["text"] = txt }, "Message shown on the PC.");
                    }, "lucide:send"));
                }
            });

            if (_procs != null && _procsFor == id)
            {
                u.Panel("Running programs", $"({_procs.Count})", p =>
                {
                    p.Table("ws-procs", _procs, new[]
                    {
                        new Col("Program", r =>
                        {
                            var v = K.V(1);
                            v.AddChild(U.T(r.Txt("name"), 12.5f, 600));
                            if (r.Txt("title") != "") v.AddChild(U.M(r.Txt("title"), 11));
                            return v;
                        }, Sort: r => r.Txt("name"), Flex: 2.2f),
                        new Col("CPU", r => $"{r.Txt("cpu")}%", W: 70, Right: true),
                        new Col("Memory", r => $"{r.Txt("mem_mb")} MB", W: 90, Right: true),
                        new Col("", r => mayEdit && !r.IsOn("critical")
                            ? U.Small("End", () =>
                            {
                                var pid = r.Num("pid");
                                var pname = r.Txt("name");
                                Overlay.I.Confirm($"End {pname}?", "Unsaved work in that program is lost.", "End program",
                                    () => _ = RunCmd("kill", new JsonObject { ["pid"] = pid, ["name"] = pname }, $"{pname} ended."), true);
                            }, "", "danger")
                            : new Control(), W: 72, Right: true),
                    }, null, "No running programs.");
                });
            }

            u.Panel("Recent actions", "", p =>
            {
                var cmds = dev.Rows("commands").Take(8).ToList();
                if (cmds.Count == 0) p.Faint("None yet.");
                else p.Items(cmds, (i, c) => i.Item(c.Txt("kind"), $"by {c.Txt("by")} · {Ago(c.Txt("at"))} · {c.Txt("state")}"));
            });

            if (mayEdit)
            {
                u.Panel("Manage", "", p =>
                {
                    if (topAdmin)
                    {
                        p.Row(U.T("Division", 13, 600), U.Select(div, Div.Select(kv => (kv.Key, kv.Value)), next =>
                        {
                            if (next == div) return;
                            Overlay.I.Confirm($"Move {hostName} to {DivName(next)}?",
                                "Its division policy and ERP shortcut change at once, and only that division's IT can see it afterwards.", "Move",
                                () => _ = MoveDevice(id, next, ReloadDev), false);
                        }, 180));
                    }
                    p.Add(U.Btn("Remove PC", () => Overlay.I.Confirm($"Remove {hostName}?",
                        "The PC loses its connection to the dashboard. To bring it back, install again with a new enrolment token.", "Remove PC",
                        () => _ = RevokeDevice(id, hostName), true), "lucide:trash", "danger sm"));
                });
            }
        }, 600);

        await ReloadDev();
    }

    async Task MoveDevice(string id, string division, Func<Task> reloadDev)
    {
        var (_, err, _) = await Api.Call("PUT", $"/api/winctl/devices/{Uri.EscapeDataString(id)}/division", new JsonObject { ["division"] = division });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast("Moved.");
        await reloadDev();
        _ = LoadOverview();
    }

    async Task RevokeDevice(string id, string hostName)
    {
        var (_, err, _) = await Api.Call("POST", $"/api/winctl/devices/{Uri.EscapeDataString(id)}/revoke", new JsonObject());
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast($"{hostName} removed.");
        Overlay.I.CloseTop();
        _ = LoadOverview();
    }

    // ---------------------------------------------------------------- Policies
    void DrawPolicies(U u)
    {
        if (_pol == null) { u.Faint("Loading policies…"); _ = LoadPolicies(); return; }
        SyncPolicyBody();

        bool mayEdit = _o.IsOn("may_edit");
        bool topAdmin = _o.IsOn("top_admin");
        var divisions = _o.List("divisions").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var devs = _o.Rows("devices");
        var row = _pol.Rows("policies").FirstOrDefault(r => r.Txt("scope") == _scope && r.Txt("key") == _key);
        bool editable = mayEdit && (_scope is "default" or "group" ? topAdmin : _key != "") && (_scope == "default" || _key != "");

        var scopes = new List<(string id, string label)>();
        if (topAdmin) scopes.Add(("default", "Everyone"));
        scopes.Add(("division", "Division"));
        if (topAdmin) scopes.Add(("group", "AD group"));
        scopes.Add(("user", "Person"));
        scopes.Add(("device", "One PC"));

        u.Panel("", "", p =>
        {
            p.Faint("Each level only overrides what it sets: Everyone → Division → AD group → Person → One PC. Leave a setting on inherit to keep the level above.");
            var picks = new List<Control?> { U.Seg(_scope, s => { _scope = s; _key = s == "division" ? FirstDivision(_o) : ""; SyncPolicyBody(); _host?.Redraw(); }, scopes.ToArray()) };
            if (_scope == "division")
                picks.Add(U.Select(_key, divisions.Select(d => (d, DivName(d))), k => { _key = k; SyncPolicyBody(); _host?.Redraw(); }, 180));
            else if (_scope == "device")
            {
                var dOpts = new List<(string id, string label)> { ("", "Choose a PC") };
                dOpts.AddRange(devs.Select(d => (d.Txt("device_id"), d.Txt("hostname"))));
                picks.Add(U.Select(_key, dOpts, k => { _key = k; SyncPolicyBody(); _host?.Redraw(); }, 220));
            }
            else if (_scope is "user" or "group")
                picks.Add(p.Search("ws-pol-key", _scope == "user" ? "Username, e.g. jdoe" : "AD group, e.g. sg-north-accounts", _key, k => { _key = k.Trim(); SyncPolicyBody(); _host?.Redraw(); }, 260));
            p.Row(picks.ToArray());

            if (row != null) p.Faint($"Last changed by {row.Txt("by")} · {Ago(row.Txt("at"))}");
            var erp = _scope == "division" ? _pol?["division_erp"]?[_key] : null;
            if (erp != null) p.Faint($"Every {DivName(_key)} PC also gets {erp.Txt("name")} (Remote Desktop to the division's ERP server) on its dock.");
        });

        // Dock apps
        var apps = _body?["dock"]?["apps"] as JsonArray ?? new JsonArray();
        u.Panel("Dock apps", "Apps added here join the ones above. Tick remove to take an inherited app off (use the same id).", p =>
        {
            if (_scope == "default")
            {
                var defApps = _pol?["default"]?["dock"].Rows("apps") ?? new List<JsonNode>();
                if (defApps.Count > 0) p.Row(defApps.Select(a => (Control?)U.Badge(a.Txt("name"))).ToArray());
            }
            var appList = apps.OfType<JsonObject>().ToList();
            for (int i = 0; i < appList.Count; i++)
            {
                int idx = i;
                var a = appList[idx];
                var kind = a.Txt("kind", "exe");
                var nameState = new JsonObject { ["name"] = a.Txt("name"), ["target"] = a.Txt("target"), ["id"] = a.Txt("id") };
                p.Add(p.Card(c =>
                {
                    c.Row(
                        U.T(a.Txt("name") != "" ? a.Txt("name") : "New app", 13.5f, 650),
                        U.Badge(kind switch { "rdp" => "Remote Desktop", "url" => "Web page", "shell" => "NEXUS Shell page", _ => "Program" }),
                        a.IsOn("remove") ? U.Badge("remove", "warn") : null,
                        U.M(a.Txt("target"), 12),
                        editable ? U.Small("Edit", () => EditDockApp(idx, a), "lucide:pencil") : null,
                        editable ? U.Small("Delete", () =>
                        {
                            if (_body["dock"]?["apps"] is JsonArray arr && idx < arr.Count) arr.RemoveAt(idx);
                            _host?.Redraw();
                        }, "lucide:x", "danger") : null
                    );
                }));
            }
            if (editable)
                p.Add(U.Small("Add app", () => EditDockApp(-1, null), "lucide:plus"));
        });

        string BaseVal(string k, string sect) => _pol?["default"]?[sect]?[k]?.ToString() ?? _pol?["schema"]?[sect]?[k]?.ToString() ?? "";

        void SetSect(string sect, string k, JsonNode? val)
        {
            if (_body[sect] is not JsonObject s) { s = new JsonObject(); _body[sect] = s; }
            if (val == null) s.Remove(k);
            else s[k] = val;
        }

        u.Cols(new[] { 1f, 1f }, left => left.Panel("Hardware", "", p =>
        {
            var hw = _body["hardware"] as JsonObject ?? new JsonObject();
            foreach (var (k, label, opts) in HwFields)
            {
                var cur = hw.Txt(k);
                var b = BaseVal(k, "hardware");
                var choices = new List<(string id, string label)> { ("", $"inherit ({Lbl(b)})") };
                choices.AddRange(opts.Select(v => (v, Lbl(v))));
                var fk = k;
                p.Bar(U.T(label, 13, 500), editable ? U.Select(cur, choices, val => { SetSect("hardware", fk, val == "" ? null : val); _host?.Redraw(); }, 180) : U.M(cur == "" ? $"inherit ({Lbl(b)})" : Lbl(cur)));
            }
            foreach (var (k, label, min, max) in HwNum)
            {
                var cur = hw[k]?.ToString() ?? "";
                var b = BaseVal(k, "hardware");
                var fk = k;
                var fl = label;
                int fmin = min, fmax = max;
                p.Bar(U.T(label, 13, 500), editable
                    ? U.Small(cur == "" ? $"inherit ({b})" : cur, () => Form.Open(fl, new[]
                    {
                        F.Num("v", fl, cur == "" ? double.TryParse(b, out var bv) ? bv : fmin : hw.Dbl(fk)).Limits(fmin, fmax),
                        F.Check("inherit", "Inherit from level above", cur == ""),
                    }, "Set", v =>
                    {
                        SetSect("hardware", fk, v.IsOn("inherit") ? null : Math.Clamp((int)v.Dbl("v"), fmin, fmax));
                        _host?.Redraw();
                        return Task.FromResult("");
                    }, 360))
                    : U.M(cur == "" ? $"inherit ({b})" : cur));
            }
            var muteCur = hw["mute_lock"] == null ? "" : hw.IsOn("mute_lock") ? "true" : "false";
            p.Bar(U.T("Volume lock", 13, 500), editable
                ? U.Select(muteCur, new[] { ("", "inherit"), ("false", "Person can change volume"), ("true", "Locked") }, val => { SetSect("hardware", "mute_lock", val == "" ? null : val == "true"); _host?.Redraw(); }, 210)
                : U.M(muteCur == "" ? "inherit" : muteCur == "true" ? "Locked" : "Person can change volume"));
            var ssids = string.Join(", ", hw.List("wifi_allowed_ssids").Select(x => x?.ToString() ?? ""));
            p.Bar(U.T("Allowed Wi-Fi networks", 13, 500), editable
                ? U.Small(ssids == "" ? "inherit (any)" : ssids, () => Form.Open("Allowed Wi-Fi networks", new[]
                {
                    F.Text("ssids", "Comma separated (empty = inherit)", ssids, "Office-WiFi, Guest"),
                }, "Set", v =>
                {
                    var raw = v.Txt("ssids").Trim();
                    if (raw == "") SetSect("hardware", "wifi_allowed_ssids", null);
                    else SetSect("hardware", "wifi_allowed_ssids", new JsonArray(raw.Split(',').Select(s => s.Trim()).Where(s => s != "").Take(20).Select(s => (JsonNode)s).ToArray()));
                    _host?.Redraw();
                    return Task.FromResult("");
                }, 420))
                : U.M(ssids == "" ? "inherit (any)" : ssids));
        }), right => right.Panel("Software & lockdown", "", p =>
        {
            var sw = _body["software"] as JsonObject ?? new JsonObject();
            foreach (var (k, label, opts) in SwFields)
            {
                var cur = sw.Txt(k);
                var b = BaseVal(k, "software");
                var choices = new List<(string id, string label)> { ("", $"inherit ({Lbl(b)})") };
                choices.AddRange(opts.Select(v => (v, Lbl(v))));
                var fk = k;
                p.Bar(U.T(label, 13, 500), editable ? U.Select(cur, choices, val => { SetSect("software", fk, val == "" ? null : val); _host?.Redraw(); }, 180) : U.M(cur == "" ? $"inherit ({Lbl(b)})" : Lbl(cur)));
            }
            foreach (var (k, label) in SwBool)
            {
                var cur = sw[k] == null ? "" : sw.IsOn(k) ? "true" : "false";
                var b = BaseVal(k, "software") == "true" ? "yes" : "no";
                var fk = k;
                p.Bar(U.T(label, 13, 500), editable
                    ? U.Select(cur, new[] { ("", $"inherit ({b})"), ("true", "Yes"), ("false", "No") }, val => { SetSect("software", fk, val == "" ? null : val == "true"); _host?.Redraw(); }, 160)
                    : U.M(cur == "" ? $"inherit ({b})" : cur == "true" ? "Yes" : "No"));
            }
            p.Faint("IT administrators (Domain Admins, sg-dashboard-admins) are never restricted, whatever is set here.");
        }));

        if (editable)
        {
            u.Row(
                row != null ? U.Btn("Remove this level", () => Overlay.I.Confirm("Remove this policy level?", "The PCs fall back to the levels above it.", "Remove", () => _ = DropPolicy(), true), "lucide:trash", "danger") : null,
                U.Primary(_saving ? "Saving…" : "Save and send to PCs", () => _ = SavePolicy(), "lucide:check", !_saving)
            );
        }
    }

    void EditDockApp(int idx, JsonObject? existing)
    {
        Form.Open(existing == null ? "Add dock app" : "Edit dock app", new[]
        {
            F.Text("name", "Name", existing.Txt("name"), "App name").Req(),
            F.Select("kind", "Kind", new[] { ("exe", "Program"), ("rdp", "Remote Desktop"), ("url", "Web page"), ("shell", "NEXUS Shell page") }, existing.Txt("kind", "exe")),
            F.Text("target", "Target", existing.Txt("target"), "Server name/IP, https://…, shell page, or exe path").Req(),
            F.Text("id", "ID (optional, used to remove inherited app)", existing.Txt("id")),
            F.Check("remove", "Remove inherited app with this ID", existing.IsOn("remove")),
        }, existing == null ? "Add" : "Update", v =>
        {
            if (_body["dock"] is not JsonObject dock) { dock = new JsonObject(); _body["dock"] = dock; }
            if (dock["apps"] is not JsonArray arr) { arr = new JsonArray(); dock["apps"] = arr; }
            var obj = new JsonObject
            {
                ["id"] = v.Txt("id").Trim(),
                ["name"] = v.Txt("name").Trim(),
                ["kind"] = v.Txt("kind", "exe"),
                ["target"] = v.Txt("target").Trim(),
                ["remove"] = v.IsOn("remove"),
            };
            if (idx >= 0 && idx < arr.Count) arr[idx] = obj;
            else arr.Add(obj);
            _host?.Redraw();
            return Task.FromResult("");
        }, 480);
    }

    async Task SavePolicy()
    {
        if (_saving) return;
        _saving = true;
        _host?.Redraw();
        var clean = new JsonObject();
        if (_body["dock"]?["apps"] is JsonArray apps && apps.Count > 0)
        {
            var outApps = new JsonArray();
            foreach (var x in apps.OfType<JsonObject>())
            {
                var clone = x.DeepClone() as JsonObject ?? new JsonObject();
                var id = clone.Txt("id").Trim();
                if (id == "") id = Regex.Replace(clone.Txt("name").ToLowerInvariant(), @"[^a-z0-9]+", "-").Trim('-');
                clone["id"] = id;
                outApps.Add(clone);
            }
            clean["dock"] = new JsonObject { ["apps"] = outApps };
        }
        if (_body["hardware"] is JsonObject hw && hw.Count > 0) clean["hardware"] = hw.DeepClone();
        if (_body["software"] is JsonObject sw && sw.Count > 0) clean["software"] = sw.DeepClone();

        var (r, err, _) = await Api.Call("PUT", $"/api/winctl/policies/{_scope}?key={Uri.EscapeDataString(_key)}", clean);
        _saving = false;
        if (err != "") { Overlay.I.Toast(err, true); _host?.Redraw(); return; }
        int pushed = r.Num("pushed");
        Overlay.I.Toast($"Saved. Sent to {pushed} online PC{(pushed == 1 ? "" : "s")}.");
        await LoadPolicies();
    }

    async Task DropPolicy()
    {
        var (_, err, _) = await Api.Call("DELETE", $"/api/winctl/policies/{_scope}?key={Uri.EscapeDataString(_key)}");
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast("Removed.");
        await LoadPolicies();
    }

    // ---------------------------------------------------------------- Enrolment
    void DrawEnrolment(U u)
    {
        if (_tokens == null && !_tokLoading) _ = LoadTokens();
        var divisions = _o.List("divisions").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (_enrolForm["division"] == null && divisions.Count > 0) _enrolForm["division"] = divisions[0];
        if (_enrolForm["days"] == null) _enrolForm["days"] = 7;
        if (_enrolForm["max_uses"] == null) _enrolForm["max_uses"] = 25;

        u.Cols(new[] { 1f, 1.3f }, left => left.Panel("New enrolment token", "", p =>
        {
            p.Faint("A PC installed with this token joins the division you pick here. It is shown once.");
            var fields = new[]
            {
                F.Select("division", "Division", divisions.Select(d => (d, DivName(d))), _enrolForm.Txt("division")),
                F.Text("label", "Label", "", "e.g. head office PCs, December"),
                F.Num("days", "Valid for (days)", 7).Limits(1, 90),
                F.Num("max_uses", "Number of PCs", 25).Limits(1, 2000),
            };
            p.Fields(_enrolForm, fields);
            p.Add(U.Primary("Create token", () => _ = CreateToken(), "lucide:key"));
            if (_shownToken != "")
            {
                p.Note("Copy this token now: it is not shown again.", "ok", U.Small("Copy", () => Live.Copy(_shownToken, "Copied."), "lucide:copy"));
                p.Mono(_shownToken);
                p.Faint("Install: msiexec /i NexusShell.msi ENROLLTOKEN=<token> /qn");
                p.Add(U.Small("Done", () => { _shownToken = ""; _host?.Redraw(); }));
            }
        }), right => right.Panel("Tokens", "", p =>
        {
            if (_tokens == null) { p.Faint("Loading tokens…"); return; }
            var items = _tokens.Rows("tokens");
            if (items.Count == 0) { p.Faint("None yet."); return; }
            p.Table("ws-tokens", items, new[]
            {
                new Col("Label", r =>
                {
                    var v = K.V(1);
                    v.AddChild(U.T(r.Txt("label"), 13, 600));
                    v.AddChild(U.M("by " + r.Txt("by"), 11));
                    return v;
                }, Sort: r => r.Txt("label"), Flex: 1.8f),
                new Col("Division", r => DivName(r.Txt("division")), Flex: 1f),
                new Col("Used", r => $"{r.Num("uses")} / {r.Num("max_uses")}", W: 80, Right: true),
                new Col("Expires", r =>
                {
                    if (r.IsOn("revoked")) return U.Badge("stopped");
                    var d = Fmt.D(r.Txt("expires_at"));
                    return U.M(d.HasValue ? d.Value.ToString("d MMM yyyy", CultureInfo.InvariantCulture) : r.Txt("expires_at"), 12);
                }, Flex: 1f),
                new Col("", r =>
                {
                    var d = Fmt.D(r.Txt("expires_at"));
                    bool dead = r.IsOn("revoked") || (d.HasValue && d.Value < DateTime.Now) || r.Num("uses") >= r.Num("max_uses");
                    if (dead) return new Control();
                    var tid = r.Num("id");
                    var tl = r.Txt("label");
                    return U.Small("Stop", () => Overlay.I.Confirm($"Stop \"{tl}\"?",
                        "PCs already enrolled keep working; new installs with this token are refused.", "Stop token",
                        () => _ = RevokeToken(tid), true), "", "danger");
                }, W: 68, Right: true),
            }, null, "None yet.");
        }));
    }

    async Task CreateToken()
    {
        var label = _enrolForm.Txt("label").Trim();
        if (label.Length < 2) { Overlay.I.Toast("Give the token a label.", true); return; }
        var body = new JsonObject
        {
            ["division"] = _enrolForm.Txt("division"),
            ["label"] = label,
            ["days"] = Math.Clamp(_enrolForm.Num("days"), 1, 90),
            ["max_uses"] = Math.Clamp(_enrolForm.Num("max_uses"), 1, 2000),
        };
        var (r, err, _) = await Api.Call("POST", "/api/winctl/enroll-tokens", body);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _shownToken = r.Txt("token");
        _enrolForm["label"] = "";
        _host?.Redraw();
        await LoadTokens();
    }

    async Task RevokeToken(int id)
    {
        var (_, err, _) = await Api.Call("POST", $"/api/winctl/enroll-tokens/{id}/revoke", new JsonObject());
        if (err != "") { Overlay.I.Toast(err, true); return; }
        await LoadTokens();
    }

    // ---------------------------------------------------------------- Installer & PIN
    void DrawSetup(U u)
    {
        if (_dl == null && !_dlLoading) _ = LoadDownloads();
        bool topAdmin = _o.IsOn("top_admin");
        bool pinSet = _o.IsOn("exit_pin_set");

        u.Cols(new[] { 1f, 1f }, left => left.Panel("NEXUS Shell installer", "", p =>
        {
            if (_dl == null) { p.Faint("Loading installer info…"); return; }
            var msi = _dl["msi"];
            var file = msi.Txt("file");
            if (file == "") { p.Faint("No installer has been published yet."); return; }
            p.Kv(
                ("Version", msi.Txt("version")),
                ("Size", msi.Dbl("size") > 0 ? $"{msi.Dbl("size") / 1048576.0:0.0} MB" : "—"),
                ("Built", msi.Txt("built") != "" ? Fmt.When(msi.Txt("built")) : "—")
            );
            p.Mono(msi.Txt("sha256"));
            p.Add(U.Primary($"Download {file}", () => _ = Live.Download(_dl.Txt("url"), file), "lucide:download"));
            p.Faint("Also on the domain: " + _dl.Txt("sysvol"));
            p.Faint("Silent install: " + _dl.Txt("install"));
            p.Faint("Group Policy installs it automatically on PCs in the Test-Shell OU only.");
        }), right => right.Panel("Emergency exit", "", p =>
        {
            p.Text("On a NEXUS Shell PC, Ctrl+Alt+Shift+E asks for this PIN, then opens File Explorer, Task Manager or an admin PowerShell for 15 minutes. Every use is in the audit log and you get a notification.", 13);
            p.Row(pinSet ? U.Badge("PIN is set", "ok") : U.Badge("No PIN set: the emergency exit is off", "warn"));
            p.Faint("Only a salted hash is stored. PCs keep the hash where only Windows and administrators can read it; 5 wrong tries lock it for 15 minutes.");
            if (topAdmin)
            {
                p.Fields(_pinForm,
                    F.Secret("pin", "New PIN or passphrase", "6–64 characters"),
                    F.Secret("pin2", "Again", "Repeat PIN"));
                var pin = _pinForm.Txt("pin");
                if (pin != "" && pin.Length < 10)
                    p.Note("Short PINs can be guessed by anyone with admin rights on a PC. Use 10 or more characters.", "warn");
                bool ok = pin.Length >= 6 && Regex.IsMatch(pin, @"^[0-9A-Za-z!@#$%*+=._-]+$");
                p.Add(U.Primary("Change PIN", () => _ = RotatePin(), "lucide:key", ok));
            }
        }));
    }

    Task RotatePin()
    {
        var pin = _pinForm.Txt("pin");
        var pin2 = _pinForm.Txt("pin2");
        if (pin != pin2) { Overlay.I.Toast("The two entries don't match.", true); return Task.CompletedTask; }
        Overlay.I.Confirm("Change the emergency PIN?", "Every NEXUS Shell PC gets the new PIN within seconds. The old one stops working.", "Change PIN", async () =>
        {
            var (r, err, _) = await Api.Call("POST", "/api/winctl/exit-pin", new JsonObject { ["pin"] = pin });
            if (err != "") { Overlay.I.Toast(err, true); return; }
            int pushed = r.Num("pushed");
            Overlay.I.Toast(r.IsOn("weak")
                ? "PIN changed. It is short: use 10 or more characters for real PCs."
                : $"PIN changed and sent to {pushed} PC{(pushed == 1 ? "" : "s")}.");
            _pinForm["pin"] = "";
            _pinForm["pin2"] = "";
            await LoadOverview();
        }, false);
        return Task.CompletedTask;
    }
}
