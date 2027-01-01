// Check my Chinese, with a stand-in for the AI service. Run with: npm run test:screen
import assert from "node:assert/strict";
import { test } from "node:test";
import { Notebook } from "../src/notebook.ts";
import { openApp } from "./browser.ts";

const app = openApp(4533);
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const link = (name: string | RegExp) => app.page.getByRole("link", { name });
const saved = async () => Notebook.load((await app.page.evaluate(() => localStorage.getItem("chinese-notebook")))!);
const words = (...list: [string, string][]) => list.map(([word, pinyin]) => ({ word, pinyin }));
const REVIEW = {
  summary: "Your meaning is clear. Work on where time goes.", grammar: 3, words: 4, natural: 3, score: 6,
  corrected: [{ text: "我昨天買了三輛車。", english: "I bought three cars yesterday.", literal: "I yesterday buy [done] three [count] car", words: words(["我", "wo3"], ["昨天", "zuo2 tian1"], ["買", "mai3"], ["了", "le5"], ["三", "san1"], ["輛", "liang4"], ["車", "che1"]) }],
  mistakes: [
    { kind: "grammar", sentence: 1, wrong: "昨天", right: "昨天 before the verb", why: "Time comes before the verb.", learn: { word: "", pinyin: "" }, point: "time + verb" },
    { kind: "word", sentence: 1, wrong: "本", right: "輛", why: "本 counts books. Cars take 輛.", learn: { word: "輛", pinyin: "liang4" }, point: "" },
  ],
  others: [{ text: "昨天我買了三輛車。", when: "Puts yesterday first.", literal: "", words: words(["昨天", "zuo2 tian1"], ["我", "wo3"], ["買", "mai3"], ["了", "le5"], ["三", "san1"], ["輛", "liang4"], ["車", "che1"]) }],
};
const PERFECT = { ...REVIEW, summary: "Nothing to fix.", grammar: 5, words: 5, natural: 5, score: 10, mistakes: [], others: [] };
const LESSON = { structure: "subject + time + verb", explanation: ["Time goes before the verb."], english: "English puts it last.", examples: [{ text: "我明天去。", english: "I go tomorrow.", literal: "I tomorrow go", words: words(["我", "wo3"], ["明天", "ming2 tian1"], ["去", "qu4"]) }], mistakes: [] };
const WRITTEN = "我買三本車昨天。";

async function fakeAi(review: () => { reply?: object; status?: number } = () => ({ reply: REVIEW })) {
  const sent: any[] = [];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await app.page.route("https://api.anthropic.com/**", (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { ...cors, "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" } });
    const body = request.postDataJSON();
    const system = String(body.system);
    if (!system.startsWith("You sort")) sent.push(body);
    const { reply, status = 200 } = system.startsWith("You mark") ? review() : { reply: system.startsWith("You teach") ? LESSON : { words: [] } };
    return route.fulfill({ status, headers: cors, json: status === 200 ? { id: "msg", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(reply) }] } : { type: "error", error: { type: "error", message: "no" } } });
  });
  return sent;
}
async function open(key = true) {
  if (key) await app.page.evaluate(() => localStorage.setItem("chinese-notebook-ai", JSON.stringify({ key: "sk-ant-good", model: "claude-opus-5-6" })));
  await app.page.goto(`${app.url}#write`);
  await app.page.reload();
}
async function check(text = WRITTEN, meant = "") {
  await app.page.getByLabel("Your Chinese").fill(text);
  if (meant) await app.page.getByLabel(/What you wanted to say/).fill(meant);
  await button(/^Check/).first().click();
}

test("without a key the page says what it needs", async () => {
  await open(false);
  await app.page.getByText("This needs your own AI key.").waitFor();
  await app.page.locator("#main").getByRole("link", { name: "Turn on AI" }).click();
  await app.page.getByRole("heading", { name: "AI settings" }).waitFor();
});

test("writing is rated, its mistakes are marked, and the right word goes into the notebook", async () => {
  const sent = await fakeAi();
  const counted: string[] = [];
  await app.page.route("**/api/popular", (route) => { counted.push(route.request().method()); return route.abort(); });
  await app.page.evaluate(() => localStorage.setItem("chinese-notebook-popular-told", "yes"));
  await open();
  await check(WRITTEN, "I bought three cars yesterday.");
  await app.page.getByLabel("6 out of 10").waitFor();
  await app.page.getByRole("heading", { name: "2 things to fix" }).waitFor();
  assert.deepEqual(await app.page.locator(".slip").allInnerTexts(), ["本2", "昨天1"]);
  const page = await app.page.locator(".review").innerText();
  for (const piece of ["Clear, with some mistakes", "Grammar", "3 of 5", "本 counts books", "wǒ zuó tiān mǎi le sān liàng chē", "Puts yesterday first."]) assert.ok(page.includes(piece), piece);
  await button("Save 輛 liàng").click();
  await link("In your notebook: 輛").waitFor();
  await button("Save this sentence").first().click();
  await link("Open in my notebook").waitFor();
  assert.deepEqual((await saved()).words().map((w) => w.card.traditional).sort(), ["我昨天買了三輛車。", "輛"].sort());
  assert.match(sent[0].messages[0].content, /^<written>我買三本車昨天。<\/written>\n<meant>I bought three cars yesterday\.<\/meant>/);
  // It is their own writing, so it is never counted in World Search.
  assert.ok(!counted.includes("POST"));
  assert.deepEqual(app.errors, []);
});

test("a grammar mistake becomes a lesson that stays in the notebook, and the way back is the checked writing", async () => {
  const sent = await fakeAi();
  await open();
  await check();
  await link("Save a lesson: time + verb").click();
  await app.page.getByText("Time goes before the verb.").waitFor();
  assert.match(sent[1].messages[0].content, /Grammar point: time \+ verb\nTheir phrase: 我昨天買了三輛車。/);
  await link("← My writing").click();
  await link("Open the lesson: time + verb").waitFor();
  assert.equal(await app.page.getByLabel("Your Chinese").inputValue(), WRITTEN);
  assert.equal(sent.length, 2);
  await app.page.locator("#to-notebook").click();
  await app.page.getByRole("region", { name: "Grammar" }).getByText("time + verb").click();
  await app.page.getByText("subject + time + verb").waitFor();
  assert.ok((await saved()).lesson("time + verb"));
});

test("correct Chinese isn't picked at, and asking again is free", async () => {
  const sent = await fakeAi(() => ({ reply: PERFECT }));
  await open();
  await check("我昨天買了三輛車。");
  await app.page.getByText("Just like a native speaker").waitFor();
  await app.page.getByRole("heading", { name: "Nothing to correct" }).waitFor();
  assert.equal(await app.page.locator(".slip, .mistakes").count(), 0);
  await app.page.reload();
  await check("我昨天買了三輛車。");
  await app.page.getByText("it cost nothing").waitFor();
  assert.equal(sent.length, 1);
  await button("Check it again").click();
  await app.page.getByText("it cost nothing").waitFor({ state: "detached" });
  await app.page.getByLabel("10 out of 10").waitFor();
  assert.equal(sent.length, 2);
});

test("English only is stopped before it costs anything, and a failure can be tried again", async () => {
  let works = false;
  const sent = await fakeAi(() => (works ? { reply: REVIEW } : { reply: { ...REVIEW, corrected: [] } }));
  await open();
  await check("hello");
  await app.page.getByText("Write it in Chinese characters first.").waitFor();
  assert.equal(sent.length, 0);
  await check();
  await app.page.getByText("didn't pass the dictionary check").waitFor();
  works = true;
  await button("Try again").click();
  await app.page.getByLabel("6 out of 10").waitFor();
  await app.page.getByText("Not happy with this answer?").click();
  await app.page.getByLabel("What should be different?").fill("Is 本 really wrong?");
  await button("Get a better answer").click();
  await app.page.getByText("6", { exact: true }).waitFor();
  assert.match(sent.at(-1).messages[0].content, /<previous>\nScore 6 of 10[\s\S]*Is 本 really wrong\?/);
});

test("a Chinese sentence typed in the search box can be taken along, and all of it fits a small phone", async () => {
  await fakeAi();
  await open();
  await app.page.goto(app.url);
  await app.page.setViewportSize({ width: 320, height: 640 });
  await app.page.getByRole("searchbox").fill(WRITTEN);
  await link("Did you write this? Check my Chinese").click();
  assert.equal(await app.page.getByLabel("Your Chinese").inputValue(), WRITTEN);
  await button("Check it").click();
  await app.page.getByLabel("6 out of 10").waitFor();
  assert.ok(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await app.page.locator("#to-today").click();
  await link("Write something").click();
  await app.page.getByLabel("6 out of 10").waitFor();
  assert.deepEqual(app.errors, []);
});
