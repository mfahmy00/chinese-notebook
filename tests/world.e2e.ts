// World Search: what is counted, what is asked first, and the page. Run with: npm run test:screen
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { openApp } from "./browser.ts";

const app = openApp(4531);
const dictionary = loadDictionary();
const id = (word: string) => dictionary.readings(word)[0].id;
const link = (name: string | RegExp) => app.page.getByRole("link", { name, exact: typeof name === "string" });
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const LISTS = {
  week: { words: [[id("銀行"), 7], ["made|up|bad1", 5], [id("吃"), 3]], sentences: [{ chinese: "我想回家。", english: "I want to go home.", count: 4 }] },
  ever: { words: [[id("水"), 90], [id("銀行"), 40]], sentences: [] },
};

/** Stands in for the server, and notes what it was sent. */
async function fake(reply: (body: any) => object = () => ({}), lists: object = LISTS) {
  const sent: any[] = [];
  await app.page.route("**/api/popular", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: lists });
    const body = route.request().postDataJSON();
    sent.push(body);
    return route.fulfill({ json: reply(body) });
  });
  return sent;
}
async function open(hash = "", told = true) {
  if (told) await app.page.evaluate(() => localStorage.setItem("chinese-notebook-popular-told", "yes"));
  await app.page.goto(app.url + hash);
  await app.page.reload();
}
async function lookUp(query: string, word: string) {
  await app.page.goto(app.url);
  await app.page.getByRole("searchbox").fill(query);
  await app.page.locator(".result", { hasText: word }).first().click();
  await app.page.locator(".word-page").waitFor();
}
const settle = () => app.page.waitForTimeout(400);

test("the page ranks words and sentences, which can be added at once or looked through", async () => {
  const sent = await fake();
  await open("#today");
  await app.page.locator(".chip", { hasText: "銀行" }).waitFor();
  await link("See what everyone is looking up").click();
  await app.page.getByRole("heading", { name: "World Search" }).waitFor();
  // What this dictionary doesn't know is left out.
  assert.deepEqual(await app.page.locator(".words.ranked .word").allInnerTexts(), ["銀行", "吃"]);
  assert.deepEqual(await app.page.locator(".words.ranked .stage").allInnerTexts(), ["7×", "3×"]);
  await button("Add 銀行 to my notebook").click();
  await app.page.locator("#total").getByText("1").waitFor();
  await link("Open 銀行 in my notebook").waitFor();
  const sentence = app.page.locator(".popular-sentence");
  assert.match(await sentence.innerText(), /wǒ xiǎng huí jiā[\s\S]*I want to go home/);
  await button("Add 我想回家。 to my notebook").click();
  await app.page.locator("#total").getByText("2").waitFor();
  await app.page.locator(".words.ranked a", { hasText: "吃" }).first().click();
  await app.page.getByText("2 of 2").waitFor();
  await app.page.keyboard.press("ArrowLeft");
  await app.page.getByText("1 of 2").waitFor();
  await link("← World Search").click();
  await button("All time").click();
  assert.deepEqual(await app.page.locator(".words.ranked .word").allInnerTexts(), ["水", "銀行"]);
  await app.page.getByText("None yet. A sentence shows here").waitFor();
  // Adding from here isn't looking up.
  await settle();
  assert.deepEqual(sent, []);
  await app.page.setViewportSize({ width: 320, height: 640 });
  assert.ok(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(app.errors, []);
});

test("nothing is counted before someone was told, and then each word once a week", async () => {
  const sent = await fake();
  await open("", false);
  await lookUp("bank", "銀行");
  await app.page.getByText("From now on yours count too, without your name.").waitFor();
  assert.deepEqual(sent, []);
  await lookUp("water", "水");
  await settle();
  assert.deepEqual(sent, [{ word: id("水") }]);
  await lookUp("shui3", "水");
  await settle();
  assert.equal(sent.length, 1);
});

test("someone can leave theirs out from the notice, and change that on the page", async () => {
  const sent = await fake();
  await open("", false);
  await lookUp("bank", "銀行");
  await button("Don't count mine").click();
  await lookUp("water", "水");
  await settle();
  assert.deepEqual(sent, []);
  await app.page.goto(`${app.url}#world`);
  await app.page.getByText("Your look-ups aren't counted.").waitFor();
  await button("Count mine").click();
  await app.page.getByText("Your look-ups are counted.").waitFor();
  await lookUp("eat", "吃");
  await settle();
  assert.equal(sent.length, 1);
});

test("a sentence leaves as a fingerprint, and its text only when others have looked it up too", async () => {
  let others = false;
  const sent = await fake((body) => (others && !body.chinese ? { text: true } : {}));
  await app.page.route("**/api/translate", (route) => route.fulfill({ json: route.request().method() === "GET" ? { google: true } : { text: route.request().postDataJSON().text.includes("home") ? "我想回家。" : route.request().postDataJSON().text.includes("tea") ? "我想喝茶。" : "我的電話是0912345678。" } }));
  await open();
  const translate = async (text: string) => {
    await app.page.goto(app.url);
    await app.page.getByRole("searchbox").fill(text);
    await button(/^Translate “/).click();
    await app.page.locator(".result.phrase").click();
    await app.page.locator(".word-page").waitFor();
    await settle();
  };
  await translate("I want to go home now");
  assert.equal(sent.length, 1);
  assert.match(sent[0].sentence, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(sent[0]), ["sentence"]);
  others = true;
  await translate("I want to drink some tea");
  assert.deepEqual(sent.slice(1).map((b) => b.chinese), [undefined, "我想喝茶。"]);
  // A phone number stays here, whoever else might have looked it up.
  await translate("My phone number is this one");
  assert.equal(sent.length, 3);
});

test("without a connection the page says so once, and doesn't keep asking", async () => {
  let asked = 0;
  await app.page.route("**/api/popular", (route) => { asked++; return route.abort(); });
  await open("#world");
  await app.page.getByText("The list can't be reached.").waitFor();
  await app.page.waitForTimeout(1500);
  assert.equal(asked, 1);
  assert.deepEqual(app.errors, []);
});
