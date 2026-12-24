import { useEffect, useRef, useState } from "react";
import { isAlertHidden, isNotifyMutedNow, playChime, readNotifyState, saveNotifyState, showDesktopNotification } from "../lib/notifyState";
import { pushOn } from "../lib/notifyDevice";
import type { Alert, Alerts } from "../types";
import { Icon } from "./bits";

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
        timersRef.current = timersRef.current.filter(x => x !== id);
        setLiveToasts(prev => prev.filter(x => x.key !== p.key));
      }, 9000);
      timersRef.current.push(id);
    });

    if (s.sound && pop.some(i => i.sev === "critical")) playChime();
    if (s.desktop && !pushOn()) {
      pop
        .filter(i => i.sev === "critical" || i.sev === "warning")
        .slice(0, 4)
        .forEach(i => {
          void showDesktopNotification(`NEXUS-GRID · ${i.sev.toUpperCase()}`, `${i.title}${i.detail ? ` — ${i.detail}` : ""}`, i.key);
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
              <b>{t.sev.toUpperCase()} · {alerts?.cats?.[t.cat] || t.cat}</b>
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
