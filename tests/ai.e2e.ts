// Translation and AI sorting, with a stand-in for the AI service. Run with: npm run test:screen
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Page, Route } from "playwright";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { openApp } from "./browser.ts";

const app = openApp(4519);
const dictionary = loadDictionary();
const card = (word: string) => dictionary.readings(word)[0];
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const search = (text: string) => app.page.getByRole("searchbox").fill(text);
const saved = async (page = app.page) => Notebook.load((await page.evaluate(() => localStorage.getItem("chinese-notebook")))!);
const wait = async (yes: () => Promise<boolean>) => {
  for (let i = 0; i < 80; i++) {
    if (await yes()) return;
    await app.page.waitForTimeout(100);
  }
  assert.fail("Waited 8 seconds");
};

const words = (...list: [string, string][]) => list.map(([word, pinyin]) => ({ word, pinyin }));
const GO_HOME = {
  english: "I want to go home.", topics: ["home"],
  options: [
    { text: "我想回家。", when: "To anyone.", literal: "I want return-home", grammar: [{ point: "想 + verb", brief: "Says what you want to do." }], words: words(["我", "wo3"], ["想", "xiang3"], ["回家", "hui2 jia1"]) },
    { text: "我要回家了。", when: "When you are about to leave.", literal: "I will return-home [change]", grammar: [], words: words(["我", "wo3"], ["要", "yao4"], ["回家", "hui2 jia1"], ["了", "le5"]) },
  ],
};

type Sent = { body: any; headers: Record<string, string> };
/** Stands in for the AI service. It answers each job from its prompt, and notes what it was sent. */
async function fakeAi(page: Page, answer: (sent: Sent) => { status?: number; reply?: unknown; stop?: string }) {
  const sent: Sent[] = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await page.route("https://api.anthropic.com/**", async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { ...cors, "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" } });
    if (request.url().includes("/v1/models/")) {
      const good = Object.values(request.headers()).some((v) => v.includes("sk-ant-good"));
      return route.fulfill({ status: good ? 200 : 401, headers: cors, json: good ? { id: "m", type: "model" } : { type: "error", error: { type: "authentication_error", message: "invalid" } } });
    }
    const call = { body: request.postDataJSON(), headers: request.headers() };
    sent.push(call);
    const { status = 200, reply, stop = "end_turn" } = answer(call);
    return route.fulfill({ status, headers: cors, json: status === 200
      ? { id: "msg", type: "message", role: "assistant", model: "m", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 }, content: reply === undefined ? [] : [{ type: "text", text: JSON.stringify(reply) }] }
      : { type: "error", error: { type: "error", message: "no" } } });
  });
  return sent;
}
const LESSON = {
  structure: "subject + 想 + verb", explanation: ["In your phrase, 想 (want) goes right before the verb."], english: "Chinese needs no word for 'to'.",
  examples: [{ text: "我想喝水。", english: "I want to drink water.", literal: "I want drink water", words: words(["我", "wo3"], ["想", "xiang3"], ["喝", "he1"], ["水", "shui3"]) }],
  mistakes: [{ wrong: "我想到回家。", right: "我想回家。", why: "想 needs nothing between it and the verb." }],
};
const isLesson = (s: Sent) => String(s.body.system).startsWith("You teach");
const isSorting = (s: Sent) => String(s.body.system).startsWith("You sort");
/** Sorts every word it is given into "food & drink". */
const sortAll = (s: Sent) => ({ reply: { words: String(s.body.messages[0].content).split("\n").map((_, i) => ({ number: i + 1, topics: ["food & drink"], partsOfSpeech: ["noun"] })) } });

const turnOn = () => app.page.evaluate(() => localStorage.setItem("chinese-notebook-ai", JSON.stringify({ key: "sk-ant-good", model: "claude-opus-5-6" })));
async function begin(notebook = new Notebook()) {
  await app.page.evaluate((s) => localStorage.setItem("chinese-notebook", s), notebook.save());
  await app.page.reload();
}

test("without a key, asking for a translation explains how to turn AI on", async () => {
  const sent = await fakeAi(app.page, () => ({}));
  await search("I want to go home");
  await button("Translate “I want to go home”").click();
  await app.page.getByRole("heading", { name: "AI settings" }).waitFor();
  await app.page.getByLabel("Your key").fill("sk-ant-bad");
  await button("Turn on AI").click();
  await app.page.getByText("wasn't accepted").waitFor();
  assert.equal(await app.page.evaluate(() => localStorage.getItem("chinese-notebook-ai")), null);
  await app.page.getByLabel("Your key").fill("sk-ant-good");
  await button("Turn on AI").click();
  await app.page.getByText("AI is on.").waitFor();
  assert.equal(sent.length, 0);
});

test("a phrase is translated, saved with its topic, and its words can be saved and sorted", async () => {
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button("Translate “I want to go home”").click();
  await app.page.locator(".result.phrase", { hasText: "我想回家。" }).waitFor();
  assert.equal(await app.page.locator(".result.phrase").count(), 2);
  assert.match(await app.page.locator(".result.phrase").first().innerText(), /wǒ xiǎng huí jiā[\s\S]*ㄏㄨㄟˊ[\s\S]*I want return-home[\s\S]*To anyone/);
  await app.page.locator(".result.phrase").first().click();
  await app.page.locator(".clue", { hasText: "I want to go home." }).waitFor();
  assert.equal(await app.page.locator(".box").count(), 4);
  await app.page.getByText("home (chosen by AI)").waitFor();
  await button("Save all 3 words").click();
  await wait(async () => (await saved()).words().length === 4 && (await saved()).toSort().length === 0);
  assert.deepEqual((await saved()).get(card("回家").id)!.topics, ["food & drink"]);
  await app.page.locator("#to-notebook").click();
  await app.page.locator(".filters .chip", { hasText: "sentence" }).click();
  await app.page.getByRole("heading", { name: "sentence 1" }).waitFor();
  assert.deepEqual(app.errors, []);

  const { body, headers } = sent[0];
  assert.equal(body.model, "claude-opus-5-6");
  assert.equal(body.output_config.format.type, "json_schema");
  assert.equal(body.fallbacks, "default");
  assert.equal(body.temperature, undefined);
  assert.match(headers["anthropic-beta"], /server-side-fallback/);
  assert.match(body.messages[0].content, /<typed>I want to go home<\/typed>/);
});

test("a grammar point opens a lesson, which is written once and kept", async () => {
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : isLesson(s) ? { reply: LESSON } : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase").first().click();
  await app.page.getByRole("link", { name: /想 \+ verb/ }).click();
  await app.page.getByText("subject + 想 + verb").waitFor();
  const page = await app.page.locator(".lesson").innerText();
  for (const piece of ["goes right before the verb", "no word for 'to'", "我想喝水。", "wǒ xiǎng hē shuǐ", "我想到回家。", "needs nothing between"]) assert.ok(page.includes(piece), piece);
  const lesson = sent.find(isLesson)!;
  assert.match(lesson.body.messages[0].content, /想 \+ verb\nTheir phrase: 我想回家。 \(I want to go home\.\)/);
  await app.page.reload();
  await app.page.getByText("subject + 想 + verb").waitFor();
  assert.equal(sent.filter(isLesson).length, 1);
  await app.page.locator("#to-notebook").click();
  await app.page.getByRole("region", { name: "Grammar" }).getByText("想 + verb").click();
  await app.page.locator(".lesson .result.phrase", { hasText: "我想喝水。" }).click();
  await app.page.locator(".clue", { hasText: "I want to drink water." }).waitFor();
  assert.deepEqual(app.errors, []);
});

test("a lesson that fails says why and can be tried again", async () => {
  let works = false;
  await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : isLesson(s) ? (works ? { reply: LESSON } : { reply: { ...LESSON, examples: [] } }) : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase").first().click();
  await app.page.getByRole("link", { name: /想 \+ verb/ }).click();
  await app.page.getByText("didn't pass the dictionary check").waitFor();
  works = true;
  await button("Try again").click();
  await app.page.getByText("subject + 想 + verb").waitFor();
});

test("a Chinese word goes into the notebook when you press Enter, even before results appear", async () => {
  await app.page.getByRole("searchbox").fill("銀行");
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.locator(".word-page").waitFor();
  assert.deepEqual((await saved()).words().map((w) => [w.card.traditional, w.searches[0].query]), [["銀行", "銀行"]]);
});

test("a Chinese word with several readings saves the usual one and offers the rest", async () => {
  await search("行");
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.getByText("Saved 行 (xíng)").waitFor();
  assert.equal(await app.page.locator(".status", { hasText: "In notebook" }).count(), 1);
  assert.equal((await saved()).words().length, 1);
});

test("a pasted Chinese word is saved without pressing anything; typing alone saves nothing", async () => {
  await search("吃");
  await app.page.locator(".result", { hasText: "吃" }).first().waitFor();
  assert.equal(await app.page.evaluate(() => localStorage.getItem("chinese-notebook")), null);
  await app.page.evaluate(() => {
    const box = document.querySelector<HTMLInputElement>("#q")!;
    box.value = "銀行";
    box.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
  });
  await app.page.locator(".word-page").waitFor();
  assert.deepEqual((await saved()).words().map((w) => w.card.traditional), ["銀行"]);
});

test("a Chinese sentence is translated and saved by itself", async () => {
  await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: { ...GO_HOME, options: [GO_HOME.options[0]] } }));
  await turnOn();
  await begin();
  await search("我想回家");
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.getByText("Saved 我想回家。 to your notebook.").waitFor();
  assert.equal((await saved()).words()[0].card.english[0], "I want to go home.");
});

test("Enter translates only what the dictionary doesn't have", async () => {
  const sent = await fakeAi(app.page, () => ({ reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("bank");
  await app.page.locator(".result", { hasText: "銀行" }).first().waitFor();
  await app.page.getByRole("searchbox").press("Enter");
  await search("I want to go home");
  await button(/^Translate/).waitFor();
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.locator(".result.phrase").first().waitFor();
  assert.equal(sent.length, 1);
});

test("a new word is sorted by AI, and your own choice is never replaced", async () => {
  const sent = await fakeAi(app.page, sortAll);
  await turnOn();
  await begin();
  await search("bank");
  await app.page.locator(".result", { hasText: "銀行" }).first().click();
  await app.page.getByText("food & drink (chosen by AI)").waitFor();
  await app.page.getByText("Topic", { exact: true }).click();
  await button("food & drink").click();
  await button("work & money").click();
  await app.page.reload();
  await app.page.locator(".chosen", { hasText: /^work & money$/ }).waitFor();
  assert.equal((await saved()).words()[0].topicsBy, "you");
  assert.equal(sent.length, 1);
});

test("words saved before AI was on get sorted, twenty at a time", async () => {
  const sent = await fakeAi(app.page, sortAll);
  const notebook = new Notebook();
  for (const w of "一二三四五六七八九十水火山人大小天地日月書車門馬魚".split("")) notebook.record(w, card(w));
  await turnOn();
  await begin(notebook);
  await wait(async () => (await saved()).toSort().length === 0);
  assert.equal(sent.length, 2);
});

test("problems are explained, and never lose a word", async () => {
  await turnOn();
  let next: { status?: number; reply?: unknown; stop?: string } = {};
  await fakeAi(app.page, () => next);
  await begin();
  const cases: [typeof next, RegExp][] = [
    [{ status: 401 }, /wasn't accepted/], [{ status: 402 }, /out of credit/], [{ status: 400 }, /refused the request/],
    [{ stop: "refusal" }, /declined/], [{ stop: "schema_enforcement_failed" }, /incomplete/], [{ reply: { nonsense: true } }, /didn't pass the dictionary check/],
    [{ reply: { ...GO_HOME, options: [{ ...GO_HOME.options[0], text: "別的話。" }] } }, /didn't pass the dictionary check/],
  ];
  await search("I want to go home");
  await button(/^Translate/).click();
  for (const [i, [answer, message]] of cases.entries()) {
    if (i) await search(`I want to go home ${"!".repeat(i)}`);
    next = answer;
    await button(i ? /^Translate/ : "Try again").click();
    await app.page.locator(".verdict.bad", { hasText: message }).waitFor();
  }
  next = { status: 400 };
  await search("bank");
  await app.page.locator(".result", { hasText: "銀行" }).first().click();
  await app.page.getByText("weren't sorted").waitFor();
  assert.equal((await saved()).words().length, 1);
});

test("example sentences use the word, and can be saved", async () => {
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: { sentences: [
    { text: "我喝水。", english: "I drink water.", literal: "I drink water", grammar: [], words: words(["我", "wo3"], ["喝", "he1"], ["水", "shui3"]) },
  ] } }));
  const notebook = new Notebook();
  for (const w of ["喝", "水"]) notebook.categorize(notebook.record(w, card(w)).card.id, { topics: ["food & drink"] });
  await turnOn();
  await begin(notebook);
  await app.page.locator("#to-today").click();
  await app.page.locator("#saved").getByText("喝").click();
  await button("Write some with words I know").click();
  await app.page.locator(".result.phrase", { hasText: "我喝水。" }).click();
  await app.page.locator(".clue", { hasText: "I drink water." }).waitFor();
  assert.match(sent[0].body.messages[0].content, /Known words: 水/);
  assert.deepEqual((await saved()).words()[0].topics, ["food & drink"]);
});

test("a backup never carries the AI key, and one with pictures from an earlier version still restores", async () => {
  await fakeAi(app.page, sortAll);
  const notebook = new Notebook();
  const { id } = notebook.record("bank", card("銀行")).card;
  await turnOn();
  await begin(notebook);
  await app.page.locator("#to-today").click();
  const [file] = await Promise.all([app.page.waitForEvent("download"), button("Save a backup").click()]);
  const backup = readFileSync(await file.path(), "utf8");
  assert.doesNotMatch(backup, /sk-ant/);
  const old = JSON.parse(backup);
  old.words[0].photo = { at: "2026-01-01T00:00:00.000Z", link: "https://commons.wikimedia.org/wiki/File:Bank.jpg", source: "https://thumb.wikimedia.org/bank.jpg" };
  old.pictures = { [id]: { data: "data:image/jpeg;base64,QUFB" } };
  await app.page.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(old)) });
  await app.page.getByText("Backup restored").waitFor();
  await app.page.locator("#saved").getByText("銀行").click();
  await app.page.locator(".word-page").waitFor();
  assert.equal(await app.page.locator("img").count(), 0);
  assert.equal(await app.page.getByText(/picture|photo/i).count(), 0);
});

test("the page may contact only the AI service", async () => {
  const blocked = await app.page.evaluate(() => fetch("https://example.com/").then(() => false, () => true));
  assert.equal(blocked, true);
  assert.match((await app.page.locator("meta[http-equiv]").getAttribute("content"))!, /connect-src 'self' https:\/\/api\.anthropic\.com;/);
});

test("a long phrase and the settings page fit a small phone", async () => {
  await app.page.setViewportSize({ width: 320, height: 640 });
  await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: { ...GO_HOME, options: [{ text: "你好，請問你知道銀行在哪裡嗎？", when: "Polite.", literal: "hello may-I-ask you know bank at where [question]", grammar: [{ point: "嗎 for yes-or-no questions", brief: "Turns a statement into a question." }], words: words(["你好", "ni3 hao3"], ["請問", "qing3 wen4"], ["你", "ni3"], ["知道", "zhi1 dao4"], ["銀行", "yin2 hang2"], ["在", "zai4"], ["哪裡", "na3 li5"], ["嗎", "ma5"]) }] } }));
  await turnOn();
  await begin();
  const fits = async (what: string) => assert.ok((await app.page.evaluate(() => document.documentElement.scrollWidth)) <= 320, what);
  await search("excuse me where is the bank please");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase").waitFor();
  await fits("suggestions");
  await app.page.locator(".result.phrase").click();
  await app.page.locator(".box").first().waitFor();
  assert.equal(await app.page.locator(".box").count(), 13);
  await fits("phrase");
  await app.page.goto(`${app.url}#settings`);
  await app.page.getByRole("heading", { name: "AI settings" }).waitFor();
  await fits("settings");
});

/** Stands in for the free translator on the server. */
async function fakeGoogle(answer: () => { status?: number; json: unknown }) {
  const asked: unknown[] = [];
  await app.page.route("**/api/translate", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { google: true } });
    asked.push(route.request().postDataJSON());
    return route.fulfill(answer());
  });
  return asked;
}

test("someone with no key gets a free translation, credited to Google, and can save it", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "我想回家。" } }));
  await begin();
  await app.page.locator("#to-today").click();
  await app.page.getByText("Add AI for in-depth answers").waitFor();
  await app.page.locator(".name").click();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase", { hasText: "wǒ xiǎng huí jiā" }).waitFor();
  assert.equal(await app.page.getByRole("link", { name: "Translated by Google" }).getAttribute("href"), "https://translate.google.com");
  await app.page.getByText("It may be stiff").waitFor();
  await app.page.getByText("Needs your own AI key").waitFor();
  await app.page.locator(".result.phrase").click();
  await app.page.locator(".word-page").getByText("Translated by Google.").waitFor();
  await button("Save all 3 words").click();
  await wait(async () => (await saved()).words().length === 4);
  assert.deepEqual(asked, [{ text: "I want to go home", to: "zh-TW" }]);
  assert.deepEqual(app.errors, []);
});

test("a Chinese sentence is put into English for free, and saved", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "I want to go home." } }));
  await begin();
  await app.page.locator("#to-today").click();
  await app.page.getByText("Add AI for in-depth answers").waitFor();
  await app.page.locator(".name").click();
  await search("我想回家");
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.getByText("Saved 我想回家 to your notebook.").waitFor();
  assert.deepEqual(asked, [{ text: "我想回家", to: "en" }]);
  assert.deepEqual((await saved()).words()[0].card.english, ["I want to go home."]);
});

test("Google answers first, and AI only when asked to go deeper", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "我想回家。" } }));
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).waitFor();
  assert.equal(await button("Go deeper with AI").count(), 0);
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.getByRole("link", { name: "Translated by Google" }).waitFor();
  assert.deepEqual([asked.length, sent.length], [1, 0]);
  await button("Go deeper with AI").click();
  await app.page.locator(".deeper .result.phrase", { hasText: "我要回家了。" }).waitFor();
  assert.equal(await app.page.locator(".result.phrase").count(), 3);
  assert.deepEqual([asked.length, sent.length], [1, 1]);
});

test("Google is found even if the first check failed or it was turned on later, and AI is never used in its place", async () => {
  let there = false;
  const asked: unknown[] = [];
  await app.page.route("**/api/translate", (route) => {
    if (!there) return route.abort();
    if (route.request().method() === "GET") return route.fulfill({ json: { google: true } });
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { text: "你叫什麼名字" } });
  });
  const sent = await fakeAi(app.page, () => ({ reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("What is your name");
  await button("Translate “What is your name”").waitFor();
  assert.equal(await button("Go deeper with AI").count(), 0);
  there = true;
  await button("Translate “What is your name”").click();
  await app.page.locator(".result.phrase", { hasText: "你叫什麼名字" }).waitFor();
  assert.deepEqual([asked.length, sent.length], [1, 0]);

  // Known from now on, even when the next check fails.
  there = false;
  await app.page.reload();
  await search("bank");
  await button("Translate with Google").waitFor();
});

test("Enter pressed straight after typing still goes to Google", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "你叫什麼名字" } }));
  const sent = await fakeAi(app.page, () => ({ reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("What is your name");
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.locator(".result.phrase", { hasText: "你叫什麼名字" }).waitFor();
  await button("Go deeper with AI").waitFor();
  assert.deepEqual([asked.length, sent.length], [1, 0]);
});

test("a phrase the dictionary only mentions is translated, with the related words below", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "你好嗎" } }));
  await begin();
  await search("how are you");
  await button("Translate “how are you”").waitFor();
  await app.page.getByRole("searchbox").press("Enter");
  await app.page.locator(".result.phrase", { hasText: "你好嗎" }).waitFor();
  assert.equal(asked.length, 1);
  const order = await app.page.locator("#main").innerText();
  assert.ok(order.indexOf("你好嗎") < order.indexOf("Related words in the dictionary"));
});

test("a word in the dictionary shows the dictionary first, with both others offered after", async () => {
  const asked = await fakeGoogle(() => ({ json: { text: "銀行" } }));
  const sent = await fakeAi(app.page, () => ({ reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("bank");
  await app.page.locator(".result", { hasText: "銀行" }).first().waitFor();
  await app.page.getByRole("searchbox").press("Enter");
  const order = await app.page.locator("#main").innerText();
  assert.ok(order.indexOf("銀行") < order.indexOf("Translate with Google") && order.indexOf("Translate with Google") < order.indexOf("Go deeper with AI"));
  assert.deepEqual([asked.length, sent.length], [0, 0]);
});

test("a phrase saved from Google can be taken deeper later, which improves the saved one", async () => {
  await fakeGoogle(() => ({ json: { text: "我想回家。" } }));
  await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase").click();
  await app.page.locator(".word-page").getByText("Translated by Google.").waitFor();
  await button("Go deeper with AI").click();
  await app.page.locator(".deeper .result.phrase", { hasText: "我想回家。" }).click();
  await app.page.getByText("Grammar in this phrase").waitFor();
  await app.page.getByText("Word for word: I want return-home").waitFor();
  assert.equal(await app.page.getByText("Translated by Google.").count(), 0);
  await app.page.getByText("Looked up once").waitFor();
  assert.equal((await saved()).words().length, 1);
});

const CASUAL = { ...GO_HOME, reply: "You're right, that was stiff. This is what friends say.", options: [GO_HOME.options[1]] };
const isFeedback = (s: Sent) => String(s.body.messages[0].content).includes("<feedback>");

test("feedback gets a better answer and a reply, and is remembered only if you say so", async () => {
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : { reply: isFeedback(s) ? CASUAL : GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.getByText("Not happy with this answer?").click();
  await button("Sounds stiff").click();
  await button("Get a better answer").click();
  await app.page.getByText("This is what friends say.").waitFor();
  assert.equal(await app.page.locator(".result.phrase").count(), 1);
  const { messages, output_config } = sent[1].body;
  assert.match(messages[0].content, /<previous>\n我想回家。[\s\S]*<feedback>Say it the way people really talk/);
  assert.ok(output_config.format.schema.required.includes("reply"));
  assert.doesNotMatch(sent[1].body.system, /<wishes>/);

  await app.page.getByText("Not happy with this answer?").click();
  await app.page.getByLabel("What should be different?").fill("Use words from Taiwan");
  await app.page.getByLabel("Remember this for future answers").check();
  await button("Get a better answer").click();
  await wait(async () => sent.length === 3);
  assert.match(sent[2].body.system, /<wishes>\n- Use words from Taiwan\n<\/wishes>/);

  await app.page.reload();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase", { hasText: "我要回家了。" }).waitFor();
  assert.equal(sent.length, 3);
  await search("something else entirely now");
  await button(/^Translate/).click();
  await wait(async () => sent.length === 4);
  assert.match(sent[3].body.system, /Use words from Taiwan/);
  await app.page.goto(`${app.url}#settings`);
  await button("Forget: Use words from Taiwan").click();
  assert.equal(await app.page.getByText("Use words from Taiwan").count(), 0);
  assert.deepEqual(app.errors, []);
});

test("a lesson can be sent back too, and the old one stays if the new one fails", async () => {
  let works = false;
  const sent = await fakeAi(app.page, (s) => (isSorting(s) ? sortAll(s) : isLesson(s)
    ? isFeedback(s) ? (works ? { reply: { ...LESSON, reply: "Here is more on 不.", explanation: ["To say no, put 不 before 想."] } } : { status: 400 }) : { reply: LESSON }
    : { reply: GO_HOME }));
  await turnOn();
  await begin();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.locator(".result.phrase").first().click();
  await app.page.getByRole("link", { name: /想 \+ verb/ }).click();
  await app.page.getByText("goes right before the verb").waitFor();
  const complain = async () => {
    await app.page.getByText("Not happy with this answer?").click();
    await app.page.getByLabel("What should be different?").fill("How do I say no?");
    await button("Get a better answer").click();
  };
  await complain();
  await app.page.locator(".verdict.bad").waitFor();
  await app.page.getByText("goes right before the verb").waitFor();
  works = true;
  await complain();
  await app.page.getByText("Here is more on 不.").waitFor();
  await app.page.getByText("To say no, put 不 before 想.").waitFor();
  assert.match(sent.filter(isFeedback)[0].body.messages[0].content, /<previous>\nsubject \+ 想 \+ verb[\s\S]*<feedback>How do I say no\?/);
});

test("when the free translator is used up, it says so and points to AI", async () => {
  await fakeGoogle(() => ({ status: 429, json: { problem: "limit" } }));
  await begin();
  await app.page.locator("#to-today").click();
  await app.page.getByText("Add AI for in-depth answers").waitFor();
  await app.page.locator(".name").click();
  await search("I want to go home");
  await button(/^Translate/).click();
  await app.page.getByText("reached its limit").waitFor();
  await button("Go deeper with AI").click();
  await app.page.getByText("You already have free translation").waitFor();
});

test("asking the same thing again is free, even after reopening, and you can still ask afresh", async () => {
  const sent = await fakeAi(app.page, () => ({ reply: GO_HOME }));
  await turnOn();
  await begin();
  const ask = async (text: string) => {
    await search(text);
    await button(`Translate “${text}”`).click();
    await app.page.locator(".result.phrase").first().waitFor();
  };
  await ask("I want to go home");
  await wait(async () => (await app.page.evaluate(() => indexedDB.databases())).some((d) => d.name === "chinese-notebook-answers"));
  assert.equal(await app.page.getByText("answer from last time").count(), 0);
  await app.page.reload();
  await ask("i want  to go home.");
  await app.page.getByText("answer from last time, so it cost nothing").waitFor();
  assert.equal(sent.length, 1);
  await button("Ask again").click();
  await wait(async () => sent.length === 2);
  await app.page.getByText("answer from last time").waitFor({ state: "detached" });
  await ask("I want to go home?");
  assert.equal(sent.length, 3);
});

test("a failed answer isn't kept, and example sentences are written once", async () => {
  let works = false;
  const sent = await fakeAi(app.page, () => (works ? { reply: { sentences: [
    { text: "我喝水。", english: "I drink water.", literal: "I drink water", grammar: [], words: words(["我", "wo3"], ["喝", "he1"], ["水", "shui3"]) },
  ] } } : { status: 400 }));
  const notebook = new Notebook();
  notebook.categorize(notebook.record("drink", card("喝")).card.id, { topics: ["food & drink"] });
  await turnOn();
  await begin(notebook);
  await app.page.locator("#to-today").click();
  await app.page.locator("#saved").getByText("喝").click();
  await button("Write some with words I know").click();
  await app.page.locator(".verdict.bad").waitFor();
  works = true;
  await button("Try again").click();
  await app.page.locator(".result.phrase").waitFor();
  await app.page.waitForTimeout(300);
  await app.page.reload();
  await button("Write some with words I know").click();
  await app.page.locator(".result.phrase").waitFor();
  assert.equal(sent.length, 2);
});
