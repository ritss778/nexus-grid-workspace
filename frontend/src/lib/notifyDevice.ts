// This browser as a place that receives notifications (web push), also when the dashboard is closed. Backend: notifyhub.py; worker: /nexus-sw.js
import { useSyncExternalStore } from "react";
import { api } from "../api";
import { readNotifyState, saveNotifyState } from "./notifyState";

export type PushState = "unknown" | "unsupported" | "ask" | "blocked" | "off" | "on" | "failed";
let state: PushState = "unknown", why = "";
const subs = new Set<() => void>();
const put = (s: PushState, w = "") => { state = s; why = w; subs.forEach(f => f()); };
export const usePushState = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => state);
export const pushWhy = () => why;
/** The worker shows what arrives, so the page must not show the same thing a second time. */
export const pushOn = () => state === "on";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const b64 = (b: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(b || new ArrayBuffer(0)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function browserName() {
  const u = navigator.userAgent, brave = "brave" in navigator;
  const b = brave ? "Brave" : /Edg\//.test(u) ? "Edge" : /OPR\//.test(u) ? "Opera" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "Browser";
  const o = /Android/.test(u) ? "Android" : /iPhone|iPad/.test(u) ? "iPhone" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
  return `${b}${o ? ` on ${o}` : ""}`;
}

async function subscribe() {
  const reg = await navigator.serviceWorker.register("/nexus-sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const { key } = await api.get<{ key: string }>("/api/notify");
  const want = bytes(key);
  let s = await reg.pushManager.getSubscription();
  if (s && b64(s.options.applicationServerKey) !== key) { await s.unsubscribe(); s = null; }
  // a browser that cannot reach its push service may never answer
  let subTimer = 0;
  try {
    s = s || await Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want }), new Promise<never>((_, no) => { subTimer = window.setTimeout(() => no(new Error("no answer")), 15000); })]);
  } finally {
    window.clearTimeout(subTimer);
  }
  await api.post("/api/notify/web", { endpoint: s.endpoint, p256dh: b64(s.getKey("p256dh")), auth: b64(s.getKey("auth")), name: browserName() });
}

const OFF = "ga-push-off";
const isOff = () => { try { return localStorage.getItem(OFF) === "1"; } catch { return false; } };

/** On start: renew quietly when the person allowed it before. */
export async function startPush() {
  if (!supported()) return put("unsupported");
  if (Notification.permission === "denied") return put("blocked");
  if (Notification.permission !== "granted") return put("ask");
  if (isOff()) return put("off");
  try { await subscribe(); put("on"); } catch (e) { failed(e); }
}
function failed(e: unknown) {
  const brave = "brave" in navigator;
  put("failed", brave ? "Brave blocks this until you switch on “Use Google services for push messaging” in brave://settings/privacy and restart Brave. Until then notifications arrive only while the dashboard is open."
    : `This browser could not connect to its notification service (${(e as Error).name || "error"}). Notifications arrive while the dashboard is open.`);
}

/** From a click: ask the browser, then connect. */
export async function enablePush(): Promise<PushState> {
  if (!supported()) { put("unsupported"); return state; }
  const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (p !== "granted") { put(p === "denied" ? "blocked" : "ask"); return state; }
  try { localStorage.removeItem(OFF); } catch { /* private mode */ }
  saveNotifyState({ ...readNotifyState(), desktop: true });
  try { await subscribe(); put("on"); } catch (e) { failed(e); }
  return state;
}
export async function disablePush() {
  try { localStorage.setItem(OFF, "1"); } catch { /* private mode */ }
  saveNotifyState({ ...readNotifyState(), desktop: false });
  try {
    const s = await (await navigator.serviceWorker?.getRegistration("/"))?.pushManager.getSubscription();
    await s?.unsubscribe();
  } catch { /* ignore unsubscribe errors when disabling */ }
  put("off");
}

/** KILO says it: a bubble at the robot and, unless switched off, out loud. */
export const SAY_KEY = "kilo-say-calls";
export const saysCalls = () => { try { return localStorage.getItem(SAY_KEY) !== "0"; } catch { return true; } };
export const kiloAnnounce = (text: string, aloud = true) => window.dispatchEvent(new CustomEvent("kilo-announce", { detail: { text, aloud } }));
