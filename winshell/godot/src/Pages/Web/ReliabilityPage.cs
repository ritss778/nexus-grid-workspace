// Reliability & backups (web: pages/Reliability.tsx): safety score, risks, backups, storage, certificates and uptime.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/reliability", Staff = true)]
public partial class ReliabilityPage : Live
{
    string _q = "";
    bool _onlyBad;
    protected override string Title => "Reliability & backups"; protected override string HeadIcon => "lucide:shield-check"; protected override double Every => 120;
    protected override Task Load() => Get("d", "/api/reliability");

    static string Ago(double? ts)
    {
        if (ts == null || ts.Value <= 0) return "never";
        var h = (DateTimeOffset.UtcNow.ToUnixTimeSeconds() - ts.Value) / 3600;
        return h < 1 ? $"{Math.Round(h * 60):0} min ago" : h < 48 ? (h < 10 ? $"{h:0.0} h ago" : $"{h:0} h ago") : $"{Math.Round(h / 24):0} days ago";
    }

    static string Gb(double? b) => b == null ? "—" : b.Value > 1e12 ? $"{b.Value / 1e12:0.0} TB" : b.Value > 1e9 ? $"{b.Value / 1e9:0.0} GB" : $"{Math.Round(b.Value / 1e6):0} MB";

    protected override void View(U u)
    {
        var d = D["d"];
        if (d.Txt("detail") is { Length: > 0 } det)
        {
            u.Header("Reliability & backups", "", "lucide:shield-check");
            u.Empty("Could not load reliability data", det, "lucide:triangle-alert", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }
        var b = d?["backups"]; var sum = d?["summary"];
        int score = d.Num("score");
        var scoreTone = score >= 85 ? "ok" : score >= 60 ? "warn" : "crit";
        var risks = d.Rows("risks");
        var guests = b.Rows("guests"); var erp = b.Rows("erp"); var cloud = b.Rows("cloud");
        var dash = b?["dashboard"];
        var storage = d.Rows("storage"); var certs = d.Rows("certs");
        var ql = _q.Trim().ToLowerInvariant();
        var svc = d.Rows("services").Where(s =>
            (ql == "" || s.Txt("name").ToLowerInvariant().Contains(ql)) &&
            (!_onlyBad || !s.IsOn("up") || (s["d30"] is JsonValue ? s.Dbl("d30") : 100) < 99.5)).ToList();

        u.Header("Reliability & backups", "Is everything backed up, up and safe? Risks first — then backups, uptime, certificates and storage.", "lucide:shield-check",
            U.Icon("lucide:refresh-cw", "Refresh", () => _ = Reload()));

        u.Cols(new[] { 1f, 1.3f }, left =>
        {
            left.Panel("", "", p =>
            {
                var row = K.H(16);
                row.AddChild(U.Ring(score, "SAFETY SCORE", scoreTone, 112));
                var kv = K.V(8); kv.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
                var kg = new AutoGrid(132, 8);
                kg.AddChild(RelKpi("Machines backed up", $"{b.Num("covered")}/{b.Num("total")}", b.Num("covered") < b.Num("total") ? "crit" : "ok"));
                kg.AddChild(RelKpi("Services up now", $"{sum.Num("services") - sum.Num("down")}/{sum.Num("services")}", sum.Num("down") > 0 ? "crit" : "ok"));
                kg.AddChild(RelKpi("Avg uptime 30 days", $"{(sum?["avg30"] is JsonValue ? $"{sum.Dbl("avg30"):0.##}" : "—")}%", ""));
                kg.AddChild(RelKpi("Certificates < 30 days", $"{sum.Num("certs_soon")}", sum.Num("certs_soon") > 0 ? "crit" : "ok"));
                kv.AddChild(kg);
                row.AddChild(kv);
                p.Add(row);
            });
        }, right =>
        {
            right.Panel("What needs doing", risks.Count > 0 ? $"{risks.Count} item(s)" : "nothing", p =>
            {
                if (risks.Count == 0) { p.Note("No backup, capacity or certificate risks right now.", "ok"); return; }
                p.Items(risks, (i, r) => i.Item(r.Txt("title"), r.Txt("detail"), U.Dot(r.Txt("sev") == "crit" ? "crit" : "warn", 9)));
            });
        });

        u.Panel("Backups", "every copy we keep, newest first", p =>
        {
            p.Cols(new[] { 1f, 1f, 1f }, c1 =>
            {
                c1.Add(IconHead("lucide:server", "Proxmox — VMs & containers (nightly 02:00 → NAS)"));
                c1.Items(guests, (i, g) =>
                {
                    var sub = $"{(g.Txt("kind") == "vm" ? "VM" : "CT")} {g.Txt("vmid")}{(!g.IsOn("running") ? " · stopped" : "")}";
                    var badge = !g.IsOn("scheduled")
                        ? U.Badge(g.IsOn("running") ? "No backup" : "not backed up (stopped)", g.IsOn("running") ? "crit" : "")
                        : g.IsOn("failed") ? U.Badge("Last backup failed", "crit")
                        : U.Badge(Ago(g["last_ok"] is JsonValue ? g.Dbl("last_ok") : null), g.Dbl("age_h") > 30 ? "warn" : "ok");
                    i.Item(g.Txt("name"), sub, null, null, badge);
                }, "No guests.");
            }, c2 =>
            {
                c2.Add(IconHead("lucide:database", "ERP databases (SQL Server → NAS)"));
                foreach (var (site, name) in Site.Divisions.Where(d => d.key != "" && erp.Any(x => x.Txt("site") == d.key)))
                {
                    var e = erp.FirstOrDefault(x => x.Txt("site") == site);
                    var title = name;
                    var sub = e != null ? $"last full {(e["full_age_h"] is JsonValue ? $"{e.Dbl("full_age_h"):0} h ago" : "?")}" : "no backup files on the NAS";
                    var badge = e != null ? U.Badge($"newest {e.Txt("age_h")} h ago", e.Dbl("age_h") > 8 ? "crit" : e.Dbl("age_h") > 3 ? "warn" : "ok") : U.Badge("No backups", "crit");
                    c2.Item(title, sub, null, null, badge);
                }
                c2.Gap(8);
                c2.Add(IconHead("lucide:cloud", "Off-site copy (NAS → OneDrive)"));
                c2.Items(cloud, (i, c) =>
                {
                    double? okH = c["last_ok_h"] is JsonValue ? c.Dbl("last_ok_h") : c["age_h"] is JsonValue ? c.Dbl("age_h") : null;
                    var tone = c.IsOn("running") ? "info" : !c.IsOn("ok") ? "crit" : okH != null && okH > 8 ? "crit" : okH != null && okH > 3 ? "warn" : "ok";
                    var label = c.IsOn("running") ? $"uploading {Math.Round(c.Dbl("progress")):0}%"
                        : !c.IsOn("ok") ? "failed"
                        : okH == null ? "no upload yet"
                        : $"last upload {(okH < 1 ? "under an hour" : $"{okH:0.#} h")} ago";
                    var iv = c.Dbl("interval_h");
                    var sub = $"{(c.Dbl("unsynced_bytes") > 0 ? $"{Gb(c.Dbl("unsynced_bytes"))} waiting" : "in sync")}{(iv > 0 ? $" · every {(iv == 1 ? "hour" : $"{iv:0.#} h")}" : "")}";
                    i.Item(c.Txt("task"), sub, null, null, U.Badge(label, tone));
                }, "No off-site tasks.");
            }, c3 =>
            {
                c3.Add(IconHead("lucide:hard-drive", "NAS & dashboard"));
                int snaps = b.Num("nas_snapshots");
                c3.Item("NAS snapshots", "point-in-time copies on TrueNAS", null, null, U.Badge(b?["nas_snapshots"] is JsonValue ? $"{snaps}" : "—", snaps > 0 ? "ok" : "warn"));
                var dashSub = $"databases, configs, code · {Gb(dash?["bytes"] is JsonValue ? dash.Dbl("bytes") : null)} · {Gb(dash?["free"] is JsonValue ? dash.Dbl("free") : null)} free";
                c3.Item("Dashboard nightly backup", dashSub, null, null, U.Badge(dash.IsOn("ok") ? Ago(dash?["last"] is JsonValue ? dash.Dbl("last") : null) : "Failed", dash.IsOn("ok") ? "ok" : "crit"));
            });
        });

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Storage", "fullest first", p =>
            {
                if (storage.Count == 0) { p.EmptyBox("No storage reported."); return; }
                foreach (var s in storage)
                {
                    double pct = s.Dbl("used_pct");
                    var sub = Fmt.Join(s.Txt("source"), s["used_gb"] is JsonValue ? $"{s.Txt("used_gb")} GB of {s.Txt("size_gb")} GB used" : "", s.Dbl("overcommit") > 0 ? $"disks promised {s.Txt("overcommit")}× its size" : "");
                    p.Progress($"{s.Txt("name")} — {sub}", Math.Min(100, pct), $"{pct:0.#}%", pct > 90 ? "crit" : pct > 80 ? "warn" : "ok");
                }
            });
        }, right =>
        {
            right.Panel("Certificates", "soonest first · renewed automatically where set up", p => p.Items(certs, (i, c) =>
            {
                double days = c.Dbl("days");
                var tone = days < 7 ? "crit" : days < 21 ? "warn" : days < 45 ? "info" : "ok";
                i.Item(c.Txt("name"), $"expires {c.Txt("expires")}", null, null, U.Badge($"{days:0} days", tone));
            }, "No certificates."));
        });

        u.Panel("Uptime", "from the monitoring probes · worst first", p =>
        {
            var sb = p.Search("rel-q", "Find a service", _q, s => { _q = s; Redraw(); }, 220, 0.05);
            sb.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            var bar = K.H(10);
            bar.AddChild(sb);
            bar.AddChild(U.T("Only problems", 13, 500).Center());
            bar.AddChild(U.Switch(_onlyBad, on => { _onlyBad = on; Redraw(); }).Center());
            p.Add(bar);
            p.Table("rel-svc", svc, new[]
            {
                new Col("Service", r => $"{r.Txt("name")}  {r.Txt("kind")}", Flex: 2.5f, Weight: 600),
                new Col("Now", r => U.Badge(r.IsOn("up") ? "Up" : "Down", r.IsOn("up") ? "ok" : "crit"), W: 80),
                new Col("7 days", r => r["d7"] is JsonValue ? $"{r.Dbl("d7"):0.##}%" : "—", W: 90, Right: true),
                new Col("30 days", r =>
                {
                    if (r["d30"] is not JsonValue) return (object)"—";
                    double v = r.Dbl("d30");
                    return U.T($"{v:0.##}%", 13, 600, v >= 99.5 ? P.Ok : v >= 98 ? P.Warn : P.Crit);
                }, W: 90, Right: true),
                new Col("Down (30 d)", r =>
                {
                    if (r["down_min_30d"] is not JsonValue) return "—";
                    double m = r.Dbl("down_min_30d");
                    return m < 60 ? $"{m:0} min" : m < 2880 ? $"{m / 60:0.0} h" : $"{m / 1440:0.0} d";
                }, W: 110, Right: true, Muted: true),
            });
        });

        u.Faint($"Updated {Ago(d?["generated"] is JsonValue ? d.Dbl("generated") : null)} · score: 100 minus 15 per critical and 5 per warning item, 2 per service down.");
    }

    static Godot.Control RelKpi(string label, string value, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(2);
        v.AddChild(K.Text(value, 22, tc ?? P.Text, 750).Ellipsis());
        v.AddChild(K.Text(label, 12, P.Muted).Ellipsis());
        var box = K.Box(tc is Godot.Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Card, 14, tc is Godot.Color b ? Tokens.With(b, 0.35f) : P.Line, 1, 12, 10);
        return K.Panel(box, v);
    }

    static Godot.Control IconHead(string icon, string text)
    {
        var h = K.H(7);
        h.AddChild(Icons.Rect(icon, 14, P.Muted).Center());
        h.AddChild(U.Wrap(text, 12.5f, P.Text, 650));
        return h;
    }
}
