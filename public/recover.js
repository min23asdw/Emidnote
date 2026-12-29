// Self-heal after a new release. A page (or its service worker cache) from before the release can point at script files
// that no longer exist; the host then answers with index.html and the browser refuses it as a module. Nothing in the app
// can run to fix that, so this small plain script does: it drops the service workers and the file caches (never the
// IndexedDB data) and reloads once. Loaded from the same origin, since the CSP allows no inline script.
(function () {
  var KEY = 'emidnote.recover';
  function recover() {
    try {
      if (sessionStorage.getItem(KEY)) return; // once per tab session: never a reload loop
      sessionStorage.setItem(KEY, '1');
    } catch {
      return;
    }
    var jobs = [];
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(
        navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return r.unregister(); }));
        }),
      );
    }
    if (window.caches) {
      jobs.push(
        caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }),
      );
    }
    Promise.all(jobs).catch(function () {}).then(function () { location.reload(); });
  }
  // A script file that failed to load or had the wrong type fires `error` on its element (not on window).
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'SCRIPT') recover();
  }, true);
  // A lazy chunk that is gone (Vite's own event).
  window.addEventListener('vite:preloadError', recover);
  // The app asks for it when a worker cannot load a chunk (the events above only fire on the page, not in workers).
  window.addEventListener('emidnote:recover', recover);
})();
