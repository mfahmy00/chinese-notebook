// The Flashcards section: its two sides, the lists, and swiping from card to card. Run with: npm run test:screen
import assert from "node:assert/strict";
import { test } from "node:test";
import { devices, type Page } from "playwright";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { openApp } from "./browser.ts";

const app = openApp(4527);
const dictionary = loadDictionary();
const word = (level: number, n: number) => dictionary.byId(dictionary.decks()[level - 1][n])!;
const card = (text: string) => dictionary.readings(text)[0];
const link = (name: string | RegExp, page = app.page) => page.getByRole("link", { name, exact: typeof name === "string" });
const button = (name: string | RegExp, page = app.page) => page.getByRole("button", { name });
const face = (page = app.page) => page.locator(".flashcard .box").allInnerTexts().then((t) => t.join(""));
const shows = (text: string, page = app.page) => page.waitForFunction((t) => [...document.querySelectorAll(".flashcard .box")].map((b) => b.textContent).join("") === t, text);

const saved = () => {
  const notebook = new Notebook();
  const at = (n: number) => new Date(2026, 0, 1, n);
  ["銀行", "吃", "水"].forEach((w, i) => notebook.record(w, card(w), at(i)));
  notebook.recordSuggestion("I want to eat", { card: { ...card("吃"), id: "我想吃|我想吃|wo3 xiang3 chi1", traditional: "我想吃", simplified: "我想吃", pinyin: "wǒ xiǎng chī", bopomofo: "ㄨㄛˇ ㄒㄧㄤˇ ㄔ", english: ["I want to eat"], otherReadings: [] }, parts: [{ text: "我", pinyin: "wǒ", bopomofo: "ㄨㄛˇ", id: null, meaning: "I" }], topics: [], grammar: [] } as never, at(5));
  return notebook;
};
async function open(notebook: string, page = "#flashcards") {
  await app.page.evaluate((n) => localStorage.setItem("chinese-notebook", n), notebook);
  await app.page.goto(app.url + page);
  await app.page.reload();
}

test("a level's list shows every word as it is scrolled, and can be searched", async () => {
  await app.page.goto(`${app.url}#deck=7`);
  await app.page.getByText("Advanced · 0 of 4,726 learned").waitFor();
  const rows = app.page.locator(".browse li[data-id]");
  assert.equal(await rows.count(), 60);
  assert.equal(await rows.first().locator(".word").innerText(), word(7, 0).traditional);
  for (let i = 0; i < 6; i++) {
    const before = await rows.count();
    await app.page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await app.page.waitForFunction((n) => document.querySelectorAll(".browse li[data-id]").length > n, before);
  }
  await app.page.goto(`${app.url}#deck=2`);
  const find = app.page.getByLabel("Find in Level 2");
  await find.pressSequentially("yin2 hang2");
  await app.page.getByText("1 found").waitFor();
  assert.equal(await find.evaluate((el) => el === document.activeElement), true);
  await find.fill("zzz");
  await app.page.getByText("Nothing found here.").waitFor();
  assert.deepEqual(app.errors, []);
});

test("arrows go from card to card, looking counts for nothing, and going back returns to the same place", async () => {
  await app.page.goto(`${app.url}#deck=3`);
  const row = app.page.locator(".browse li[data-id]").nth(80);
  await app.page.locator(".browse li[data-id]").first().waitFor();
  await app.page.evaluate(() => scrollTo(0, 3000));
  await row.locator("a").click();
  await shows(word(3, 80).traditional);
  await app.page.getByText("81 of 474").waitFor();
  for (let i = 0; i < 9; i++) await app.page.keyboard.press("ArrowRight");
  await shows(word(3, 89).traditional);
  await button("Previous word").click();
  await shows(word(3, 88).traditional);
  await app.page.locator(".examples li").first().waitFor();
  // Every card took the place of the one before, so one step back is the list.
  await app.page.goBack();
  const seen = app.page.locator(`.browse li[data-id="${word(3, 88).id}"]`);
  await seen.waitFor();
  const at = (await seen.boundingBox())!;
  assert.ok(at.y > 0 && at.y < 800, `at ${at.y}`);
  assert.equal(await app.page.evaluate(() => localStorage.getItem("chinese-notebook")), null);
  await app.page.reload();
  await link(/^Continue from/).click();
  await app.page.getByText("89 of 474").waitFor();
  assert.equal(await face(), word(3, 88).traditional);
  assert.deepEqual(app.errors, []);
});

test("cards found by a search are the ones gone through, and the first has nothing before it", async () => {
  await app.page.goto(`${app.url}#deck=2`);
  await app.page.getByLabel("Find in Level 2").fill("shi");
  await app.page.getByText(/^\d+ found$/).waitFor();
  const found = await app.page.locator(".browse .word").allInnerTexts();
  assert.ok(found.length > 1 && found.length < 20);
  await app.page.locator(".browse a").first().click();
  await app.page.getByText(`1 of ${found.length} found`).waitFor();
  assert.equal(await button("Previous word").isDisabled(), true);
  await button("Next word").click();
  await shows(found[1]);
  await link("← Level 2").click();
  assert.equal(await app.page.getByLabel("Find in Level 2").inputValue(), "shi");
});

test("a word picked while browsing comes first in the next round, even in the middle of one", async () => {
  await app.page.goto(`${app.url}#cards=2`);
  await button("Turn over").click();
  await app.page.locator(".grades").getByRole("button", { name: "Easy" }).click();
  await link("Stop here").click();
  await app.page.getByText("9 new").waitFor();
  await app.page.getByLabel("Find in Level 2").fill("bank");
  await app.page.locator(".browse a", { hasText: "銀行" }).click();
  await button("Learn this word").click();
  await button("Up next").waitFor();
  await link("← Level 2").click();
  await app.page.locator(".browse li", { hasText: "銀行" }).getByText("Up next").waitFor();
  await link("Study").click();
  await button("Turn over").waitFor();
  assert.equal(await face(), "銀行");
  await app.page.getByText("Level 2 · 9 new").waitFor();
  // Letting it go again.
  await link("Stop here").click();
  await app.page.locator(".browse a", { hasText: "銀行" }).click();
  await button("Up next").click();
  await button("Learn this word").waitFor();
  await link("← Level 2").click();
  await link("Study").click();
  await button("Turn over").waitFor();
  assert.equal(await face(), word(2, 1).traditional);
  assert.deepEqual(app.errors, []);
});

test("the notebook has its own side, with words and sentences to study apart", async () => {
  const notebook = saved();
  await open(notebook.save());
  // It opens by itself once there is something in it.
  await app.page.getByText("What you've looked up and saved.").waitFor();
  const lines = await app.page.locator(".levels a").allInnerTexts();
  assert.match(lines[0], /^Words\s+3 to study/);
  assert.match(lines[1], /^Sentences and phrases\s+1 to study/);
  assert.match(lines[2], /^Everything together\s+4 to study/);
  await link(/^Sentences and phrases/).click();
  await app.page.getByRole("heading", { name: "My sentences" }).waitFor();
  assert.deepEqual(await app.page.locator(".browse .word").allInnerTexts(), ["我想吃"]);
  await button("Study").click();
  await app.page.getByText("1 new").waitFor();
  assert.equal(await app.page.locator("#to-cards").getAttribute("aria-current"), "page");
  await button("Show answer").click();
  await button(/^Easy/).click();
  await app.page.getByText("You remembered every one.").waitFor();
  // The three words still waiting aren't part of this.
  assert.equal(await button(/^Keep going/).count(), 0);
  await link("Back to Flashcards").click();
  await app.page.getByText("Up to date. More in").waitFor();
  await link("← Flashcards").click();
  await link(/^Words/).click();
  await app.page.locator(".browse a").first().click();
  await app.page.getByText("Not studied yet").waitFor();
  assert.equal(await button("Learn this word").count(), 0);
  // The Today page has the same review.
  await app.page.locator("#to-today").click();
  await app.page.getByRole("heading", { name: "3 words to review" }).waitFor();
  assert.deepEqual(app.errors, []);
});

test("the side used last is the one that opens, and an empty notebook says how to fill it", async () => {
  await app.page.locator("#to-cards").click();
  await link(/^Level 1/).waitFor();
  await link("My notebook").click();
  await app.page.getByText("Words and sentences you look up and save will be here to study.").waitFor();
  await app.page.locator("#to-today").click();
  await app.page.locator("#to-cards").click();
  await link("Look up a word").waitFor();
});

/** Moves a finger over the screen, as a phone reports it. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  await send("touchStart", [from]);
  for (let i = 1; i <= 6; i++) await send("touchMove", [[from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6]]);
  await send("touchEnd", []);
}

test("on a phone, a swipe turns to the next card, and scrolling or a small nudge doesn't", async (t) => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 15"];
  const context = await app.browser.newContext({ ...phone, serviceWorkers: "block" });
  (t as unknown as { after(fn: () => unknown): void }).after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(`${app.url}#deck=1`);
  await page.locator(".browse a").first().click();
  await shows(word(1, 0).traditional, page);
  await drag(page, [300, 250], [80, 260]);
  await shows(word(1, 1).traditional, page);
  await drag(page, [300, 250], [80, 240]);
  await shows(word(1, 2).traditional, page);
  await drag(page, [80, 250], [300, 250]);
  await shows(word(1, 1).traditional, page);
  await drag(page, [200, 250], [160, 250]);
  await drag(page, [200, 450], [170, 200]);
  await drag(page, [5, 250], [300, 250]);
  await page.waitForTimeout(400);
  assert.equal(await face(page), word(1, 1).traditional);
  // Nothing is left pushed aside.
  assert.equal(await page.locator(".flashcard").evaluate((el) => getComputedStyle(el).transform), "none");
  await page.goBack();
  await page.setViewportSize({ width: 320, height: 568 });
  for (const hash of ["#deck=1", "#flashcards=levels", "#flashcards=notebook"]) {
    await page.goto(app.url + hash);
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), hash);
  }
});
