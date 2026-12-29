// The page of a character, and the list of parts. Run with: npm run test:screen
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { devices } from "playwright";
import { openApp } from "./browser.ts";

const app = openApp(4529);
const dictionary = loadDictionary();
const link = (name: string | RegExp) => app.page.getByRole("link", { name, exact: typeof name === "string" });
const button = (name: string | RegExp) => app.page.getByRole("button", { name });
const charPage = (char: string) => app.page.goto(`${app.url}#char=${encodeURIComponent(char)}`);
const news = () => app.page.locator(".writing [role=status]").innerText();

/** Writes a stroke with the mouse, the way it is recorded. */
async function write(char: string, n: number) {
  const { medians } = JSON.parse(readFileSync(new URL(`../public/strokes/${char.codePointAt(0)!.toString(16)}.json`, import.meta.url), "utf8")) as { medians: [number, number][][] };
  const box = (await app.page.locator(".canvas").boundingBox())!;
  const inner = await app.page.locator(".canvas").evaluate((el) => (el as HTMLElement).clientWidth);
  const pad = inner * 0.05, scale = (inner - 2 * pad) / 1024, edge = (box.width - inner) / 2;
  const at = ([x, y]: [number, number]) => [box.x + edge + pad + x * scale, box.y + edge + pad + (900 - y) * scale] as const;
  const [start, ...rest] = medians[n].map(at);
  await app.page.mouse.move(...start);
  await app.page.mouse.down();
  for (const p of rest) await app.page.mouse.move(p[0], p[1], { steps: 4 });
  await app.page.mouse.up();
}

test("a character on a saved word opens its page, and back returns to the word", async () => {
  const notebook = new Notebook();
  const card = dictionary.readings("媽媽")[0];
  notebook.record("mom", card);
  await app.page.evaluate((n) => localStorage.setItem("chinese-notebook", n), notebook.save());
  await app.page.goto(`${app.url}#word=${encodeURIComponent(card.id)}`);
  await app.page.reload();
  await app.page.getByText("Tap a character to see").waitFor();
  await app.page.locator(".square a.box").first().click();
  await app.page.getByRole("heading", { name: "媽", exact: true }).waitFor();
  await app.page.getByText("Hints at the meaning").waitFor();
  await app.page.getByText("Gives the sound: the same syllable").waitFor();
  await app.page.getByText("In the order taught in Taiwan.").waitFor();
  assert.equal(await app.page.locator(".stroke-order li").count(), 13);
  // Each square has one stroke more than the last.
  assert.deepEqual(await app.page.locator(".stroke-order svg").evaluateAll((all) => all.map((s) => s.querySelectorAll("path").length)), Array.from({ length: 13 }, (_, i) => i + 1));
  assert.deepEqual(await app.page.locator(".in-parts path").evaluateAll((all) => all.map((p) => p.getAttribute("class"))), [...Array(3).fill("tone-a"), ...Array(10).fill("tone-b")]);
  // On to a part, and back step by step.
  await link(/^馬/).click();
  await app.page.getByRole("heading", { name: "It began as a picture" }).waitFor();
  await app.page.getByRole("heading", { name: "馬 for the sound" }).waitFor();
  await link("← Back").click();
  await app.page.getByRole("heading", { name: "媽", exact: true }).waitFor();
  await link("← Back").click();
  await app.page.getByText("Tap a character to see").waitFor();
  await link("← Home").waitFor();
  assert.deepEqual(app.errors, []);
});

test("a character can be traced, with a word about each stroke, and then written from memory", async () => {
  await charPage("人");
  await button("Trace it").click();
  assert.equal(await news(), "Trace stroke 1 of 2 with your finger.");
  // The second stroke first is noticed.
  await write("人", 1);
  await app.page.getByText("Not that one. Try stroke 1 again.").waitFor();
  await write("人", 0);
  await app.page.getByText("Good. Stroke 2 of 2.").waitFor();
  await write("人", 1);
  await app.page.getByText("Done, with 1 slip.").waitFor();
  await button("From memory").click();
  await app.page.getByText("From memory: stroke 1 of 2.").waitFor();
  await write("人", 0);
  await write("人", 1);
  await app.page.getByText("Perfect, from memory!").waitFor();
  await button("▶ Watch").click();
  assert.equal(await news(), "2 strokes");
  assert.deepEqual(app.errors, []);
});

test("strokes seen once are there without a connection, and the rest of the page always is", async () => {
  await charPage("大");
  await app.page.locator(".stroke-order li").first().waitFor();
  await charPage("小");
  await app.page.locator(".stroke-order li").first().waitFor();
  await app.page.context().setOffline(true);
  await charPage("大");
  await app.page.locator(".stroke-order li").nth(2).waitFor();
  await charPage("水");
  await app.page.getByText("needs a connection the first time").waitFor();
  await app.page.getByRole("heading", { name: "Words with it" }).waitFor();
  assert.deepEqual(app.errors, []);
});

test("a word on the page opens its card, and leads back to the character", async () => {
  await charPage("行");
  await app.page.locator(".readings").getByText("háng", { exact: true }).waitFor();
  await app.page.locator(".words a", { hasText: "銀行" }).click();
  await app.page.locator(".flashcard").getByText("Example sentences").waitFor();
  await app.page.keyboard.press("ArrowRight");
  await link("← 行").click();
  await app.page.getByRole("heading", { name: "行", exact: true }).waitFor();
});

test("a turned flashcard's characters lead to their pages, and the round is as it was after", async () => {
  await app.page.goto(`${app.url}#cards=2`);
  await button("Turn over").waitFor();
  assert.equal(await app.page.locator(".flashcard a.box").count(), 0);
  await button("Turn over").click();
  const char = await app.page.locator(".flashcard a.box").first().innerText();
  await app.page.locator(".flashcard a.box").first().click();
  await app.page.getByRole("heading", { name: char, exact: true }).waitFor();
  await link("← Back").click();
  await app.page.locator(".grades").getByRole("button", { name: "Good" }).waitFor();
  await app.page.getByText("Level 2 · 10 new").waitFor();
});

test("the Characters side lists the most useful parts, and all of it fits a small phone", async () => {
  await app.page.setViewportSize({ width: 320, height: 640 });
  const fits = () => app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await app.page.locator("#to-cards").click();
  await link("Characters").click();
  await link(/^手/).waitFor();
  assert.ok(await fits());
  await button(/^Show all \d+$/).first().click();
  await link(/^青/).first().click();
  await app.page.getByRole("heading", { name: "青 for the sound" }).waitFor();
  await app.page.locator(".stroke-order li").first().waitFor();
  assert.ok(await fits());
  await charPage("聽");
  await app.page.locator(".stroke-order li").nth(21).waitFor();
  assert.ok(await fits());
  await charPage("§");
  await app.page.getByText("There is nothing about").waitFor();
  assert.deepEqual(app.errors, []);
});

test("a finger can trace it on a phone, wherever the page was scrolled to, and the page stays put", async (t) => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 15"];
  const context = await app.browser.newContext({ ...phone, serviceWorkers: "block" });
  (t as unknown as { after(fn: () => unknown): void }).after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const char = "我";
  await page.goto(`${app.url}#char=${encodeURIComponent(char)}`);
  await page.getByRole("button", { name: "Trace it" }).waitFor();
  // The square is half under the header.
  await page.evaluate(() => scrollBy(0, document.querySelector(".canvas")!.getBoundingClientRect().top));
  await page.getByRole("button", { name: "Trace it" }).tap();
  const box = (await page.locator(".canvas").boundingBox())!;
  const header = (await page.locator("header").boundingBox())!;
  assert.ok(box.y >= header.y + header.height, `${box.y}`);
  const { medians } = JSON.parse(readFileSync(new URL(`../public/strokes/${char.codePointAt(0)!.toString(16)}.json`, import.meta.url), "utf8")) as { medians: [number, number][][] };
  const inner = box.width - 4, pad = inner * 0.05, scale = (inner - 2 * pad) / 1024;
  const touch = await context.newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  const before = await page.evaluate(() => scrollY);
  for (const median of medians) {
    const points = median.map(([x, y]) => ({ x: box.x + 2 + pad + x * scale, y: box.y + 2 + pad + (900 - y) * scale }));
    await send("touchStart", [points[0]]);
    for (const p of points.slice(1)) await send("touchMove", [p]);
    await send("touchEnd", []);
  }
  await page.getByText("Perfect. Now try it from memory.").waitFor();
  assert.equal(await page.evaluate(() => scrollY), before);
});
