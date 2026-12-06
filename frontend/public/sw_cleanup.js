// Clear any stale Flutter Web Service Worker cache so every device immediately runs the newest bundle.
(function () {
  try {
    if (!("serviceWorker" in navigator)) return;
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      if (!regs || !regs.length) return;
      Promise.all(regs.map(function (r) { return r.unregister(); })).then(function () {
        if ("caches" in window) {
          caches.keys().then(function (names) {
            Promise.all(names.map(function (n) { return caches.delete(n); })).then(function () {
              if (hadController && !sessionStorage.getItem("ga_sw_purged")) {
                sessionStorage.setItem("ga_sw_purged", "1");
                window.location.reload();
              }
            });
          });
        } else if (hadController && !sessionStorage.getItem("ga_sw_purged")) {
          sessionStorage.setItem("ga_sw_purged", "1");
          window.location.reload();
        }
      });
    });
  } catch (_) {}
})();
