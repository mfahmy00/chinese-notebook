import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import worker from "../server/worker.ts";

const SITE = "https://notebook.example";
const env = { GOOGLE_TRANSLATE_KEY: "secret-key", ASSETS: { fetch: async () => new Response("a page") } };
let asked: { url: string; init: RequestInit }[] = [];
let google: () => Response;
let visitor = 0;

beforeEach(() => {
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
