// Compliance & Audit Center (web: pages/Enterprise.tsx): TLS cert expiry, backup & restore status, audit trail.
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

[Route("/compliance")]
public partial class ComplianceCenterPage : Live
{
    protected override string Title => "Compliance & Audit Center";
    protected override string HeadIcon => "lucide:shield-check";
    protected override double Every => 30;

    static readonly string CertsQuery = "/api/prom/query?query=" + Uri.EscapeDataString("(probe_ssl_earliest_cert_expiry - time()) / 86400");
    static readonly string BkupQuery = "/api/prom/query?query=" + Uri.EscapeDataString("time() - nexus_backup_last_success_timestamp_seconds");
    static readonly string RtestQuery = "/api/prom/query?query=" + Uri.EscapeDataString("time() - nexus_restore_test_last_success_timestamp_seconds");

    bool CanAudit => Api.Can("feature:permissions") || Api.User.IsOn("manager");

    protected override Task Load()
    {
        var calls = new List<(string, string)>
        {
            ("certs", CertsQuery),
            ("bkup", BkupQuery),
            ("rtest", RtestQuery),
        };
        if (CanAudit)
        {
            calls.Add(("audit", "/api/admin/audit"));
            calls.Add(("sessions", "/api/admin/sessions"));
        }
        return Get(calls.ToArray());
    }

    static List<JsonNode> Unwrap(JsonNode? n, string altKey)
    {
        if (n is JsonArray arr) return arr.Where(x => x != null).Select(x => x!).ToList();
        var items = n.Rows("items");
        return items.Count > 0 ? items : n.Rows(altKey);
    }

    protected override void View(U u)
    {
        var certNodes = (D.GetValueOrDefault("certs")?["data"]?["result"] as JsonArray ?? new JsonArray())
            .Where(r => r != null)
            .Select(r =>
            {
                var m = r!["metric"];
                var inst = m.Txt("instance");
                var name = m.Txt("service");
                if (name == "") name = inst != "" ? inst : "Endpoint";
                var raw = (r["value"] as JsonArray)?[1]?.ToString() ?? "0";
                double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var d);
                return new JsonObject { ["name"] = name, ["instance"] = inst, ["days"] = (int)Math.Round(d) } as JsonNode;
            })
            .OrderBy(r => r.Num("days"))
            .ToList();

        int expiring = certNodes.Count(c => c.Num("days") <= 30);
        var bkupAge = ExecutiveOverviewPage.PromScalar(D.GetValueOrDefault("bkup"));
        var rtestAge = ExecutiveOverviewPage.PromScalar(D.GetValueOrDefault("rtest"));
        var auditRows = Unwrap(D.GetValueOrDefault("audit"), "rows").Take(12).ToList();
        var sessRows = Unwrap(D.GetValueOrDefault("sessions"), "sessions").Take(10).ToList();

        u.Header("Compliance & Audit Center", "TLS certificate hygiene, backup & restore verification, and privileged activity trail", "lucide:shield-check",
            U.Small("Security Checks", () => Go?.Invoke("/consoles/posture"), "lucide:shield"),
            U.Btn("Certificates Console", () => Go?.Invoke("/consoles/certs"), "lucide:key", "sm primary"));

        u.Tiles(new Control[]
        {
            TintedTile("Watched Certificates", $"{certNodes.Count}", expiring == 0 ? "ok" : "warn", expiring > 0 ? $"{expiring} expiring ≤30d" : "All valid >30 days"),
            TintedTile("Nightly Backup", ExecutiveOverviewPage.FmtAge(bkupAge), bkupAge != null && bkupAge < 93600 ? "ok" : "crit", "Encrypted config & DB archive"),
            TintedTile("Automated Restore Test", ExecutiveOverviewPage.FmtAge(rtestAge), rtestAge != null && rtestAge < 115200 ? "ok" : "warn", "Scratch DB + SQLite integrity"),
            TintedTile("Active Sessions", sessRows.Count > 0 ? $"{sessRows.Count}" : "—", "ok", "Authenticated dashboard users"),
        }, 200);

        u.Panel("TLS Certificate Expiry Matrix", "", p =>
        {
            if (certNodes.Count == 0) { p.Empty("No certificates reported yet."); return; }
            p.Table("certs", certNodes, new[]
            {
                new Col("Service", r => r.Txt("name"), Flex: 1.5f, Weight: 600),
                new Col("Target", r => r.Txt("instance"), Flex: 2f, Muted: true),
                new Col("Days Remaining", r => $"{r.Num("days")} d", W: 130, Right: true, Weight: 600, Sort: r => r.Num("days")),
                new Col("Status", r =>
                {
                    int days = r.Num("days");
                    var (lbl, tone) = days <= 14 ? ("Renew now", "crit") : days <= 45 ? ("Upcoming", "warn") : ("Healthy", "ok");
                    return U.Badge(lbl, tone);
                }, W: 130, Sort: r => r.Num("days")),
            });
        }, U.Small("Manage", () => Go?.Invoke("/consoles/certs"), "lucide:chevron-right"));

        u.Panel("Recent Privileged Audit Trail", "", p =>
        {
            if (auditRows.Count == 0) { p.EmptyBox("No audit entries visible for your role."); return; }
            p.Table("audit", auditRows, new[]
            {
                new Col("User", r => r.Txt("actor") is { Length: > 0 } a ? a : r.Txt("user", "system"), Flex: 1f, Weight: 600),
                new Col("Action", r => r.Txt("action", "—"), Flex: 1.2f),
                new Col("Target", r => r.Txt("target", "—"), Flex: 1.5f, Muted: true),
                new Col("Detail", r =>
                {
                    var det = r?["detail"];
                    if (det == null) return "—";
                    return det is JsonValue jv && jv.TryGetValue<string>(out var s) ? s : det.ToJsonString();
                }, Flex: 2.5f, Muted: true),
            });
        }, U.Small("Full audit", () => Go?.Invoke("/manage/system"), "lucide:chevron-right"));
    }

    static Control TintedTile(string label, string value, string tone, string small)
    {
        var tc = U.Tone(tone);
        var v = K.V(4);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        v.AddChild(K.Text(value, value.Length > 8 ? 18 : 26, tc ?? P.Text, 800).Ellipsis());
        if (small != "") v.AddChild(K.Text(small, 11.5f, P.Muted).Ellipsis());
        var bg = tc is Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.38f) : P.Line;
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 16, 14),
            MouseDefaultCursorShape = Control.CursorShape.Arrow,
        };
        h.AddChild(v);
        return h;
    }
}
