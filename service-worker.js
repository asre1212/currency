/* TravelFX service worker — offline shell */
const CACHE = "travelfx-v13";
const ASSETS = [
  "./",
  "./index.html",
  "./auto-backup-files.js",
  "./manifest.json",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./favicon-32.png",
  "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async c => {
      await c.addAll(ASSETS.filter(path => !path.startsWith("https://")));
      await c.add(ASSETS.find(path => path.startsWith("https://"))).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith("travelfx-") && k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);

  // Always go network-first for live rates
  if (url.hostname === "open.er-api.com") {
    e.respondWith(
      fetch(e.request).catch(() =>
        new Response(JSON.stringify({ result: "error", message: "offline" }), {
          headers: { "Content-Type": "application/json" }
        })
      )
    );
    return;
  }

  // Failed HTML responses must not replace the last healthy offline shell.
  if (e.request.mode === "navigate" || url.pathname.endsWith("/index.html")) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE).catch(() => null);
      let response;
      try {
        response = await fetch(e.request);
        if (response.ok) {
          // A cache write failure should not hide a healthy network response.
          try { await cache.put(e.request, response.clone()); } catch {}
          return response;
        }
      } catch {}
      try {
        const cached = cache && ((await cache.match(e.request)) || (await cache.match("./index.html")));
        if (cached) return cached;
      } catch {}
      return response || Response.error();
    })());
    return;
  }

  // Cache-first for static assets. HTML is only a navigation fallback.
  e.respondWith((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    const cached = await cache?.match(e.request).catch(() => null);
    if (cached) return cached;
    try {
      const response = await fetch(e.request);
      if (response.ok && (url.origin === location.origin || url.hostname === "cdnjs.cloudflare.com")) {
        try { await cache.put(e.request, response.clone()); } catch {}
      }
      return response;
    } catch {
      return Response.error();
    }
  })());
});
