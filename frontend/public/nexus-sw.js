/* NEXUS-GRID WORKSPACE. Service worker for notifications only: shows what the server pushes (also when the dashboard is closed),
   opens the right page when one is tapped, and answers or declines calls. Caches nothing. Backend: notifyhub.py */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

const pages = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { return; }
  e.waitUntil((async () => {
    const open = await pages();
    open.forEach(c => c.postMessage({ ga: "notify", ev: d }));
    if (d.kind === "call_end") {
      (await self.registration.getNotifications({ tag: d.tag })).forEach(n => n.close());
      return;
    }
    // the dashboard is in front of the person: it shows its own card
    if (!d.test && d.tag !== "ga-test" && open.some(c => c.focused && c.visibilityState === "visible")) return;
    const call = d.kind === "call";
    await self.registration.showNotification(d.title || "NEXUS-GRID", {
      body: call ? `KILO: ${d.body || ""}` : d.body || "", tag: d.tag || "nexus", renotify: call || d.kind === "message", requireInteraction: call || d.sev === "critical",
      icon: "/app/icons/brand/icon-192.png", badge: "/app/icons/brand/icon-192.png", timestamp: d.at || Date.now(), data: { url: d.link || "/", ev: { kind: d.kind, room: d.room, call_id: d.call_id, media: d.media, test: d.test } },
      vibrate: call ? [600, 300, 600, 300, 600, 300, 600] : [120, 60, 120],
      actions: call && !d.test ? [{ action: "answer", title: "Answer" }, { action: "decline", title: "Decline" }] : [],
    });
  })());
});

async function decline(ev) {
  const me = await (await fetch("/app/api/me", { credentials: "same-origin" })).json();
  await fetch(`/app/api/im/rooms/${encodeURIComponent(ev.room)}/call`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": me.csrf },
    body: JSON.stringify({ action: "decline", media: ev.media, call_id: ev.call_id }) });
}

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const { url = "/", ev = {} } = e.notification.data || {};
  if (e.action === "decline") { e.waitUntil(decline(ev).catch(() => undefined)); return; }
  const to = new URL(url, self.location.origin);
  if (to.origin !== self.location.origin) return;
  e.waitUntil(pages().then(list => {
    const c = list.find(x => x.focused) || list.find(x => x.visibilityState === "visible") || list[0];
    if (!c) return self.clients.openWindow(to.href);
    if (url !== "/" && url !== "/app/") c.postMessage({ ga: "open", url: to.pathname + to.search, ev });
    return c.focus().catch(() => self.clients.openWindow(to.href));
  }));
});
