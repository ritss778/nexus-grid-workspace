import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, Ring } from "../components/bits";
import { getVisibleAlerts, readNotifyState, saveNotifyState } from "../components/Notifications";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { safeInternalPath } from "../lib/safe";
import { useApp, usePoll } from "../store";
import type { Alerts as StoreAlerts } from "../types";

type AlertItem = { key: string; sev: string; title: string; cat: string; rule?: string; since?: string | number; link?: string };
type Alerts = { items: AlertItem[]; counts: { critical?: number; warning?: number; info?: number } };
type InfraNode = { id: string; label?: string; name?: string; kind?: string; site?: string; status?: string; up?: boolean; cpu?: number; mem?: number };
type InfraData = { score?: number; services_up?: number; services_total?: number; nodes?: InfraNode[]; sites?: { key: string; label: string; up?: number; total?: number; status?: string }[] };
type PromRes = { data?: { result?: { metric: Record<string, string>; value: [number, string] }[] } };
type AuditRow = { id?: number; at?: string; ts?: number; actor?: string; user?: string; action?: string; target?: string; detail?: unknown };
type SessionRow = { user?: string; name?: string; ip?: string; ua?: string; seen?: string | number };

const fmtAge = (sec: number | null) => {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const h = sec / 3600;
  return h < 1 ? `${Math.round(sec / 60)}m ago` : `${h.toFixed(1)}h ago`;
};

type ReliabilityRisk = { sev: "crit" | "warn" | "info"; title: string; detail: string; section: string };
type ReliabilityData = { score?: number; risks?: ReliabilityRisk[] };

export function ExecutiveOverview() {
  const { can } = useApp();
  const infra = usePoll<InfraData>("/api/infra", 30000);
  const relia = usePoll<ReliabilityData>("/api/reliability", 120000);   // /api/infra has no score: the safety score lives here
  const alerts = usePoll<Alerts>(can("feature:alerts") ? "/api/live/alerts" : null, 20000);
  const bkup = usePoll<PromRes>("/api/prom/query?query=" + encodeURIComponent("time() - nexus_backup_last_success_timestamp_seconds"), 60000);
  const rtest = usePoll<PromRes>("/api/prom/query?query=" + encodeURIComponent("time() - nexus_restore_test_last_success_timestamp_seconds"), 60000);
  const [, setSyncTick] = useState(0);
  useEffect(() => {
    const fn = () => setSyncTick(t => t + 1);
    window.addEventListener("ga-notify-sync", fn);
    return () => window.removeEventListener("ga-notify-sync", fn);
  }, []);

  const d = infra.data;
  const al = alerts.data;
  const visible = getVisibleAlerts(al as unknown as StoreAlerts);
  const crit = visible.critical;
  const warn = visible.warning;
  const bkupAge = bkup.data?.data?.result?.[0]?.value?.[1] ? Number(bkup.data.data.result[0].value[1]) : null;
  const rtestAge = rtest.data?.data?.result?.[0]?.value?.[1] ? Number(rtest.data.data.result[0].value[1]) : null;

  const topAlerts = useMemo(() => {
    const rank: Record<string, number> = { critical: 0, warning: 1, info: 2 };
    return [...visible.items].sort((a, b) => (rank[a.sev] ?? 9) - (rank[b.sev] ?? 9)).slice(0, 8);
  }, [visible.items]);

  const topRisks = useMemo(() => {
    const rank: Record<string, number> = { crit: 0, warn: 1, info: 2 };
    return [...(relia.data?.risks || [])].sort((a, b) => (rank[a.sev] ?? 9) - (rank[b.sev] ?? 9)).slice(0, 5);
  }, [relia.data?.risks]);

  // /api/infra returns nodes only (no score / services_up / sites): count them here
  const svcNodes = (d?.nodes || []).filter(n => n.kind === "svc");
  const svcUp = svcNodes.filter(n => n.status !== "down").length;
  const score = relia.data?.score ?? d?.score ?? null;
  const sites = useMemo(() => {
    if (d?.sites?.length) return d.sites;
    const map = new Map<string, { key: string; label: string; up: number; total: number }>();
    for (const n of d?.nodes || []) {
      const k = n.site || (n as { group?: string }).group || n.kind || "core";
      const cur = map.get(k) || { key: k, label: k.toUpperCase(), up: 0, total: 0 };
      cur.total += 1;
      if (n.up !== false && n.status !== "down") cur.up += 1;
      map.set(k, cur);
    }
    return [...map.values()];
  }, [d]);

  return (
    <div className="page">
      <PageHeader
        title="Executive Overview"
        sub="Enterprise SLA, multi-site estate health, backup posture, and active operational risks"
        icon="gauge"
        color={["#38e8ff", "#8b5cf6"]}
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <Link to="/compliance" className="btn sm"><Icon name="shield-check" size={14} /> Compliance</Link>
            <Link to="/report" className="btn sm"><Icon name="file-text" size={14} /> Estate Report</Link>
            <Link to="/infra3d" className="btn sm primary"><Icon name="network" size={14} /> 3D stack</Link>
          </div>
        }
      />

      {(infra.error || alerts.error) && !d && !al ? (
        <div className="glass empty err"><p>{infra.error || alerts.error}</p><button className="btn sm" onClick={() => { infra.refresh(); alerts.refresh(); }}>Retry</button></div>
      ) : !d && !al ? (
        <Skeleton cards={4} />
      ) : (
        <div className="h2">
          <div className="h2-tiles anim-stagger">
            <Link to="/reliability" className="h2-tile glass t-ring">
              <Ring value={score ?? 0} size={82} label="" />
              <div>
                <div className="h2-tl">Estate SLA Score</div>
                <div className="h2-tv sm">{score == null ? "—" : score >= 85 ? "Healthy" : score >= 65 ? "Degraded" : "At Risk"}</div>
                <div className="h2-ts">Real-time infrastructure index</div>
              </div>
            </Link>
            <Link to="/infrastructure" className={`h2-tile glass t-${svcUp === svcNodes.length ? "ok" : "warn"}`}>
              <div className="h2-tl">Monitored Services</div>
              <div className="h2-tv">{d ? svcUp : "—"}<small>/{d ? svcNodes.length : "—"}</small></div>
              <div className="h2-ts">Probed endpoints online</div>
            </Link>
            <Link to="/alerts" className={`h2-tile glass t-${crit ? "crit" : warn ? "warn" : "ok"}`}>
              <div className="h2-tl">Active Risks</div>
              <div className="h2-tv">{crit + warn}</div>
              <div className="h2-ts">{crit} critical · {warn} warnings</div>
            </Link>
            <Link to="/compliance" className={`h2-tile glass t-${bkupAge != null && bkupAge < 93600 ? "ok" : "warn"}`}>
              <div className="h2-tl">Backup &amp; DR Test</div>
              <div className="h2-tv sm">{fmtAge(bkupAge)}</div>
              <div className="h2-ts">Restore verified {fmtAge(rtestAge)}</div>
            </Link>
          </div>

          <section className="h2-card glass exec-att" aria-label="Needs attention">
            <header>
              <span className="h2-ic"><Icon name="alert" size={16} /></span>
              <h2>Needs attention</h2>
              <Link to="/reliability" className="h2-more">See all <Icon name="chevron" size={13} /></Link>
            </header>
            {!topRisks.length ? (
              <div className="exec-att-empty">Nothing needs attention right now.</div>
            ) : (
              <div className="exec-att-list">
                {topRisks.map((r, i) => (
                  <Link key={`${r.section}-${r.title}-${i}`} to={`/reliability#${r.section}`} className={`exec-att-item ${r.sev}`}>
                    <Icon name={r.sev === "crit" ? "danger" : "info"} size={15} />
                    <span className="exec-att-txt">
                      <b>{r.title || "—"}</b>
                      <small>{r.detail || "—"}</small>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 14 }}>
            <section className="h2-card glass">
              <header>
                <span className="h2-ic"><Icon name="danger" size={16} /></span>
                <h2>Priority Risk Queue</h2>
                <Link to="/alerts" className="h2-more">All alerts <Icon name="chevron" size={13} /></Link>
              </header>
              {!topAlerts.length ? (
                <div className="h2-ok">No active critical or warning alerts.</div>
              ) : (
                <div style={{ display: "grid", gap: 8, gridTemplateColumns: "minmax(0, 1fr)" }}>
                  {topAlerts.map(a => (
                    <Link key={a.key} to={safeInternalPath(a.link, "/alerts")} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 12px", borderRadius: 12, background: "var(--st-card-soft)", border: "1px solid var(--st-line)", textDecoration: "none", color: "inherit" }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.title}</div>
                        <div className="muted" style={{ fontSize: 11.5 }}>{a.cat}</div>
                      </div>
                      <Badge tone={a.sev === "critical" ? "crit" : a.sev === "warning" ? "warn" : "info"}>{a.sev}</Badge>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section className="h2-card glass">
              <header>
                <span className="h2-ic"><Icon name="network" size={16} /></span>
                <h2>Estate Segments &amp; Sites</h2>
                <Link to="/sites" className="h2-more">Sites <Icon name="chevron" size={13} /></Link>
              </header>
              {!sites.length ? (
                <div className="empty">No site telemetry available.</div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10 }}>
                  {sites.map(s => {
                    const ok = s.up === s.total;
                    return (
                      <div key={s.key} className="metric" style={{ textAlign: "left", padding: "12px 14px", borderRadius: 14 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                          <b style={{ fontSize: 13 }}>{s.label}</b>
                          <Badge tone={ok ? "ok" : "warn"}>{s.up}/{s.total}</Badge>
                        </div>
                        <span className="muted" style={{ fontSize: 11.5 }}>{ok ? "All nodes online" : "Attention needed"}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

export function ComplianceCenter() {
  const { me, can } = useApp();
  const canAudit = can("feature:permissions") || me.user.manager;
  const certs = usePoll<PromRes>("/api/prom/query?query=" + encodeURIComponent("(probe_ssl_earliest_cert_expiry - time()) / 86400"), 60000);
  const bkup = usePoll<PromRes>("/api/prom/query?query=" + encodeURIComponent("time() - nexus_backup_last_success_timestamp_seconds"), 60000);
  const rtest = usePoll<PromRes>("/api/prom/query?query=" + encodeURIComponent("time() - nexus_restore_test_last_success_timestamp_seconds"), 60000);
  const audit = usePoll<AuditRow[] | { items?: AuditRow[]; rows?: AuditRow[] }>(canAudit ? "/api/admin/audit" : null, 30000);
  const sessions = usePoll<SessionRow[] | { items?: SessionRow[]; sessions?: SessionRow[] }>(canAudit ? "/api/admin/sessions" : null, 30000);

  const certList = useMemo(() => {
    const rows = (certs.data?.data?.result || []).map(r => ({
      name: r.metric.service || r.metric.instance || "Endpoint",
      instance: r.metric.instance || "",
      days: Math.round(Number(r.value?.[1] || 0)),
    }));
    return rows.sort((a, b) => a.days - b.days);
  }, [certs.data]);

  const expiring = certList.filter(c => c.days <= 30).length;
  const bkupAge = bkup.data?.data?.result?.[0]?.value?.[1] ? Number(bkup.data.data.result[0].value[1]) : null;
  const rtestAge = rtest.data?.data?.result?.[0]?.value?.[1] ? Number(rtest.data.data.result[0].value[1]) : null;
  const auditRows = (Array.isArray(audit.data) ? audit.data : (audit.data?.items || audit.data?.rows || [])).slice(0, 12);
  const sessRows = (Array.isArray(sessions.data) ? sessions.data : (sessions.data?.items || sessions.data?.sessions || [])).slice(0, 10);

  return (
    <div className="page">
      <PageHeader
        title="Compliance & Audit Center"
        sub="TLS certificate hygiene, backup & restore verification, and privileged activity trail"
        icon="shield-check"
        color={["#00ffa3", "#00c8ff"]}
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <Link to="/consoles/posture" className="btn sm"><Icon name="shield" size={14} /> Security Checks</Link>
            <Link to="/consoles/certs" className="btn sm primary"><Icon name="key" size={14} /> Certificates Console</Link>
          </div>
        }
      />

      <div className="h2">
        <div className="h2-tiles anim-stagger">
          <div className={`h2-tile glass t-${expiring === 0 ? "ok" : "warn"}`}>
            <div className="h2-tl">Watched Certificates</div>
            <div className="h2-tv">{certList.length}</div>
            <div className="h2-ts">{expiring ? `${expiring} expiring ≤30d` : "All valid >30 days"}</div>
          </div>
          <div className={`h2-tile glass t-${bkupAge != null && bkupAge < 93600 ? "ok" : "crit"}`}>
            <div className="h2-tl">Nightly Backup</div>
            <div className="h2-tv sm">{fmtAge(bkupAge)}</div>
            <div className="h2-ts">Encrypted config &amp; DB archive</div>
          </div>
          <div className={`h2-tile glass t-${rtestAge != null && rtestAge < 115200 ? "ok" : "warn"}`}>
            <div className="h2-tl">Automated Restore Test</div>
            <div className="h2-tv sm">{fmtAge(rtestAge)}</div>
            <div className="h2-ts">Scratch DB + SQLite integrity</div>
          </div>
          <div className="h2-tile glass t-ok">
            <div className="h2-tl">Active Sessions</div>
            <div className="h2-tv">{sessRows.length || "—"}</div>
            <div className="h2-ts">Authenticated dashboard users</div>
          </div>
        </div>

        <section className="h2-card glass">
          <header>
            <span className="h2-ic"><Icon name="key" size={16} /></span>
            <h2>TLS Certificate Expiry Matrix</h2>
            <Link to="/consoles/certs" className="h2-more">Manage <Icon name="chevron" size={13} /></Link>
          </header>
          {!certList.length ? (
            <Skeleton rows={4} />
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ width: "100%" }}>
                <thead><tr><th>Service</th><th>Target</th><th>Days Remaining</th><th>Status</th></tr></thead>
                <tbody>
                  {certList.map(c => (
                    <tr key={c.name + c.instance}>
                      <td><b>{c.name}</b></td>
                      <td className="mono muted">{c.instance}</td>
                      <td><b>{c.days} d</b></td>
                      <td><Badge tone={c.days <= 14 ? "crit" : c.days <= 45 ? "warn" : "ok"}>{c.days <= 14 ? "Renew now" : c.days <= 45 ? "Upcoming" : "Healthy"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="h2-card glass">
          <header>
            <span className="h2-ic"><Icon name="file-text" size={16} /></span>
            <h2>Recent Privileged Audit Trail</h2>
            <Link to="/manage/system" className="h2-more">Full audit <Icon name="chevron" size={13} /></Link>
          </header>
          {!auditRows.length ? (
            <div className="empty">No audit entries visible for your role.</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ width: "100%" }}>
                <thead><tr><th>User</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
                <tbody>
                  {auditRows.map((r, i) => (
                    <tr key={r.id ?? i}>
                      <td><b>{r.actor || r.user || "system"}</b></td>
                      <td>{r.action || "—"}</td>
                      <td className="mono muted">{r.target || "—"}</td>
                      <td className="muted">{typeof r.detail === "string" ? r.detail : r.detail ? JSON.stringify(r.detail) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}


export function AlertsCenter() {
  const { can } = useApp();
  const allowed = can("feature:alerts");
  const { data, error, refresh } = usePoll<Alerts>(allowed ? "/api/live/alerts" : null, 20000);
  const [sev, setSev] = useState<"all" | "critical" | "warning" | "info">("all");
  const [, setSyncTick] = useState(0);
  useEffect(() => {
    const fn = () => setSyncTick(t => t + 1);
    window.addEventListener("ga-notify-sync", fn);
    return () => window.removeEventListener("ga-notify-sync", fn);
  }, []);
  if (!allowed) return <div className="page"><PageHeader title="Alerts Center" icon="bell" /><div className="glass empty">Alerts Center is not part of your access.</div></div>;
  const visible = getVisibleAlerts(data as unknown as StoreAlerts);
  const dismissOne = (key: string) => {
    const s = readNotifyState();
    saveNotifyState({ ...s, dismiss: { ...s.dismiss, [key]: Date.now() } });
  };
  const rank: Record<string, number> = { critical: 0, warning: 1, info: 2 };
  const rows = [...visible.items]
    .filter(a => sev === "all" || a.sev === sev)
    .sort((a, b) => (rank[a.sev] ?? 9) - (rank[b.sev] ?? 9));

  return (
    <div className="page">
      <PageHeader
        title="Alerts Center"
        sub="Live operational alerts across servers, backups, security, and network probes"
        icon="bell"
        color={["#dc2626", "#d97706"]}
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <Link to="/maintenance" className="btn sm"><Icon name="wrench" size={14} /> Maintenance</Link>
            <Link to="/incidents" className="btn sm"><Icon name="danger" size={14} /> Incidents</Link>
            <Link to="/push" className="btn sm primary"><Icon name="send" size={14} /> Phone Alerts</Link>
          </div>
        }
      />
      {error && !data ? (
        <div className="glass empty err"><p>{error}</p><button className="btn sm" onClick={refresh}>Retry</button></div>
      ) : !data ? (
        <Skeleton cards={4} />
      ) : (
        <div className="h2">
          <div className="st-kpi-grid">
            <div className={`st-kpi-card ${visible.critical ? "crit" : "ok"}`}>
              <div><span>Critical</span><b>{visible.critical}</b><small>Immediate action</small></div>
            </div>
            <div className={`st-kpi-card ${visible.warning ? "warn" : "ok"}`}>
              <div><span>Warnings</span><b>{visible.warning}</b><small>Attention advised</small></div>
            </div>
            <div className="st-kpi-card">
              <div><span>Informational</span><b>{visible.info}</b><small>Status notices</small></div>
            </div>
          </div>
          <section className="st-card">
            <header className="st-card-head">
              <div className="st-card-title"><h3>Active Alert Feed</h3></div>
              <div className="st-seg">
                {(["all", "critical", "warning", "info"] as const).map(k => (
                  <button key={k} type="button" className={sev === k ? "on" : ""} onClick={() => setSev(k)}>
                    {k[0].toUpperCase() + k.slice(1)}
                  </button>
                ))}
              </div>
            </header>
            {rows.length === 0 ? (
              <div className="st-ok-box">✓ All monitored systems are healthy — no active alerts.</div>
            ) : (
              <div className="st-list">
                {rows.map(a => (
                  <div key={a.key} className={`st-row ${a.sev}`}>
                    <i />
                    <div><b>{a.title}</b><small>Category: {a.cat}</small></div>
                    <Badge tone={a.sev === "critical" ? "crit" : a.sev === "warning" ? "warn" : "info"}>{a.sev}</Badge>
                    <button type="button" className="st-icon-btn sm" title="Dismiss alert" aria-label="Dismiss alert" onClick={() => dismissOne(a.key)}><Icon name="x" size={13} /></button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
