import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { nextAt, sendReminders } from "../server/remind.ts";
import { tidyPopular } from "../server/popular.ts";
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

// ------------------------------------------------------------------ Reminders

const PHONE = "https://web.push.apple.com/abc123";
const remind = async (method: string, path: string, body?: unknown, origin = SITE) =>
  worker.fetch(new Request(`${SITE}/api/reminder${path}`, { method, headers: { origin, "cf-connecting-ip": `visitor-${visitor}` }, body: body === undefined ? undefined : JSON.stringify(body) }), env as any);
const turnOn = (more: object = {}) => remind("PUT", "", { endpoint: PHONE, time: "19:00", zone: "America/New_York", ...more });
const device = () => env.DB.raw.prepare("SELECT * FROM reminders").get() as any;

test("the next reminder is at the same time on the clock, wherever and whenever that is", () => {
  const next = (time: string, zone: string, after: string) => new Date(nextAt(time, zone, Date.parse(after))).toISOString();
  assert.equal(next("19:00", "America/New_York", "2026-01-05T12:00:00Z"), "2026-01-06T00:00:00.000Z");
  assert.equal(next("19:00", "America/New_York", "2026-01-06T00:00:00Z"), "2026-01-07T00:00:00.000Z");
  assert.equal(next("07:30", "Asia/Taipei", "2026-01-05T23:00:00Z"), "2026-01-05T23:30:00.000Z");
  // Summer time begins on March 8 and ends on November 1.
  assert.equal(next("19:00", "America/New_York", "2026-03-08T00:30:00Z"), "2026-03-08T23:00:00.000Z");
  assert.equal(next("19:00", "America/New_York", "2026-10-31T23:30:00Z"), "2026-11-02T00:00:00.000Z");
  assert.equal(next("00:00", "Asia/Kolkata", "2026-01-05T12:00:00Z"), "2026-01-05T18:30:00.000Z");
});

test("a reminder is sent once, empty and signed, when its time comes", async () => {
  const { key } = (await (await remind("GET", "")).json()) as { key: string };
  assert.equal((await (await remind("GET", "")).json() as any).key, key);
  assert.equal((await turnOn()).status, 200);
  const { next } = device();
  google = () => new Response(null, { status: 201 });
  await sendReminders(env as any, next - 1000);
  assert.equal(asked.length, 0);
  await sendReminders(env as any, next + 60_000);
  await sendReminders(env as any, next + 120_000);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, PHONE);
  assert.equal(asked[0].init.body, undefined);
  assert.ok(device().next > next + 22 * 3_600_000);
  // The signature is what Apple and the others check.
  const { authorization } = asked[0].init.headers as Record<string, string>;
  const [, head, claims, signature, given] = authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
  assert.equal(given, key);
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
  const open = await crypto.subtle.importKey("raw", bytes(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.equal(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, open, bytes(signature), new TextEncoder().encode(`${head}.${claims}`)), true);
  assert.deepEqual(JSON.parse(Buffer.from(head, "base64url").toString()), { typ: "JWT", alg: "ES256" });
  const { aud, sub, exp } = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.deepEqual([aud, sub, exp > Date.now() / 1000 && exp < Date.now() / 1000 + 86_400], ["https://web.push.apple.com", SITE, true]);
});

test("someone who already studied that day isn't reminded, and is again the next day", async () => {
  await remind("GET", "");
  await turnOn({ zone: "UTC" });
  google = () => new Response(null, { status: 201 });
  const { next } = device();
  env.DB.raw.prepare("UPDATE reminders SET studied = ?").run(next - 60_000);
  await sendReminders(env as any, next + 60_000);
  assert.equal(asked.length, 0);
  await sendReminders(env as any, next + 86_460_000);
  assert.equal(asked.length, 1);
  await remind("POST", "/studied", { endpoint: PHONE });
  assert.ok(Date.now() - device().studied < 5000);
  // One held up for hours is dropped.
  await sendReminders(env as any, device().next + 3 * 3_600_000);
  assert.equal(asked.length, 1);
});

test("a device that is gone is forgotten, one with a passing fault is not, and turning off removes it", async () => {
  await remind("GET", "");
  await turnOn();
  google = () => new Response(null, { status: 500 });
  await sendReminders(env as any, device().next + 1000);
  assert.ok(device());
  assert.deepEqual(await result(await remind("POST", "/test", { endpoint: PHONE })), [502, { problem: "push", code: 500 }]);
  google = () => new Response(null, { status: 201 });
  assert.equal((await remind("POST", "/test", { endpoint: PHONE })).status, 200);
  google = () => new Response(null, { status: 410 });
  assert.equal((await remind("POST", "/test", { endpoint: PHONE })).status, 410);
  assert.equal(device(), undefined);
  assert.equal((await remind("POST", "/studied", { endpoint: PHONE })).status, 410);
  await turnOn();
  await turnOn({ time: "08:15" });
  assert.equal(device().time, "08:15");
  await remind("DELETE", "", { endpoint: PHONE });
  assert.equal(device(), undefined);
});

test("reminders can't be used to contact other places, or from other websites", async () => {
  for (const endpoint of ["https://evil.example/x", "http://web.push.apple.com/x", "https://web.push.apple.com.evil.example/", "https://web.push.apple.com:8080/x", "https://user@web.push.apple.com/x", "https://notpush.apple.com/x", "x", 5]) assert.equal((await turnOn({ endpoint })).status, 400, String(endpoint));
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.equal((await turnOn({ endpoint })).status, 200, endpoint);
  for (const bad of [{ time: "25:00" }, { time: "7pm" }, { zone: "Mars/Base" }, { zone: 5 }]) assert.equal((await turnOn(bad)).status, 400);
  assert.equal((await remind("PUT", "", { endpoint: PHONE, time: "19:00", zone: "UTC" }, "https://elsewhere.example")).status, 403);
  assert.equal((await remind("POST", "/test", { endpoint: PHONE })).status, 410);
  assert.equal(asked.length, 0);
});

test("a device can have several reminders a day, each sent once, and may ask for them after studying too", async () => {
  await remind("GET", "");
  assert.equal((await turnOn({ time: undefined, times: ["19:00", "08:00", "19:00", "12:30"], zone: "UTC" })).status, 200);
  assert.equal(device().time, "08:00,12:30,19:00");
  google = () => new Response(null, { status: 201 });
  const day = Date.parse("2030-05-01T00:00:00Z");
  env.DB.raw.prepare("UPDATE reminders SET next = ?").run(day + 8 * 3_600_000);
  const sentAt: number[] = [];
  for (let minute = 0; minute < 2 * 1440; minute += 5) {
    const before = asked.length;
    await sendReminders(env as any, day + minute * 60_000);
    if (asked.length > before) sentAt.push(minute / 60);
  }
  assert.deepEqual(sentAt, [8, 12.5, 19, 32, 36.5, 43]);
  // Studying at 9 on the third day quiets the other two, unless they were asked for anyway.
  const third = day + 2 * 86_400_000;
  const sentOnThird = async () => {
    asked = [];
    env.DB.raw.prepare("UPDATE reminders SET next = ?, studied = ?").run(third + 8 * 3_600_000, 0);
    for (let minute = 0; minute < 1440; minute += 5) {
      if (minute === 540) env.DB.raw.prepare("UPDATE reminders SET studied = ?").run(third + 540 * 60_000);
      await sendReminders(env as any, third + minute * 60_000);
    }
    return asked.length;
  };
  assert.equal(await sentOnThird(), 1);
  await turnOn({ time: undefined, times: ["08:00", "12:30", "19:00"], zone: "UTC", always: true });
  assert.equal(await sentOnThird(), 3);
  for (const times of [[], ["25:00"], ["08:00", 5], "08:00", Array.from({ length: 7 }, (_, i) => `0${i}:00`)]) assert.equal((await turnOn({ time: undefined, times })).status, 400);
});

test("a database from before several reminders gets what it lacks, and keeps its devices", async () => {
  env.DB.raw.exec("CREATE TABLE reminders (endpoint TEXT PRIMARY KEY, time TEXT NOT NULL, zone TEXT NOT NULL, next INTEGER NOT NULL, studied INTEGER NOT NULL DEFAULT 0)");
  env.DB.raw.prepare("INSERT INTO reminders VALUES (?, '19:00', 'UTC', ?, 0)").run(PHONE, Date.now() - 1000);
  await remind("GET", "");
  google = () => new Response(null, { status: 201 });
  await sendReminders(env as any);
  assert.equal(asked.length, 1);
  assert.equal(device().always, 0);
});

// ------------------------------------------------------------------ World Search

const BANK = "銀行|银行|yin2 hang2";
const popularNow = async () => {
  // Lists are kept for five minutes for each database, so a fresh wrapper asks again.
  const again = { ...env, DB: { ...env.DB } };
  return (await (await worker.fetch(new Request(`${SITE}/api/popular`), again as any)).json()) as any;
};
const lookUp = (body: unknown, who = "a", origin = SITE) =>
  worker.fetch(new Request(`${SITE}/api/popular`, { method: "POST", headers: { origin, "cf-connecting-ip": `${visitor}-${who}` }, body: JSON.stringify(body) }), env as any);
const fingerprint = async (text: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex");

test("words are ranked by how many look them up, once a day each, and one alone isn't shown", async () => {
  for (let i = 0; i < 4; i++) await lookUp({ word: BANK });
  assert.deepEqual((await popularNow()).week.words, []);
  await lookUp({ word: BANK }, "b");
  await lookUp({ word: BANK }, "c");
  for (const who of ["a", "b"]) await lookUp({ word: "吃|吃|chi1" }, who);
  await lookUp({ word: "水|水|shui3" });
  const { week, ever } = await popularNow();
  assert.deepEqual(week.words, [[BANK, 3], ["吃|吃|chi1", 2]]);
  assert.deepEqual(ever, week);
});

test("this week leaves out older look-ups, and all time keeps them", async () => {
  for (const who of ["a", "b"]) await lookUp({ word: BANK }, who);
  env.DB.raw.exec("UPDATE popular SET day = '2020-01-01' WHERE day != ''");
  const { week, ever } = await popularNow();
  assert.deepEqual([week.words, ever.words], [[], [[BANK, 2]]]);
});

test("a sentence is only a fingerprint until three people looked it up, and then its text is asked for", async () => {
  const chinese = "我想回家。";
  const sentence = await fingerprint(chinese);
  const text = { sentence, chinese, english: "I want to go home." };
  const stored = () => JSON.stringify(["popular", "popular_text", "popular_seen"].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t}`).all()));
  assert.deepEqual(await result(await lookUp({ sentence })), [200, {}]);
  assert.deepEqual(await result(await lookUp({ sentence }, "b")), [200, {}]);
  // Sent too early, by someone who wants to put it there, it isn't taken.
  await lookUp(text, "b");
  assert.ok(!stored().includes("回家"));
  assert.deepEqual((await popularNow()).ever.sentences, []);
  assert.deepEqual(await result(await lookUp({ sentence }, "c")), [200, { text: true }]);
  // The text must be what the fingerprint was made from.
  assert.equal((await lookUp({ ...text, chinese: "你好嗎。" }, "c")).status, 400);
  await lookUp(text, "c");
  assert.deepEqual((await popularNow()).week.sentences, [{ chinese, english: "I want to go home.", count: 3 }]);
  assert.deepEqual(await result(await lookUp({ sentence }, "d")), [200, {}]);
});

test("nothing kept says who looked something up, and what could tell visitors apart is gone the next day", async () => {
  await lookUp({ word: BANK }, "b");
  const everything = () => JSON.stringify(["popular", "popular_text", "popular_seen", "popular_salt"].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t}`).all()));
  assert.ok(!everything().includes(`${visitor}-b`));
  await tidyPopular(env as any, Date.now() + 86_400_000);
  assert.equal(env.DB.raw.prepare("SELECT (SELECT COUNT(*) FROM popular_seen) + (SELECT COUNT(*) FROM popular_salt) AS n").get()!.n, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM popular").get()!.n, 2);
  await tidyPopular(env as any, Date.now() + 20 * 86_400_000);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM popular").get()!.n, 1);
});

test("World Search refuses other websites, odd requests and anything that could be personal", async () => {
  assert.equal((await lookUp({ word: BANK }, "a", "https://elsewhere.example")).status, 403);
  for (const body of [{ word: "bank" }, { word: "<b>|x|y" }, { word: 5 }, { sentence: "我想回家" }, {}, null]) assert.equal((await lookUp(body)).status, 400);
  for (const chinese of ["我的電話是0912345678", "我是Matthew", "寄到a@b"]) assert.equal((await lookUp({ sentence: await fingerprint(chinese), chinese, english: "x" })).status, 400);
});
