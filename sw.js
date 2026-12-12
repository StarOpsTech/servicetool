// Service worker: makes the app installable and lets the shell open offline.
// Never touches Supabase (other origin) or non-GET requests: data and uploads always go to the network.
const CACHE = "servicetool-v11";
const SHELL = ["./", "index.html", "app.js", "sheet.js", "pwa.js", "config.js", "supabase.js", "zxing.min.js", "manifest.json",
  "brand/icon-192.png", "brand/icon-512.png", "brand/apple-icon.png", "brand/icon.png",
  "brand/asteria-logo-light-text.svg", "brand/asteria-logo-dark-text.svg", "brand.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Same-origin GET: network first (a new deploy shows up at once), cached copy only when offline.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || (e.request.mode === "navigate" ? caches.match("./") : undefined)))
  );
});
