// Network sub-section of the Infrastructure map (web: pages/infra-network.tsx).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class InfraMapPage
{
    static string FmtInt(double? v) => v is double d && double.IsFinite(d) ? d.ToString("N0", CultureInfo.InvariantCulture) : "—";

    static double[] ReadSeries(JsonNode? n, string k)
    {
        var arr = n.List(k);
        var res = new List<double>(arr.Count);
        foreach (var x in arr)
        {
            if (x is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d)) res.Add(d);
            else if (x is JsonValue vl && vl.TryGetValue<long>(out var l)) res.Add(l);
        }
        return res.ToArray();
    }

    static string LastTrendVal(double[] pts, string unit)
    {
        if (pts.Length == 0) return "—";
        double v = pts[^1];
        if (unit == "%") return $"{Math.Round(v):0}%";
        if (unit != "") return $"{v:0.#} {unit}";
        return v.ToString("N0", CultureInfo.InvariantCulture);
    }

    static string FmtSeenMs(double? ms)
    {
        if (ms is not double v || !double.IsFinite(v) || v <= 0) return "—";
        try
        {
            var dt = DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Floor(v)).LocalDateTime;
            return dt.ToString("g", CultureInfo.CurrentCulture);
        }
        catch { return "—"; }
    }

    void RenderNetworkSection(U u)
    {
        u.Gap(10);
        u.H("Network", "Last 6 hours · refreshes every 60 s");

        var data = D["net"];
        if (!_netLoaded && _netErr == "")
        {
            u.Faint("Loading network status…");
            return;
        }
        if (data == null && _netErr != "")
        {
            u.Note(_netErr, "warn", U.Small("Try again", () => _ = RefreshNetQuiet()));
            return;
        }
        if (data == null) return;

        var missing = data.List("missing").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (missing.Count > 0)
            u.Note($"No answer from: {string.Join(", ", missing)}", "warn");

        // 6-hour trend sparkline tiles
        var trends = data["trends"] as JsonObject;
        (string lbl, string key, string unit)[] trendDefs =
        {
            ("Internet down", "internet_down", "Mbit/s"),
            ("Internet up", "internet_up", "Mbit/s"),
            ("CPU", "cpu", "%"),
            ("Memory", "memory", "%"),
            ("Firewall states", "firewall_states", ""),
        };
        u.Grid(190, trendDefs.Select(td =>
        {
            var pts = ReadSeries(trends, td.key);
            return u.Card(c =>
            {
                c.Bar(U.M(td.lbl, 12.5f), U.T(LastTrendVal(pts, td.unit), 15.5f, 700));
                if (pts.Length >= 2) c.Add(U.Spark(pts, "accent", 160, 32));
                else c.Faint("No answer");
            });
        }), 10);

        // Address plan
        var ap = data["address_plan"] as JsonObject;
        var prefixes = data.Rows("prefixes");
        u.Panel("Address plan", "", p =>
        {
            if (ap == null && prefixes.Count == 0) { p.Faint("No answer"); return; }
            if (ap != null)
            {
                p.Tiles(
                    ("Addresses", FmtInt(OptDbl(ap, "addresses")), "", ""),
                    ("Unrecorded online", FmtInt(OptDbl(ap, "unrecorded_up")), ap.Num("unrecorded_up") > 0 ? "warn" : "", ""),
                    ("Unrecorded total", FmtInt(OptDbl(ap, "unrecorded")), "", ""),
                    ("Stale", FmtInt(OptDbl(ap, "stale")), "", ""),
                    ("Duplicate MAC", FmtInt(OptDbl(ap, "dup_mac")), ap.Num("dup_mac") > 0 ? "warn" : "", ""));
            }
            foreach (var pf in prefixes)
            {
                double size = OptDbl(pf, "size") ?? 0;
                double used = Math.Max(OptDbl(pf, "recorded") ?? 0, OptDbl(pf, "seen") ?? 0);
                double pctVal = OptDbl(pf, "pct") is double pv ? Math.Clamp(pv, 0, 100) : size > 0 ? Math.Clamp(used / size * 100, 0, 100) : 0;
                string tone = pctVal >= 90 ? "crit" : pctVal >= 75 ? "warn" : "accent";
                var indent = new string(' ', Math.Min(pf.Num("depth"), 3) * 3);
                var vlan = pf["vlan"] != null && pf.Txt("vlan") != "" ? $" · VLAN {pf.Txt("vlan")}" : "";
                var desc = pf.Txt("description") != "" ? $" · {pf.Txt("description")}" : "";
                p.Progress($"{indent}{pf.Txt("prefix")}{vlan}{desc}", pctVal, $"{FmtInt(used)} / {FmtInt(size)}", tone);
            }
        });

        // Office network (LAN) and VPN side by side
        u.Cols(new[] { 1f, 1f },
            left => RenderLanCard(left, data["lan"] as JsonObject),
            right => RenderVpnCard(right, data["vpn"] as JsonObject));
    }

    void RenderLanCard(U u, JsonObject? lan)
    {
        u.Panel("Office network", "", p =>
        {
            if (lan == null) { p.Faint("No answer"); return; }
            var c = lan["counts"] as JsonObject;
            int hosts = c?.Num("hosts") ?? 0, online = c?.Num("online") ?? 0, offline = c?.Num("offline") ?? 0, nw = c?.Num("new") ?? 0;
            bool noBaseline = hosts > 0 && nw == hosts;
            p.Tiles(
                ("Hosts", hosts.ToString("N0"), "", ""),
                ("Online", online.ToString("N0"), "ok", ""),
                ("Offline", offline.ToString("N0"), "", ""),
                (noBaseline ? "New · No baseline yet" : "New", noBaseline ? "—" : nw.ToString("N0"), !noBaseline && nw > 0 ? "warn" : "", noBaseline ? "No baseline yet" : ""));

            if (lan["hosts"] == null)
            {
                p.Faint("Device names are shown to administrators only.");
                return;
            }
            var term = _lanQ.Trim().ToLowerInvariant();
            var filtered = lan.Rows("hosts")
                .Where(h => term == "" || $"{h.Txt("name")} {h.Txt("ip")} {h.Txt("mac")} {h.Txt("vendor")}".ToLowerInvariant().Contains(term))
                .OrderByDescending(h => h.IsOn("online") ? 1 : 0)
                .ToList();
            var lanSearch = p.Search("lan-q", "Search office devices…", _lanQ, s => { _lanQ = s; _lanLimit = 50; Redraw(); }, 180);
            lanSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            p.Add(lanSearch);
            p.Items(filtered.Take(_lanLimit), (iu, h) =>
            {
                bool on = h.IsOn("online");
                var title = h.Txt("name") != "" ? h.Txt("name") : h.Txt("ip") != "" ? h.Txt("ip") : h.Txt("mac", "—");
                var sub = Fmt.Join(h.Txt("ip", "—"), h.Txt("mac", "—"), h.Txt("vendor"));
                iu.Item(title, sub, null, null, U.Badge(on ? "Online" : "Offline", on ? "ok" : ""));
            }, "No office devices match.");
            if (filtered.Count > _lanLimit)
                p.Add(U.Small($"Show more ({filtered.Count - _lanLimit} left)", () => { _lanLimit += 50; Redraw(); }));
        });
    }

    void RenderVpnCard(U u, JsonObject? vpn)
    {
        u.Panel("VPN", "", p =>
        {
            if (vpn == null) { p.Faint("No answer"); return; }
            var c = vpn["counts"] as JsonObject;
            p.Tiles(
                ("All", (c?.Num("all") ?? 0).ToString("N0"), "", ""),
                ("Online", (c?.Num("online") ?? 0).ToString("N0"), "ok", ""),
                ("Routers", (c?.Num("routers") ?? 0).ToString("N0"), "", ""));

            if (vpn["nodes"] == null)
            {
                p.Faint("Device names are shown to administrators only.");
                return;
            }
            var term = _vpnQ.Trim().ToLowerInvariant();
            var filtered = vpn.Rows("nodes")
                .Where(n => term == "" || $"{n.Txt("name")} {n.Txt("ip")} {n.Txt("kind")} {string.Join(" ", n.List("routes").Select(r => r?.ToString() ?? ""))}".ToLowerInvariant().Contains(term))
                .OrderByDescending(n => n.IsOn("online") ? 1 : 0)
                .ToList();
            var vpnSearch = p.Search("vpn-q", "Search VPN nodes…", _vpnQ, s => { _vpnQ = s; _vpnLimit = 50; Redraw(); }, 180);
            vpnSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            p.Add(vpnSearch);
            p.Items(filtered.Take(_vpnLimit), (iu, n) =>
            {
                bool on = n.IsOn("online");
                var title = n.Txt("name") != "" ? n.Txt("name") : n.Txt("ip", "—");
                var routes = string.Join(", ", n.List("routes").Select(r => r?.ToString() ?? "").Where(r => r != ""));
                var sub = Fmt.Join(n.Txt("ip", "—"), n.Txt("kind"), routes, FmtSeenMs(OptDbl(n, "seen")));
                iu.Item(title, sub, null, null, U.Badge(on ? "Online" : "Offline", on ? "ok" : ""));
            }, "No VPN nodes match.");
            if (filtered.Count > _vpnLimit)
                p.Add(U.Small($"Show more ({filtered.Count - _vpnLimit} left)", () => { _vpnLimit += 50; Redraw(); }));
        });
    }
}
