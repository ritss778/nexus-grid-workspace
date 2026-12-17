import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, inApp, winProps } from "../api";
import { safeHref, safeInternalPath } from "../lib/safe";
import { useApp, usePoll } from "../store";
import type { Alerts } from "../types";
import { ago, fmt, Icon, Ring, Spark } from "./bits";
import { getVisibleAlerts } from "../lib/notifyState";
import { trackRecentPlace, type RecentEntry } from "../lib/recentPlaces";
import { useDialogFocus } from "./ui";

export { trackRecentPlace };

interface TopStats {
  cpu?: { v: number | null; spark?: number[] };
  wan?: { v: number | null; v2: number | null; spark?: number[] };
  svc?: { v: number | null; v2: number | null };
  bk?: { v: number | null };
}

interface ReliabilitySummary {
  score?: number;
  summary?: { avg30?: number };
  backups?: { covered?: number; total?: number };
  risks?: { title: string; sev: string; section: string }[];
}

interface AdminSwitch {
  key: string;
  label: string;
  on: boolean;
  default?: boolean;
  text?: string;
}

type OvPanelKey = "status" | "tasks" | "alerts" | "pulse" | "backups" | "switches" | "weather" | "clock" | "notes" | "recent";

const PANEL_META: Record<OvPanelKey, { label: string; icon: string; staffOnly?: boolean; adminOnly?: boolean }> = {
  status: { label: "Estate status & safety", icon: "gauge", staffOnly: true },
  tasks: { label: "Tasks & approvals", icon: "tasks" },
  alerts: { label: "Needs attention", icon: "bell", staffOnly: true },
  pulse: { label: "Live telemetry · 1 h", icon: "activity", staffOnly: true },
  backups: { label: "Backups & cloud SLAs", icon: "database", staffOnly: true },
  switches: { label: "Company switches & lock", icon: "shield", adminOnly: true },
  clock: { label: "Global site clocks", icon: "clock" },
  weather: { label: "Weather forecast · 5 d", icon: "sun" },
  notes: { label: "Scratch notes", icon: "pencil" },
  recent: { label: "Recent destinations", icon: "history" },
};

const WX_ICONS: Record<number, string> = {
  0: "Clear",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Cloudy",
  45: "Fog",
  48: "Fog",
  51: "Drizzle",
  53: "Drizzle",
  55: "Rain",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  80: "Showers",
  95: "Storm",
};

const BACKUP_QUERIES: [string, string, number][] = [
  ["Proxmox VM backups", "(time() - max(pve_backup_last_success_timestamp)) / 3600", 30],
  ["Domain controller", "samba_ad_backup_age_hours", 30],
];

async function promOne(query: string): Promise<number | null> {
  try {
    const j = await api.get<{ data?: { result?: { value?: [number, string] }[] } }>(`/api/prom/query?query=${encodeURIComponent(query)}`);
    const v = Number(j?.data?.result?.[0]?.value?.[1]);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export default function OverviewDrawer({
  alerts,
  onOpenNotifications,
  onClose,
}: {
  alerts: Alerts | null;
  onOpenNotifications: () => void;
  onClose: () => void;
}) {
  const { me, can, toast } = useApp();
  const isStaff = can("feature:estate");
  const isSuper = !!me.user.superadmin;
  const drawerRef = useRef<HTMLElement>(null);
  useDialogFocus(drawerRef, onClose);

  const [picking, setPicking] = useState(false);
  const [enabledPanels, setEnabledPanels] = useState<OvPanelKey[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ga-ov-panels") || "null");
      if (Array.isArray(saved) && saved.length) return saved;
    } catch {
      /* ignore */
    }
    return ["status", "tasks", "alerts", "pulse", "backups", "switches", "clock", "weather", "recent", "notes"];
  });

  const visiblePanelKeys = useMemo(
    () =>
      enabledPanels.filter(k => {
        const meta = PANEL_META[k];
        if (!meta) return false;
        if (meta.staffOnly && !isStaff) return false;
        if (meta.adminOnly && !isSuper) return false;
        return true;
      }),
    [enabledPanels, isStaff, isSuper]
  );

  const togglePanel = (k: OvPanelKey) => {
    setEnabledPanels(prev => {
      const next = prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k];
      try {
        localStorage.setItem("ga-ov-panels", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Telemetry & live data polls
  const { data: top } = usePoll<TopStats>(isStaff ? "/api/live/topbar" : null, 30000);
  const { data: rel } = usePoll<ReliabilitySummary>(isStaff ? "/api/reliability" : null, 180000);
  const { data: pulse } = usePoll<{ now: number | null; cpu: [number, number][] }>(isStaff ? "/api/live/pulse" : null, 30000);
  const { data: tasks, refresh: reloadTasks } = usePoll<{ mine?: { id: number; title: string; done?: unknown; overdue?: boolean; by_name?: string; due?: string }[] }>(
    can("tab:tickets") ? "/svc/tickets/api/tasks" : null,
    120000
  );

  // Backups & extra PromQL telemetry
  const [backupAges, setBackupAges] = useState<(number | null)[] | null>(null);
  const [memPct, setMemPct] = useState<number | null>(null);
  const [nasPct, setNasPct] = useState<number | null>(null);
  useEffect(() => {
    if (!isStaff) return;
    let alive = true;
    const pull = async () => {
      if (document.hidden) return;
      const [bks, mem, nas] = await Promise.all([
        Promise.all(BACKUP_QUERIES.map(q => promOne(q[1]))),
        promOne("max(pve_node_memory_usage_bytes / pve_node_memory_size_bytes) * 100"),
        promOne("max(app_nas_pool_used_pct)"),
      ]);
      if (!alive) return;
      setBackupAges(bks);
      setMemPct(mem);
      setNasPct(nas);
    };
    pull();
    const id = setInterval(pull, 120000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [isStaff]);

  // Company switches (superadmin)
  const [switches, setSwitches] = useState<AdminSwitch[] | null>(null);
  const [swError, setSwError] = useState("");
  const [swBusy, setSwBusy] = useState<string | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  const loadSwitches = () => {
    setSwError("");
    api.get<{ switches?: AdminSwitch[] }>("/api/switches")
      .then(d => setSwitches(d.switches || []))
      .catch((e: Error) => setSwError(e.message || "Could not load switches"));
  };
  useEffect(() => {
    if (!isSuper) return;
    let alive = true;
    setSwError("");
    api.get<{ switches?: AdminSwitch[] }>("/api/switches")
      .then(d => { if (alive) setSwitches(d.switches || []); })
      .catch((e: Error) => { if (alive) setSwError(e.message || "Could not load switches"); });
    return () => { alive = false; };
  }, [isSuper]);

  const flipSwitch = async (s: AdminSwitch) => {
    if (swBusy === s.key) return;
    const nextOn = !s.on;
    setSwBusy(s.key);
    try {
      const res = await api.post<{ switches: AdminSwitch[] }>("/api/switches", { key: s.key, on: nextOn, text: s.text });
      setSwitches(res.switches);
      toast(`${s.label} ${nextOn ? "switched ON" : "switched OFF"}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSwBusy(null);
    }
  };

  const lockAllConsoles = async () => {
    if (lockBusy) return;
    setLockBusy(true);
    try {
      await api.post("/api/console/lock", {});
      toast("Control Center consoles locked");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setLockBusy(false);
    }
  };

  // World clocks tick every 15s
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);

  // Weather forecast (cached 30 min in localStorage)
  const [wx, setWx] = useState<{
    current?: { temperature_2m: number; apparent_temperature: number; relative_humidity_2m: number; weather_code: number; wind_speed_10m: number };
    daily?: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[] };
  } | null>(null);
  useEffect(() => {
    let alive = true;
    try {
      const cached = JSON.parse(localStorage.getItem("ga-wx-forecast") || "null");
      if (cached?.j?.current && Date.now() - cached.t < 30 * 60e3) {
        setWx(cached.j);
        return;
      }
    } catch {
      /* ignore */
    }
    api.get<{ sites?: { lat?: number; lon?: number }[] }>("/api/sites")
      .then(d => {
        const s0 = (d.sites || []).find(x => typeof x.lat === "number" && typeof x.lon === "number");
        if (!s0) throw new Error("no site");
        return fetch(`https://api.open-meteo.com/v1/forecast?latitude=${s0.lat}&longitude=${s0.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia%2FDubai`);
      })
      .then(r => r.json())
      .then(j => {
        if (alive && j?.current) {
          setWx(j);
          try {
            localStorage.setItem("ga-wx-forecast", JSON.stringify({ t: Date.now(), j }));
          } catch {
            /* ignore */
          }
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  // Scratch notes + recent places
  const [notes, setNotes] = useState(() => {
    try {
      return localStorage.getItem("ga-notes") || "";
    } catch {
      return "";
    }
  });
  const recent: RecentEntry[] = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem("ga-recent") || "[]");
    } catch {
      return [];
    }
  }, []);

  // Derived estate metrics
  const openTasks = (tasks?.mine || []).filter(t => !t.done);
  const visAlerts = getVisibleAlerts(alerts);
  const topAlerts = visAlerts.items
    .slice()
    .sort((a, b) => (a.sev === "critical" ? 0 : 1) - (b.sev === "critical" ? 0 : 1))
    .slice(0, 6);

  const slaScore = useMemo(() => {
    if (rel?.score != null) return Math.round(rel.score);
    if (!top?.svc?.v2) return null;
    const svcRatio = (top.svc.v || 0) / Math.max(1, top.svc.v2);
    const critPen = Math.min(20, visAlerts.critical * 4);
    const bkPen = (top.bk?.v ?? 0) > 12 ? 12 : (top.bk?.v ?? 0) > 8 ? 5 : 0;
    return Math.max(0, Math.min(100, Math.round(svcRatio * 100 - critPen - bkPen)));
  }, [rel, top, visAlerts.critical]);

  const markTaskDone = async (id: number) => {
    try {
      await api.post(`/svc/tickets/api/t/${id}/done`, {});
      toast("Task marked done");
      reloadTasks();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="scrim clear" onClick={onClose}>
      <aside ref={drawerRef} tabIndex={-1} className="ov-drawer glass" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Workspace Overview & Telemetry">
        <header className="drawer-h">
          <span className="phead-ic sm" style={{ background: "linear-gradient(135deg,var(--accent),var(--accent2))" }}><Icon name="activity" size={16} /></span>
          <div style={{ flex: 1 }}>
            <h2>Workspace Overview</h2>
            <small>{isStaff ? "Live infrastructure, tasks & site telemetry" : "Tasks, clocks, weather & personal notes"}</small>
          </div>
          <button type="button" className={`ib sm ${picking ? "on" : ""}`} onClick={() => setPicking(p => !p)} title="Customize Overview panels" aria-label="Customize Overview panels">
            <Icon name="sliders" size={15} />
          </button>
          <button type="button" className="ib sm" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="x" size={16} /></button>
        </header>

        {picking && (
          <div className="ov-pick">
            <small className="faint" style={{ display: "block", marginBottom: 6 }}>Choose which live cards appear in your Overview rail:</small>
            <div className="ov-pick-chips">
              {(Object.keys(PANEL_META) as OvPanelKey[])
                .filter(k => (!PANEL_META[k].staffOnly || isStaff) && (!PANEL_META[k].adminOnly || isSuper))
                .map(k => (
                  <button key={k} type="button" className={`ov-chip ${enabledPanels.includes(k) ? "on" : ""}`} onClick={() => togglePanel(k)}>
                    <Icon name={PANEL_META[k].icon} size={13} />
                    <span>{PANEL_META[k].label}</span>
                  </button>
                ))}
            </div>
          </div>
        )}

        <div className="drawer-b ov-scroll">
          {visiblePanelKeys.includes("status") && isStaff && (
            <section className="ov-card">
              <header>
                <Icon name="gauge" size={14} />
                <b>Estate Health &amp; Safety</b>
                <Link className="btn xs" to="/reliability" onClick={onClose}>Reliability</Link>
              </header>
              <div className="ring-row">
                <Ring value={slaScore} size={78} />
                <div className="kv" style={{ flex: 1 }}>
                  <div style={{ ["--k" as string]: "#30d158" }}><i /><span>Services up</span><b>{top?.svc ? `${fmt(top.svc.v)}/${fmt(top.svc.v2)}` : "—"}</b></div>
                  <div style={{ ["--k" as string]: "#ff453a" }}><i /><span>Critical alerts</span><b>{alerts ? fmt(visAlerts.critical) : "—"}</b></div>
                  <div style={{ ["--k" as string]: "#ff9f0a" }}><i /><span>Warnings</span><b>{alerts ? fmt(visAlerts.warning) : "—"}</b></div>
                  <div style={{ ["--k" as string]: "#64d2ff" }}><i /><span>Machines backed up</span><b>{rel?.backups ? `${rel.backups.covered}/${rel.backups.total}` : "—"}</b></div>
                  <div style={{ ["--k" as string]: "#bf5af2" }}><i /><span>30-day uptime</span><b>{rel?.summary?.avg30 != null ? `${rel.summary.avg30}%` : "—"}</b></div>
                </div>
              </div>
              {rel?.risks && rel.risks.length > 0 && (
                <div className="ov-risks">
                  {rel.risks.slice(0, 3).map((r, idx) => (
                    <Link key={idx} className="ov-risk" to={`/reliability#${r.section}`} onClick={onClose} style={{ ["--k" as string]: r.sev === "crit" ? "#ff453a" : "#ff9f0a" }}>
                      <i /><span>{r.title}</span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}

          {visiblePanelKeys.includes("tasks") && can("tab:tickets") && (
            <section className="ov-card">
              <header>
                <Icon name="tasks" size={14} />
                <b>My Tasks ({openTasks.length})</b>
                <Link className="btn xs" to="/tickets?v=tasks&new=task" onClick={onClose}>Send task</Link>
              </header>
              {openTasks.length === 0 ? (
                <div className="ok-strip">✓ No pending tasks assigned to you.</div>
              ) : (
                openTasks.slice(0, 5).map(t => (
                  <div key={t.id} className="alert-row" style={{ ["--k" as string]: t.overdue ? "#ff453a" : "var(--accent)" }}>
                    <div className="t">
                      <Link to="/tickets?v=tasks" onClick={onClose} style={{ flex: 1 }}>{t.title}</Link>
                      {t.overdue && <span className="sev">LATE</span>}
                      <button type="button" className="ib xs" onClick={() => markTaskDone(t.id)} title="Mark done" aria-label={`Mark "${t.title}" done`}><Icon name="check" size={13} /></button>
                    </div>
                    <small>{t.by_name ? `from ${t.by_name}` : ""}{t.due ? ` · due ${t.due}` : ""}</small>
                  </div>
                ))
              )}
            </section>
          )}

          {visiblePanelKeys.includes("alerts") && isStaff && alerts && (
            <section className="ov-card">
              <header>
                <Icon name="bell" size={14} />
                <b>Needs Attention</b>
                <button type="button" className="btn xs" onClick={onOpenNotifications}>Alert centre</button>
              </header>
              {topAlerts.length === 0 ? (
                <div className="ok-strip">✓ Estate clear — no active alerts.</div>
              ) : (
                topAlerts.map(a => (
                  <a
                    key={a.key}
                    className="alert-row"
                    style={{ ["--k" as string]: a.sev === "critical" ? "#ff453a" : a.sev === "warning" ? "#ff9f0a" : "#64d2ff" }}
                    href={safeHref(inApp(a.link || "#"), { allowHash: true }) || "#"}
                    {...winProps(a.link || "", a.title)}
                  >
                    <div className="t"><span>{a.title}</span><span className="sev">{a.sev === "critical" ? "CRIT" : "WARN"}</span></div>
                    <small>{alerts.cats[a.cat] || a.cat}{a.since ? ` · ${ago(a.since)}` : ""}</small>
                  </a>
                ))
              )}
            </section>
          )}

          {visiblePanelKeys.includes("pulse") && isStaff && (
            <section className="ov-card">
              <header><Icon name="activity" size={14} /><b>Live Pulse · 1h</b></header>
              <div className="ov-pulse-grid">
                <div>
                  <span><small>Host CPU</small><b>{fmt(top?.cpu?.v ?? pulse?.now ?? null, 1)}%</b></span>
                  <Spark pts={pulse?.cpu?.map(p => p[1]) || top?.cpu?.spark || []} color="var(--accent)" />
                </div>
                <div>
                  <span><small>Internet ↓ / ↑</small><b>{fmt(top?.wan?.v, 1)} / {fmt(top?.wan?.v2, 1)} Mb/s</b></span>
                  <Spark pts={top?.wan?.spark || []} color="#10b981" />
                </div>
                <div className="ov-kv-row">
                  <span>Host memory</span>
                  <b>{memPct != null ? `${memPct.toFixed(1)}%` : "—"}</b>
                </div>
                <div className="ov-kv-row">
                  <span>NAS Pool Used</span>
                  <b>{nasPct != null ? `${nasPct.toFixed(1)}%` : "—"}</b>
                </div>
              </div>
            </section>
          )}

          {visiblePanelKeys.includes("backups") && isStaff && (
            <section className="ov-card">
              <header>
                <Icon name="database" size={14} />
                <b>Backups &amp; Cloud Sync</b>
                <Link className="btn xs" to="/consoles/truenas?v=cloud" onClick={onClose}>TrueNAS</Link>
              </header>
              <div className="ov-bk-list">
                {BACKUP_QUERIES.map(([label, , warnH], i) => {
                  const h = backupAges?.[i] ?? null;
                  const state = h == null ? "" : h <= warnH ? "ok" : h <= warnH * 2 ? "warn" : "bad";
                  const txt = h == null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${Math.round(h / 24)} d`;
                  return (
                    <div key={label} className={`ov-bk ${state}`}>
                      <i /><span>{label}</span><b>{txt}</b>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {visiblePanelKeys.includes("switches") && isSuper && (
            <section className="ov-card">
              <header>
                <Icon name="shield" size={14} />
                <b>Company Switches</b>
                <button type="button" className="btn xs" disabled={lockBusy} onClick={lockAllConsoles} title="Require PIN unlock again">{lockBusy ? "Locking…" : "Lock consoles"}</button>
              </header>
              {swError ? (
                <div className="row-flex" style={{ justifyContent: "space-between", gap: 8 }}><small className="bad">{swError}</small><button type="button" className="btn xs" onClick={loadSwitches}>Retry</button></div>
              ) : !switches ? (
                <small className="faint">Loading global feature switches…</small>
              ) : (
                <div className="ov-sw-list">
                  {switches.map(sw => (
                    <label key={sw.key} className="ov-sw">
                      <div>
                        <b>{sw.label}</b>
                        <small>{sw.on ? "On" : "Off"}{sw.on !== sw.default ? " · custom" : ""}</small>
                      </div>
                      <input type="checkbox" checked={sw.on} disabled={swBusy === sw.key} onChange={() => flipSwitch(sw)} />
                    </label>
                  ))}
                </div>
              )}
            </section>
          )}

          {visiblePanelKeys.includes("clock") && (
            <section className="ov-card">
              <header><Icon name="clock" size={14} /><b>Site Clocks</b></header>
              <div className="ov-clock-main">
                <b>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</b>
                <small>{now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</small>
              </div>
              <div className="ov-clock-zones">
                {[
                  ["India", "Asia/Kolkata"],
                  ["London", "Europe/London"],
                ].map(([city, tz]) => (
                  <div key={city}>
                    <span>{city}</span>
                    <b>{now.toLocaleTimeString([], { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false })}</b>
                  </div>
                ))}
              </div>
            </section>
          )}

          {visiblePanelKeys.includes("weather") && (
            <section className="ov-card">
              <header><Icon name="sun" size={14} /><b>Weather</b></header>
              {!wx?.current ? (
                <small className="faint">Forecast unavailable right now.</small>
              ) : (
                <>
                  <div className="ov-wx-now">
                    <b>{Math.round(wx.current.temperature_2m)}°C</b>
                    <div>
                      <span>{WX_ICONS[wx.current.weather_code] || "Fair"}</span>
                      <small>Feels {Math.round(wx.current.apparent_temperature)}° · {wx.current.relative_humidity_2m}% RH · {Math.round(wx.current.wind_speed_10m)} km/h</small>
                    </div>
                  </div>
                  {wx.daily?.time && (
                    <div className="ov-wx-days">
                      {wx.daily.time.slice(1, 6).map((t, i) => (
                        <div key={t}>
                          <span>{new Date(t).toLocaleDateString([], { weekday: "short" })}</span>
                          <b>{Math.round(wx.daily!.temperature_2m_max[i + 1])}°</b>
                          <small>{Math.round(wx.daily!.temperature_2m_min[i + 1])}°</small>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {visiblePanelKeys.includes("notes") && (
            <section className="ov-card">
              <header><Icon name="pencil" size={14} /><b>Scratch Notes</b></header>
              <textarea
                className="ov-notes"
                rows={4}
                value={notes}
                onChange={e => {
                  const v = e.target.value;
                  setNotes(v);
                  try {
                    localStorage.setItem("ga-notes", v);
                  } catch {
                    /* ignore */
                  }
                }}
                placeholder="Quick scratchpad — kept locally in this browser…"
              />
            </section>
          )}

          {visiblePanelKeys.includes("recent") && (
            <section className="ov-card">
              <header><Icon name="history" size={14} /><b>Recent Destinations</b></header>
              {recent.length === 0 ? (
                <small className="faint">Pages and consoles you open will appear here.</small>
              ) : (
                <div className="ov-rec-list">
                  {recent.map(r => (
                    <Link key={r.u} to={safeInternalPath(r.u, "/")} onClick={onClose} className="ov-rec-row">
                      <Icon name={r.ic || "chevron"} size={14} />
                      <span>{r.n}</span>
                      <small>{ago(r.t / 1000)}</small>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
