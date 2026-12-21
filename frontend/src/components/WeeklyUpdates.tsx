// Weekly updates panel (20 Dec 2026): status written by /usr/local/sbin/nexus-weekly-update (Sat 03:00, status refresh daily).
import { useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "./bits";

type Sys = { group: string; name: string; ok: boolean | null; pending: number | null; before: number | null; detail: string; version?: string | null };
type Sum = { total: number; ok: number; failed: number; unmanaged: number; pending: number };
type WU = { available: boolean; schedule?: string; mode?: string; finished?: string; last_update_run?: string | null; last_update_summary?: Sum | null;
  summary?: Sum; systems?: Sys[]; history?: (Sum & { at: string })[] };

const when = (s?: string | null) => s ? new Date(s).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";
const tone = (s: Sys) => s.ok === null ? "muted" : s.ok === false ? "bad" : (s.pending || 0) > 0 ? "warn" : "ok";
const GROUPS = ["Hypervisor", "Firewall", "Storage", "Containers", "Virtual machines"];

export function WeeklyUpdates() {
  const [d, setD] = useState<WU | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api.get<WU>("/api/updates/weekly").then(setD).catch(() => setD({ available: false })); }, []);
  if (!d) return <section className="st-card es-c wu"><header><h3>Weekly updates</h3></header><p className="faint">Loading…</p></section>;
  if (!d.available) return <section className="st-card es-c wu"><header><h3>Weekly updates</h3></header><p className="faint">No status yet — it appears after the first check.</p></section>;
  const S = d.systems || [];
  const last = d.last_update_run;
  const ls = d.last_update_summary;
  const head = !last ? { t: "warn", m: "No weekly update has run yet" } : ls && ls.failed ? { t: "bad", m: `Last run: ${ls.failed} problem${ls.failed === 1 ? "" : "s"}` } : { t: "ok", m: "Last run completed" };
  return (
    <section className="st-card es-c wu">
      <header><h3>Weekly updates</h3><span className="faint">{d.schedule} · checked {when(d.finished)}</span></header>
      <div className={`wu-head ${head.t}`}><Icon name={head.t === "ok" ? "check" : "alert"} size={16} /><b>{head.m}</b><span>{last ? when(last) : "first run: next Saturday 03:00"}</span></div>
      <div className="wu-stats">
        <span><b>{d.summary?.pending ?? 0}</b><small>updates waiting</small></span>
        <span><b>{S.filter(s => tone(s) === "ok").length}</b><small>up to date</small></span>
        <span className={S.some(s => s.ok === false) ? "bad" : ""}><b>{S.filter(s => s.ok === false).length}</b><small>need attention</small></span>
        <span><b>{S.filter(s => s.ok === null).length}</b><small>not automatic</small></span>
      </div>
      {GROUPS.map(g => { const rows = S.filter(s => s.group === g); if (!rows.length) return null;
        const waiting = rows.reduce((a, s) => a + (s.pending || 0), 0), bad = rows.filter(s => s.ok === false).length;
        const isOpen = open === g || (g !== "Containers" && g !== "Virtual machines");
        return (
          <div key={g} className="wu-g">
            <button type="button" className="wu-gh" onClick={() => setOpen(open === g ? null : g)} aria-expanded={isOpen}>
              <b>{g}</b><span className="faint">{rows.length} · {waiting ? `${waiting} waiting` : "nothing waiting"}{bad ? ` · ${bad} problem${bad === 1 ? "" : "s"}` : ""}</span>
              <Icon name="chevron" size={14} />
            </button>
            {isOpen && <ul className="wu-list">{rows.map(s => (
              <li key={s.name} className={tone(s)}><i /><span className="wu-n">{s.name}{s.version ? <small>{s.version}</small> : null}</span>
                <span className="wu-d">{s.pending ? `${s.pending} waiting · ` : ""}{s.detail}</span></li>))}</ul>}
          </div>);
      })}
      {d.history && d.history.length > 0 && <p className="faint wu-hist">Recent runs: {d.history.slice().reverse().map(h => `${when(h.at)} (${h.failed ? h.failed + " problems" : "ok"})`).join(" · ")}</p>}
    </section>
  );
}

// NAS disk maintenance card (20 Dec 2026): TrueNAS cron disk-maint.sh (Sundays 06:00) + daily disk-report.sh, via /api/updates/weekly → disk_maint
type DM = { schedule: string; pools?: { name: string; status: string; healthy: boolean; scan: string; state: string; start: string | null; end: string | null; errors: number | null }[];
  builtin_task_enabled?: boolean; cron_enabled?: boolean; next?: { date: string; what: string }; log?: { at: string; line: string }[]; error?: string };
export function DiskMaint() {
  const [d, setD] = useState<DM | null | undefined>(undefined);
  useEffect(() => { api.get<WU & { disk_maint?: DM }>("/api/updates/weekly").then(r => setD(r.disk_maint || null)).catch(() => setD(null)); }, []);
  if (d === undefined) return <section className="st-card es-c wu"><header><h3>NAS disk maintenance</h3></header><p className="faint">Loading…</p></section>;
  if (!d) return <section className="st-card es-c wu"><header><h3>NAS disk maintenance</h3></header><p className="faint">No status yet — it appears after the next daily check (07:30).</p></section>;
  const p = d.pools?.[0];
  const dur = p?.start && p?.end ? Math.round((+new Date(p.end) - +new Date(p.start)) / 60000) : null;
  const bad = !!d.error || !d.cron_enabled || (p && (!p.healthy || (p.errors || 0) > 0));
  const head = d.error ? "NAS not reachable" : !d.cron_enabled ? "Sunday disk job is switched off" : p && (p.errors || 0) > 0 ? `Last scrub found ${p.errors} error(s)` : p && !p.healthy ? "Pool is not healthy" : "Working — last check clean";
  return (
    <section className="st-card es-c wu">
      <header><h3>NAS disk maintenance</h3><span className="faint">{d.schedule}</span></header>
      <div className={`wu-head ${bad ? "bad" : "ok"}`}><Icon name={bad ? "alert" : "check"} size={16} /><b>{head}</b>{d.next && <span>next: {new Date(d.next.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} 06:00 · {d.next.what}</span>}</div>
      {p && <div className="wu-stats">
        <span><b>{p.status}</b><small>{p.name}</small></span>
        <span><b>{p.end ? when(p.end) : p.state || "—"}</b><small>last {String(p.scan || "scan").toLowerCase()} finished</small></span>
        <span><b>{dur != null ? `${Math.floor(dur / 60)} h ${dur % 60} m` : "—"}</b><small>took</small></span>
        <span className={(p.errors || 0) > 0 ? "bad" : ""}><b>{p.errors ?? "—"}</b><small>errors found</small></span>
      </div>}
      {d.log && d.log.length > 0 && <ul className="wu-list">{d.log.map((l, i) => (
        <li key={i} className={/FAILED/.test(l.line) ? "bad" : "ok"}><i /><span className="wu-n"><small>{when(l.at)}</small></span><span className="wu-d">{l.line.replace(/^.*?(STARTED|RESULT|FAILED)/, "$1")}</span></li>))}</ul>}
      <p className="faint wu-hist">ZFS has no defrag; the scrub reads every block and repairs from the mirror. The built-in TrueNAS scrub task is {d.builtin_task_enabled ? "ON (it may run twice!)" : "off on purpose so the scrub doesn't run twice"}.</p>
    </section>
  );
}
