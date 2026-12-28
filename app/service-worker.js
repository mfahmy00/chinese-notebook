// Keeps the app on the device so it opens without a connection. The build fills in the two lists.
// CORE is stored up front as [address, version]. Fonts come in about 100 pieces and are stored as they are first used.
const CORE = __CORE__;
const FONTS = __FONTS__;
const CACHE = "chinese-notebook";

const key = ([path, version]) => new URL(`${path}?stored=${version}`, registration.scope).href;
const coreFor = (url) => CORE.find(([path]) => new URL(path, registration.scope).href === url);

addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Unchanged files, above all the 9 MB dictionary, are not fetched again for an update.
    await Promise.all(CORE.map(async (file) => {
      if (await cache.match(key(file))) return;
      const response = await fetch(new URL(file[0], registration.scope), { cache: "no-cache" });
      if (!response.ok) throw new Error(`${file[0]}: ${response.status}`);
      await cache.put(key(file), response);
    }));
    await skipWaiting();
  })());
});

addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const wanted = new Set([...CORE.map(key), ...FONTS.map((path) => new URL(path, registration.scope).href)]);
    for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request);
    await clients.claim();
  })());
});

addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = request.url.split(/[?#]/)[0];
  const file = coreFor(request.mode === "navigate" ? registration.scope : url);
  const isFont = FONTS.some((path) => new URL(path, registration.scope).href === url);
  if (!file && !isFont) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const stored = await cache.match(file ? key(file) : url);
    if (stored) return stored;
    const response = await fetch(request);
    if (isFont && response.ok) await cache.put(url, response.clone());
    return response;
  })());
});
