// AdminPage: Android Launcher & Kiosk (/manage/launcher), LauncherExtras, and NexusMdm DeviceMdmExtras (info & files modals).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class AdminPage
{
    static (string key, string label)[] Divisions => Site.Divisions.Where(d => d.key != "").Append((key: "company", label: "Head office")).ToArray();

    static readonly (string val, string label)[] AppStates =
    {
        ("", "Default"),
        ("show", "Show"),
        ("hide", "Hide"),
        ("block", "Block"),
        ("remove", "Remove"),
    };

    static readonly Dictionary<string, string> CtlLvLabel = new()
    {
        ["hide"] = "Hide",
        ["view"] = "View",
        ["change"] = "Change",
        ["block"] = "Block",
        ["allow"] = "Allow",
    };

    List<JsonNode> _lDevs = new();
    JsonNode? _lDefaults;
    bool _lApkReady, _lHmdmReady, _lLoaded;
    string _lErr = "", _lBusy = "", _lDivFilter = "all";
    List<JsonNode> _lCatalog = new();
    List<string> _lProfiles = new();
    readonly HashSet<string> _lOpenCtl = new(), _lOpenApps = new(), _lOpenLoc = new();
    bool _lDefOpenCtl, _lDefOpenApps;
    string _appQ = "";
    bool _appSys;

    static string DivisionLabel(string key) => Divisions.FirstOrDefault(d => d.key == key).label is { Length: > 0 } l ? l : key;

    async Task LoadLauncher()
    {
        var t1 = Api.Call("GET", "/api/launcher/devices");
        var t2 = Api.Call("GET", "/api/launcher/catalog");
        var t3 = Api.Call("GET", "/api/launcher/profiles");
        await Task.WhenAll(t1, t2, t3);

        var (d, err, _) = t1.Result;
        if (err != "") _lErr = err;
        else
        {
            _lErr = "";
            _lDevs = d.Rows("devices");
            _lDefaults = d?["defaults"];
            _lApkReady = d.IsOn("apk_ready");
            _lHmdmReady = d.IsOn("apk_hmdm_ready");
        }
        var (cat, catErr, _) = t2.Result;
        if (catErr == "") _lCatalog = cat.Rows("controls");
        var (pr, prErr, _) = t3.Result;
        if (prErr == "") _lProfiles = pr.Rows("profiles").Select(p => p.Txt("name")).Where(x => x != "").ToList();
        _lLoaded = true;
    }

    async Task UpdateLauncherDevice(string id, string label, JsonObject patch)
    {
        _lBusy = id;
        Redraw();
        var (_, err, _) = await Api.Call("PUT", $"/api/launcher/devices/{Uri.EscapeDataString(id)}", patch);
        _lBusy = "";
        if (err != "") Overlay.I.Toast(err, true);
        else { Overlay.I.Toast($"Updated {label}"); await LoadLauncher(); }
        Redraw();
    }

    async Task UpdateLauncherDefaults(JsonObject patch)
    {
        _lBusy = "defaults";
        Redraw();
        var (_, err, _) = await Api.Call("PUT", "/api/launcher/defaults", patch);
        _lBusy = "";
        if (err != "") Overlay.I.Toast(err, true);
        else { Overlay.I.Toast("Saved default launcher policy"); await LoadLauncher(); }
        Redraw();
    }

    void ViewLauncherDevices(U u)
    {
        var actions = new List<Control?>
        {
            U.Primary("Enrolment QR", () => Go?.Invoke("/manage/launcher-enrol"), "lucide:qr-code"),
            U.Small("Map & geofences", () => Go?.Invoke("/manage/launcher-map"), "lucide:map-pin"),
        };
        if (_lApkReady)
        {
            actions.Add(U.Primary("Download NEXUS-GRID (standard)", () => _ = Download("/api/launcher/apk", "NexusWorkspace.apk"), "lucide:download"));
            actions.Add(U.Small("NEXUS-GRID Full (remote control)", () => _ = Download("/api/launcher/apk/full", "NexusLauncher-full.apk"), "lucide:download"));
        }
        if (_lHmdmReady)
            actions.Add(U.Small("Download NEXUS-GRID for Headwind MDM", () => _ = Download("/api/launcher/apk/hmdm", "NexusLauncher-hmdm.apk"), "lucide:download"));

        u.Header("Android Launcher & Kiosk",
            "Control which devices can use Wi-Fi, Bluetooth, Brightness, Volume, App Drawer & System Settings inside NEXUS-GRID Launcher",
            "lucide:smartphone",
            actions.ToArray());

        if (!_lLoaded) { _ = LoadLauncher().ContinueWith(_ => Redraw()); u.Faint("Loading devices…"); return; }
        if (_lErr != "" && _lDevs.Count == 0) { u.Note(_lErr, "crit", U.Small("Retry", () => _ = LoadLauncher().ContinueWith(_ => Redraw()))); return; }

        if (_lDefaults != null)
        {
            var def = _lDefaults;
            bool busy = _lBusy == "defaults";
            var defPerms = def["permissions"] as JsonObject ?? new JsonObject();
            u.Panel("Default policy for new devices", "Applied automatically when a phone or tablet first opens NEXUS-GRID Launcher", p =>
            {
                p.Row(
                    U.Btn(def.IsOn("kiosk_mode") ? "Kiosk mode: on" : "Kiosk mode: off",
                        () => _ = UpdateLauncherDefaults(new JsonObject { ["kiosk_mode"] = !def.IsOn("kiosk_mode") }),
                        def.IsOn("kiosk_mode") ? "lucide:lock" : "", def.IsOn("kiosk_mode") ? "sm primary" : "sm", !busy),
                    U.Btn((defPerms.IsOn("block_system_panel") ? "✓ " : "✕ ") + "Block phone's own pull-down (Device Owner only)", () =>
                    {
                        var next = defPerms.DeepClone() as JsonObject ?? new JsonObject();
                        next["block_system_panel"] = !defPerms.IsOn("block_system_panel");
                        _ = UpdateLauncherDefaults(new JsonObject { ["permissions"] = next });
                    }, "", defPerms.IsOn("block_system_panel") ? "sm primary" : "sm", !busy),
                    U.Btn((def.IsOn("hide_status_bar") ? "✓ " : "✕ ") + "Hide Android's status bar & quick settings",
                        () => _ = UpdateLauncherDefaults(new JsonObject { ["hide_status_bar"] = !def.IsOn("hide_status_bar") }),
                        "", def.IsOn("hide_status_bar") ? "sm primary" : "sm", !busy),
                    U.Btn((def.IsOn("remote_control") ? "✓ " : "✕ ") + "IT may tap/type during screen share",
                        () => _ = UpdateLauncherDefaults(new JsonObject { ["remote_control"] = !def.IsOn("remote_control") }),
                        "", def.IsOn("remote_control") ? "sm primary" : "sm", !busy));

                p.Row(
                    U.Small(_lDefOpenCtl ? "Hide controls" : "What people can see and change (quick settings, settings, apps, system)",
                        () => { _lDefOpenCtl = !_lDefOpenCtl; Redraw(); }),
                    U.Small(_lDefOpenApps ? "Hide apps" : "Apps for every device (rules, allow-list, required apps)",
                        () => { _lDefOpenApps = !_lDefOpenApps; Redraw(); }));

                if (_lDefOpenCtl)
                    DrawControlsMatrix(p, def["controls"] as JsonObject ?? new JsonObject(), null, busy,
                        patch => _ = UpdateLauncherDefaults(new JsonObject { ["controls"] = patch }));

                if (_lDefOpenApps)
                {
                    var allInv = _lDevs.SelectMany(d => d.Rows("inventory")).GroupBy(a => a.Txt("pkg")).Select(g => g.First()).ToList();
                    DrawAppRules(p, allInv, def["app_rules"] as JsonObject ?? new JsonObject(), def.Txt("app_mode"), false, busy,
                        r => _ = UpdateLauncherDefaults(new JsonObject { ["app_rules"] = r }),
                        m => _ = UpdateLauncherDefaults(new JsonObject { ["app_mode"] = m }));
                    p.H("Required on every device");
                    DrawRequiredApps(p, def.Rows("required_apps"), busy,
                        l => _ = UpdateLauncherDefaults(new JsonObject { ["required_apps"] = l }));
                }

                var locRow = new List<Control?>
                {
                    U.Btn($"Location sharing for new devices: {(def.IsOn("track_location") ? "on" : "off")}",
                        () => _ = UpdateLauncherDefaults(new JsonObject { ["track_location"] = !def.IsOn("track_location") }),
                        "lucide:map-pin", def.IsOn("track_location") ? "sm primary" : "sm", !busy),
                };
                if (def.IsOn("track_location"))
                {
                    var ts = def.Num("track_seconds") > 0 ? def.Num("track_seconds").ToString() : "30";
                    locRow.Add(U.Select(ts, new[] { ("10", "Moving: every 10 s"), ("30", "Moving: every 30 s"), ("60", "Moving: every minute"), ("120", "Moving: every 2 min"), ("300", "Moving: every 5 min") },
                        v => _ = UpdateLauncherDefaults(new JsonObject { ["track_seconds"] = int.Parse(v) }), 180));
                }
                locRow.Add(U.Small($"Default Admin PIN: {def.Txt("admin_pin")}", () => Form.Open("Default Admin PIN", new[]
                {
                    F.Text("pin", "Admin PIN", def.Txt("admin_pin")).Req(),
                }, "Save", async v =>
                {
                    await UpdateLauncherDefaults(new JsonObject { ["admin_pin"] = v.Txt("pin").Trim() });
                    return "";
                }, 360)));
                p.Row(locRow.ToArray());
            });
        }

        if (_lDevs.Count == 0)
        {
            u.Empty("No Android Launcher devices registered yet.", "Install NexusWorkspace.apk on your phone and open it once — it will appear here automatically.", "lucide:smartphone");
            return;
        }

        var filterOpts = new List<(string id, string label)> { ("all", "All divisions"), ("none", "Not assigned") };
        filterOpts.AddRange(Divisions.Select(d => (d.key, d.label)));
        u.Bar(U.RowOf(U.M("Division", 13), U.Select(_lDivFilter, filterOpts, v => { _lDivFilter = v; Redraw(); }, 180)),
            U.M("A phone with a division is only visible to that division's IT.", 12));

        var shown = _lDevs.Where(d => _lDivFilter == "all" ? true : _lDivFilter == "none" ? d.Txt("division") == "" : d.Txt("division") == _lDivFilter).ToList();
        foreach (var dev in shown)
        {
            var id = dev.Txt("device_id");
            var lbl = dev.Txt("label") != "" ? dev.Txt("label") : id;
            var perms = dev["permissions"] as JsonObject ?? new JsonObject();
            bool busy = _lBusy == id;
            var sub = Fmt.Join($"{dev.Txt("manufacturer")} {dev.Txt("model")}".Trim(), dev.Txt("os_version", "Android"), $"ID: {id}",
                dev.Dbl("last_seen") > 0 ? $"seen {Fmt.Ago(dev.Dbl("last_seen").ToString(System.Globalization.CultureInfo.InvariantCulture))}" : "");

            u.Panel(lbl, sub, p =>
            {
                var badges = new List<Control?>();
                if (dev.Txt("username") != "") badges.Add(U.Badge(dev.Txt("username")));
                if (dev.Txt("division") != "") badges.Add(U.Badge(DivisionLabel(dev.Txt("division")), "info"));
                if (dev["battery"] != null && dev.Num("battery") >= 0) badges.Add(U.Badge($"{dev.Num("battery")}% battery"));
                if (dev.Txt("wifi_ssid") != "") badges.Add(U.Badge($"Wi-Fi: {dev.Txt("wifi_ssid")}", "info"));
                if (dev.IsOn("is_device_owner")) badges.Add(U.Badge("Device Owner", "ok"));
                if (dev.IsOn("is_default_launcher")) badges.Add(U.Badge("Default Home", "ok"));
                if (dev.Txt("mdm") == "headwind") badges.Add(U.Badge("Headwind build", "info"));
                if (dev.Txt("mdm") == "nexus+headwind") badges.Add(U.Badge("Headwind also installed", "warn"));
                if (badges.Count > 0) p.Row(badges.ToArray());

                var divOpts = new List<(string id, string label)> { ("", "No division") };
                divOpts.AddRange(Divisions.Select(d => (d.key, d.label)));
                p.Row(
                    U.Small("Rename", () => Form.Open("Rename device", new[] { F.Text("label", "Name", lbl).Req() }, "Save", async v =>
                    {
                        await UpdateLauncherDevice(id, v.Txt("label").Trim(), new JsonObject { ["label"] = v.Txt("label").Trim() });
                        return "";
                    }, 380), "lucide:pencil"),
                    U.Small(dev.Txt("username") != "" ? $"Person: {dev.Txt("username")}" : "Assign person…",
                        () => Form.Open($"Assign person · {lbl}", new[] { F.Person("username", "Person", dev.Txt("username")) }, "Save", async v =>
                        {
                            await UpdateLauncherDevice(id, lbl, new JsonObject { ["username"] = v.Txt("username") });
                            return "";
                        }, 420), "lucide:user"),
                    U.Select(dev.Txt("division"), divOpts, dv => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["division"] = dv }), 160),
                    U.Btn(dev.IsOn("kiosk_mode") ? "Kiosk mode: on" : "Kiosk mode: off",
                        () => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["kiosk_mode"] = !dev.IsOn("kiosk_mode") }),
                        dev.IsOn("kiosk_mode") ? "lucide:lock" : "", dev.IsOn("kiosk_mode") ? "sm primary" : "sm", !busy),
                    U.Btn((perms.IsOn("block_system_panel") ? "✓ " : "✕ ") + "Block phone's own pull-down", () =>
                    {
                        var np = perms.DeepClone() as JsonObject ?? new JsonObject();
                        np["block_system_panel"] = !perms.IsOn("block_system_panel");
                        _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["permissions"] = np });
                    }, "", perms.IsOn("block_system_panel") ? "sm primary" : "sm", !busy),
                    U.Small($"PIN: {dev.Txt("admin_pin", "2468")}", () => Form.Open($"Admin PIN · {lbl}", new[]
                    {
                        F.Text("pin", "Admin PIN", dev.Txt("admin_pin", "2468")).Req(),
                    }, "Save", async v =>
                    {
                        await UpdateLauncherDevice(id, lbl, new JsonObject { ["admin_pin"] = v.Txt("pin").Trim() });
                        return "";
                    }, 360)),
                    U.Small("Remove", () => Ask("Remove device", $"Remove {lbl} from the list?", "Remove", async () =>
                    {
                        _lBusy = id;
                        await Do($"/api/launcher/devices/{Uri.EscapeDataString(id)}", null, "Removed device", "DELETE", false);
                        _lBusy = "";
                        await LoadLauncher();
                        Redraw();
                    }), "lucide:trash", "danger"));

                // Remote commands (DeviceRemote)
                DrawDeviceRemote(p, id, lbl, dev.IsOn("remote_control"));

                // Profile, info, files (DeviceMdmExtras)
                DrawDeviceMdmExtras(p, id, lbl, dev.Txt("profile"));

                p.Row(
                    U.Btn((dev.IsOn("hide_status_bar") ? "✓ " : "✕ ") + "Hide Android's status bar & quick settings",
                        () => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["hide_status_bar"] = !dev.IsOn("hide_status_bar") }),
                        "", dev.IsOn("hide_status_bar") ? "sm primary" : "sm", !busy),
                    U.Btn((dev.IsOn("remote_control") ? "✓ " : "✕ ") + "IT may tap/type during screen share",
                        () => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["remote_control"] = !dev.IsOn("remote_control") }),
                        "", dev.IsOn("remote_control") ? "sm primary" : "sm", !busy));

                var locItems = new List<Control?>
                {
                    U.Btn($"Location sharing: {(dev.IsOn("track_location") ? "on" : "off")}",
                        () => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["track_location"] = !dev.IsOn("track_location") }),
                        "lucide:map-pin", dev.IsOn("track_location") ? "sm primary" : "sm", !busy),
                };
                if (dev.IsOn("track_location"))
                {
                    var ts = dev.Num("track_seconds") > 0 ? dev.Num("track_seconds").ToString() : "30";
                    var li = dev.Num("location_interval") > 0 ? dev.Num("location_interval").ToString() : "15";
                    locItems.Add(U.Select(ts, new[] { ("10", "Moving: every 10 s"), ("30", "Moving: every 30 s"), ("60", "Moving: every minute"), ("120", "Moving: every 2 min"), ("300", "Moving: every 5 min") },
                        v => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["track_seconds"] = int.Parse(v) }), 170));
                    locItems.Add(U.Select(li, new[] { ("5", "Still: every 5 min"), ("15", "Still: every 15 min"), ("30", "Still: every 30 min"), ("60", "Still: every hour") },
                        v => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["location_interval"] = int.Parse(v) }), 160));
                    locItems.Add(U.Small("History & routes", () => Go?.Invoke($"/manage/launcher-map?tab=history&device={Uri.EscapeDataString(id)}"), "lucide:route"));
                }
                var invCount = dev.Rows("inventory").Count;
                locItems.Add(U.M(dev["inventory"] != null ? $"{invCount} apps reported {(dev.Dbl("inventory_at") > 0 ? Fmt.Ago(dev.Dbl("inventory_at").ToString(System.Globalization.CultureInfo.InvariantCulture)) : "")}" : "App list not reported yet", 12));
                p.Row(locItems.ToArray());

                p.Row(
                    dev.IsOn("track_location") || dev["last_location"] != null
                        ? U.Small(_lOpenLoc.Contains(id) ? "Hide location" : "Location", () => { if (!_lOpenLoc.Add(id)) _lOpenLoc.Remove(id); Redraw(); }, "lucide:map-pin")
                        : null,
                    U.Small(_lOpenCtl.Contains(id) ? "Hide controls" : "What people can see and change on this device",
                        () => { if (!_lOpenCtl.Add(id)) _lOpenCtl.Remove(id); Redraw(); }),
                    U.Small(_lOpenApps.Contains(id) ? "Hide apps" : "Apps on this device",
                        () => { if (!_lOpenApps.Add(id)) _lOpenApps.Remove(id); Redraw(); }));

                if (_lOpenLoc.Contains(id))
                {
                    var last = dev["last_location"];
                    p.Row(
                        U.M(last != null ? $"Last location {Fmt.Ago(last.Dbl("t").ToString(System.Globalization.CultureInfo.InvariantCulture))}" : "No location reported yet", 12),
                        last != null ? U.Small("Open map", () => Native.Launch.External($"https://www.openstreetmap.org/?mlat={last.Dbl("lat")}&mlon={last.Dbl("lon")}#map=16/{last.Dbl("lat")}/{last.Dbl("lon")}"), "lucide:external-link") : null,
                        U.Small("Open in the browser", () => OpenWeb("/manage/launcher"), "lucide:globe"));
                }

                if (_lOpenCtl.Contains(id))
                    DrawControlsMatrix(p, dev["controls"] as JsonObject ?? new JsonObject(), _lDefaults?["controls"] as JsonObject ?? new JsonObject(), busy,
                        patch => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["controls"] = patch }));

                if (_lOpenApps.Contains(id))
                {
                    DrawAppRules(p, dev.Rows("inventory"), dev["app_rules"] as JsonObject ?? new JsonObject(), dev.Txt("app_mode"), true, busy,
                        r => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["app_rules"] = r }),
                        m => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["app_mode"] = m }));
                    p.H("Required on this device");
                    DrawRequiredApps(p, dev.Rows("required_apps"), busy,
                        l => _ = UpdateLauncherDevice(id, lbl, new JsonObject { ["required_apps"] = l }));
                }
            });
        }
    }

    // ---------------------------------------------------------------- LauncherExtras: ControlsMatrix, AppRules, RequiredApps
    void DrawControlsMatrix(U p, JsonObject values, JsonObject? inherited, bool busy, Action<JsonObject> onChange)
    {
        if (_lCatalog.Count == 0) { p.Faint("No control catalog loaded."); return; }
        foreach (var g in _lCatalog.GroupBy(c => c.Txt("group")))
        {
            var gName = g.Key;
            p.H(gName, gName.StartsWith("System") ? "enforced by Android only when NEXUS-GRID is Device Owner" : "");
            foreach (var c in g)
            {
                var key = c.Txt("key");
                var own = values.Txt(key);
                var baseLv = inherited?.Txt(key) is { Length: > 0 } b ? b : c.Txt("default");
                var levels = c.List("levels").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                var opts = new List<(string id, string label)>();
                if (inherited != null) opts.Add(("", $"Default · {(CtlLvLabel.TryGetValue(baseLv, out var bl) ? bl : baseLv)}"));
                opts.AddRange(levels.Select(l => (l, CtlLvLabel.TryGetValue(l, out var ll) ? ll : l)));
                var cur = inherited != null ? own : (own != "" ? own : baseLv);
                p.Item(c.Txt("label"), "", null, null, U.Seg(cur, v =>
                {
                    if (busy) return;
                    onChange(new JsonObject { [key] = v });
                }, opts.ToArray()));
            }
        }
    }

    void DrawAppRules(U p, List<JsonNode> inventory, JsonObject rules, string mode, bool inheritMode, bool busy, Action<JsonObject> onRules, Action<string> onMode)
    {
        var modeOpts = new List<(string id, string label)>();
        if (inheritMode) modeOpts.Add(("inherit", "Same as default"));
        modeOpts.Add(("all", "All apps allowed (except hidden / blocked)"));
        modeOpts.Add(("allowlist", "Only apps marked Show (allow-list)"));
        var curMode = mode != "" ? mode : (inheritMode ? "inherit" : "all");

        p.Bar(
            U.RowOf(U.M("Mode", 12), U.Select(curMode, modeOpts, onMode, 260),
                U.Small((_appSys ? "✓ " : "") + "System apps", () => { _appSys = !_appSys; Redraw(); })),
            p.Search("lx-app-q", "Find an app…", _appQ, s => { _appQ = s; Redraw(); }, 220));

        var known = new Dictionary<string, JsonNode>();
        foreach (var a in inventory) known[a.Txt("pkg")] = a;
        foreach (var kv in rules)
            if (!known.ContainsKey(kv.Key))
                known[kv.Key] = new JsonObject { ["pkg"] = kv.Key, ["label"] = kv.Key };

        var ql = _appQ.Trim().ToLowerInvariant();
        var list = known.Values
            .Where(a => (_appSys || !a.IsOn("system") || rules.ContainsKey(a.Txt("pkg"))) &&
                (ql == "" || $"{a.Txt("label")} {a.Txt("pkg")}".ToLowerInvariant().Contains(ql)))
            .OrderBy(a => a.Txt("label"), StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        p.Scroller(260, sc =>
        {
            if (list.Count == 0) { sc.Faint("No apps reported yet - the device sends its app list on the next sync."); return; }
            foreach (var a in list)
            {
                var pkg = a.Txt("pkg");
                var cur = rules.Txt(pkg);
                var sub = pkg + (a.Txt("version") != "" ? $" · {a.Txt("version")}" : "") + (a.IsOn("system") ? " · system" : "");
                sc.Item(a.Txt("label"), sub, null, null, U.Seg(cur, v => { if (!busy) onRules(new JsonObject { [pkg] = v }); }, AppStates));
            }
        });

        p.Add(U.Small("Add rule by package name", () => Form.Open("Block an app", new[]
        {
            F.Text("pkg", "Package name", "", "e.g. com.facebook.katana").Req(),
        }, "Block it", v =>
        {
            var pkg = v.Txt("pkg").Trim();
            if (!Regex.IsMatch(pkg, @"^[A-Za-z0-9_.]{2,160}$")) return Task.FromResult("Invalid package name.");
            onRules(new JsonObject { [pkg] = "block" });
            return Task.FromResult("");
        }, 420), "lucide:plus"));
    }

    void DrawRequiredApps(U p, List<JsonNode> list, bool busy, Action<JsonArray> onSave)
    {
        if (list.Count == 0) p.Faint("None");
        else
        {
            p.Row(list.Select(r =>
            {
                var pkg = r.Txt("pkg");
                var nm = r.Txt("name") != "" ? r.Txt("name") : pkg;
                var kind = r.Txt("url") != "" ? "APK" : "Play";
                return (Control?)U.Small($"{nm} ({kind}) ×", () =>
                {
                    if (busy) return;
                    var arr = new JsonArray();
                    foreach (var x in list.Where(x => x.Txt("pkg") != pkg)) arr.Add(x.DeepClone());
                    onSave(arr);
                });
            }).ToArray());
        }
        p.Add(U.Small("Add required app", () => Form.Open("Add required app", new[]
        {
            F.Text("pkg", "Package", "", "e.g. com.google.android.apps.authenticator2").Req(),
            F.Text("name", "Name", "", "Optional display name"),
            F.Text("url", "HTTPS APK link (optional)", "", "https://…"),
        }, "Add", v =>
        {
            var pkg = v.Txt("pkg").Trim();
            var url = v.Txt("url").Trim();
            if (!Regex.IsMatch(pkg, @"^[A-Za-z0-9_.]{2,160}$")) return Task.FromResult("Invalid package name.");
            if (url != "" && !url.StartsWith("https://")) return Task.FromResult("APK link must start with https://.");
            var arr = new JsonArray();
            foreach (var x in list.Where(x => x.Txt("pkg") != pkg)) arr.Add(x.DeepClone());
            arr.Add(new JsonObject { ["pkg"] = pkg, ["name"] = v.Txt("name").Trim(), ["url"] = url });
            onSave(arr);
            return Task.FromResult("");
        }, 460), "lucide:plus"));
        p.Faint("Managed devices (Device Owner) install APK links silently and can't uninstall required apps; other phones get an install button on their Android apps page.");
    }

    // ---------------------------------------------------------------- NexusMdm: DeviceMdmExtras (profile, info, files)
    void DrawDeviceMdmExtras(U p, string id, string name, string profile)
    {
        var profOpts = new List<(string id, string label)> { ("", "— custom —") };
        profOpts.AddRange(_lProfiles.Select(pn => (pn, pn)));
        p.Row(
            U.M("Profile", 12),
            U.Select(profile, profOpts, next =>
            {
                if (next == "" || next == profile) return;
                Ask($"Move {name} to {next}?", "Its rules are replaced by the profile's. The phone updates at its next sync.", "Move", async () =>
                {
                    var (r, err, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/profile", new JsonObject { ["profile"] = next });
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    Overlay.I.Toast(r.Txt("message", "Moved"));
                    _ = Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/command", new JsonObject { ["op"] = "sync" });
                    await LoadLauncher();
                    Redraw();
                }, false);
            }, 170),
            U.Small("Device info", () => _ = OpenDeviceInfoDrawer(id, name), "lucide:info"),
            U.Small("Files", () => _ = OpenDeviceFilesDrawer(id, name, Api.User.IsOn("superadmin")), "lucide:folder"));
    }

    async Task OpenDeviceInfoDrawer(string id, string name)
    {
        JsonNode? d = null;
        string err = "";
        Action? redraw = null;
        redraw = Drawer($"Device info · {name}", "", u =>
        {
            if (err != "") { u.Note(err, "crit"); return; }
            if (d == null) { u.Faint("Loading device info…"); return; }
            string Yes(string k) => d[k] == null ? "—" : d.IsOn(k) ? "Yes" : "No";
            var ips = string.Join(", ", d.List("ip").Select(x => x?.ToString() ?? "").Where(x => x != ""));
            u.Kv(
                ("Model", $"{d.Txt("manufacturer")} {d.Txt("model")}".Trim()),
                ("Android", $"{d.Txt("android")} (SDK {d.Txt("sdk")}) · patch {d.Txt("security_patch")}"),
                ("Build", d.Txt("build", "—")),
                ("Serial", d.Txt("serial", "—")),
                ("Android ID", d.Txt("android_id", "—")),
                ("NEXUS-GRID app", d.Txt("nexus_version", "—")),
                ("Managed (device owner)", Yes("device_owner")),
                ("Kiosk on", Yes("kiosk")),
                ("Remote control service", Yes("control_service")),
                ("All files access", Yes("files_access")),
                ("Battery", $"{d.Txt("battery_pct")}%{(d.IsOn("charging") ? " · charging" : "")} · {d.Txt("battery_temp_c")} °C · {d.Txt("battery_health")}"),
                ("Storage", $"{Fmt.Bytes(d.Dbl("storage_free"))} free of {Fmt.Bytes(d.Dbl("storage_total"))}"),
                ("Memory", $"{Fmt.Bytes(d.Dbl("ram_free"))} free of {Fmt.Bytes(d.Dbl("ram_total"))}"),
                ("Screen on", Yes("screen_on")),
                ("Battery saver", Yes("power_saver")),
                ("Up since", d.Dbl("uptime_s") > 0 ? $"{Math.Round(d.Dbl("uptime_s") / 3600.0)} h" : "—"),
                ("Network", d.Txt("network", "—")),
                ("Wi-Fi", $"{Yes("wifi_on")}{(d.Txt("wifi_ssid") != "" ? $" · {d.Txt("wifi_ssid")} · {d.Txt("wifi_rssi")} dBm · {d.Txt("wifi_link_mbps")} Mbps" : "")}"),
                ("IP addresses", ips != "" ? ips : "—"),
                ("Mobile carrier", $"{d.Txt("carrier", "—")}{(d.Txt("sim_country") != "" ? $" ({d.Txt("sim_country").ToUpperInvariant()})" : "")}{(d.IsOn("roaming") ? " · roaming" : "")}"),
                ("Airplane mode", Yes("airplane")),
                ("Bluetooth", Yes("bluetooth_on")),
                ("Location", Yes("location_on")),
                ("Apps", $"{d.Txt("apps_user")} installed by users · {d.Txt("apps_total")} total"));
        }, 640);

        var (res, e, _) = await Api.Call("GET", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/info");
        if (e != "") err = e; else d = res;
        redraw?.Invoke();
    }

    async Task OpenDeviceFilesDrawer(string id, string name, bool canWrite)
    {
        string path = "/", err = "";
        JsonNode? d = null;
        Action? redraw = null;

        string Join(string n) => (path.EndsWith("/") ? path : path + "/") + n;

        async Task LoadDir(string p)
        {
            err = "";
            d = null;
            redraw?.Invoke();
            var (res, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "list", ["path"] = p });
            if (e != "") err = e;
            else { d = res; path = res.Txt("path", p); }
            redraw?.Invoke();
        }

        async Task SaveLocalFile(string fileName)
        {
            var (res, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "read", ["path"] = Join(fileName) });
            if (e != "") { Overlay.I.Toast(e, true); return; }
            try
            {
                var bytes = Convert.FromBase64String(res.Txt("data"));
                var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads");
                System.IO.Directory.CreateDirectory(dir);
                var target = System.IO.Path.Combine(dir, fileName);
                System.IO.File.WriteAllBytes(target, bytes);
                Overlay.I.Toast($"Saved in Downloads: {fileName}", false, "Open", () => OS.ShellOpen(target));
            }
            catch { Overlay.I.Toast("Could not save file.", true); }
        }

        async Task EditTextFile(string fileName)
        {
            var fp = Join(fileName);
            var (res, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "read", ["path"] = fp });
            if (e != "") { Overlay.I.Toast(e, true); return; }
            string text;
            try { text = Encoding.UTF8.GetString(Convert.FromBase64String(res.Txt("data"))); }
            catch { Overlay.I.Toast("Could not decode text file.", true); return; }
            Form.Open($"Edit {fp}", new[] { F.Area("text", "Content", text) }, "Save to phone", async v =>
            {
                var b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(v.Txt("text")));
                var (_, err2, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "write", ["path"] = fp, ["data"] = b64 });
                if (err2 != "") return err2;
                Overlay.I.Toast("Saved on the phone");
                await LoadDir(path);
                return "";
            }, 700);
        }

        redraw = Drawer($"Files · {name}", "The phone shows a notice when IT opens its files.", u =>
        {
            var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
            var nav = new List<Control?>
            {
                U.Btn("Up", () => _ = LoadDir(parts.Length > 1 ? "/" + string.Join("/", parts[..^1]) : "/"), "lucide:arrow-left", "sm", path != "/"),
                U.Small("Phone storage", () => _ = LoadDir("/")),
            };
            for (int i = 0; i < parts.Length; i++)
            {
                var target = "/" + string.Join("/", parts[..(i + 1)]);
                nav.Add(U.Small("/ " + parts[i], () => _ = LoadDir(target)));
            }
            nav.Add(U.Small("Refresh", () => _ = LoadDir(path), "lucide:refresh-cw"));
            if (canWrite)
            {
                nav.Add(U.Small("Folder", () => Form.Open("New folder", new[] { F.Text("name", "Folder name").Req() }, "Create", async v =>
                {
                    var (_, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "mkdir", ["path"] = Join(v.Txt("name").Trim()) });
                    if (e != "") return e;
                    Overlay.I.Toast("Folder created");
                    await LoadDir(path);
                    return "";
                }, 380), "lucide:plus"));
                nav.Add(U.Primary("Upload", () => Form.Open("Upload file", new[] { F.File("file", "File").Req() }, "Upload", async v =>
                {
                    var up = ReadUpload(v.Txt("file"), 10);
                    if (up == null) return "Could not read file (max 10 MB).";
                    var (_, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "write", ["path"] = Join(up.Txt("name")), ["data"] = up.Txt("data") });
                    if (e != "") return e;
                    Overlay.I.Toast($"{up.Txt("name")} uploaded");
                    await LoadDir(path);
                    return "";
                }, 420), "lucide:upload"));
            }
            u.Row(nav.ToArray());
            if (d != null && d.Dbl("total") > 0)
                u.Faint($"{Fmt.Bytes(d.Dbl("free"))} free of {Fmt.Bytes(d.Dbl("total"))}");

            if (err != "") { u.Note(err, "crit"); return; }
            if (d == null) { u.Faint("Loading files…"); return; }
            var items = d.Rows("items");
            if (items.Count == 0) { u.Empty("Empty folder"); return; }

            u.Items(items, (ui, it) =>
            {
                var fn = it.Txt("name");
                bool isDir = it.IsOn("dir");
                bool isText = !isDir && it.Dbl("size") < 1024 * 1024 && Regex.IsMatch(fn, @"\.(txt|log|json|xml|csv|md|ini|conf|cfg|properties|html?|js|css|yml|yaml)$", RegexOptions.IgnoreCase);
                var sub = Fmt.Join(isDir ? "Folder" : Fmt.Bytes(it.Dbl("size")),
                    it.Dbl("modified") > 0 ? Fmt.When(it.Dbl("modified").ToString(System.Globalization.CultureInfo.InvariantCulture)) : "");
                ui.Item(fn, sub, Icons.Rect(isDir ? "lucide:folder" : "lucide:file", 16, Tokens.P.Muted),
                    () => { if (isDir) _ = LoadDir(Join(fn)); else _ = SaveLocalFile(fn); },
                    !isDir ? U.Small("Download", () => _ = SaveLocalFile(fn), "lucide:download") : null,
                    canWrite && isText ? U.Small("Edit", () => _ = EditTextFile(fn), "lucide:pencil") : null,
                    canWrite ? U.Small("Rename", () => Form.Open($"Rename {fn}", new[] { F.Text("to", "New name", fn).Req() }, "Rename", async v =>
                    {
                        var nv = v.Txt("to").Trim();
                        if (nv == "" || nv == fn) return "";
                        var (_, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "rename", ["path"] = Join(fn), ["to"] = Join(nv) });
                        if (e != "") return e;
                        Overlay.I.Toast("Renamed");
                        await LoadDir(path);
                        return "";
                    }, 380)) : null,
                    canWrite ? U.Small("Delete", () => Ask($"Delete {fn}?",
                        isDir ? "The folder and everything in it is deleted from the phone." : "The file is deleted from the phone.",
                        "Delete", async () =>
                        {
                            var (_, e, _) = await Api.Call("POST", $"/api/launcher/devices/{Uri.EscapeDataString(id)}/files", new JsonObject { ["op"] = "delete", ["path"] = Join(fn) });
                            if (e != "") Overlay.I.Toast(e, true);
                            else { Overlay.I.Toast("Deleted"); await LoadDir(path); }
                        }), "lucide:trash", "danger") : null);
            });
            u.Faint(canWrite ? "Every change is logged." : "Only the superadmin can change files.");
        }, 780);

        await LoadDir("/");
    }
}
