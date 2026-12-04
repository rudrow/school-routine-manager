// School Routine Manager — app-shell service worker (PWA).
// Caches only same-origin static assets (icons, manifest, /_next/static/).
// Never caches Supabase / API traffic or HTML documents: those always go
// to the network, so routine data — and the page itself — is never served
// stale from here. (An earlier version cached "/" itself; a cached page
// from one deploy pointed at a CSS file that no longer existed after the
// next deploy, so the site rendered with no stylesheet at all.)
const CACHE = "srm-shell-v2";
const SHELL = ["/manifest.webmanifest", "/icon.svg"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/") || SHELL.includes(url.pathname)) {
    e.respondWith(
      caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }))
    );
  }
});
