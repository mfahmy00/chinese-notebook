import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import worker from "../server/worker.ts";
import { testDatabase } from "./d1.ts";

const SITE = "https://notebook.example";
const env = { DB: testDatabase(), GOOGLE_TRANSLATE_KEY: "secret-key", ASSETS: { fetch: async () => new Response("a page") } };
let asked: { url: string; init: RequestInit }[] = [];
let google: () => Response;
let visitor = 0;

beforeEach(() => {
  env.DB = testDatabase();
  asked = [];
  visitor++;
  google = () => Response.json({ data: { translations: [{ translatedText: "我想回家" }] } });
  globalThis.fetch = async (url, init) => { asked.push({ url: String(url), init: init! }); return google(); };
});
const send = (body: unknown, { origin = SITE, method = "POST", using = env as any } = {}) =>
  worker.fetch(new Request(`${SITE}/api/translate`, { method, headers: { origin, "cf-connecting-ip": `visitor-${visitor}` }, body: method === "POST" ? JSON.stringify(body) : undefined }), using);
const result = async (response: Response) => [response.status, await response.json()];

test("ordinary pages are passed straight through", async () => {
  assert.equal(await (await worker.fetch(new Request(`${SITE}/index.html`), env as any)).text(), "a page");
});

test("the app can ask whether free translation is on, and never sees the key", async () => {
  const text = await (await send(null, { method: "GET" })).text();
  assert.equal(text, '{"google":true}');
  assert.deepEqual(await result(await send(null, { method: "GET", using: { ASSETS: env.ASSETS } })), [200, { google: false }]);
  assert.deepEqual(await result(await send(null, { method: "GET", using: { GOOGLE_TRANSLATE_KEY: "k", ASSETS: env.ASSETS } })), [200, { google: false }]);
});

test("a phrase is translated into Taiwan's traditional Chinese, and back into English", async () => {
  assert.deepEqual(await result(await send({ text: " I want to go home ", to: "zh-TW" })), [200, { text: "我想回家" }]);
  assert.deepEqual(JSON.parse(String(asked[0].init.body)), { q: "I want to go home", target: "zh-TW", source: "en", format: "text" });
  assert.equal((asked[0].init.headers as Record<string, string>)["x-goog-api-key"], "secret-key");
  assert.equal(asked[0].url.includes("secret-key"), false);
  await send({ text: "回家", to: "en" });
  assert.equal(JSON.parse(String(asked[1].init.body)).source, "zh-TW");
});

test("other websites, long texts and odd requests are refused before reaching Google", async () => {
  assert.equal((await send({ text: "hi", to: "en" }, { origin: "https://elsewhere.example" })).status, 403);
  for (const body of [{ text: "a".repeat(201), to: "zh-TW" }, { text: "hi", to: "fr" }, { text: "  ", to: "en" }, { text: 5, to: "en" }, null]) assert.equal((await send(body)).status, 400);
  assert.equal(asked.length, 0);
});

test("one visitor can't use up everyone's share", async () => {
  for (let i = 0; i < 40; i++) assert.equal((await send({ text: "hi", to: "zh-TW" })).status, 200);
  assert.deepEqual(await result(await send({ text: "hi", to: "zh-TW" })), [429, { problem: "limit" }]);
  visitor++;
  assert.equal((await send({ text: "hi", to: "zh-TW" })).status, 200);
});

test("Google's problems are named, without passing on its messages", async () => {
  const cases: [number, unknown, number, string][] = [
    [403, { error: { errors: [{ reason: "dailyLimitExceeded" }], message: "secret detail" } }, 429, "limit"],
    [429, { error: { status: "RESOURCE_EXHAUSTED" } }, 429, "limit"],
    [400, { error: { status: "INVALID_ARGUMENT", message: "API key not valid" } }, 503, "setup"],
    [500, { error: {} }, 503, "google"],
    [200, { data: {} }, 502, "google"],
  ];
  for (const [status, body, expected, problem] of cases) {
    google = () => Response.json(body, { status });
    assert.deepEqual(await result(await send({ text: "hi", to: "zh-TW" })), [expected, { problem }]);
  }
  google = () => { throw new Error("offline"); };
  assert.deepEqual(await result(await send({ text: "hi", to: "zh-TW" })), [502, { problem: "google" }]);
});

test("everyone together stops at 15,000 characters a day, so Google stays free, and starts again the next day", async () => {
  const text = "字".repeat(200);
  const used = () => Number(env.DB.raw.prepare("SELECT SUM(characters) AS n FROM translated").get()!.n);
  await send({ text, to: "en" });
  env.DB.raw.exec("UPDATE translated SET characters = 14700");
  // Several at once: only one more fits.
  const answers = await Promise.all([1, 2, 3].map(() => { visitor++; return send({ text, to: "en" }); }));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 429, 429]);
  assert.equal(used(), 14_900);
  assert.equal(asked.length, 2);
  assert.equal((await send({ text: "短", to: "en" })).status, 200);
  env.DB.raw.exec("UPDATE translated SET day = '2020-01-01'");
  assert.equal((await send({ text, to: "en" })).status, 200);
});

test("if the count can't be kept, nothing is sent to Google", async () => {
  const broken = { ...env, DB: { prepare: () => { throw new Error("down"); }, batch: async () => {} } };
  assert.equal((await send({ text: "hi", to: "zh-TW" }, { using: broken })).status, 502);
  assert.equal((await send({ text: "hi", to: "zh-TW" }, { using: { ...env, DB: undefined } })).status, 503);
  assert.equal(asked.length, 0);
});

const say = (body: unknown, { origin = SITE, method = "POST", using = env as any } = {}) =>
  worker.fetch(new Request(`${SITE}/api/speak`, { method, headers: { origin, "cf-connecting-ip": `visitor-${visitor}` }, body: method === "POST" ? JSON.stringify(body) : undefined }), using);

test("a word is read aloud in either accent, by a voice from the free kind", async () => {
  google = () => Response.json({ audioContent: btoa("a sound") });
  const response = await say({ text: "銀行", accent: "taiwan" });
  assert.deepEqual([response.status, response.headers.get("content-type"), await response.text()], [200, "audio/mpeg", "a sound"]);
  await say({ text: "银行", accent: "mainland" });
  const voices = asked.map((a) => JSON.parse(String(a.init.body)).voice);
  assert.deepEqual(voices.map((v) => v.languageCode), ["cmn-TW", "cmn-CN"]);
  for (const { name } of voices) assert.match(name, /-Wavenet-/);
  assert.equal(asked[0].url.includes("secret-key"), false);
});

test("the voice is offered only when Google accepts the key for it", async () => {
  // The answer is remembered for each key.
  const using = (key: string) => ({ method: "GET", using: { ...env, GOOGLE_TRANSLATE_KEY: key } });
  google = () => Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
  assert.deepEqual(await result(await say(null, using("not allowed"))), [200, { voice: false }]);
  google = () => Response.json({ voices: [{ name: "cmn-TW-Wavenet-A" }] });
  assert.deepEqual(await result(await say(null, using("allowed"))), [200, { voice: true }]);
  await say(null, using("allowed"));
  assert.equal(asked.length, 2);
  assert.deepEqual(await result(await say(null, { method: "GET", using: { ASSETS: env.ASSETS } })), [200, { voice: false }]);
});

test("the voice refuses other websites and odd requests, and names Google's problems", async () => {
  assert.equal((await say({ text: "好", accent: "taiwan" }, { origin: "https://elsewhere.example" })).status, 403);
  for (const body of [{ text: "好".repeat(201), accent: "taiwan" }, { text: "hello", accent: "taiwan" }, { text: "好", accent: "constructor" }, { text: "好" }, { text: 5, accent: "taiwan" }, null]) assert.equal((await say(body)).status, 400);
  assert.equal(asked.length, 0);
  google = () => Response.json({ error: { status: "PERMISSION_DENIED", message: "secret detail" } }, { status: 403 });
  assert.deepEqual(await result(await say({ text: "好", accent: "taiwan" })), [503, { problem: "setup" }]);
  google = () => Response.json({});
  assert.deepEqual(await result(await say({ text: "好", accent: "taiwan" })), [502, { problem: "google" }]);
});

test("the voice stops at 100,000 characters a day, counted apart from translations", async () => {
  google = () => Response.json({ audioContent: btoa("a sound") });
  await say({ text: "好", accent: "taiwan" });
  env.DB.raw.exec("UPDATE translated SET characters = 99999");
  assert.equal((await say({ text: "好", accent: "taiwan" })).status, 200);
  assert.deepEqual(await result(await say({ text: "好", accent: "taiwan" })), [429, { problem: "limit" }]);
  google = () => Response.json({ data: { translations: [{ translatedText: "我想回家" }] } });
  assert.equal((await send({ text: "hi", to: "zh-TW" })).status, 200);
});
