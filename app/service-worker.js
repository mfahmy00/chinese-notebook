// Keeps the app on the device so it opens without a connection. The build fills in the two lists.
// CORE is stored up front as [address, version]. Fonts come in about 100 pieces and are stored as they are first used.
const CORE = __CORE__;
const FONTS = __FONTS__;
const CACHE = "chinese-notebook";

// "checked" means the contents were compared with the version. Files stored before that was done are fetched again.
const key = ([path, version]) => new URL(`${path}?checked=${version}`, registration.scope).href;

/**
 * For a minute after an update, the host may still hand out an old file beside the new ones. Storing it as the new one would keep it
 * for good, so each file must match its version. The page itself may be altered on its way, so it need only ask for the right script.
 */
async function isRight([path, version], response) {
  const bytes = await response.arrayBuffer();
  if (path === "./") {
    const page = new TextDecoder().decode(bytes);
    return CORE.filter(([p]) => /^assets\/index-.*\.js$/.test(p) && page.includes(p)).length > 0;
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("").startsWith(version);
}
const coreFor = (url) => CORE.find(([path]) => new URL(path, registration.scope).href === url);

addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Unchanged files, above all the 9 MB dictionary, are not fetched again for an update.
    await Promise.all(CORE.map(async (file) => {
      if (await cache.match(key(file))) return;
      const response = await fetch(new URL(file[0], registration.scope), { cache: "no-cache" });
      if (!response.ok) throw new Error(`${file[0]}: ${response.status}`);
      // Nothing is switched over unless every file is right. The browser tries again the next time the app is opened.
      if (!(await isRight(file, response.clone()))) throw new Error(`${file[0]} is not the new version yet`);
      await cache.put(key(file), response);
    }));
    await skipWaiting();
  })());
});

// The browser can leave a finished version waiting although it asked to take over. The page then asks again.
addEventListener("message", () => skipWaiting());

addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const wanted = new Set([...CORE.map(key), ...FONTS.map((path) => new URL(path, registration.scope).href)]);
    const old = (await cache.keys()).filter((request) => !wanted.has(request.url));
    await Promise.all(old.map((request) => cache.delete(request)));
    await clients.claim();
    // Nothing older was stored, so this is a first visit, and the page already shows this version.
    if (!old.length) return;
    // Pages know how to move to the new version at a good moment. Ones from before they learned to don't answer, and would show the
    // old version until closed, so those sitting on the opening page are opened again from here.
    const pages = await clients.matchAll({ type: "window", includeUncontrolled: true });
    await Promise.all(pages.map(async (client) => {
      // Not waited for: the page can't load until this step has finished.
      if (!(await answers(client)) && !client.url.includes("#")) client.navigate(client.url).catch(() => {});
    }));
  })());
});

const answers = (client) => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => resolve(true);
  client.postMessage("new version", [port2]);
  setTimeout(() => resolve(false), 1000);
});

/**
 * A study reminder. It arrives empty. The app left a note of how many words come due each day, so what it says is worked out here.
 * Something must always be shown: phones stop delivering to apps that stay silent.
 */
addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const note = await caches.open("chinese-notebook-reminder").then((c) => c.match("note")).then((r) => r?.json()).catch(() => null);
    const now = new Date().toISOString();
    const due = Object.entries(note?.due ?? {}).reduce((sum, [when, count]) => (when <= now ? sum + count : sum), 0);
    const words = Math.min(due, note?.most ?? due);
    await registration.showNotification("Time for some Chinese 加油！", {
      body: words ? `${words} ${words === 1 ? "word is" : "words are"} ready to review.` : "A few new words are waiting for you.",
      icon: new URL("icons/icon-192.png", registration.scope).href, tag: "study", data: { page: words && note?.page === "today" ? "#today" : "#flashcards" },
    });
  })());
});

addEventListener("notificationclick", (event) => {
  event.notification.close();
  const address = new URL(event.notification.data?.page ?? "", registration.scope).href;
  event.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: "window" });
    if (!open) return clients.openWindow(address);
    await open.focus();
    // A round already on screen is left as it is.
    if (!/#(cards=|review)/.test(open.url)) await open.navigate(address).catch(() => clients.openWindow(address));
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
