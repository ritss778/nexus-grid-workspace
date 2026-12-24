import { usePoll } from "../store";
import { playSound } from "../core/sound";
import type { Alert, Alerts } from "../types";

export interface Notice {
  id: number;
  at: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  data: Record<string, unknown>;
}

export function useNotices() {
  return usePoll<{ unread: number; items: Notice[] }>("/api/notices", 60000);
}

export interface NotifyState {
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
    return {
      ...DEF_STATE,
      snooze: {},
      dismiss: {},
      sev: { ...DEF_STATE.sev },
      known: [],
      quiet: { ...DEF_STATE.quiet },
      muteRule: {},
      muteCat: {},
    };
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
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const sameDay = dt.toDateString() === now.toDateString();
    const isTomorrow = dt.toDateString() === tomorrow.toDateString();
    const t = dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `until ${sameDay ? t : isTomorrow ? `tomorrow ${t}` : `${dt.toLocaleDateString([], { day: "numeric", month: "short" })} ${t}`}`;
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
  playSound("alert", { allowCritThrough: true });
}

export async function showDesktopNotification(title: string, body: string, tag: string, url = "/app/"): Promise<{ ok: boolean; why?: string }> {
  if (!("Notification" in window)) return { ok: false, why: "Browser does not support desktop notifications" };
  if (Notification.permission !== "granted") {
    return { ok: false, why: `Permission is ${Notification.permission} — allow notifications in site settings` };
  }
  const opts: NotificationOptions = { body, tag, icon: "/app/icons/brand/icon-192.png", badge: "/app/icons/brand/icon-192.png", data: { url } };
  if ("serviceWorker" in navigator) {
    let swTimer = 0;
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.register("/nexus-sw.js", { scope: "/" }),
        new Promise<never>((_, rej) => { swTimer = window.setTimeout(() => rej(new Error("Service worker timed out")), 4000); }),
      ]);
      await reg.showNotification(title, opts);
      return { ok: true };
    } catch {
      /* fallback below */
    } finally {
      window.clearTimeout(swTimer);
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
