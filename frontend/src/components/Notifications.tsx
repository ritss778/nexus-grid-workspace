import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, BASE, inApp } from "../api";
import { safeHref } from "../lib/safe";
import { useApp, usePoll } from "../store";
import type { Alert, Alerts } from "../types";
import { useNotices } from "./Inbox";
import { ago, Icon, Spark } from "./bits";
import { useEsc } from "./ui";

interface NotifyState {
  snooze: Record<string, number>;
  dismiss: Record<string, number>;
  sev: Record<string, boolean>;
  desktop: boolean;
  sound: boolean;
  known: string[];
  dnd: number; // 0 = off, -1 = indefinite, >0 = epoch ms
  quiet: { on: boolean; from: string; to: string };
  critThrough: boolean;
  muteRule: Record<string, string>;
  muteCat: Record<string, boolean>;
}

interface AlertDetail {
  cat_name?: string;
  labels?: Record<string, string>;
  rule?: string;
  window?: string;
  hint?: string;
  query?: string;
  lines?: { t: number; src?: string; text: string }[];
  series?: [number, number][];
  error?: string;
}

const DEF_STATE: NotifyState = {
  snooze: {},
  dismiss: {},
  sev: { critical: true, warning: true, info: true, task: true },
  desktop: false,
  sound: false,
  known: [],
  dnd: 0,
  quiet: { on: false, from: "22:00", to: "07:00" },
  critThrough: true,
  muteRule: {},
  muteCat: {},
};

export function readNotifyState(): NotifyState {
  try {
    const raw = JSON.parse(localStorage.getItem("ga-notify") || "{}");
    return {
      ...DEF_STATE,
      ...raw,
      sev: { ...DEF_STATE.sev, ...(raw.sev || {}) },
      quiet: { ...DEF_STATE.quiet, ...(raw.quiet || {}) },
      muteRule: { ...(raw.muteRule || {}) },
      muteCat: { ...(raw.muteCat || {}) },
    };
  } catch {
    return { ...DEF_STATE };
  }
}

export function saveNotifyState(s: NotifyState) {
  try {
    localStorage.setItem("ga-notify", JSON.stringify(s));
  } catch {
    /* private mode */
  }
  dispatchEvent(new CustomEvent("ga-notify-sync", { detail: s }));
}

function toMins(t: string): number {
  const [h, m] = String(t || "0:0").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function isInQuietHours(s: NotifyState): boolean {
  if (!s.quiet.on) return false;
  const d = new Date();
  const n = d.getHours() * 60 + d.getMinutes();
  const a = toMins(s.quiet.from);
  const b = toMins(s.quiet.to);
  return a <= b ? n >= a && n < b : n >= a || n < b;
}

export function isNotifyMutedNow(s = readNotifyState()): boolean {
  return s.dnd === -1 || s.dnd > Date.now() || isInQuietHours(s);
}

export function dndSummaryText(s: NotifyState): string {
  if (s.dnd === -1) return "until turned back on";
  if (s.dnd > Date.now()) {
    const dt = new Date(s.dnd);
    const sameDay = dt.toDateString() === new Date().toDateString();
    const t = dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `until ${sameDay ? t : `tomorrow ${t}`}`;
  }
  if (isInQuietHours(s)) return `quiet hours until ${s.quiet.to}`;
  return "";
}

export function isAlertHidden(a: Alert, s = readNotifyState()): boolean {
  if (s.snooze[a.key] && s.snooze[a.key] > Date.now()) return true;
  if (s.dismiss[a.key]) return true;
  if (a.rule && s.muteRule[a.rule]) return true;
  if (a.cat && s.muteCat[a.cat]) return true;
  return false;
}

export function getVisibleAlerts(alerts: Alerts | null | undefined, s = readNotifyState()) {
  const items = (alerts?.items || []).filter(a => !isAlertHidden(a, s));
  let critical = 0;
  let warning = 0;
  let info = 0;
  for (const a of items) {
    if (a.sev === "critical") critical++;
    else if (a.sev === "warning") warning++;
    else info++;
  }
  return { items, critical, warning, info, total: critical + warning };
}

export function playChime() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.35);
    g.gain.setValueAtTime(0.12, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch {
    /* audio blocked */
  }
}

export async function showDesktopNotification(title: string, body: string, tag: string, url = "/app/"): Promise<{ ok: boolean; why?: string }> {
  if (!("Notification" in window)) return { ok: false, why: "Browser does not support desktop notifications" };
  if (Notification.permission !== "granted") {
    return { ok: false, why: `Permission is ${Notification.permission} — allow notifications in site settings` };
  }
  const opts: NotificationOptions = { body, tag, icon: "/favicon.svg", badge: "/favicon.svg", data: { url } };
  if ("serviceWorker" in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.register("/ga-sw.js", { scope: "/" }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Service worker timed out")), 4000)),
      ]);
      await reg.showNotification(title, opts);
      return { ok: true };
    } catch {
      /* fallback below */
    }
  }
  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return { ok: true };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}

// Background watcher mounted inside StudioShell to fire chimes, desktop alerts & screen toasts
export function useNotificationWatcher(alerts: Alerts | null, onOpenNotifications: () => void) {
  const firstRef = useRef(true);
  const timersRef = useRef<number[]>([]);
  const [liveToasts, setLiveToasts] = useState<Alert[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(id => clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!alerts?.items) return;
    const s = readNotifyState();
    const keys = new Set(alerts.items.map(i => i.key));
    let dirty = false;
    for (const k of Object.keys(s.dismiss)) if (!keys.has(k)) { delete s.dismiss[k]; dirty = true; }
    for (const [k, t] of Object.entries(s.snooze)) if (t < Date.now()) { delete s.snooze[k]; dirty = true; }

    const fresh = alerts.items.filter(i => !s.known.includes(i.key) && !isAlertHidden(i, s) && i.sev !== "info");
    if (fresh.length > 0 || s.known.length !== keys.size || dirty) {
      s.known = [...keys];
      saveNotifyState(s);
    }

    if (firstRef.current) {
      firstRef.current = false;
      return;
    }

    const muted = isNotifyMutedNow(s);
    const pop = fresh.filter(i => !muted || (s.critThrough && i.sev === "critical"));
    if (!pop.length) return;

    setLiveToasts(prev => [...pop.slice(0, 3), ...prev].slice(0, 4));
    pop.slice(0, 3).forEach(p => {
      const id = window.setTimeout(() => {
        setLiveToasts(prev => prev.filter(x => x.key !== p.key));
      }, 9000);
      timersRef.current.push(id);
    });

    if (s.sound && pop.some(i => i.sev === "critical")) playChime();
    if (s.desktop) {
      pop
        .filter(i => i.sev === "critical" || i.sev === "warning")
        .slice(0, 4)
        .forEach(i => {
          showDesktopNotification(`NEXUS-GRID · ${i.sev.toUpperCase()}`, `${i.title}${i.detail ? ` — ${i.detail}` : ""}`, i.key);
        });
    }
  }, [alerts]);

  const ToastOverlay =
    liveToasts.length > 0 ? (
      <div className="gn-toasts" aria-live="polite">
        {liveToasts.map(t => (
          <div
            key={t.key}
            className={`gn-toast ${t.sev}`}
            onClick={() => {
              setLiveToasts(prev => prev.filter(x => x.key !== t.key));
              onOpenNotifications();
            }}
          >
            <div className="gn-toast-h">
              <b>{t.sev.toUpperCase()} · {alerts?.cats[t.cat] || t.cat}</b>
              <button
                type="button"
                className="ib xs"
                aria-label="Close notification"
                onClick={e => {
                  e.stopPropagation();
                  setLiveToasts(prev => prev.filter(x => x.key !== t.key));
                }}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
            <span>{t.title}</span>
          </div>
        ))}
      </div>
    ) : null;

  return { ToastOverlay };
}

const sevColor = (s: string) => (s === "critical" ? "#ff453a" : s === "warning" ? "#ff9f0a" : "#64d2ff");
const durFmt = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);
const absFmt = (t: number) => new Date(t * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default function Notifications({ alerts, onClose }: { alerts: Alerts | null; onClose: () => void }) {
  const { can, toast } = useApp();
  const [st, setSt] = useState<NotifyState>(readNotifyState);
  const [cat, setCat] = useState("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [muteOpen, setMuteOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [fq, setFq] = useState("");
  const [details, setDetails] = useState<Record<string, AlertDetail> | null>(null);
  const [detBusy, setDetBusy] = useState(false);

  const notes = useNotices();
  const mine = (notes.data?.items || []).filter(n => !n.read).slice(0, 6);
  const { data: tasksData, refresh: reloadTasks } = usePoll<{ mine?: { id: number; title: string; done?: unknown; overdue?: boolean; by_name?: string; due?: string }[] }>(
    can("tab:tickets") ? "/svc/tickets/api/tasks" : null,
    120000
  );
  const openTasks = (tasksData?.mine || []).filter(t => !t.done);

  useEsc(() => {
    if (full) setFull(false);
    else onClose();
  });

  const patch = (fn: (draft: NotifyState) => void) => {
    setSt(prev => {
      const next: NotifyState = {
        ...prev,
        sev: { ...prev.sev },
        quiet: { ...prev.quiet },
        snooze: { ...prev.snooze },
        dismiss: { ...prev.dismiss },
        muteRule: { ...prev.muteRule },
        muteCat: { ...prev.muteCat },
      };
      fn(next);
      saveNotifyState(next);
      return next;
    });
  };

  const pullDetail = async (force = false) => {
    if (detBusy) return;
    if (details && !force) return;
    setDetBusy(true);
    try {
      const r = await api.get<{ details?: Record<string, AlertDetail> }>("/api/live/alerts/detail");
      setDetails(r.details || {});
    } catch {
      setDetails(d => d || {});
    } finally {
      setDetBusy(false);
    }
  };

  useEffect(() => {
    if (full) pullDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);

  const allItems = alerts?.items || [];
  const visible = useMemo(() => allItems.filter(a => !isAlertHidden(a, st)), [allItems, st]);
  const hiddenBySnoozeOrDismiss = useMemo(
    () => allItems.filter(a => !(a.rule && st.muteRule[a.rule]) && !st.muteCat[a.cat] && ((st.snooze[a.key] && st.snooze[a.key] > Date.now()) || st.dismiss[a.key])),
    [allItems, st]
  );

  const filtered = useMemo(() => {
    return visible.filter(a => st.sev[a.sev] && (cat === "all" || a.cat === cat));
  }, [visible, st.sev, cat]);

  const byCat = useMemo(() => {
    const m: Record<string, Alert[]> = {};
    for (const a of filtered) (m[a.cat] ||= []).push(a);
    return m;
  }, [filtered]);

  const mutedNow = isNotifyMutedNow(st);
  const cats = alerts?.cats || {};
  const sevCounts = useMemo(
    () => ({
      critical: visible.filter(a => a.sev === "critical").length,
      warning: visible.filter(a => a.sev === "warning").length,
      info: visible.filter(a => a.sev === "info").length,
    }),
    [visible]
  );

  const fullFiltered = useMemo(() => {
    if (!fq.trim()) return filtered;
    const q = fq.trim().toLowerCase();
    return filtered.filter(i => {
      const d = details?.[i.key];
      const hay = [i.title, i.detail, i.example, JSON.stringify(d?.labels || {}), (d?.lines || []).map(x => x.text).join(" ")].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [filtered, fq, details]);

  const formatPlain = (i: Alert) => {
    const d = details?.[i.key];
    return [
      `${i.sev.toUpperCase()}: ${i.title}`,
      i.detail && `What: ${i.detail}`,
      d?.cat_name && `Category: ${d.cat_name}`,
      i.since && `Since: ${absFmt(i.since)} (${ago(i.since)})`,
      i.value && `Count / value: ${i.value}`,
      d?.labels && Object.keys(d.labels).length && `Where: ${Object.entries(d.labels).map(([k, v]) => `${k}=${v}`).join(", ")}`,
      `Source: ${i.src || ""} · rule ${d?.rule || i.rule || ""}`,
      d?.query && `Rule query: ${d.query}`,
      d?.hint && `What to check: ${d.hint}`,
      d?.lines?.length && `Recent log lines:\n${d.lines.map(l => `  ${new Date(l.t * 1000).toLocaleTimeString()} ${l.text}`).join("\n")}`,
      i.example && !d?.lines?.length && `Example line: ${i.example}`,
      i.link && `Link: ${i.link}`,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const copyText = (txt: string, msg: string) => {
    navigator.clipboard
      ?.writeText(txt)
      .then(() => toast(msg))
      .catch(() => toast("Clipboard access blocked by browser"));
  };

  const setDndHours = (h: number) => {
    patch(d => {
      d.dnd = h === 0 ? 0 : h === -1 ? (d.dnd === -1 ? 0 : -1) : Date.now() + h * 3600e3;
    });
    setMuteOpen(false);
    toast(h === 0 ? "Notifications unmuted" : "Do Not Disturb updated");
  };

  const tom8 = new Date();
  tom8.setDate(tom8.getDate() + (tom8.getHours() >= 8 ? 1 : 0));
  tom8.setHours(8, 0, 0, 0);
  const toMorningHours = +((tom8.getTime() - Date.now()) / 3600e3).toFixed(3);

  const markTaskDone = async (id: number) => {
    try {
      await api.post(`/svc/tickets/api/t/${id}/done`, {});
      toast("Task marked done");
      reloadTasks();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const sendDesktopTest = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
    const res = await showDesktopNotification("NEXUS-GRID · Test", "Notifications are working cleanly on this device.", "ga-test");
    toast(res.ok ? "Test notification sent" : res.why || "Failed to send notification");
  };

  const mutedKindsCount = Object.keys(st.muteRule).length + Object.values(st.muteCat).filter(Boolean).length;

  return (
    <div className="scrim clear" onClick={onClose}>
      <aside className={`notif glass ${full ? "full" : ""}`} onClick={e => e.stopPropagation()} role="dialog" aria-label="Notification Center">
        <header className="drawer-h">
          <span className="phead-ic sm" style={{ background: "linear-gradient(135deg,#ff6a3d,#ff453a)" }}><Icon name="bell" size={16} /></span>
          <div style={{ flex: 1 }}>
            <h2>Notifications</h2>
            <small>
              {alerts
                ? `${sevCounts.critical} critical · ${sevCounts.warning} warn${alerts.generated ? ` · ${ago(alerts.generated)}` : ""}`
                : `${mine.length} new for you · ${openTasks.length} tasks`}
            </small>
          </div>
          <button
            type="button"
            className={`ib sm ${mutedNow || muteOpen ? "on" : ""}`}
            onClick={() => setMuteOpen(m => !m)}
            title="Mute, Do Not Disturb & Quiet Hours (Shift+M)"
          >
            <Icon name={mutedNow ? "bell-off" : "bell"} size={15} />
          </button>
          <button
            type="button"
            className={`ib sm ${full ? "on" : ""}`}
            onClick={() => setFull(f => !f)}
            title={full ? "Back to drawer" : "Full-screen long format inspector"}
          >
            <Icon name={full ? "minimize" : "maximize"} size={15} />
          </button>
          <button type="button" className="ib sm" onClick={onClose} title="Close (Esc)"><Icon name="x" size={16} /></button>
        </header>

        {mutedNow && (
          <div className="gn-dnd-bar">
            <Icon name="bell" size={14} />
            <span>
              <b>Muted</b> {dndSummaryText(st)}
              {st.critThrough ? " · critical still breaks through" : ""}
            </span>
            {st.dnd !== 0 && (
              <button type="button" className="btn xs" onClick={() => setDndHours(0)}>Turn off</button>
            )}
          </div>
        )}

        {muteOpen && (
          <div className="gn-mute-panel">
            <div className="gn-mph">Pause pop-ups, sound &amp; desktop alerts</div>
            <div className="gn-chips">
              <button type="button" onClick={() => setDndHours(1)}>1 hour</button>
              <button type="button" onClick={() => setDndHours(4)}>4 hours</button>
              <button type="button" onClick={() => setDndHours(toMorningHours)}>Until 8:00</button>
              <button type="button" className={st.dnd === -1 ? "on" : ""} onClick={() => setDndHours(-1)}>Indefinite</button>
            </div>

            <label className="gn-row">
              <input type="checkbox" checked={st.quiet.on} onChange={e => patch(d => { d.quiet.on = e.target.checked; })} />
              <span>Daily quiet hours</span>
              <input type="time" value={st.quiet.from} onChange={e => patch(d => { d.quiet.from = e.target.value; })} />
              <span>–</span>
              <input type="time" value={st.quiet.to} onChange={e => patch(d => { d.quiet.to = e.target.value; })} />
            </label>

            <label className="gn-row">
              <input type="checkbox" checked={st.critThrough} onChange={e => patch(d => { d.critThrough = e.target.checked; })} />
              <span>Let critical alerts break through Do Not Disturb</span>
            </label>

            {Object.keys(cats).length > 0 && (
              <>
                <div className="gn-mph">Hide categories</div>
                <div className="gn-chips">
                  {Object.entries(cats).map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      className={st.muteCat[k] ? "off" : "on"}
                      onClick={() =>
                        patch(d => {
                          if (d.muteCat[k]) delete d.muteCat[k];
                          else d.muteCat[k] = true;
                        })
                      }
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </>
            )}

            <Link to="/push" className="btn sm" style={{ marginTop: 8, width: "100%", justifyContent: "space-between" }} onClick={onClose}>
              <span><Icon name="smartphone" size={14} /> Mobile push alerts (ntfy)</span>
              <Icon name="chevron" size={14} />
            </Link>
          </div>
        )}

        {/* Severity summary pills */}
        {alerts && (
          <div className="gn-sum">
            {(
              [
                ["critical", "Critical", "#ff453a"],
                ["warning", "Warning", "#ff9f0a"],
                ["info", "Info", "#64d2ff"],
              ] as const
            ).map(([k, label, col]) => (
              <button
                key={k}
                type="button"
                className={`gn-sv ${st.sev[k] ? "on" : ""}`}
                style={{ ["--c" as string]: col }}
                onClick={() => patch(d => { d.sev[k] = !d.sev[k]; })}
              >
                <b>{sevCounts[k]}</b>
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Category tabs */}
        {alerts && Object.keys(cats).length > 0 && (
          <div className="gn-cats">
            <button type="button" className={cat === "all" ? "on" : ""} onClick={() => setCat("all")}>All ({visible.filter(i => st.sev[i.sev]).length})</button>
            {Object.entries(cats).map(([k, label]) => {
              const n = visible.filter(i => i.cat === k && st.sev[i.sev]).length;
              return (
                <button key={k} type="button" className={`${cat === k ? "on" : ""} ${n === 0 ? "zero" : ""}`} onClick={() => setCat(k)}>
                  {label} {n > 0 && <i>{n}</i>}
                </button>
              );
            })}
          </div>
        )}

        {/* Controls row: desktop, sound, dismiss shown */}
        <div className="gn-opts">
          <label className="chk">
            <input
              type="checkbox"
              checked={st.desktop}
              onChange={async e => {
                const on = e.target.checked;
                if (on && "Notification" in window && Notification.permission !== "granted") {
                  const res = await Notification.requestPermission();
                  if (res !== "granted") {
                    toast("Browser notification permission denied");
                    return;
                  }
                }
                patch(d => { d.desktop = on; });
              }}
            />
            Desktop
          </label>
          <button type="button" className="btn xs" onClick={sendDesktopTest}>Send test</button>
          <label className="chk">
            <input
              type="checkbox"
              checked={st.sound}
              onChange={e => {
                const on = e.target.checked;
                patch(d => { d.sound = on; });
                if (on) playChime();
              }}
            />
            Sound
          </label>
          <span style={{ flex: 1 }} />
          {filtered.length > 0 && (
            <button
              type="button"
              className="btn xs"
              onClick={() => {
                patch(d => {
                  for (const a of filtered) d.dismiss[a.key] = 1;
                });
                toast(`Dismissed ${filtered.length} alerts until state changes`);
              }}
            >
              Dismiss shown
            </button>
          )}
        </div>

        {/* Full screen search bar */}
        {full && (
          <div className="gn-fbar">
            <div className="search2" style={{ flex: 1 }}>
              <Icon name="search" size={14} />
              <input value={fq} onChange={e => setFq(e.target.value)} placeholder="Filter alerts, hosts, labels & log lines…" />
            </div>
            <small className="muted">{fullFiltered.length} of {filtered.length}</small>
            <button type="button" className="btn xs" onClick={() => copyText(fullFiltered.map(formatPlain).join("\n\n---\n\n"), "Copied all alerts")}>Copy all</button>
            <button type="button" className="btn xs" onClick={() => pullDetail(true)}>{detBusy ? "Refreshing…" : "Refresh details"}</button>
          </div>
        )}

        <div className="drawer-b">
          {/* For you notices */}
          {!full && mine.length > 0 && (
            <section style={{ marginBottom: 14 }}>
              <div className="sec row-flex" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <span>For you · {mine.length}</span>
                <button type="button" className="btn xs" onClick={() => api.post("/api/notices/read", {}).then(notes.refresh).catch(() => undefined)}>Mark all read</button>
              </div>
              {mine.map(n => (
                <Link
                  key={n.id}
                  to={n.link || "/inbox"}
                  onClick={() => {
                    api.post("/api/notices/read", { ids: [n.id] }).then(notes.refresh).catch(() => undefined);
                    onClose();
                  }}
                  className="alert-row"
                  style={{ ["--k" as string]: n.kind === "bill" ? "#1797c8" : n.kind === "review" ? "#ff9f0a" : "#22a86a" }}
                >
                  <div className="t"><span>{n.title}</span></div>
                  <small>{ago(new Date(n.at).getTime() / 1000)}</small>
                </Link>
              ))}
            </section>
          )}

          {/* Tasks */}
          {!full && openTasks.length > 0 && (
            <section style={{ marginBottom: 14 }}>
              <div className="sec" style={{ marginBottom: 6 }}>Tasks assigned to you · {openTasks.length}</div>
              {openTasks.slice(0, 4).map(t => (
                <div key={t.id} className="alert-row" style={{ ["--k" as string]: t.overdue ? "#ff453a" : "var(--accent)" }}>
                  <div className="t">
                    <Link to="/tickets?v=tasks" onClick={onClose} style={{ flex: 1 }}>{t.title}</Link>
                    {t.overdue && <span className="sev">LATE</span>}
                    <button type="button" className="btn xs" onClick={() => markTaskDone(t.id)}>Done</button>
                  </div>
                  <small>{t.by_name ? `from ${t.by_name}` : ""}{t.due ? ` · due ${t.due}` : ""}</small>
                </div>
              ))}
            </section>
          )}

          {/* Empty state */}
          {alerts && filtered.length === 0 && (
            <div className="ok-strip">✓ All clear{cat !== "all" ? ` in ${cats[cat] || cat}` : ""}.</div>
          )}

          {/* Full screen long-format list */}
          {full && fullFiltered.length > 0 && (
            <div className="gn-fl">
              {fullFiltered.map(a => {
                const d = details?.[a.key];
                const labels = d?.labels ? Object.entries(d.labels).filter(([k]) => !["instance", "job"].includes(k)) : [];
                return (
                  <article key={a.key} className={`gn-li ${a.sev}`} style={{ ["--c" as string]: sevColor(a.sev) }}>
                    <header>
                      <span className="gn-sev">{a.sev.toUpperCase()}</span>
                      <h3>{a.title}</h3>
                      <span className="gn-cat">{d?.cat_name || cats[a.cat] || a.cat}</span>
                    </header>
                    <dl className="gn-dl">
                      {a.detail && <><dt>What happened</dt><dd>{a.detail}</dd></>}
                      {labels.length > 0 && (
                        <>
                          <dt>Where</dt>
                          <dd className="gn-lab">{labels.map(([k, v]) => <span key={k}><i>{k}</i>{v}</span>)}</dd>
                        </>
                      )}
                      {a.since && <><dt>Since</dt><dd>{absFmt(a.since)} <small className="muted">({ago(a.since)})</small></dd></>}
                      {a.value && <><dt>Value</dt><dd>{a.value}</dd></>}
                      <dt>Source</dt>
                      <dd>{a.src || "—"} · rule <code>{d?.rule || a.rule || "—"}</code>{d?.window ? ` · window ${d.window}` : ""}</dd>
                      {d?.hint && <><dt>What to check</dt><dd>{d.hint}</dd></>}
                      {d?.query && <><dt>Query</dt><dd><code>{d.query}</code></dd></>}
                    </dl>
                    {d?.lines?.length ? (
                      <div className="gn-lines">
                        <h4>Recent log lines ({d.lines.length})</h4>
                        <pre>{d.lines.map(l => `${new Date(l.t * 1000).toLocaleTimeString()} ${l.src ? `[${l.src}] ` : ""}${l.text}`).join("\n")}</pre>
                      </div>
                    ) : a.example ? (
                      <div className="gn-lines"><h4>Example</h4><pre>{a.example}</pre></div>
                    ) : null}
                    {d?.series && d.series.length > 1 && (
                      <div style={{ marginTop: 8 }}>
                        <small className="faint">6-hour trend</small>
                        <Spark pts={d.series.map(p => p[1])} color={sevColor(a.sev)} />
                      </div>
                    )}
                    <footer className="gn-acts">
                      {a.link && safeHref(inApp(a.link)) && <a className="btn xs" href={safeHref(inApp(a.link))} target="_blank" rel="noopener noreferrer">Open ↗</a>}
                      <button type="button" className="btn xs" onClick={() => patch(x => { x.snooze[a.key] = Date.now() + 3600e3; })}>Hide 1h</button>
                      <button type="button" className="btn xs" onClick={() => patch(x => { x.snooze[a.key] = Date.now() + 86400e3; })}>Hide 24h</button>
                      <button type="button" className="btn xs" onClick={() => patch(x => { x.dismiss[a.key] = 1; })}>Dismiss</button>
                      {a.rule && (
                        <button type="button" className="btn xs" onClick={() => { patch(x => { x.muteRule[a.rule!] = a.title.replace(/\d+(\.\d+)?/g, "…"); }); toast("Rule muted"); }}>
                          Mute kind
                        </button>
                      )}
                      <button type="button" className="btn xs" onClick={() => copyText(formatPlain(a), "Copied alert details")}>Copy</button>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}

          {/* Side panel compact categorized list */}
          {!full && Object.entries(byCat).map(([cKey, list]) => (
            <section key={cKey} style={{ marginBottom: 14 }}>
              <div className="sec" style={{ marginBottom: 6 }}>{cats[cKey] || cKey} · {list.length}</div>
              {list.map(a => (
                <div
                  key={a.key}
                  className={`alert-row anim-in ${expanded === a.key ? "open" : ""}`}
                  style={{ ["--k" as string]: sevColor(a.sev) }}
                  onClick={() => setExpanded(cur => (cur === a.key ? null : a.key))}
                >
                  <div className="t">
                    <span>{a.title}</span>
                    <span className="sev">{a.sev === "critical" ? "CRIT" : a.sev === "warning" ? "WARN" : "INFO"}</span>
                  </div>
                  <small>{a.value ? `${a.value} · ` : ""}{a.src || ""}{a.since ? ` · ${ago(a.since)}` : ""}</small>
                  {expanded === a.key && (
                    <div className="alert-more" onClick={e => e.stopPropagation()}>
                      {a.detail && <p>{a.detail}</p>}
                      {a.example && <code className="gn-ex">{a.example}</code>}
                      <div className="gn-acts">
                        {a.link && safeHref(inApp(a.link)) && <a className="btn xs primary" href={safeHref(inApp(a.link))} target="_blank" rel="noopener noreferrer">Open ↗</a>}
                        <button type="button" className="btn xs" onClick={() => patch(x => { x.snooze[a.key] = Date.now() + 3600e3; })}>1h</button>
                        <button type="button" className="btn xs" onClick={() => patch(x => { x.snooze[a.key] = Date.now() + 86400e3; })}>24h</button>
                        <button type="button" className="btn xs" onClick={() => patch(x => { x.dismiss[a.key] = 1; })}>Dismiss</button>
                        {a.rule && (
                          <button type="button" className="btn xs" onClick={() => { patch(x => { x.muteRule[a.rule!] = a.title.replace(/\d+(\.\d+)?/g, "…"); }); toast("Rule muted"); }}>
                            Mute kind
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </section>
          ))}

          {/* Expandable secondary sections */}
          {mutedKindsCount > 0 && (
            <details className="gn-more">
              <summary>Muted kinds ({mutedKindsCount})</summary>
              {Object.entries(st.muteCat).filter(([, on]) => on).map(([k]) => (
                <div key={k} className="gn-mini">
                  <span>Category: {cats[k] || k}</span>
                  <button type="button" className="btn xs" onClick={() => patch(x => { delete x.muteCat[k]; })}>Unmute</button>
                </div>
              ))}
              {Object.entries(st.muteRule).map(([r, label]) => (
                <div key={r} className="gn-mini">
                  <span>{label}</span>
                  <button type="button" className="btn xs" onClick={() => patch(x => { delete x.muteRule[r]; })}>Unmute</button>
                </div>
              ))}
            </details>
          )}

          {hiddenBySnoozeOrDismiss.length > 0 && (
            <details className="gn-more">
              <summary>Snoozed &amp; dismissed ({hiddenBySnoozeOrDismiss.length})</summary>
              {hiddenBySnoozeOrDismiss.map(a => (
                <div key={a.key} className="gn-mini">
                  <span>{a.title}</span>
                  <button type="button" className="btn xs" onClick={() => patch(x => { delete x.snooze[a.key]; delete x.dismiss[a.key]; })}>Restore</button>
                </div>
              ))}
            </details>
          )}

          {alerts?.resolved && alerts.resolved.length > 0 && (
            <details className="gn-more">
              <summary>Resolved in last 24 h ({alerts.resolved.length})</summary>
              {alerts.resolved.map((r, i) => (
                <div key={i} className="gn-mini">
                  <span>✓ {r.title}</span>
                  <small className="faint">{ago(r.at)} · lasted {durFmt(r.at - r.since)}</small>
                </div>
              ))}
            </details>
          )}

          {alerts?.errors && alerts.errors.length > 0 && (
            <div className="faint" style={{ fontSize: 11.5, marginTop: 10 }}>Checks skipped: {alerts.errors.join(" · ")}</div>
          )}
        </div>
      </aside>
    </div>
  );
}

// Keep reference to BASE used for future uploads if needed
void BASE;
