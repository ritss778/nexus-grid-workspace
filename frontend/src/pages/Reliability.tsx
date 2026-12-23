// Reliability & backups — "are we safe?" in one page: risks first, then backups (every source), uptime, certificates, capacity.
// Data: /api/reliability (backend/app/reliability.py, all from Prometheus). Read-only; refreshes every 2 minutes.
import { useMemo, useState } from "react";
import { Icon } from "../components/bits";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ago = (ts?: number | null) => { if (!ts) return "never"; const h = (Date.now() / 1000 - ts) / 3600; return h < 1 ? `${Math.round(h * 60)} min ago` : h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)} h ago` : `${Math.round(h / 24)} days ago`; };
const gb = (b?: number | null) => (b == null ? "—" : b > 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export default function Reliability() {
  const { data: d, error: err, refresh } = usePoll<Item>("/api/reliability", 120000);
  const [q, setQ] = useState(""), [onlyBad, setOnlyBad] = useState(false);
  const svc = useMemo(() => (d?.services || []).filter((s: Item) => (!q || s.name.toLowerCase().includes(q.toLowerCase())) && (!onlyBad || !s.up || (s.d30 ?? 100) < 99.5)), [d, q, onlyBad]);
  if (err && !d) return <div className="page rel"><PageHeader title="Reliability & backups" icon="shield-check" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={6} /></div>;
  if (d.detail) return <div className="page"><div className="glass empty err"><p>{d.detail}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  const b = d.backups || {}, sum = d.summary || {}, score = d.score ?? 0, risks = d.risks || [];
  const scoreTone = score >= 85 ? "#30d158" : score >= 60 ? "#ff9f0a" : "#ff453a";
  return (
    <div className="page rel">
      <PageHeader title="Reliability & backups" sub="Is everything backed up, up and safe? Risks first — then backups, uptime, certificates and storage." icon="shield-check" color={["#30d158", "#0a84ff"]}
        actions={<button className="ib" title="Refresh" aria-label="Refresh reliability data" onClick={refresh}><Icon name="refresh" /></button>} />
      <div className="rel-top">
        <section className="panel glass rel-score">
          <svg viewBox="0 0 120 120" aria-label={`Score ${score} of 100`}><circle cx="60" cy="60" r="50" className="trk" /><circle cx="60" cy="60" r="50" className="val" style={{ stroke: scoreTone, strokeDasharray: `${(score / 100) * 314} 314` }} />
            <text x="60" y="58" textAnchor="middle" className="n">{score}</text><text x="60" y="78" textAnchor="middle" className="l">SAFETY SCORE</text></svg>
          <div className="rel-kpis">
            <div><small>Machines backed up</small><b className={(b.covered ?? 0) < (b.total ?? 0) ? "bad" : ""}>{b.covered ?? 0}/{b.total ?? 0}</b></div>
            <div><small>Services up now</small><b className={sum.down ? "bad" : ""}>{(sum.services ?? 0) - (sum.down ?? 0)}/{sum.services ?? 0}</b></div>
            <div><small>Avg uptime 30 days</small><b>{sum.avg30 ?? "—"}%</b></div>
            <div><small>Certificates &lt; 30 days</small><b className={sum.certs_soon ? "bad" : ""}>{sum.certs_soon ?? 0}</b></div>
          </div>
        </section>
        <section className="panel glass rel-risks">
          <header><h2>What needs doing</h2><small>{risks.length ? `${risks.length} item(s)` : "nothing"}</small></header>
          {!risks.length ? <div className="ok-strip">✓ No backup, capacity or certificate risks right now.</div>
            : <div className="rows">{risks.map((r: Item, i: number) => <a key={i} href={`#${r.section}`} className={"rel-risk " + r.sev}><Icon name={r.sev === "crit" ? "danger" : "info"} size={16} /><span><b>{r.title}</b><small>{r.detail}</small></span></a>)}</div>}
        </section>
      </div>

      <section className="panel glass" id="backups">
        <header><h2>Backups</h2><small>every copy we keep, newest first</small></header>
        <div className="rel-grid">
          <div className="rel-card"><h3><Icon name="server" size={15} />Proxmox — VMs &amp; containers (nightly 02:00 → NAS)</h3>
            <div className="rows">{(b.guests || []).map((g: Item) => <div key={g.vmid} className="rel-row">
              <span><b>{g.name}</b><small>{g.kind === "vm" ? "VM" : "CT"} {g.vmid}{!g.running ? " · stopped" : ""}</small></span>
              {!g.scheduled ? <Badge tone={g.running ? "crit" : ""}>{g.running ? "No backup" : "not backed up (stopped)"}</Badge>
                : g.failed ? <Badge tone="crit">Last backup failed</Badge> : <Badge tone={g.age_h && g.age_h > 30 ? "warn" : "ok"}>{ago(g.last_ok)}</Badge>}
            </div>)}</div></div>
          <div className="rel-card"><h3><Icon name="database" size={15} />ERP databases (SQL Server → NAS)</h3>
            {[...new Set<string>((b.erp || []).map((x: Item) => String(x.site)))].map(site => { const e = (b.erp || []).find((x: Item) => x.site === site); return (
              <div key={site} className="rel-row"><span><b>{site[0].toUpperCase() + site.slice(1)}</b><small>{e ? `last full ${e.full_age_h != null ? e.full_age_h.toFixed(0) + " h ago" : "?"}` : "no backup files on the NAS"}</small></span>
                {e ? <Badge tone={e.age_h > 8 ? "crit" : e.age_h > 3 ? "warn" : "ok"}>newest {e.age_h} h ago</Badge> : <Badge tone="crit">No backups</Badge>}</div>); })}
            <h3 style={{ marginTop: 14 }}><Icon name="cloud" size={15} />Off-site copy (NAS → OneDrive)</h3>
            {(b.cloud || []).map((c: Item) => {
              const okH: number | null = c.last_ok_h ?? c.age_h ?? null;
              const tone = c.running ? "info" : !c.ok ? "crit" : okH != null && okH > 8 ? "crit" : okH != null && okH > 3 ? "warn" : "ok";
              const label = c.running
                ? `uploading ${Math.round(c.progress ?? 0)}%`
                : !c.ok
                  ? "failed"
                  : okH == null
                    ? "no upload yet"
                    : `last upload ${okH < 1 ? "under an hour" : `${okH} h`} ago`;
              return (
                <div key={c.task} className="rel-row">
                  <span>
                    <b>{c.task}</b>
                    <small>{c.unsynced_bytes ? `${gb(c.unsynced_bytes)} waiting` : "in sync"}{c.interval_h ? ` · every ${c.interval_h === 1 ? "hour" : `${c.interval_h} h`}` : ""}</small>
                  </span>
                  <Badge tone={tone}>{label}</Badge>
                </div>
              );
            })}
          </div>
          <div className="rel-card"><h3><Icon name="hard-drive" size={15} />NAS &amp; dashboard</h3>
            <div className="rel-row"><span><b>NAS snapshots</b><small>point-in-time copies on TrueNAS</small></span><Badge tone={b.nas_snapshots ? "ok" : "warn"}>{b.nas_snapshots ?? "—"}</Badge></div>
            <div className="rel-row"><span><b>Dashboard nightly backup</b><small>databases, configs, code · {gb(b.dashboard?.bytes)} · {gb(b.dashboard?.free)} free</small></span><Badge tone={b.dashboard?.ok ? "ok" : "crit"}>{b.dashboard?.ok ? ago(b.dashboard?.last) : "Failed"}</Badge></div>
          </div>
        </div>
      </section>

      <div className="rel-two">
        <section className="panel glass" id="capacity">
          <header><h2>Storage</h2><small>fullest first</small></header>
          <div className="rows">{(d.storage || []).map((s: Item) => <div key={s.name} className="rel-bar">
            <div className="rel-bar-h"><b>{s.name}</b><small>{s.source}{s.used_gb != null ? ` · ${s.used_gb} GB of ${s.size_gb} GB used` : ""}{s.overcommit ? ` · disks promised ${s.overcommit}× its size` : ""}</small><em>{s.used_pct}%</em></div>
            <i><span style={{ width: `${Math.min(100, s.used_pct)}%`, background: s.used_pct > 90 ? "#ff453a" : s.used_pct > 80 ? "#ff9f0a" : "#30d158" }} /></i></div>)}</div>
        </section>
        <section className="panel glass" id="certs">
          <header><h2>Certificates</h2><small>soonest first · renewed automatically where set up</small></header>
          <div className="rows">{(d.certs || []).map((c: Item) => <div key={c.name} className="rel-row"><span><b>{c.name}</b><small>expires {c.expires}</small></span>
            <Badge tone={c.days < 7 ? "crit" : c.days < 21 ? "warn" : c.days < 45 ? "info" : "ok"}>{c.days.toFixed(0)} days</Badge></div>)}</div>
        </section>
      </div>

      <section className="panel glass" id="uptime">
        <header><h2>Uptime</h2><small>from the monitoring probes · worst first</small></header>
        <div className="row-flex" style={{ gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
          <SearchBar className="grow" value={q} onChange={setQ} placeholder="Find a service" debounce={0} />
          <label className="row-flex" style={{ gap: 6, fontSize: 13 }}><input type="checkbox" checked={onlyBad} onChange={e => setOnlyBad(e.target.checked)} />Only problems</label>
        </div>
        <div className="ctable-wrap" tabIndex={0} role="region" aria-label="Table, scrollable"><table className="ctable rel-table"><thead><tr><th>Service</th><th>Now</th><th>7 days</th><th>30 days</th><th>Down (30 d)</th></tr></thead>
          <tbody>{svc.map((s: Item) => <tr key={s.name}><td><b>{s.name}</b> <small className="faint">{s.kind}</small></td><td><Badge tone={s.up ? "ok" : "crit"}>{s.up ? "Up" : "Down"}</Badge></td>
            <td>{s.d7 != null ? `${s.d7}%` : "—"}</td><td><span className="rel-pct" style={{ ["--v" as string]: `${s.d30 ?? 0}%` }}>{s.d30 != null ? `${s.d30}%` : "—"}</span></td>
            <td>{s.down_min_30d != null ? (s.down_min_30d < 60 ? `${s.down_min_30d} min` : s.down_min_30d < 2880 ? `${(s.down_min_30d / 60).toFixed(1)} h` : `${(s.down_min_30d / 1440).toFixed(1)} d`) : "—"}</td></tr>)}</tbody></table></div>
      </section>
      <small className="faint">Updated {ago(d.generated)} · score: 100 minus 15 per critical and 5 per warning item, 2 per service down.</small>
    </div>
  );
}
