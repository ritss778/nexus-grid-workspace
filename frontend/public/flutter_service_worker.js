'use strict';
// Kill-switch: removes any older Flutter service worker + its caches, then reloads open tabs so the current dashboard loads.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try { for (const k of await caches.keys()) await caches.delete(k); } catch (e) {}
    try { await self.registration.unregister(); } catch (e) {}
    try { for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url); } catch (e) {}
  })());
});
