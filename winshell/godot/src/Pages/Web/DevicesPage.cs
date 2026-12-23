// Device 360 & directory (web: pages/Devices.tsx): Windows PCs, Android tablets, VPN devices and Snipe-IT inventory items.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/devices", Staff = true)]
[Route("/devices/*", Staff = true)]
public partial class DevicesPage : Live
{
    protected override string Title => "Devices";
    protected override string HeadIcon => "lucide:laptop";

    static readonly Dictionary<string, (string icon, string color, string label)> KindMap = new()
    {
        ["windows"] = ("monitor", "#64d2ff", "Windows PC"),
        ["android"] = ("smartphone", "#30d158", "Android tablet"),
        ["vpn"] = ("shield", "#5e5ce6", "VPN device"),
        ["asset"] = ("box", "#ffd60a", "Inventory item"),
    };

    string _q = "", _k = "all", _f = "all", _swq = "", _focus = "";
    bool IsDetail => Path.Split('?')[0].TrimEnd('/') != "/devices";

    protected override Task Load() => IsDetail
        ? Get("d", $"/api/devices/{Uri.EscapeDataString(Id)}")
        : Get("d", "/api/devices");

    static string IconOf(JsonNode x)
    {
        var kind = x.Txt("kind");
        if (kind == "asset") return MyAssetsPage.ItemIcon(x);
        if (kind == "windows" && x.IsOn("server")) return "server";
        return KindMap.TryGetValue(kind, out var km) ? km.icon : "box";
    }

    static bool Truthy(JsonNode? n)
    {
        if (n == null) return false;
        if (n is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out var b)) return b;
            if (jv.TryGetValue<string>(out var s)) return s.Length > 0;
            if (jv.TryGetValue<double>(out var d)) return d != 0;
        }
        return true;
    }

    static string Gb(double b) => b > 0 ? $"{Math.Round(b / Math.Pow(2, 30))} GB" : "—";
    static string Dur(double s) => s <= 0 ? "—" : s > 86400
        ? $"{(int)(s / 86400)} d {(int)((s % 86400) / 3600)} h"
        : $"{(int)(s / 3600)} h {(int)((s % 3600) / 60)} min";

    protected override void View(U u)
    {
        if (IsDetail) ViewDetail(u);
        else ViewDirectory(u);
    }

    void ViewDirectory(U u)
    {
        var d = D["d"];
        var devs = d.Rows("devices");
        u.Header("Devices",
            "Every computer, tablet, VPN device and inventory item · open one to see it across MDM, VPN, Snipe-IT, the network, its owner and tickets",
            "lucide:laptop");

        var tileControls = new List<Control>();
        foreach (var (kind, info) in KindMap)
        {
            var kd = kind;
            int cnt = devs.Count(x => x.Txt("kind") == kd);
            int online = devs.Count(x => x.Txt("kind") == kd && x.IsOn("online"));
            var kc = Tokens.Hex(info.color);
            bool active = _k == kd;
            tileControls.Add(DeviceKpiTile(info.label + "s", cnt.ToString(),
                kd == "asset" ? "not managed by MDM" : $"{online} online",
                info.icon, kc, active,
                () => { _k = _k == kd ? "all" : kd; Redraw(); }));
        }
        int linked = devs.Count(x => x.Txt("kind") != "asset" && Truthy(x["links"]?["asset"]));
        int managed = devs.Count(x => x.Txt("kind") is "windows" or "android");
        tileControls.Add(DeviceKpiTile("Linked to Snipe-IT", linked.ToString(), $"of {managed} managed devices", "link", null, false, null));
        u.Tiles(tileControls, 150);

        int unplaced = d.Num("unplaced");
        if (unplaced > 0)
            u.Faint($"You see your own companies' devices. {unplaced} more aren't linked to a company yet; an admin can link them in Assets.");

        if (d?["errors"] is JsonObject errs && errs.Count > 0)
            u.Note("Some services didn't answer: " + string.Join(" · ", errs.Select(kv => $"{kv.Key} ({kv.Value})")), "warn");

        var ql = _q.Trim().ToLowerInvariant();
        var shown = devs.Where(x =>
            (_k == "all" || x.Txt("kind") == _k) &&
            (_f == "all" || (_f switch
            {
                "online" => x.IsOn("online"),
                "offline" => x["online"] != null && !x.IsOn("online"),
                "nosnipe" => x.Txt("kind") != "asset" && x.Txt("kind") != "vpn" && !Truthy(x["links"]?["asset"]),
                "issues" => x.Num("issues") > 0 || (x["disk_free_pct"] != null && x.Dbl("disk_free_pct") < 15) || (x["battery"] != null && x.Dbl("battery") < 20),
                _ => true,
            })) &&
            (ql == "" || $"{x.Txt("name")} {x.Txt("model")} {x.Txt("serial")} {x.Txt("user")} {x.Txt("ip")} {x.Txt("asset_tag")} {x.Txt("os")}".ToLowerInvariant().Contains(ql)))
            .OrderByDescending(x => x.IsOn("online"))
            .ThenBy(x => x.Txt("name"), StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        u.Panel("", "", p =>
        {
            var sb = p.Search("q", "Search name, serial, tag, user, IP, model…", _q, s => { _q = s; Redraw(); }, 220);
            sb.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            p.Bar(sb,
                U.Seg(_f, f => { _f = f; Redraw(); },
                    ("all", "All"), ("online", "Online"), ("offline", "Offline"), ("issues", "Needs attention"), ("nosnipe", "Not in Snipe-IT")),
                U.M($"{shown.Count} shown"));
        });

        if (shown.Count == 0) { u.EmptyBox("Nothing matches.", "lucide:laptop"); return; }

        u.Grid(280, shown.Take(300).Select(x => u.Card(c =>
        {
            var kind = x.Txt("kind");
            var info = KindMap.TryGetValue(kind, out var km) ? km : (icon: "box", color: "#ffd60a", label: kind);
            var kc = Tokens.Hex(info.color);
            bool hasOnline = x["online"] != null;
            bool on = x.IsOn("online");

            var row = K.H(12);
            var iconBox = K.Panel(K.Box(Tokens.With(kc, P.Dark ? 0.18f : 0.12f), 11, Tokens.With(kc, 0.35f)),
                new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }.With(Icons.Rect(IconOf(x), 20, kc)));
            iconBox.CustomMinimumSize = new Vector2(44, 44);
            iconBox.SizeFlagsVertical = SizeFlags.ShrinkCenter;
            if (hasOnline)
            {
                var dot = U.Dot(on ? "ok" : "", 9);
                dot.Position = new Vector2(34, 34);
                var wrap = new Control { CustomMinimumSize = new Vector2(44, 44), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore };
                wrap.AddChild(iconBox);
                wrap.AddChild(dot);
                row.AddChild(wrap);
            }
            else row.AddChild(iconBox);

            var body = K.V(4);
            body.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            body.AddChild(U.T(x.Txt("name"), 14, 650).Ellipsis());
            body.AddChild(K.Text(Fmt.Join(x.Txt("model"), x.Txt("os")) is { Length: > 0 } sub ? sub : info.label, 12, P.Muted).Ellipsis());
            body.AddChild(U.RowOf(
                x.Txt("user") is { Length: > 0 } us ? U.Badge(us) : null,
                x.Txt("asset_tag") is { Length: > 0 } tg ? U.Badge(tg, "info") : null,
                Truthy(x["links"]?["vpn"]) && kind != "vpn" ? U.Badge("VPN") : null,
                x["disk_free_pct"] != null && x.Dbl("disk_free_pct") < 15 ? U.Badge($"disk {x.Num("disk_free_pct")}% free", "crit") : null,
                x["battery"] != null ? U.Badge($"{x.Num("battery")}%", x.Dbl("battery") < 20 ? "crit" : "") : null,
                x.Num("issues") > 0 ? U.Badge($"{x.Num("issues")} issue(s)", "warn") : null));
            row.AddChild(body);
            c.Add(row);
        }, () => Go?.Invoke($"/devices/{Uri.EscapeDataString(x.Txt("id"))}"))));

        if (shown.Count > 300) u.EmptyBox($"{shown.Count - 300} more — narrow the search.");
    }

    static Control DeviceKpiTile(string label, string value, string hint, string icon, Color? tint, bool active, Action? click)
    {
        var c = tint ?? P.Accent;
        var bg = active ? Tokens.Mix(P.Glass, c, 0.16f) : tint != null ? Tokens.Mix(P.Glass, c, 0.06f) : P.Glass;
        var bd = active ? c : tint != null ? Tokens.With(c, 0.32f) : P.Line;
        var v = K.V(4);
        var top = K.H(6);
        var ic = K.Panel(K.Box(Tokens.With(c, 0.18f), 6, Tokens.With(c, 0.35f)),
            new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }.With(Icons.Rect(icon, 13, c)));
        ic.CustomMinimumSize = new Vector2(22, 22);
        top.AddChild(ic);
        top.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        v.AddChild(top);
        v.AddChild(K.Text(value, 24, tint != null ? Tokens.Mix(c, P.Text, 0.28f) : P.Text, 700).Ellipsis());
        if (hint != "") v.AddChild(K.Text(hint, 11.5f, P.Muted).Ellipsis());
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 14, 12),
            Hover = click == null ? null : K.Box(Tokens.Mix(P.Glass, c, 0.12f), 12, c, 1, 14, 12),
            Click = click,
        };
        if (click == null) h.MouseDefaultCursorShape = CursorShape.Arrow;
        h.AddChild(v);
        return h;
    }

    void ViewDetail(U u)
    {
        var d = D["d"];
        var v = d?["device"];
        if (v == null)
        {
            u.Header("Device", "", "lucide:laptop");
            u.EmptyBox("Device not found.", "lucide:laptop");
            return;
        }

        var a = d?["asset"];
        var s = d?["sources"];
        var fl = s?["fleet"]?["data"];
        var kind = v.Txt("kind");
        var kInfo = KindMap.TryGetValue(kind, out var km) ? km : (icon: "box", color: "#ffd60a", label: "Inventory item");
        var kLabel = kInfo.label;
        var kColor = Tokens.Hex(kInfo.color);
        var owners = d.Rows("owners");
        var policies = fl.Rows("policies");
        var failing = policies.Where(p => p.Txt("response") == "fail").ToList();
        var vulnCnt = fl.Num("vuln_count");

        u.Header(v.Txt("name"), Fmt.Join(kLabel, v.Txt("model"), v.Txt("os")), IconOf(v));

        // Hero panel with Orbit diagram on the right
        var orbitNodes = new List<DevicesOrbit.OrbitNode>
        {
            new("mdm", kind == "android" ? "Android MDM" : "Windows MDM", kind == "android" ? "smartphone" : "monitor", Tokens.Hex("#64d2ff"), kind is "windows" or "android" ? 1 : 0),
            new("inv", "Snipe-IT", "box", Tokens.Hex("#ffd60a"), a != null ? 1 : 0),
            new("owner", "Owner", "user", Tokens.Hex("#ff9f0a"), owners.Count),
            new("vpn", "VPN", "shield", Tokens.Hex("#5e5ce6"), d?["vpn"] != null ? 1 : 0),
            new("net", "Network", "network", Tokens.Hex("#30d158"), d?["network"] != null ? 1 : 0),
            new("tickets", "Tickets", "ticket", Tokens.Hex("#ff6ad5"), s?["tickets"]?.IsOn("ok") == true ? s["tickets"].Rows("data").Count : -1),
            new("soft", "Software", "layers", Tokens.Hex("#b45ae8"), fl?["software_count"] != null ? fl.Num("software_count") : (kind == "windows" ? -1 : 0)),
        };
        float orbitHue = kind == "windows" ? 200 : kind == "android" ? 140 : kind == "vpn" ? 245 : 50;
        var orbitCenter = kind == "windows" ? "PC" : kind == "android" ? "TAB" : kind == "vpn" ? "VPN" : "IT";

        u.Panel("", "", p =>
        {
            p.Cols(new[] { 1.45f, 1f }, left =>
            {
                var idRow = K.H(14);
                var iconWrap = new Control { CustomMinimumSize = new Vector2(68, 68), SizeFlagsVertical = SizeFlags.ShrinkBegin, MouseFilter = MouseFilterEnum.Ignore };
                var bigIc = K.Panel(K.Box(Tokens.With(kColor, P.Dark ? 0.2f : 0.12f), 16, Tokens.With(kColor, 0.45f), 2),
                    new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }.With(Icons.Rect(IconOf(v), 36, kColor)));
                bigIc.CustomMinimumSize = new Vector2(68, 68);
                iconWrap.AddChild(bigIc);
                if (v["online"] != null)
                {
                    var dot = U.Dot(v.IsOn("online") ? "ok" : "", 12);
                    dot.Position = new Vector2(54, 54);
                    iconWrap.AddChild(dot);
                }
                idRow.AddChild(iconWrap);

                var who = K.V(6);
                who.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                who.AddChild(U.T(v.Txt("name"), 19, 700));
                who.AddChild(U.M(Fmt.Join(v.Txt("model"), v.Txt("os")) is { Length: > 0 } sub ? sub : kLabel, 13));

                var statusTone = v.IsOn("online") ? "ok" : "";
                var statusText = v.IsOn("online") ? "online" : "offline" + (v.Txt("seen") is { Length: > 0 } sn ? $" · seen {Fmt.Ago(sn)}" : "");
                who.AddChild(U.RowOf(
                    v["online"] != null ? U.Badge(statusText, statusTone) : null,
                    a != null ? U.Badge($"{a.Txt("tag")} · {a.Txt("status")}", "info") : null,
                    v.Txt("group") is { Length: > 0 } grp ? U.Badge(grp) : null,
                    v.Txt("mdm") is { Length: > 0 } mdm ? U.Badge($"MDM {mdm}") : null,
                    failing.Count > 0 ? U.Badge($"{failing.Count} failing polic{(failing.Count > 1 ? "ies" : "y")}", "warn") : null,
                    vulnCnt > 0 ? U.Badge($"{vulnCnt} known vulnerabilit{(vulnCnt > 1 ? "ies" : "y")}", "crit") : null));

                var ipStr = v.Txt("ip") + (v.Txt("public_ip") is { Length: > 0 } pip ? $" · {pip}" : "");
                var ownerStr = owners.Count > 0 ? string.Join(", ", owners.Select(o => o.Txt("name", o.Txt("username")))) : a.Txt("assigned", "—");
                var metricLabel = kind == "android" ? "Battery" : "Disk free";
                var metricVal = kind == "android"
                    ? (v["battery"] != null ? $"{v.Num("battery")}%" : "—")
                    : (v["disk_free_pct"] != null ? $"{v.Num("disk_free_pct")}% · {v.Txt("disk_free_gb")} GB" : "—");
                var facts = K.V(4);
                new U(facts, this).Kv(
                    ("Serial", v.Txt("serial", a.Txt("serial", "—"))),
                    ("IP", ipStr != "" ? ipStr : "—"),
                    ("Used by", ownerStr),
                    (metricLabel, metricVal));
                who.AddChild(facts);

                var desk = v["links"].Txt("desktop");
                var term = v["links"].Txt("terminal");
                var aUrl = a.Txt("url");
                who.AddChild(U.RowOf(
                    desk.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? U.Primary("Remote desktop", () => Native.Launch.External(desk), "lucide:monitor") : null,
                    term.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? U.Small("Terminal", () => Native.Launch.External(term), "lucide:terminal") : null,
                    kind == "windows" ? U.Small("Windows MDM", () => Go?.Invoke($"/consoles/mdm?q={Uri.EscapeDataString(v.Txt("name"))}"), "lucide:arrow-right") : null,
                    kind == "android" ? U.Small("Android MDM", () => Go?.Invoke($"/consoles/android?q={Uri.EscapeDataString(v.Txt("name"))}"), "lucide:arrow-right") : null,
                    aUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? U.Small("Snipe-IT", () => Native.Launch.External(aUrl), "lucide:external-link") : null,
                    a == null && kind is "windows" or "android" ? U.Small("Register in Snipe-IT", () => Go?.Invoke("/consoles/assets?v=unregistered"), "lucide:plus") : null,
                    U.Small("New ticket", () => Go?.Invoke("/tickets?new=ticket"), "lucide:ticket")));

                idRow.AddChild(who);
                left.Add(idRow);
            }, right =>
            {
                right.Add(new DevicesOrbit(orbitCenter, orbitHue, orbitNodes, key =>
                {
                    _focus = key;
                    Redraw();
                }));
            });
        });

        // Windows KPI tiles
        if (kind == "windows")
        {
            var diskTotal = fl?["disk_total"] != null ? Math.Round(fl.Dbl("disk_total")).ToString(CultureInfo.InvariantCulture) : "—";
            int passCount = policies.Count(p => p.Txt("response") == "pass");
            u.Tiles(new[]
            {
                DeviceKpiTile("Disk free", v["disk_free_pct"] != null ? $"{v.Num("disk_free_pct")}%" : "—", $"{v.Txt("disk_free_gb", "—")} GB of {diskTotal} GB", "hard-drive", v["disk_free_pct"] != null && v.Dbl("disk_free_pct") < 15 ? P.Crit : null, false, null),
                DeviceKpiTile("Memory", Gb(v.Dbl("memory")), fl.Num("cores") > 0 ? $"{fl.Num("cores")} cores" : v.Txt("cpu"), "cpu", null, false, null),
                DeviceKpiTile("Up for", Dur(v.Dbl("uptime_s")), fl.Txt("restarted") is { Length: > 0 } rst ? $"restarted {Fmt.Ago(rst)}" : "", "clock", null, false, null),
                DeviceKpiTile("Software", fl.Num("software_count").ToString(), $"{vulnCnt} known vulnerabilities", "layers", null, false, null),
                DeviceKpiTile("Policies", $"{passCount}/{policies.Count}", policies.Count == 0 ? "no policies assigned" : failing.Count > 0 ? $"{failing.Count} failing" : "all passing", "shield-check", failing.Count > 0 ? P.Warn : null, false, null),
            }, 160);
        }

        // Timeline merge
        var tl = new List<(string at, string title, string sub, string tone)>();
        foreach (var h in s?["history"].Rows("data") ?? new())
            tl.Add((h.Txt("at"), $"{h.Txt("action")}{(h.Txt("target") is { Length: > 0 } t ? $" → {t}" : "")}", Fmt.Join("Snipe-IT", h.Txt("by"), h.Txt("note")), "warn"));
        foreach (var h in fl.Rows("activities"))
            tl.Add((h.Txt("at"), h.Txt("type").Replace('_', ' '), Fmt.Join("Fleet", h.Txt("actor")), "info"));
        foreach (var h in s?["maint"].Rows("data") ?? new())
            tl.Add((h.Txt("start"), $"Maintenance: {h.Txt("title")}", Fmt.Join("Maintenance", h.Txt("supplier"), h.Txt("notes")), "accent"));
        var timeline = tl.Where(x => x.at != "").OrderByDescending(x => x.at, StringComparer.Ordinal).Take(30).ToList();

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Inventory (Snipe-IT)", "", p =>
            {
                if (a == null) p.Faint("Not in Snipe-IT" + (kind is "windows" or "android" ? " — register it from Assets → Not registered." : "."));
                else p.Kv(
                    ("Asset tag", a.Txt("tag")),
                    ("Status", a.Txt("status")),
                    ("Category", a.Txt("category")),
                    ("Model", $"{a.Txt("manufacturer")} {a.Txt("model")}".Trim()),
                    ("Assigned to", a.Txt("assigned", "—")),
                    ("Location", a.Txt("location")),
                    ("Purchased", a.Txt("purchase_date")),
                    ("Cost", a.Txt("purchase_cost")),
                    ("Book value", a.Txt("book_value")),
                    ("Warranty until", a.Txt("warranty_expires")),
                    ("Next audit", a.Txt("next_audit")),
                    ("Linked by", a["device"].Txt("matched_by")));
            }, U.Small("Assets", () => Go?.Invoke("/consoles/assets"), "lucide:arrow-right"));

            left.Panel("History", $"{timeline.Count}", p =>
            {
                if (timeline.Count == 0) p.Faint("No history yet.");
                else p.Timeline(timeline.Select(x => (x.title, x.sub, Fmt.Ago(x.at), x.tone)));
            });

            left.Panel("Network", "", p =>
            {
                var net = d?["network"];
                var vpn = d?["vpn"];
                var vpnIps = vpn.List("ips");
                p.Kv(
                    ("IP", v.Txt("ip")),
                    ("Public IP", v.Txt("public_ip")),
                    ("MAC", fl.Txt("mac", net.Txt("mac"))),
                    ("Vendor", net.Txt("vendor")),
                    ("DNS name", net.Txt("dns")),
                    ("Seen by scanner", net != null ? $"{Fmt.Ago(net.Txt("first"))} → {Fmt.Ago(net.Txt("last"))}" : ""),
                    ("VPN", vpn != null ? $"{vpn.Txt("name")} · {(vpnIps.Count > 0 ? vpnIps[0]?.ToString() : "")} · {(vpn.IsOn("online") ? "online" : "offline")}" : ""),
                    ("Time zone", fl.Txt("timezone")));
            }, U.Small("Netscan", () => Go?.Invoke("/consoles/netscan"), "lucide:arrow-right"));

            if (kind == "android")
            {
                left.Panel("Tablet", "", p => p.Kv(
                    ("Phone", v.Txt("phone")),
                    ("IMEI", v.Txt("imei")),
                    ("Configuration", v.Txt("config")),
                    ("Kiosk", v.IsOn("kiosk") ? "yes" : "no"),
                    ("Apps", v.Txt("apps")),
                    ("Public IP", v.Txt("public_ip")),
                    ("Last contact", Fmt.Ago(v.Txt("seen")))),
                    U.Small("Android MDM", () => Go?.Invoke("/consoles/android"), "lucide:arrow-right"));
            }
        }, right =>
        {
            right.Panel("People", "", p =>
            {
                if (owners.Count == 0)
                    p.Faint("No person linked" + (v.List("users").Count > 0 ? $" (signs in: {string.Join(", ", v.List("users").Select(x => x?.ToString() ?? ""))})" : "") + ".");
                else
                    p.Items(owners, (i, o) =>
                    {
                        var ou = o.Txt("username");
                        i.Item(o.Txt("name", ou), Fmt.Join(o.Txt("title"), o.Txt("seen_as") != "" && o.Txt("seen_as") != ou ? $"seen as {o.Txt("seen_as")}" : ""),
                            U.Face(o.Txt("name", ou), ou, 30),
                            () => Go?.Invoke("/people/" + Uri.EscapeDataString(ou)));
                    });
                var signIns = v.List("users").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                if (signIns.Count > 1)
                    p.Faint("Windows sign-ins: " + string.Join(", ", signIns.Take(12)) + (signIns.Count > 12 ? $" +{signIns.Count - 12}" : ""));
            });

            right.Panel("Tickets mentioning it", "", p =>
            {
                var tSrc = s?["tickets"];
                if (tSrc != null && !tSrc.IsOn("ok")) { p.Note($"Unavailable right now — {tSrc.Txt("error")}", "warn"); return; }
                var tix = tSrc.Rows("data");
                if (tix.Count == 0) { p.Faint("No tickets mention it."); return; }
                p.Items(tix, (i, t) => i.Item(t.Txt("title"), Fmt.Join($"#{t.Txt("number")}", t.Txt("customer"), Fmt.Ago(t.Txt("updated"))),
                    null, () => Go?.Invoke($"/tickets?t={t.Txt("id")}"), U.Badge(t.Txt("state"))));
            }, U.Small("Tickets", () => Go?.Invoke("/tickets"), "lucide:arrow-right"));

            if (kind == "windows")
            {
                right.Panel("Security & policies", "", p =>
                {
                    var flSrc = s?["fleet"];
                    if (flSrc != null && !flSrc.IsOn("ok")) { p.Note($"Unavailable right now — {flSrc.Txt("error")}", "warn"); return; }
                    var av = v.Rows("av");
                    if (av.Count > 0)
                        p.Items(av, (i, x) =>
                        {
                            bool okAv = x.IsOn("on") && x.IsOn("updated");
                            i.Item(x.Txt("name"), $"{(x.IsOn("on") ? "on" : "OFF")} · {(x.IsOn("updated") ? "up to date" : "out of date")}",
                                null, null, U.Badge(okAv ? "ok" : "check", okAv ? "ok" : "crit"));
                        });
                    if (policies.Count > 0)
                        p.Items(policies, (i, pol) =>
                        {
                            var pr = pol.Txt("response");
                            i.Item(pol.Txt("name"), pr == "fail" ? pol.Txt("resolution") : "",
                                null, null, U.Badge(pr != "" ? pr : "—", pr == "pass" ? "ok" : pr == "fail" ? "crit" : ""));
                        });
                    var vulns = fl.List("vulns").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                    if (vulns.Count > 0)
                        p.Faint("CVEs: " + string.Join(", ", vulns.Take(12)) + (vulnCnt > 12 ? $" +{vulnCnt - 12}" : ""));
                });

                right.Panel("Software", $"{fl.Num("software_count")} programs", p =>
                {
                    var flSrc = s?["fleet"];
                    if (flSrc != null && !flSrc.IsOn("ok")) { p.Note($"Unavailable right now — {flSrc.Txt("error")}", "warn"); return; }
                    var swSearch = p.Search("swq", $"Search {fl.Num("software_count")} programs…", _swq, sq => { _swq = sq; Redraw(); }, 200);
                    swSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    p.Add(swSearch);
                    var swl = _swq.Trim().ToLowerInvariant();
                    var sw = fl.Rows("software").Where(x => swl == "" || x.Txt("name").ToLowerInvariant().Contains(swl)).Take(40).ToList();
                    p.Items(sw, (i, x) => i.Item(x.Txt("name"), x.Txt("version"), null, null,
                        x.Num("vulns") > 0 ? U.Badge($"{x.Num("vulns")} CVE", "crit") : null), "No programs match.");
                });
            }
        });

        var srcCount = (s as JsonObject)?.Count ?? 0;
        var unavail = (d?["service_errors"] as JsonObject)?.Select(kv => kv.Key).ToList() ?? new();
        u.Faint($"Joined from {srcCount + 4} services in {d.Num("ms")} ms" + (unavail.Count > 0 ? $" · unavailable: {string.Join(", ", unavail)}" : ""));
    }
}
