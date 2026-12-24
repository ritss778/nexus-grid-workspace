// Clear any stale Flutter Web Service Worker cache so every device immediately runs the newest bundle.
// The notification worker (/nexus-sw.js) stays: removing it on every page load is why notifications never arrived.
(function () {
  try {
    if (!("serviceWorker" in navigator)) return;
    var mine = function (r) { var w = r.active || r.waiting || r.installing; return !!w && /\/nexus-sw\.js$/.test(new URL(w.scriptURL).pathname); };
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      // signed out on purpose: the next person at this computer must not see the last one's notifications
      if (/[?&]bye=1/.test(location.search)) regs.filter(mine).forEach(function (r) { r.pushManager && r.pushManager.getSubscription().then(function (s) { if (s) s.unsubscribe(); }); });
      var old = (regs || []).filter(function (r) { return !mine(r); });
      if (!old.length) return;
      Promise.all(old.map(function (r) { return r.unregister(); })).then(function () {
        var again = function () { if (!sessionStorage.getItem("ga_sw_purged")) { sessionStorage.setItem("ga_sw_purged", "1"); window.location.reload(); } };
        if ("caches" in window) caches.keys().then(function (names) { return Promise.all(names.map(function (n) { return caches.delete(n); })); }).then(again);
        else again();
      });
    });
  } catch (_) {}
})();
