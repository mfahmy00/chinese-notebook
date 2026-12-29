// Uses the built app in a real browser. Run with: npm run test:screen
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook, type Topic } from "../src/notebook.ts";
import { openApp } from "./browser.ts";

const app = openApp(4517);

const search = (text: string) => app.page.getByRole("searchbox").fill(text);
const result = (text: string) => app.page.locator(".result", { hasText: text }).first();
async function saveWord(query: string, word: string) {
  await search(query);
  await result(word).click();
  await app.page.locator(".word-page").waitFor();
}
/** Waits until something is true. */
async function wait(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await app.page.waitForTimeout(100);
  }
  throw new Error("It never happened");
}
const openNotebook = () => app.page.locator("#to-notebook").click();
const category = (name: string) => app.page.getByRole("region", { name: /Topic|Linguistic|level/ }).locator(".chip", { hasText: name });
const listed = () => app.page.locator(".entries .word").allTextContents();
const mine = () => app.page.locator("#saved");

test("search, save, and find the word again after reopening", async () => {
  await saveWord("bank", "銀行");
  const card = app.page.locator(".word-page");
  assert.equal(await card.locator(".box").allTextContents().then((t) => t.join("")), "銀行");
  assert.match(await card.innerText(), /银行/);
  assert.match(await card.innerText(), /yín/);
  assert.deepEqual(await card.locator(".bopomofo").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))), ["ㄧㄣˊ", "ㄏㄤˊ"]);
  await app.page.goto(`${app.url}#today`);
  await mine().getByText("銀行").waitFor();
  assert.deepEqual(app.errors, []);
});

test("choosing a topic moves the word to that group, and it stays there", async () => {
  await saveWord("bank", "銀行");
  await app.page.getByRole("button", { name: "work & money" }).click();
  await openNotebook();
  await category("work & money").click();
  await app.page.getByRole("heading", { name: "work & money 1" }).waitFor();
  await app.page.reload();
  await app.page.getByRole("heading", { name: "work & money 1" }).waitFor();
  assert.equal(await category("not sorted yet").count(), 0);
});

/** Five sorted words and one unsorted one. */
async function fillNotebook() {
  const dictionary = loadDictionary();
  const notebook = new Notebook();
  const add = (word: string, topic: Topic | null, n: number) => {
    const { card } = notebook.record(word, dictionary.readings(word)[0], new Date(2026, 0, n));
    if (topic) notebook.categorize(card.id, { topics: [topic] });
  };
  add("水", "food & drink", 1);
  add("吃", "food & drink", 2);
  add("喝", "food & drink", 3);
  add("機場", "travel & transport", 4);
  add("走", "travel & transport", 5);
  add("書", null, 6);
  await app.page.evaluate((saved) => localStorage.setItem("chinese-notebook", saved), notebook.save());
  await app.page.goto(`${app.url}#notebook`);
  await app.page.reload();
}

test("the notebook shows every word, and choosing categories narrows it", async () => {
  await fillNotebook();
  await category("food & drink").waitFor();
  assert.deepEqual(await listed(), ["書", "走", "機場", "喝", "吃", "水"]);
  await category("food & drink").click();
  await app.page.getByRole("heading", { name: "food & drink 3" }).waitFor();
  assert.deepEqual(await listed(), ["喝", "吃", "水"]);
  await category("verb").click();
  await app.page.getByRole("heading", { name: "food & drink, verb 2" }).waitFor();
  assert.deepEqual(await listed(), ["喝", "吃"]);
  await app.page.goBack();
  await app.page.getByRole("heading", { name: "food & drink 3" }).waitFor();
  await app.page.getByLabel("Sort").selectOption({ label: "Pinyin, A to Z" });
  await app.page.locator(".entries .word").first().filter({ hasText: "吃" }).waitFor();
  assert.deepEqual(await listed(), ["吃", "喝", "水"]);
  assert.deepEqual(app.errors, []);
});

test("sorting an unsorted word and going back returns to the same category", async () => {
  await fillNotebook();
  await category("not sorted yet").first().click();
  await app.page.locator(".entries a", { hasText: "書" }).click();
  await app.page.getByRole("button", { name: "school & study" }).click();
  await app.page.getByText("← Notebook").click();
  await app.page.getByText("No words match").waitFor();
  await app.page.getByText("Show all words").click();
  await category("school & study").waitFor();
  assert.equal((await listed()).length, 6);
});

test("Quiz these asks only the words being shown", async () => {
  await fillNotebook();
  await category("travel & transport").click();
  await app.page.getByRole("heading", { name: "travel & transport 2" }).waitFor();
  await app.page.getByRole("button", { name: "Quiz these" }).click();
  await app.page.getByText("2 to go").waitFor();
});

test("searching from the notebook page shows results", async () => {
  await fillNotebook();
  await search("bank");
  await result("銀行").click();
  await app.page.locator(".word-page").waitFor();
  await app.page.getByText("← Back to results").waitFor();
  await openNotebook();
  await app.page.getByRole("heading", { name: "All words 7" }).waitFor();
});

test("an empty notebook says how to begin", async () => {
  await openNotebook();
  await app.page.getByText("Your notebook is empty.").waitFor();
});

test("each word shows its level, in results, on its page and in the notebook, which can be narrowed by it", async () => {
  await search("bank");
  await result("銀行").getByText("Level 2").waitFor();
  await result("銀行").click();
  await app.page.getByText("2 of 7 (basic)").waitFor();
  await saveWord("love", "愛");
  await app.page.locator("#to-today").click();
  await mine().getByText("Level 1").waitFor();
  await openNotebook();
  await category("Level 2").click();
  await app.page.getByRole("heading", { name: "Level 2 1" }).waitFor();
  assert.deepEqual(await listed(), ["銀行"]);
  await app.page.reload();
  await app.page.getByRole("heading", { name: "Level 2 1" }).waitFor();
});

test("words saved before levels existed get theirs when the app opens", async () => {
  const { level: _, ...bank } = loadDictionary().readings("銀行")[0];
  const notebook = new Notebook();
  notebook.record("bank", bank);
  await app.page.evaluate((saved) => localStorage.setItem("chinese-notebook", saved), notebook.save());
  await app.page.goto(`${app.url}#notebook`);
  await app.page.reload();
  await app.page.locator(".entries").getByText("Level 2").waitFor();
});

test("words saved with wrong uses before are corrected when the app opens", async () => {
  const love = loadDictionary().readings("愛")[0];
  const notebook = new Notebook();
  notebook.record("love", { ...love, partsOfSpeech: ["verb", "adjective"] });
  await app.page.evaluate((saved) => localStorage.setItem("chinese-notebook", saved), notebook.save());
  await app.page.goto(`${app.url}#notebook`);
  await app.page.reload();
  await category("adjective").waitFor({ state: "detached" });
  await category("verb").waitFor();
});

test("a second search is added to the word's history; going back is not", async () => {
  await saveWord("bank", "銀行");
  await app.page.getByText("← Back to results").click();
  await result("銀行").click();
  await app.page.getByText("Looked up once").waitFor();
  await saveWord("yinhang", "銀行");
  await app.page.getByText("Looked up 2 times").waitFor();
  assert.match(await app.page.locator(".searches").innerText(), /yinhang[\s\S]*bank/);
});

test("tapping an old result while typing records the search it came from", async () => {
  await search("bank");
  await result("銀行").waitFor();
  await app.page.evaluate(() => {
    const box = document.querySelector<HTMLInputElement>("#q")!;
    box.value = "garbage";
    box.dispatchEvent(new Event("input"));
    document.querySelector<HTMLElement>(".result")!.click();
  });
  await app.page.locator(".word-page").waitFor();
  assert.match(await app.page.locator(".searches").innerText(), /bank/);
});

test("a new word shows saved words that share a character", async () => {
  await saveWord("computer", "電腦");
  await saveWord("telephone", "電話");
  await app.page.locator(".word-page section", { hasText: "Shares a character" }).getByText("電腦").click();
  await app.page.locator(".box", { hasText: "腦" }).waitFor();
});

test("a phrase with no entry offers its parts", async () => {
  await search("I want to go home");
  await app.page.getByRole("button", { name: "want to", exact: true }).click();
  await result("要").waitFor();
});

test("removing a word can be undone", async () => {
  await saveWord("bank", "銀行");
  await app.page.getByRole("button", { name: "Remove from notebook" }).click();
  assert.equal(await mine().getByText("銀行").count(), 0);
  await app.page.getByRole("button", { name: "Undo" }).click();
  await mine().getByText("銀行").waitFor();
});

test("a backup moves every word to another device", async () => {
  await saveWord("bank", "銀行");
  const [file] = await Promise.all([app.page.waitForEvent("download"), app.page.getByRole("button", { name: "Save a backup" }).click()]);
  const backup = readFileSync(await file.path());
  const other = await app.browser.newContext({ serviceWorkers: "block" });
  const page2 = await other.newPage();
  await page2.goto(app.url);
  const upload = (buffer: Buffer) => page2.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer });
  await upload(Buffer.from("not a notebook"));
  await page2.getByText("nothing was changed").waitFor();
  await upload(backup);
  await page2.locator("#to-today").click();
  await page2.locator("#saved").getByText("銀行").waitFor();
  await other.close();
});

/** Stands in for the device's voices. Ones named "broken" are listed but never start, as happens on real computers. */
async function fakeVoices(...voices: { lang: string; name?: string }[]) {
  await app.page.addInitScript((voices) => {
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    speechSynthesis.getVoices = () => voices as SpeechSynthesisVoice[];
    speechSynthesis.speak = (u) => {
      const { name } = u.voice ?? {};
      spoken.push(`${u.text} ${u.lang}${name ? ` ${name}` : ""}`);
      if (name !== "broken") u.dispatchEvent(new Event("start"));
    };
    let voice: SpeechSynthesisVoice | null = null;
    Object.defineProperty(SpeechSynthesisUtterance.prototype, "voice", { get: () => voice, set(v) { voice = v; } });
  }, voices);
  await app.page.reload();
}
const spoken = () => app.page.evaluate(() => (window as unknown as { spoken: string[] }).spoken);
const play = (name: string) => app.page.getByRole("button", { name, exact: false }).first().click();

test("each play button asks for the right voice, never a Cantonese one", async () => {
  await fakeVoices({ lang: "zh-HK" }, { lang: "zh_CN" });
  await saveWord("bank", "銀行");
  await play("▶ Mainland");
  assert.equal(await app.page.locator("#notice").textContent(), "");
  await play("▶ Taiwan");
  await app.page.getByText("no Taiwan Mandarin voice, so you're hearing its mainland one").waitFor();
  assert.deepEqual(await spoken(), ["银行 zh-CN", "银行 zh-CN"]);
});

test("a device with only a Cantonese voice stays quiet and says so", async () => {
  await fakeVoices({ lang: "zh-HK" }, { lang: "en-US" });
  await saveWord("bank", "銀行");
  await play("▶ Taiwan");
  await app.page.getByText("has no Chinese voice").waitFor();
  assert.deepEqual(await spoken(), []);
});

test("a voice that never starts gives way to the next, and if none starts the app says so", async () => {
  await fakeVoices({ lang: "zh-TW", name: "broken" }, { lang: "zh-TW", name: "good" });
  await saveWord("bank", "銀行");
  await play("▶ Taiwan");
  await wait(async () => (await spoken()).length === 2);
  assert.deepEqual(await spoken(), ["銀行 zh-TW broken", "銀行 zh-TW good"]);
  await fakeVoices({ lang: "zh-TW", name: "broken" });
  await app.page.locator("#to-today").click();
  await app.page.locator("#saved").getByText("銀行").click();
  await play("▶ Taiwan");
  await app.page.getByText("Chinese voice didn't start").waitFor();
});

test("the site's own voice plays on a device with none, is kept for offline, and gives way to the device's when it fails", async () => {
  // Half a second of a real sound file.
  const wav = Buffer.concat([Buffer.from("RIFF\xc4\x0f\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\xa0\x0f\0\0", "latin1"), Buffer.alloc(4000, 0x80)]);
  const asked: unknown[] = [];
  let works = true;
  await app.page.route("**/api/speak", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { voice: true } });
    asked.push(route.request().postDataJSON());
    return works ? route.fulfill({ body: wav, contentType: "audio/wav" }) : route.fulfill({ status: 429, json: { problem: "limit" } });
  });
  await app.page.addInitScript(() => {
    const played: string[] = [];
    Object.assign(window, { played });
    const Real = window.Audio;
    window.Audio = function () {
      const audio = new Real();
      audio.addEventListener("ended", () => played.push(`${audio.src.slice(0, 5)} ${audio.duration}`));
      return audio;
    } as unknown as typeof Audio;
  });
  const checked = app.page.waitForResponse("**/api/speak");
  await fakeVoices({ lang: "en-US" });
  await checked;
  const heard = async () => (await app.page.evaluate(() => (window as unknown as { played: string[] }).played)).filter((p) => p === "blob: 0.5").length;
  await saveWord("bank", "銀行");
  await play("▶ Taiwan");
  await wait(async () => (await heard()) === 1);
  await play("▶ Taiwan");
  await wait(async () => (await heard()) === 2);
  assert.deepEqual(asked, [{ text: "銀行", accent: "taiwan" }]);
  assert.equal(await app.page.locator("#notice").textContent(), "");
  works = false;
  await play("▶ Mainland");
  await app.page.getByText("has no Chinese voice").waitFor();
  assert.deepEqual(app.errors, []);
});

test("unreadable saved words are set aside, not overwritten", async () => {
  await app.page.evaluate(() => localStorage.setItem("chinese-notebook", "{broken"));
  await app.page.reload();
  await app.page.getByText("couldn't be read").waitFor();
  await saveWord("bank", "銀行");
  const kept = await app.page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes("unreadable")).map(([, v]) => v));
  assert.deepEqual(kept, ["{broken"]);
});

test("if the dictionary can't load, the app says so and can try again", async () => {
  const context = await app.browser.newContext({ serviceWorkers: "block" });
  let offline = true;
  await context.route("**/dictionary.txt", (route) => (offline ? route.abort() : route.continue()));
  const p = await context.newPage();
  await p.goto(app.url);
  await p.getByText("didn't load").waitFor();
  offline = false;
  await p.getByRole("button", { name: "Try again" }).click();
  await p.getByRole("searchbox").fill("bank");
  await p.locator(".result", { hasText: "銀行" }).waitFor();
  await context.close();
});

test("nothing runs off the side of a small phone", async () => {
  await app.page.setViewportSize({ width: 320, height: 640 });
  for (const [query, word] of [["bank", "銀行"], ["一石二鳥", "一石二鳥"], ["computer", "電腦"]]) {
    await search(query);
    await result(word).waitFor();
    const wide = () => app.page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok((await wide()) <= 320, `results for ${query}`);
    await result(word).click();
    await app.page.locator(".word-page").waitFor();
    assert.ok((await wide()) <= 320, `page for ${word}`);
  }
  await openNotebook();
  await app.page.locator(".entries").waitFor();
  assert.ok((await app.page.evaluate(() => document.documentElement.scrollWidth)) <= 320, "notebook");
});
