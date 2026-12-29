// The app as installed on a phone: offline use, updates, and backups on an iPhone. Run with: npm run test:screen
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, chromium, devices, type Page } from "playwright";
import { Notebook } from "../src/notebook.ts";

const dist = new URL("../dist", import.meta.url).pathname;
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };

/** A plain web host serving a copy of the built app from a subfolder, which can be changed or shut down. */
async function host() {
  const folder = mkdtempSync(join(tmpdir(), "notebook-"));
  cpSync(dist, folder, { recursive: true });
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    const path = decodeURIComponent(request.url!.split("?")[0]).replace(/^\/app\//, "") || "index.html";
    requests.push(path);
    try {
      const file = join(folder, path);
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", etag: `"${statSync(file).mtimeMs}"` });
      response.end(readFileSync(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  let open = true;
  const stop = async () => {
    if (!open) return;
    open = false;
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  };
  return { url: `http://localhost:${port}/app/`, folder, requests, stop, clean: async () => { await stop(); rmSync(folder, { recursive: true }); } };
}

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

/** Asks the page again and again until the answer is yes. */
async function until(page: Page, question: () => Promise<boolean>) {
  for (let tries = 0; tries < 100; tries++) {
    if (await page.evaluate(question)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`Never became true: ${question}`);
}
const stored = (page: Page) => until(page, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated" && Boolean(navigator.serviceWorker.controller));
/** Cleans up even when the test fails, so nothing is left running. */
const cleanUp = (t: unknown, clean: () => Promise<void>) => (t as { after(fn: () => unknown): void }).after(async () => {
  await Promise.all(browser.contexts().map((c) => c.close()));
  await clean();
});
async function lookUp(page: Page, query: string, word: string) {
  await page.getByRole("searchbox").fill(query);
  await page.locator(".result", { hasText: word }).first().click();
  await page.locator(".word-page").waitFor();
}

test("after one visit the app opens, searches and saves with no connection at all", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(site.url);
  await stored(page);
  await site.stop();
  await page.reload();
  await lookUp(page, "bank", "銀行");
  await page.goto(site.url);
  await page.locator("#to-today").click();
  await page.getByRole("heading", { name: "1 word to review" }).waitFor();
  await page.locator("#to-notebook").click();
  await page.getByRole("heading", { name: "All words 1" }).waitFor();
});

test("an update arrives by itself, without fetching the dictionary again or losing words", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(site.url);
  await stored(page);
  await lookUp(page, "bank", "銀行");
  const edit = (file: string, from: string | RegExp, to: string) => writeFileSync(join(site.folder, file), readFileSync(join(site.folder, file), "utf8").replace(from, to));
  edit("index.html", /<title>.*<\/title>/, "<title>Version 2</title>");
  edit("sw.js", /\["\.\/","[^"]+"\]/, '["./","version2"]');
  site.requests.length = 0;
  await page.goto(site.url);
  // Opened once and left alone, it moves to the new version.
  await page.waitForFunction(() => document.title === "Version 2");
  assert.equal(site.requests.includes("dictionary.txt"), false);
  await page.locator("#to-today").click();
  await page.locator("#saved").getByText("銀行").waitFor();
});

test("an update waits while a word is being read, and is found when the app is returned to", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(site.url);
  await stored(page);
  await lookUp(page, "bank", "銀行");
  const edit = (file: string, from: string | RegExp, to: string) => writeFileSync(join(site.folder, file), readFileSync(join(site.folder, file), "utf8").replace(from, to));
  edit("index.html", /<title>.*<\/title>/, "<title>Version 2</title>");
  edit("sw.js", /\["\.\/","[^"]+"\]/, '["./","version2"]');
  // The app was never closed, only left and returned to.
  await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await until(page, async () => (await (await caches.open("chinese-notebook")).keys()).some((r) => r.url.endsWith("checked=version2")));
  await page.waitForTimeout(1500);
  assert.notEqual(await page.title(), "Version 2");
  assert.equal(await page.locator(".word-page").count(), 1);
  await page.locator("#to-today").click();
  await page.waitForFunction(() => document.title === "Version 2");
  await page.locator("#saved").getByText("銀行").waitFor();
});

test("an old file handed out during an update is never stored as the new one", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(site.url);
  await stored(page);
  const read = (file: string) => readFileSync(join(site.folder, file), "utf8");
  const [oldWords, oldList] = [read("dictionary.txt"), read("sw.js")];
  const newWords = oldWords.replace("yin2 hang2\tbank/", "yin2 hang2\tbank of the new version/");
  const version = createHash("sha256").update(newWords).digest("hex").slice(0, 12);
  // The host lists the new dictionary but still serves the old one.
  writeFileSync(join(site.folder, "sw.js"), oldList.replace(/\["dictionary\.txt","[^"]+"\]/, `["dictionary.txt","${version}"]`));
  const kept = () => page.evaluate(async (v) => (await (await caches.open("chinese-notebook")).keys()).some((r) => r.url.endsWith(`dictionary.txt?checked=${v}`)), version);
  await page.goto(site.url);
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => {}); });
  await page.waitForTimeout(1500);
  assert.equal(await kept(), false);
  await page.getByRole("searchbox").fill("yin2 hang2");
  await page.locator(".result", { hasText: "銀行" }).waitFor();
  // A minute later the host has caught up.
  writeFileSync(join(site.folder, "dictionary.txt"), newWords);
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => {}); });
  for (let i = 0; i < 60 && !(await kept()); i++) await page.waitForTimeout(100);
  assert.equal(await kept(), true);
  await page.reload();
  await page.getByRole("searchbox").fill("yin2 hang2");
  await page.locator(".result", { hasText: "bank of the new version" }).waitFor();
});

/** An iPhone whose share sheet notes what it was given. Chromium stands in for Safari here. */
async function iPhone(url: string, { homeScreen, share }: { homeScreen: boolean; share: "works" | "fails" | "cancelled" }) {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 15"];
  const page = await (await browser.newContext({ ...phone, serviceWorkers: "block" })).newPage();
  page.setDefaultTimeout(10_000);
  await page.addInitScript(({ homeScreen, share }) => {
    Object.defineProperty(navigator, "standalone", { value: homeScreen });
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      if (share === "fails") throw new DOMException("no", "NotAllowedError");
      if (share === "cancelled") throw new DOMException("closed", "AbortError");
      const file = data!.files![0];
      Object.assign(window, { shared: { name: file.name, text: await file.text() } });
    };
  }, { homeScreen, share });
  await page.goto(url);
  return page;
}

test("on the Home Screen a backup goes to the share sheet, and can be restored", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await iPhone(site.url, { homeScreen: true, share: "works" });
  assert.equal(await page.getByText("Add to your Home Screen").count(), 0);
  await lookUp(page, "bank", "銀行");
  await page.getByText("← Back to results").click();
  await page.locator("#to-today").click();
  await page.getByText("kept in this app only").waitFor();
  await page.getByRole("button", { name: "Save a backup" }).click();
  await page.waitForFunction(() => "shared" in window);
  const shared = await page.evaluate(() => (window as unknown as { shared: { name: string; text: string } }).shared);
  assert.match(shared.name, /^chinese-notebook-\d{4}-\d\d-\d\d\.json$/);
  assert.equal(Notebook.load(shared.text).words()[0].card.traditional, "銀行");
});

test("a failed backup says so, and closing the share sheet does not", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  for (const [share, notices] of [["fails", 1], ["cancelled", 0]] as const) {
    const page = await iPhone(site.url, { homeScreen: true, share });
    await lookUp(page, "bank", "銀行");
    await page.locator("#to-today").click();
    await page.getByRole("button", { name: "Save a backup" }).click();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText("couldn't be saved").count(), notices, share);
    }
});

test("Safari on an iPhone explains how to add the app; a computer doesn't", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await iPhone(site.url, { homeScreen: false, share: "works" });
  await page.locator("#to-today").click();
  await page.getByText("Add to your Home Screen").click();
  await page.getByText("keeps its own notebook").waitFor();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 393);
  const computer = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await computer.goto(site.url);
  await computer.locator("#to-today").click();
  await computer.getByText("Restore a backup").waitFor();
  assert.equal(await computer.getByText("Add to your Home Screen").count(), 0);
});

test("the icons and app details a phone asks for are all there", async (t) => {
  const site = await host();
  cleanUp(t, site.clean);
  const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await page.goto(site.url);
  const problems = await page.evaluate(async () => {
    const wrong: string[] = [];
    const size = async (url: string) => { const b = await createImageBitmap(await (await fetch(url)).blob()); return `${b.width}x${b.height}`; };
    const link = document.querySelector<HTMLLinkElement>("link[rel=manifest]")!;
    const manifest = await (await fetch(link.href)).json();
    for (const icon of manifest.icons) if ((await size(new URL(icon.src, link.href).href)) !== icon.sizes) wrong.push(icon.src);
    if ((await size(document.querySelector<HTMLLinkElement>("link[rel=apple-touch-icon]")!.href)) !== "180x180") wrong.push("apple");
    if (manifest.display !== "standalone" || new URL(manifest.start_url, link.href).href !== location.href) wrong.push("start");
    return wrong;
  });
  assert.deepEqual(problems, []);
});
