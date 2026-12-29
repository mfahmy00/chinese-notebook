// Takes quizzes in a real browser. Run with: npm run test:screen
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { type Grade, schedule } from "../src/review.ts";
import { openApp } from "./browser.ts";

const app = openApp(4518);
const dictionary = loadDictionary();
const day = (n: number, hour = 12) => new Date(2026, 0, n, hour);
const card = (word: string) => dictionary.readings(word)[0];

/** Opens the app at noon on the given day with this notebook in it. */
async function begin(notebook: Notebook, today: Date) {
  await app.page.clock.setFixedTime(today);
  await app.page.evaluate((saved) => localStorage.setItem("chinese-notebook", saved), notebook.save());
  await app.page.goto(`${app.url}#today`);
  await app.page.reload();
}
function words(...list: string[]) {
  const notebook = new Notebook();
  list.forEach((w, i) => notebook.record(w, card(w), day(1, 8 + i)));
  return notebook;
}
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const answer = () => app.page.getByRole("textbox", { name: "Your answer in Chinese" });
const shown = () => app.page.locator("#main").innerText();
const saved = async (word: string) =>
  Notebook.load(await app.page.evaluate(() => localStorage.getItem("chinese-notebook")!)).get(card(word).id)!;

test("a reading question hides the sound and meaning until asked", async () => {
  await begin(words("銀行"), day(1));
  await app.page.getByRole("heading", { name: "1 word to review" }).waitFor();
  await button("Start review").click();
  await button("Show answer").waitFor();
  assert.doesNotMatch(await app.page.locator("#main").innerHTML(), /háng|ㄏㄤ|bank/);
  await button("Show answer").click();
  assert.match(await shown(), /háng/);
  assert.match(await shown(), /bank/);
  await button("Easy").click();
  await app.page.getByText("You remembered every one.").waitFor();
  await app.page.getByText("Back to Today").click();
  await app.page.getByText(/More to review in \d+ days/).waitFor();
  assert.deepEqual(app.errors, []);
});

test("a forgotten word comes back in the same quiz and is listed at the end", async () => {
  await begin(words("銀行", "吃"), day(1));
  await button("Start review").click();
  const first = await app.page.locator(".box").allInnerTexts().then((t) => t.join(""));
  await button("Show answer").click();
  await button("Again").click();
  await button("Show answer").click();
  await button("Easy").click();
  assert.equal(await app.page.locator(".box").allInnerTexts().then((t) => t.join("")), first);
  await button("Show answer").click();
  await button("Easy").click();
  await app.page.getByText("1 of 2 remembered first time").waitFor();
  assert.ok((await shown()).includes(first));
});

const readyToWrite = () => {
  const notebook = words("電話");
  for (const hour of [9, 10]) notebook.grade(card("電話").id, "good", day(1, hour));
  notebook.grade(card("電話").id, "good", day(3));
  return notebook;
};

test("nothing on a wide screen gives the answer away", async () => {
  await app.page.setViewportSize({ width: 1280, height: 800 });
  await begin(readyToWrite(), day(20));
  await app.page.getByRole("searchbox").fill("dian4hua4");
  await app.page.locator(".result", { hasText: "電話" }).first().waitFor();
  await button("Start review").waitFor({ state: "detached" });
  await app.page.locator("#to-notebook").click();
  await button("Quiz these").click();
  await answer().waitFor();
  const visible = await app.page.evaluate(() =>
    document.body.innerText + [...document.querySelectorAll("input")].map((i) => i.value + i.placeholder).join(" "));
  assert.doesNotMatch(visible, /電|话|huà|hua4|ㄏㄨㄚ/);
  assert.match(visible, /telephone/);
});

test("the next day you type the word, and the page doesn't give it away", async () => {
  await begin(readyToWrite(), day(20));
  await button("Start review").click();
  await answer().waitFor();
  assert.match(await shown(), /telephone/);
  assert.doesNotMatch(await app.page.locator("#main .word-page").innerHTML(), /電|话|huà/);
  await answer().fill("dian4 hua4");
  await answer().press("Enter");
  await app.page.getByText("Right!").waitFor();
  assert.match(await app.page.locator(".grades .main").innerText(), /^Good/);
  await app.page.keyboard.press("Enter");
  await app.page.getByText("You remembered every one.").waitFor();
  assert.ok((await saved("電話")).review!.interval > 20);
});

test("a wrong tone is noticed and brings the word back sooner", async () => {
  await begin(readyToWrite(), day(20));
  await button("Start review").click();
  await answer().fill("dian4 hua2");
  await button("Check").click();
  await app.page.getByText("Right sound, wrong tone").waitFor();
  assert.match(await app.page.locator(".grades .main").innerText(), /^Hard/);
  const [hard, good] = (["hard", "good"] as Grade[]).map((g) => schedule(card("電話").id, readyToWrite().get(card("電話").id)!, g, day(20)).interval);
  await button("Hard").click();
  await app.page.getByText("You remembered every one.").waitFor();
  assert.equal((await saved("電話")).review!.interval, hard);
  assert.ok(hard < good);
});

test("a wrong answer can be overruled when you know better", async () => {
  await begin(readyToWrite(), day(20));
  await button("Start review").click();
  await answer().fill("shouji");
  await button("Check").click();
  await app.page.getByText("Not this time").waitFor();
  assert.match(await app.page.locator(".grades .main").innerText(), /^Again/);
  await button("Good").click();
  await app.page.getByText("You remembered every one.").waitFor();
  assert.equal((await saved("電話")).review!.lapses, 0);
});

test("a quiz can be done with the keyboard alone", async () => {
  await begin(words("銀行"), day(1));
  await button("Start review").click();
  await button("Show answer").waitFor();
  await app.page.keyboard.press("Enter");
  await button("Good").waitFor();
  await app.page.keyboard.press("4");
  await app.page.getByText("You remembered every one.").waitFor();
});

test("looking a word up again puts it back in the quiz", async () => {
  await begin(readyToWrite(), day(3, 13));
  await app.page.getByText("You're done for today.").waitFor();
  await app.page.clock.setFixedTime(day(3, 14));
  await app.page.getByRole("searchbox").fill("telephone");
  await app.page.locator(".result", { hasText: "電話" }).first().click();
  await app.page.locator("#to-today").click();
  await app.page.getByRole("heading", { name: "1 word to review" }).waitFor();
});

test("one topic can be quizzed on its own, even before it's due", async () => {
  const notebook = words("銀行", "吃");
  notebook.categorize(card("吃").id, { topics: ["food & drink"] });
  for (const hour of [9, 10]) notebook.grade(card("吃").id, "good", day(1, hour));
  notebook.grade(card("吃").id, "good", day(1, 11));
  await begin(notebook, day(1));
  await app.page.goto(`${app.url}#notebook?topic=food+%26+drink`);
  await button("Quiz these").click();
  await app.page.getByText("1 to review").waitFor();
  assert.match(await shown(), /to eat/);
});

test("a typed answer survives the dictionary finishing loading", async () => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await app.page.route("**/dictionary.txt", async (route) => { await held; await route.continue(); });
  await begin(readyToWrite(), day(20));
  await button("Start review").click();
  await answer().fill("dian4");
  release();
  await app.page.waitForResponse((r) => r.url().endsWith("dictionary.txt"));
  await app.page.waitForTimeout(2500);
  assert.equal(await answer().inputValue(), "dian4");
});

test("stopping halfway keeps what was answered", async () => {
  await begin(words("銀行", "吃", "水"), day(1));
  await button("Start review").click();
  await button("Show answer").click();
  await button("Easy").click();
  await app.page.getByText("Stop here").click();
  await app.page.getByRole("heading", { name: "2 words to review" }).waitFor();
});

test("quiz pages fit a small phone", async () => {
  await app.page.setViewportSize({ width: 320, height: 640 });
  const notebook = words("一石二鳥");
  await begin(notebook, day(1));
  const wide = () => app.page.evaluate(() => document.documentElement.scrollWidth);
  await button("Start review").click();
  assert.ok((await wide()) <= 320);
  await button("Show answer").click();
  assert.ok((await wide()) <= 320);
  for (const hour of [9, 10, 11]) notebook.grade(card("一石二鳥").id, "good", day(1, hour));
  await begin(notebook, day(20));
  await button("Start review").click();
  await answer().waitFor();
  assert.ok((await wide()) <= 320);
});

test("a new word is asked twice before it is done: first read, then written", async () => {
  await begin(words("銀行"), day(1));
  await button("Start review").click();
  await button("Show answer").click();
  assert.deepEqual((await app.page.locator(".grades small").allInnerTexts()).slice(0, 3), ["1 min", "6 min", "10 min"]);
  await button("Good").click();
  await app.page.getByText("1 learning").waitFor();
  await answer().fill("yin2 hang2");
  await answer().press("Enter");
  await button("Good").click();
  await app.page.getByText("You remembered every one.").waitFor();
  assert.equal((await saved("銀行")).review!.interval, 2);
});

test("a notebook from before Anki's scheduler opens with its progress", async () => {
  const review = { due: day(9, 4).toISOString(), last: day(1).toISOString(), interval: 8, ease: 2.5, streak: 3, forgotten: 0 };
  await app.page.clock.setFixedTime(day(10));
  await app.page.evaluate((saved) => localStorage.setItem("chinese-notebook", saved), JSON.stringify({ version: 1, words: [{ card: card("電話"), topics: [], partsOfSpeech: [], searches: [{ query: "x", at: day(1).toISOString() }], review }], studied: { [card("銀行").id]: [day(1).getTime() / 1000, 8, 2.5, 3, 0] } }));
  await app.page.goto(`${app.url}#today`);
  await app.page.reload();
  await button("Start review").click();
  await answer().fill("dian4 hua4");
  await answer().press("Enter");
  await button("Good").click();
  await app.page.getByText("You remembered every one.").waitFor();
  assert.ok((await saved("電話")).review!.interval > 15);
  await app.page.locator("#to-cards").click();
  await app.page.getByRole("link", { name: "Levels", exact: true }).click();
  await app.page.locator(".levels a").nth(1).getByText("1 to review").waitFor();
  assert.deepEqual(app.errors, []);
});

const withOptions = (study: object) => app.page.evaluate((study) => localStorage.setItem("chinese-notebook-prefs", JSON.stringify({ wishes: [], daily: 1, study, at: "2026-01-01T00:00:00.000Z" })), study);

test("a quiz follows the options: English first, round size and daily limit", async () => {
  await withOptions({ quizzes: "english", round: 5, fresh: 10 });
  await begin(words("銀行", "吃", "水", "書", "電話", "手機", "朋友", "學校", "老師", "學生", "貓", "狗"), day(1, 22));
  await app.page.getByRole("heading", { name: "10 words to review" }).waitFor();
  await button("Review 5").click();
  await app.page.getByText("5 new").waitFor();
  await answer().waitFor();
  for (let i = 0; i < 5; i++) {
    await button("I don't know").click();
    await button("Easy").click();
  }
  await button("Keep going (5 left)").click();
  for (let i = 0; i < 5; i++) {
    await button("I don't know").click();
    await button("Easy").click();
  }
  await app.page.getByText("That's your 10 new words for today").waitFor();
  await app.page.getByText("Back to Today").click();
  await app.page.getByText("You're done for today.").waitFor();
  await button("2 more new words").click();
  await app.page.getByText("2 new").waitFor();
  assert.deepEqual(app.errors, []);
});

test("an answer in a quiz can be taken back, with what was typed", async () => {
  await begin(readyToWrite(), day(20));
  await button("Start review").click();
  await answer().fill("shouji");
  await answer().press("Enter");
  await button("Again").click();
  await app.page.getByText("1 learning").waitFor();
  await button("Undo").click();
  await app.page.getByText("You typed “shouji”").waitFor();
  await button("Good").click();
  await app.page.getByText("You remembered every one.").waitFor();
  const { review } = await saved("電話");
  assert.deepEqual([review!.lapses, review!.reps], [0, 4]);
  await button("Undo").click();
  await app.page.getByText("1 to review").waitFor();
  assert.equal((await saved("電話")).review!.reps, 3);
});

test("a quiz can ask by sound", async () => {
  await withOptions({ quizzes: "sound" });
  await begin(words("銀行"), day(1));
  await button("Start review").click();
  await button("Play the word again").waitFor();
  assert.doesNotMatch(await app.page.locator("#main").innerHTML(), /銀|háng|bank/);
  await button("Show answer").click();
  assert.match(await shown(), /háng/);
});
