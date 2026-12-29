// Accounts in a real browser, with the real server code and a database. Run with: npm run test:screen
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { loadDictionary } from "../src/load.ts";
import { Notebook, type Topic } from "../src/notebook.ts";
import { testDatabase } from "./d1.ts";

const dist = new URL("../dist/", import.meta.url).pathname;
const { default: worker } = await import(join(dist, "_worker.js"));
const dictionary = loadDictionary();
const card = (word: string) => dictionary.readings(word)[0];
const PASSWORD = "correct horse battery";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

let db: ReturnType<typeof testDatabase>;
let invite: string | undefined;
let down = false;
let server: Server;
let url: string;
let browser: Browser;

const ASSETS = { fetch: async (request: Request) => {
  const path = new URL(request.url).pathname.slice(1) || "index.html";
  return new Response(readFileSync(join(dist, path)), { headers: { "content-type": TYPES[extname(path)] ?? "application/octet-stream" } });
} };
before(async () => {
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (down && request.url!.startsWith("/api/")) return void request.socket.destroy();
    try {
      const answer: Response = await worker.fetch(new Request(url.slice(0, -1) + request.url, { method: request.method, headers: request.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined }), { DB: db, INVITE_CODE: invite, ASSETS });
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "localhost", done));
  url = `http://localhost:${(server.address() as { port: number }).port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
beforeEach((t) => {
  db = testDatabase();
  invite = undefined;
  down = false;
  (t as { after(fn: () => unknown): void }).after(() => Promise.all(browser.contexts().map((c) => c.close())));
});

/** A separate device, with these words already on it. */
async function device(words: [string, Topic?][] = []): Promise<Page> {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("https://*.wikimedia.org/**", (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(url);
  if (words.length) {
    const notebook = new Notebook();
    for (const [w, topic] of words) {
      notebook.record(w, card(w));
      if (topic) notebook.categorize(card(w).id, { topics: [topic] });
    }
    await page.evaluate((s) => localStorage.setItem("chinese-notebook", s), notebook.save());
    await page.reload();
  }
  await page.locator("#to-account:not([hidden])").waitFor();
  return page;
}
const words = async (page: Page) => Notebook.load((await page.evaluate(() => localStorage.getItem("chinese-notebook"))) ?? new Notebook().save()).words().map((w) => w.card.traditional).sort();
const until = async (yes: () => Promise<boolean>, what: string) => {
  for (let i = 0; i < 80; i++) {
    if (await yes()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`Waited 8 seconds for: ${what}`);
};
const has = (page: Page, ...list: string[]) => until(async () => (await words(page)).join() === [...list].sort().join(), `${list} on the device`);

async function create(page: Page, name = "mei", password = PASSWORD): Promise<string> {
  await page.locator("#to-account").click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Password again").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("heading", { name: "Keep this recovery code" }).waitFor();
  const code = await page.locator(".code").innerText();
  await page.getByRole("button", { name: "I've kept it safe" }).click();
  await saved(page);
  return code;
}
async function signIn(page: Page, name = "mei", password = PASSWORD) {
  await page.locator("#to-account").click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
const saved = (page: Page) => page.getByText("Everything is saved to your account.").waitFor();
/** What the phone does when you come back to the app. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
async function look(page: Page, query: string, word: string) {
  await page.getByRole("searchbox").fill(query);
  await page.locator(".result", { hasText: word }).first().click();
  await page.locator(".word-page").waitFor();
}

test("words and the AI key follow you to a new device, and the server can read neither", async () => {
  const phone = await device([["銀行", "places"]]);
  await phone.evaluate(() => localStorage.setItem("chinese-notebook-ai", JSON.stringify({ key: "sk-ant-mine", model: "claude-opus-5-6" })));
  await phone.route("https://api.anthropic.com/**", (route) => route.abort());
  await create(phone);
  const laptop = await device();
  await laptop.route("https://api.anthropic.com/**", (route) => route.abort());
  await signIn(laptop);
  await saved(laptop);
  assert.deepEqual(await words(laptop), ["銀行"]);
  assert.match((await laptop.evaluate(() => localStorage.getItem("chinese-notebook-ai")))!, /sk-ant-mine/);
  assert.equal(await laptop.locator("#to-account").innerText(), "M");
  const stored = JSON.stringify(["people", "pictures", "sessions"].map((t) => db.raw.prepare(`SELECT * FROM ${t}`).all()));
  for (const secret of ["銀行", "sk-ant", PASSWORD]) assert.equal(stored.includes(secret), false);
});

test("changes on two devices come together, including removed words", async () => {
  const phone = await device([["銀行"], ["吃"]]);
  await create(phone);
  const laptop = await device();
  await signIn(laptop);
  await saved(laptop);
  await look(phone, "water", "水");
  await phone.goto(`${url}#word=${encodeURIComponent(card("吃").id)}`);
  await phone.getByRole("button", { name: "Remove from notebook" }).click();
  await look(laptop, "book", "書");
  await until(async () => (db.raw.prepare("SELECT version FROM people").get() as { version: number }).version >= 3, "both devices to save");
  await comeBack(phone);
  await has(phone, "銀行", "水", "書");
  await comeBack(laptop);
  await has(laptop, "銀行", "水", "書");
});

test("each person sees only their own words, and signing out clears the device", async () => {
  const shared = await device([["銀行"]]);
  await create(shared);
  await shared.getByRole("button", { name: "Sign out" }).click();
  await shared.getByRole("heading", { name: "Sign in" }).waitFor();
  assert.deepEqual(await words(shared), []);
  // The empty notebook, and whether this site offers Google, which says nothing about the person.
  assert.deepEqual(await shared.evaluate(() => Object.keys(localStorage).sort()), ["chinese-notebook", "chinese-notebook-google"]);
  await create(shared, "bo.chen");
  assert.deepEqual(await words(shared), []);
  await look(shared, "water", "水");
  await shared.locator("#to-account").click();
  await shared.getByRole("button", { name: "Sign out" }).click();
  await shared.getByRole("heading", { name: "Sign in" }).waitFor();
  await signIn(shared, "mei");
  await saved(shared);
  assert.deepEqual(await words(shared), ["銀行"]);
});

test("a mistyped password loses nothing, even when told to leave this device's words behind", async () => {
  const phone = await device();
  await create(phone);
  const other = await device([["書"]]);
  await other.locator("#to-account").click();
  await other.getByRole("checkbox").uncheck();
  await signIn(other, "mei", "not my password");
  await other.getByText("don't match").waitFor();
  assert.deepEqual(await words(other), ["書"]);
  await other.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await other.getByRole("button", { name: "Sign in", exact: true }).click();
  await saved(other);
  assert.deepEqual(await words(other), []);
});

test("a forgotten password is replaced with the recovery code, and the words survive", async () => {
  const code = await create(await device([["銀行"]]));
  const laptop = await device();
  await laptop.locator("#to-account").click();
  await laptop.getByRole("button", { name: "I forgot my password" }).click();
  await laptop.getByLabel("Name").fill("mei");
  await laptop.getByLabel("Recovery code").fill("AAAA-BBBB");
  for (const label of ["Password", "Password again"]) await laptop.getByLabel(label, { exact: true }).fill("a brand new password");
  await laptop.getByRole("button", { name: "Set new password" }).click();
  await laptop.getByText("recovery code don't match").waitFor();
  await laptop.getByLabel("Recovery code").fill(code.toLowerCase());
  await laptop.getByRole("button", { name: "Set new password" }).click();
  await laptop.getByRole("heading", { name: "Keep this recovery code" }).waitFor();
  assert.notEqual(await laptop.locator(".code").innerText(), code);
  await laptop.getByRole("button", { name: "I've kept it safe" }).click();
  await saved(laptop);
  assert.deepEqual(await words(laptop), ["銀行"]);
});

test("offline changes wait, and are sent when the server is back", async () => {
  const phone = await device();
  await create(phone);
  down = true;
  await look(phone, "bank", "銀行");
  await phone.locator("#to-account").click();
  await phone.getByText("Not saved to your account yet").waitFor();
  await phone.getByRole("button", { name: "Sign out" }).click();
  await phone.getByText("If you sign out now, they are lost").waitFor();
  await phone.reload();
  down = false;
  await comeBack(phone);
  await until(async () => (db.raw.prepare("SELECT version FROM people").get() as { version: number }).version >= 2, "the change to arrive");
  const laptop = await device();
  await signIn(laptop);
  await has(laptop, "銀行");
});

test("a change made offline is sent by itself once the server is back, with nothing pressed", async () => {
  const phone = await device();
  await create(phone);
  await phone.clock.install();
  down = true;
  await phone.getByRole("searchbox").fill("bank");
  await phone.clock.runFor(500);
  await phone.locator(".result", { hasText: "銀行" }).first().click();
  await phone.clock.runFor(3000);
  await phone.locator("#to-account").click();
  await phone.getByText("Not saved to your account yet").waitFor();
  down = false;
  await phone.clock.runFor(31_000);
  await saved(phone);
  assert.ok((db.raw.prepare("SELECT version FROM people").get() as { version: number }).version >= 2);
});

test("when a session ends, this device's words can't end up in someone else's account", async () => {
  const phone = await device([["銀行"]]);
  await create(phone);
  db.raw.exec("DELETE FROM sessions");
  await comeBack(phone);
  await phone.getByText("Sign in again to keep saving").waitFor();
  await phone.getByLabel("Name").fill("bo");
  await phone.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await phone.getByRole("button", { name: "Sign in", exact: true }).click();
  await phone.getByText("still holds mei's words").waitFor();
  assert.deepEqual(await words(phone), ["銀行"]);
  await phone.getByLabel("Name").fill("mei");
  await phone.getByRole("button", { name: "Sign in", exact: true }).click();
  await saved(phone);
});

test("if an unused account was removed, the words on the device can start a new one", async () => {
  const phone = await device([["銀行"]]);
  await create(phone);
  db.raw.exec("DELETE FROM sessions; DELETE FROM people");
  await comeBack(phone);
  await phone.getByRole("button", { name: "My account was removed. Make a new one" }).click();
  assert.equal(await phone.getByLabel("Name").inputValue(), "mei");
  for (const label of ["Password", "Password again"]) await phone.getByLabel(label, { exact: true }).fill(PASSWORD);
  await phone.getByRole("button", { name: "Create account" }).click();
  await phone.getByRole("button", { name: "I've kept it safe" }).click();
  await saved(phone);
  assert.deepEqual(await words(phone), ["銀行"]);
  assert.equal(db.raw.prepare("SELECT name FROM people").all().length, 1);
});

test("weak passwords, taken names and wrong invites are explained; an account can be deleted", async () => {
  const phone = await device([["銀行"]]);
  await create(phone);
  const other = await device();
  invite = "friends";
  await other.reload();
  await other.locator("#to-account").click();
  await other.getByRole("button", { name: "Create an account" }).click();
  const attempt = async (name: string, password: string, code: string, message: string) => {
    await other.getByLabel("Name").fill(name);
    for (const label of ["Password", "Password again"]) await other.getByLabel(label, { exact: true }).fill(password);
    await other.getByLabel("Invite code").fill(code);
    await other.getByRole("button", { name: "Create account" }).click();
    await other.locator(".verdict", { hasText: message }).waitFor();
  };
  await attempt("bo", PASSWORD, "friends", "3 to 30 letters");
  await attempt("bo.chen", "short", "friends", "at least 10 characters");
  await attempt("bo.chen", PASSWORD, "guess", "invite code isn't right");
  await attempt("mei", PASSWORD, "friends", "already has that name");
  await phone.getByText("Delete account").click();
  const box = phone.locator("details", { hasText: "This erases your account" });
  await box.getByLabel("Password").fill(PASSWORD);
  await box.getByRole("button", { name: "Delete my account" }).click();
  await phone.getByRole("heading", { name: "Sign in" }).waitFor();
  assert.equal(db.raw.prepare("SELECT * FROM people").all().length, 0);
  assert.deepEqual(await words(phone), ["銀行"]);
});

test("account pages fit a small phone", async () => {
  const phone = await device([["銀行"]]);
  await phone.setViewportSize({ width: 320, height: 640 });
  const fits = async (what: string) => assert.ok((await phone.evaluate(() => document.documentElement.scrollWidth)) <= 320, what);
  await phone.locator("#to-account").click();
  await fits("sign in");
  await create(phone, "a-rather-long-name-for-anyone");
  await fits("signed in");
});
