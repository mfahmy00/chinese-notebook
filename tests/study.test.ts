import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { cluesFor, deckProgress, pickCards } from "../src/review.ts";

const dictionary = loadDictionary();
const decks = dictionary.decks();
const card = (word: string) => dictionary.readings(word)[0];
const day = (n: number, hour = 12) => new Date(2026, 0, n, hour);
const [a, b, c, d] = decks[0];

test("each level is a deck, most common words first, without a word coming twice", () => {
  assert.equal(decks.length, 7);
  assert.ok(decks.flat().length > 14_000);
  assert.equal(new Set(decks.flat()).size, decks.flat().length);
  const has = (level: number, word: string) => decks[level - 1].includes(card(word).id);
  assert.deepEqual([has(1, "愛"), has(2, "銀行"), has(3, "環境"), has(2, "愛")], [true, true, true, false]);
  assert.deepEqual([has(1, "臺灣"), has(1, "台灣")], [true, false]);
  // 好 hào is rare, though the character is common.
  assert.ok(!decks[3].slice(0, 50).some((id) => id.startsWith("好|")));
});

test("nearly every flashcard has a meaning on its back, even for Taiwan's own spellings", () => {
  const blank = decks.flat().filter((id) => !cluesFor(dictionary.byId(id)!).length);
  assert.ok(blank.length < 100, `${blank.length} without`);
  assert.equal(card("傢俱").english[0], "furniture");
  assert.equal(card("台灣").english[0], "Taiwan");
});

test("a level belongs to the everyday word, not to a name written the same", () => {
  assert.deepEqual(dictionary.readings("加").map((r) => [r.pinyin, r.level]), [["jiā", 2], ["Jiā", undefined]]);
});

test("the word of the day is the same all day, and none repeats until the level has been through", () => {
  assert.equal(dictionary.wordOfTheDay(20_816, 3)!.id, dictionary.wordOfTheDay(20_816, 3)!.id);
  const words = Array.from({ length: 300 }, (_, i) => dictionary.wordOfTheDay(20_816 + i, 3)!);
  assert.equal(new Set(words.map((w) => w.id)).size, 300);
  assert.ok(words.every((w) => w.level === 3));
  assert.equal(dictionary.wordOfTheDay(20_816, 6)!.level, 6);
});

test("cards due for review come before new ones, and a forgotten card returns sooner than a known one", () => {
  const notebook = new Notebook();
  const next = (at: Date) => pickCards([a, b, c, d], (id) => notebook.progress(id), at, 10);
  assert.deepEqual(next(day(1)), [a, b, c, d]);
  // Known at first sight: about a week. Forgotten, or just met: still being learned.
  notebook.study(a, "easy", day(1));
  notebook.study(b, "good", day(1));
  notebook.study(b, "good", day(1));
  notebook.study(c, "again", day(1));
  assert.deepEqual(next(day(1, 13)), [c, d]);
  notebook.study(c, "good", day(1, 13));
  assert.deepEqual(next(day(1, 14)), [c, d]);
  notebook.study(c, "good", day(1, 14));
  assert.deepEqual(next(day(1, 15)), [d]);
  const waited = (id: string) => notebook.progress(id).review!.due;
  const line = next(day(15));
  assert.equal(line.at(-1), d);
  assert.deepEqual(line.slice(0, 3).map(waited), [a, b, c].map(waited).sort());
  const { seen, learned, due } = deckProgress([a, b, c, d], (id) => notebook.progress(id), day(2, 5));
  assert.deepEqual([seen, learned, due <= 1], [3, 3, true]);
});

test("flashcards don't fill the notebook, but a word in both is known in both", () => {
  const notebook = new Notebook();
  const { id } = card("銀行");
  notebook.study(id, "easy", day(1));
  assert.equal(notebook.words().length, 0);
  // Looking up a word you had learned is a sign you forgot it, so it is due again.
  notebook.record("bank", card("銀行"), day(2));
  assert.equal(notebook.get(id)!.review!.state, "review");
  assert.deepEqual(pickCards([id], (x) => notebook.progress(x), day(2, 13), 5), [id]);
  notebook.study(id, "good", day(3));
  assert.equal(notebook.get(id)!.review!.last, day(3).toISOString());
  notebook.grade(id, "again", day(4));
  assert.equal(notebook.progress(id).review!.state, "relearning");
});

test("flashcard progress is saved, and two devices agree on it", () => {
  const phone = new Notebook();
  phone.study(a, "easy", day(1));
  phone.study(b, "again", day(1));
  const laptop = Notebook.load(phone.save());
  assert.equal(laptop.save(), phone.save());
  assert.deepEqual(laptop.progress(a), phone.progress(a));
  laptop.study(b, "good", day(2));
  phone.study(c, "hard", day(2));
  const other = Notebook.load(laptop.save());
  laptop.merge(phone);
  phone.merge(other);
  assert.equal(laptop.fingerprint(), phone.fingerprint());
  assert.equal(phone.progress(b).review!.reps, 2);
  assert.ok(phone.progress(c).review);
});
