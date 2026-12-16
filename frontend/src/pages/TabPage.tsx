// Tab pages draw their cards with the same markup the old dashboard had (Homepage's services-group / service-card),
// so the old stylesheet, per-card colours, hover tilt, live graphs (enhancer.js) and card tools apply unchanged.
import { useEffect } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { safeHref } from "../lib/safe";
import { Icon } from "../components/bits";
import { CardsGrid } from "../components/CardsGrid";
import { PageHeader, Safe } from "../components/ui";
import { useApp, usePoll } from "../store";

export { CardsGrid };

function useLegacyCards(on: boolean) {
  useEffect(() => { if (on) import("../legacy/cards.legacy.js").then(m => m.mount()).catch(() => undefined); }, [on]);
}

export default function TabPage() {
  const { tab } = useParams();
  const [sp] = useSearchParams();
  const { me, can } = useApp();
  useLegacyCards(can("feature:estate"));
  const t = me.layout.tabs.find(x => x.key === tab);
  const only = sp.get("g") || "";
  const isMon = !!t && t.key === "monitoring" && !only;
  const estate = usePoll<{ score?: number; services_up?: number; services_total?: number; targets_down?: number; backup_age_h?: number; parts?: { label: string; pct: number }[] }>(
    isMon && can("feature:estate") ? "/api/live/estate" : null,
    60000,
  ).data;
  const alertCounts = usePoll<{ counts?: { critical?: number; warning?: number; info?: number } }>(
    isMon && can("feature:alerts") ? "/api/live/alerts" : null,
    60000,
  ).data?.counts ?? null;

  if (!t) return <Navigate to="/" replace />;
  const groups = t.groups.filter(g => !only || g.name === only);
  const GR: Record<string, [string, string, string?]> = window.GA_GROUPS || {};

  const crit = alertCounts?.critical ?? 0;
  const warn = alertCounts?.warning ?? 0;
  const info = alertCounts?.info ?? 0;
  const partMap = Object.fromEntries((estate?.parts || []).map(p => [p.label.toLowerCase(), p.pct]));

  const obsCards: { key: string; name: string; desc: string; icon: string; to: string; ext?: boolean; show: boolean; stats?: { label: string; value: string }[] }[] =
    t.key === "monitoring" && !only
      ? [
          {
            key: "alerts", name: "Alerts Center", desc: "Firing alerts, silencing & rules", icon: "bell", to: "/alerts", show: can("feature:alerts"),
            stats: [{ label: "CRITICAL", value: alertCounts ? String(crit) : "…" }, { label: "WARNING", value: alertCounts ? String(warn) : "…" }, { label: "INFO", value: alertCounts ? String(info) : "…" }],
          },
          {
            key: "incidents", name: "Incidents", desc: "Incident log & resolution timeline", icon: "alert", to: "/incidents", show: can("feature:alerts"),
            stats: [{ label: "ACTIVE", value: alertCounts ? String(crit + warn) : "…" }, { label: "CRITICAL", value: alertCounts ? String(crit) : "…" }],
          },
          {
            key: "logs", name: "Log Explorer", desc: "Live service, systemd & AD log stream", icon: "file-text", to: "/logs", show: can("feature:logs"),
          },
          {
            key: "reliability", name: "Reliability & SLAs", desc: "Service uptime, targets & backup age", icon: "shield-check", to: "/reliability", show: can("feature:estate"),
            stats: [
              { label: "ESTATE SLA", value: estate?.score != null ? `${estate.score}%` : "…" },
              { label: "SERVICES UP", value: estate?.services_total != null ? `${estate.services_up ?? 0}/${estate.services_total}` : "…" },
              { label: "BACKUP AGE", value: estate?.backup_age_h != null ? `${Math.round(estate.backup_age_h)}h` : "…" },
            ],
          },
          {
            key: "capacity", name: "Capacity Planning", desc: "CPU, RAM & storage growth forecasts", icon: "cpu", to: "/capacity", show: can("feature:estate"),
            stats: [
              { label: "SERVICES", value: partMap.services != null ? `${partMap.services}%` : "…" },
              { label: "TARGETS", value: partMap.targets != null ? `${partMap.targets}%` : "…" },
            ],
          },
          {
            key: "estate-report", name: "Estate Report", desc: "Full infrastructure health summary", icon: "clipboard-check", to: "/estate-report", show: can("feature:estate"),
            stats: [
              { label: "HEALTH", value: estate?.score != null ? `${estate.score}%` : "…" },
              { label: "BACKUPS", value: partMap.backups != null ? `${partMap.backups}%` : "…" },
            ],
          },
          { key: "infra", name: "Infrastructure Map", desc: "Proxmox nodes, VMs & topology", icon: "server", to: "/infrastructure", show: can("feature:infra") },
          {
            key: "status", name: "Service Status", desc: "Internal & external probe health", icon: "activity", to: "/status", show: can("feature:estate"),
            stats: [
              { label: "ONLINE", value: estate?.services_total != null ? `${estate.services_up ?? 0}/${estate.services_total}` : "…" },
              { label: "TARGETS DOWN", value: estate?.targets_down != null ? String(estate.targets_down) : "…" },
            ],
          },
          { key: "speed", name: "Speed & Latency", desc: "Office LAN & Internet WAN diagnostics", icon: "zap", to: "/speed", show: can("feature:speedtest") },
          { key: "jobs", name: "Scheduled Jobs", desc: "Backup & cron check-ins (Healthchecks)", icon: "clock", to: "/consoles/jobs", show: !!me.consoles.jobs },
          { key: "grafana", name: "Grafana Dashboards", desc: "Full metrics charts & alerting", icon: "chart", to: "https://stats.example.com/d/overview", ext: true, show: true },
          { key: "kuma", name: "Uptime Kuma", desc: "Public status page & uptime history", icon: "signal", to: "https://status.example.com/", ext: true, show: true },
        ].filter(c => c.show)
      : [];

  const totalCards = t.groups.reduce((n, g) => n + g.cards.length, 0) + obsCards.length;
  return (
    <div className="page">
      <PageHeader title={t.label} sub={`${t.groups.length + (obsCards.length ? 1 : 0)} groups · ${totalCards} cards · live numbers refresh every minute`} icon={t.icon} />
      {groups.length === 0 && obsCards.length === 0 && <div className="glass empty">Nothing here yet.</div>}
      <div className="hp-groups">
        {obsCards.length > 0 && (
          <div className="services-group" data-group="Observability & Status">
            <div className="hp-group-head">
              <h2 className="service-group-name">
                Observability, Alerts &amp; Status
                <span className="gx-gsub">alerts · logs · SLAs · capacity · external probes</span>
              </h2>
            </div>
            <ul className="services-list">
              {obsCards.map((c, i) => (
                <li key={c.key} className="service ga-in" style={{ ["--d" as string]: `${i * 40}ms` }}>
                  <div className="service-card">
                    <div className="service-title">
                      {c.ext ? (
                        <a href={safeHref(c.to) || undefined} target="_blank" rel="noopener noreferrer" className="service-icon" style={{ color: "#fff" }} aria-label={c.name}>
                          <Icon name={c.icon} size={20} />
                        </a>
                      ) : (
                        <Link to={c.to} className="service-icon" style={{ color: "#fff" }} aria-label={c.name}>
                          <Icon name={c.icon} size={20} />
                        </Link>
                      )}
                      {c.ext ? (
                        <a href={safeHref(c.to) || undefined} target="_blank" rel="noopener noreferrer" className="service-title-text">
                          <div className="service-name">
                            {c.name}
                            <p className="service-description">{c.desc}</p>
                          </div>
                        </a>
                      ) : (
                        <Link to={c.to} className="service-title-text">
                          <div className="service-name">
                            {c.name}
                            <p className="service-description">{c.desc}</p>
                          </div>
                        </Link>
                      )}
                    </div>
                    {c.stats && (
                      <div className="service-container">
                        {c.stats.map((m, j) => (
                          <div key={j} className="service-block">
                            <div className="service-block-value">{m.value}</div>
                            <div className="service-block-label">{m.label}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {groups.map(g => {
          const col = GR[g.name];
          return (
            <div key={g.name} className="services-group" data-group={g.name} style={col ? { ["--g1" as string]: col[0], ["--g2" as string]: col[1] } : undefined}>
              <div className="hp-group-head"><h2 className="service-group-name">{g.name}{col?.[2] && <span className="gx-gsub">{col[2]}</span>}</h2></div>
              <Safe label={g.name}><CardsGrid keys={g.cards} /></Safe>
            </div>
          );
        })}
      </div>
    </div>
  );
}
