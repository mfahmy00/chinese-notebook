// The opening page, the word of the day and flashcards, in a real browser. Run with: npm run test:screen
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { openApp } from "./browser.ts";

const app = openApp(4523);
const dictionary = loadDictionary();
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const openCards = () => app.page.locator("#to-cards").click();
const level = (n: number) => app.page.locator(".levels a").nth(n - 1);
const face = () => app.page.locator(".flashcard .box").allInnerTexts().then((t) => t.join(""));
const dailyWord = () => app.page.locator(".daily .box").allInnerTexts().then((t) => t.join(""));
const dayNumber = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 86_400_000;

test("the app opens with only a search box, in the middle of the screen", async () => {
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await app.page.setViewportSize(size);
    await app.page.goto(app.url);
    const box = (await app.page.getByRole("searchbox").boundingBox())!;
    assert.ok(Math.abs(box.y + box.height / 2 - size.height / 2) < 20, `middle at ${box.y + box.height / 2} of ${size.height}`);
    assert.ok(Math.abs(box.x + box.width / 2 - size.width / 2) < 2);
    assert.equal(await app.page.locator("#main").isVisible(), false);
    assert.equal(await app.page.locator("#saved").isVisible(), false);
    assert.ok(await app.page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
  }
});

test("typing moves the box up for the results, and clearing it brings the opening page back", async () => {
  const box = app.page.getByRole("searchbox");
  await box.click();
  await box.pressSequentially("bank");
  await app.page.locator(".result", { hasText: "銀行" }).waitFor();
  assert.ok((await box.boundingBox())!.y < 150);
  assert.equal(await box.evaluate((el) => el === document.activeElement), true);
  await box.fill("");
  await app.page.locator("body.home").waitFor();
  await app.page.locator("#to-today").click();
  await app.page.locator(".name").click();
  await app.page.locator("body.home").waitFor();
});

test("the word of the day changes at midnight, follows the chosen level, and can be saved", async () => {
  await app.page.clock.setFixedTime(new Date(2026, 5, 10, 23, 50));
  await app.page.goto(`${app.url}#today`);
  await app.page.reload();
  const first = dictionary.wordOfTheDay(dayNumber(2026, 5, 10), 1)!;
  await app.page.locator(".daily .box").first().waitFor();
  assert.equal(await dailyWord(), first.traditional);
  await app.page.locator(".daily").getByText("Add to my notebook").click();
  await app.page.locator(".daily").getByText("Open in my notebook").click();
  await app.page.getByText("← Today").click();

  await app.page.clock.setFixedTime(new Date(2026, 5, 11, 0, 10));
  await app.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await app.page.locator(".daily").getByText("Add to my notebook").waitFor();
  assert.equal(await dailyWord(), dictionary.wordOfTheDay(dayNumber(2026, 5, 11), 1)!.traditional);

  assert.deepEqual(await app.page.getByLabel("Level of the word of the day").locator("option").allTextContents(), [1, 2, 3, 4, 5, 6, 7].map((n) => `Level ${n}`));
  await app.page.getByLabel("Level of the word of the day").selectOption("Level 6");
  const hard = dictionary.wordOfTheDay(dayNumber(2026, 5, 11), 6)!;
  await app.page.locator(".daily").getByText(hard.english[0], { exact: true }).waitFor();
  await app.page.reload();
  await app.page.locator(".daily").getByText(hard.english[0], { exact: true }).waitFor();
  assert.deepEqual(app.errors, []);
});

test("flashcards hide the answer until turned, and progress is kept", async () => {
  await openCards();
  await level(2).getByText("Start").click();
  await button("Turn over").waitFor();
  const first = dictionary.byId(dictionary.decks()[1][0])!;
  assert.equal(await face(), first.traditional);
  assert.equal((await app.page.locator(".flashcard .pinyin").allInnerTexts()).join("").trim(), "");
  assert.equal(await app.page.locator(".flashcard .meanings, .flashcard .bopomofo i").count(), 0);
  await app.page.getByText("If you forgot, choose Again").waitFor();
  // Tapping anywhere on the card turns it.
  await app.page.locator(".flashcard .box").first().click();
  await app.page.locator(".flashcard").getByText(first.pinyin, { exact: true }).waitFor();
  assert.deepEqual((await app.page.locator(".grades small").allInnerTexts()).slice(0, 3), ["1 min", "6 min", "10 min"]);
  await button("Again").click();
  await app.page.getByText("9 new · 1 learning").waitFor();
  for (let i = 0; i < 9; i++) {
    await app.page.keyboard.press("Enter");
    await button("Easy").waitFor();
    await app.page.keyboard.press("4");
  }
  // The forgotten one comes back at the end, and stays until its steps are done.
  for (let i = 0; i < 2; i++) {
    await app.page.getByText("Level 2 · 1 learning").waitFor();
    assert.equal(await face(), first.traditional);
    assert.equal(await app.page.getByText("If you forgot, choose Again").count(), 0);
    await button("Turn over").click();
    await button("Good").click();
  }
  await app.page.getByText("9 of 10 remembered first time").waitFor();
  assert.equal(await app.page.locator("#total").textContent(), "");
  await button("Add it to my notebook").click();
  await app.page.locator("#total").getByText("1").waitFor();
  await app.page.getByText("All levels").click();
  await level(2).getByText("10 of 443 learned").waitFor();
  await app.page.reload();
  await level(2).getByText("10 of 443 learned").waitFor();
  // A new round goes on to other words.
  await level(2).click();
  await button("Turn over").waitFor();
  assert.equal(await face(), dictionary.byId(dictionary.decks()[1][10])!.traditional);
  assert.deepEqual(app.errors, []);
});

test("leaving in the middle keeps your place, and a level can be opened directly", async () => {
  await app.page.goto(`${app.url}#cards=3`);
  await app.page.reload();
  await button("Turn over").click();
  await button("Hard").click();
  await app.page.getByText("Level 3 · 9 new · 1 learning").waitFor();
  await app.page.getByText("Stop here").click();
  await level(3).getByText("1 to review").waitFor();
  await level(3).click();
  await app.page.getByText("Level 3 · 9 new · 1 learning").waitFor();
});

test("nothing on the new pages runs off a small phone, and a turned card shows its word", async () => {
  await app.page.setViewportSize({ width: 320, height: 568 });
  const fits = () => app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fits());
  await app.page.locator("#to-today").click();
  await app.page.locator(".daily .box").first().waitFor();
  assert.ok(await fits());
  await openCards();
  await level(1).waitFor();
  assert.ok(await fits());
  await level(1).click();
  await button("Turn over").click();
  await button("Good").waitFor();
  assert.ok(await fits());
  // The four answers stay side by side.
  assert.equal(new Set(await app.page.locator(".grades button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top))).size, 1);
  const top = (await app.page.locator(".flashcard .box").first().boundingBox())!.y;
  const header = (await app.page.locator("header").boundingBox())!;
  assert.ok(top >= header.y + header.height);
});

test("the flashcard section stands alone: no search, word list, word of the day or translations", async () => {
  await app.page.getByRole("searchbox").fill("bank");
  await app.page.locator(".result", { hasText: "銀行" }).click();
  await openCards();
  const alone = async () => {
    assert.equal(await app.page.getByRole("searchbox").count(), 0);
    assert.equal(await app.page.locator("#saved").isVisible(), false);
    assert.equal(await app.page.locator(".daily, .result, .suggested").count(), 0);
    assert.equal(await app.page.locator(".flashcard .examples").count(), 0);
  };
  await level(1).waitFor();
  await alone();
  await level(1).click();
  await button("Turn over").waitFor();
  await alone();
  assert.equal(await app.page.locator("#to-cards").getAttribute("aria-current"), "page");
  await app.page.locator("#to-today").click();
  await app.page.locator(".daily").waitFor();
  assert.equal(await app.page.locator(".levels").count(), 0);
  await app.page.getByRole("searchbox").waitFor();
});

test("a turned card has the definition, example sentences and a way into the notebook, and keeps your place", async () => {
  const words = dictionary.decks()[1].map((id) => dictionary.byId(id)!);
  await openCards();
  await level(2).click();
  await button("Turn over").click();
  const card = app.page.locator(".flashcard");
  assert.deepEqual(await card.locator(".meanings li").allTextContents(), words[0].english);
  await card.getByText("Linguistic use").waitFor();
  await card.locator(".examples li").first().waitFor();
  assert.ok((await card.locator(".examples mark").first().innerText()).includes(words[0].traditional));
  assert.match(await card.locator(".examples .quiet").first().innerText(), /[āáǎàēéěèīíǐìōóǒòūúǔù]/);
  assert.match((await card.locator(".examples a").first().getAttribute("href"))!, /tatoeba\.org\/sentences\/show\/\d+/);
  await card.getByRole("button", { name: "Add to my notebook" }).click();
  await card.getByText("Open in my notebook").click();
  await app.page.locator(".word-page .examples li").first().waitFor();
  await app.page.getByText("← Flashcards").click();
  await button("Easy").click();
  await app.page.getByText("Level 2 · 9 new").waitFor();
  assert.deepEqual(app.errors, []);
});

test("without the example file, a card still shows its definition", async () => {
  await app.page.context().route("**/examples.tsv", (route) => route.abort());
  await openCards();
  await level(1).click();
  await button("Turn over").click();
  await app.page.locator(".flashcard").getByText("None for this word yet.").waitFor();
  await app.page.locator(".flashcard .meanings li").first().waitFor();
  assert.deepEqual(app.errors, []);
});

test("the title and links share one line on every screen, signed in or not", async () => {
  for (const width of [320, 360, 375, 393, 430, 768, 1280]) {
    await app.page.setViewportSize({ width, height: 800 });
    for (const label of ["Sign in", "M"]) {
      const spread = await app.page.evaluate((text) => {
        const account = document.querySelector<HTMLElement>("#to-account")!;
        account.hidden = false;
        account.textContent = text;
        account.classList.toggle("initial", text === "M");
        const middles = [...document.querySelectorAll(".name, nav a")].map((el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
        return Math.max(...middles) - Math.min(...middles) + Math.max(0, document.documentElement.scrollWidth - innerWidth) * 100;
      }, label);
      assert.ok(spread < 12, `${width} ${label}: ${spread}`);
    }
  }
});

test("tapping a sentence takes it apart, and any word of it can be added to the notebook", async () => {
  await app.page.goto(`${app.url}#cards=4`);
  await app.page.reload();
  await button("Turn over").click();
  const sentence = app.page.locator(".sentence").first();
  await sentence.click();
  const pieces = app.page.locator(".pieces li");
  await pieces.first().waitFor();
  assert.equal(await sentence.getAttribute("aria-expanded"), "true");
  // The words, in order, make up the sentence.
  const words = await pieces.locator(".word").allInnerTexts();
  const text = await sentence.locator(".han").innerText();
  assert.ok(words.length > 1 && words.every((w) => text.includes(w)), `${words} / ${text}`);
  const add = pieces.getByRole("button", { name: /^Add/ }).first();
  await add.click();
  await pieces.getByText("In notebook").waitFor();
  assert.equal(await app.page.locator("#total").textContent(), "1");
  await sentence.click();
  assert.equal(await pieces.count(), 0);
  // The card is still the same one, turned over.
  await app.page.getByText("10 new").waitFor();
  await button("Good").waitFor();
  assert.deepEqual(app.errors, []);
});

test("a sentence written by AI says so, and a word with several readings is read the right way", async () => {
  const pay = dictionary.readings("還").find((c) => c.pinyin === "huán" && c.level)!;
  await app.page.evaluate((card) => localStorage.setItem("chinese-notebook", JSON.stringify({ version: 1, words: [{ card, topics: [], partsOfSpeech: [], searches: [{ query: "x", at: "2026-01-01T00:00:00.000Z" }] }] })), pay);
  await app.page.goto(`${app.url}#word=${encodeURIComponent(pay.id)}`);
  await app.page.reload();
  await app.page.getByText("Written by AI").first().waitFor();
  for (const line of await app.page.locator(".sentence .quiet").allInnerTexts()) assert.match(line, /huán/);
});
