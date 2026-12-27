// Cache only public, static files. PDF inputs and ledger data never enter this cache.
const prefix = "cobrosquin-shell-";
const release = "2.1.1";
const version = prefix + release;
const assets = [
  "./",
  "./index.html",
  "./app.css",
  "./icons.js",
  "./logo.svg",
  "./chevron.svg",
  "./inter.woff2",
  "./app.webmanifest",
  "./icons/apple-touch-icon.png",
  "./icons/192.png",
  "./icons/512.png",
  "./icons/maskable.png",
  "./storage.js",
  "./install.js",
  "./vault.js",
  "./login.js",
  "./app.js",
  "./pdf.min.mjs",
  "./pdf.worker.min.mjs",
];
const urls = new Set(
  assets.map((file) => {
    const url = new URL(file, self.registration.scope);
    if (file.endsWith(".js") || file.endsWith(".css"))
      url.searchParams.set("v", release);
    return url.href;
  }),
);
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(version)
      .then((cache) =>
        cache.addAll(
          [...urls].map((url) => new Request(url, { cache: "reload" })),
        ),
      )
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== version) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.mode === "navigate") url.search = "";
  if (!urls.has(url.href)) return;
  event.respondWith(
    (async () => {
      try {
        const res = await fetch(
          req,
          req.mode === "navigate" ? { cache: "no-cache" } : {},
        );
        if (res.ok || res.status < 500) return res;
      } catch {}
      const cached = await (
        await caches.open(version)
      ).match(url.href, { ignoreVary: true });
      return cached || Response.error();
    })(),
  );
});
