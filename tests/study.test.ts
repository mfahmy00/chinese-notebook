import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { findRows, rowOf } from "../src/rows.ts";
import { cluesFor, deckProgress, pickCards, stageOf } from "../src/review.ts";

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

test("a daily limit holds back new words and reviews, but never a word being learned", () => {
  const notebook = new Notebook();
  const next = (at: Date, fresh: number, reviews: number) => pickCards([a, b, c, d], (id) => notebook.progress(id), at, 10, { fresh, reviews });
  assert.deepEqual(next(day(1), 2, 0), [a, b]);
  notebook.study(a, "easy", day(1));
  notebook.study(b, "easy", day(1));
  notebook.study(c, "again", day(1));
  assert.deepEqual(next(day(20), 0, 0), [c]);
  assert.equal(next(day(20), 0, 1).length, 2);
  assert.deepEqual(new Set(next(day(20), 1, 5)), new Set([a, b, c, d]));
});

test("what was done today is counted from the words, in flashcards and quizzes apart, until 4 a.m.", () => {
  const notebook = new Notebook();
  const { id } = card("銀行");
  notebook.study(a, "good", day(1));
  notebook.study(a, "good", day(1, 13));
  notebook.study(b, "easy", day(1));
  notebook.record("bank", card("銀行"), day(1));
  notebook.grade(id, "easy", day(1));
  assert.deepEqual(notebook.doneToday("cards", day(1, 23)), { fresh: 2, reviews: 0 });
  assert.deepEqual(notebook.doneToday("quizzes", day(2, 3)), { fresh: 1, reviews: 0 });
  assert.deepEqual(notebook.doneToday("cards", day(2, 5)), { fresh: 0, reviews: 0 });
  notebook.study(b, "good", day(12));
  assert.deepEqual(notebook.doneToday("cards", day(12, 13)), { fresh: 0, reviews: 1 });
  // It survives saving, and a word studied with a flashcard isn't counted again in the notebook.
  notebook.study(id, "good", day(12));
  const again = Notebook.load(notebook.save());
  assert.deepEqual([again.doneToday("cards", day(12, 13)), again.doneToday("quizzes", day(12, 13))], [{ fresh: 0, reviews: 2 }, { fresh: 0, reviews: 0 }]);
});

test("an answer can be taken back, one after another, also after it reached another device", () => {
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000);
  const phone = new Notebook();
  const { id } = card("銀行");
  phone.record("bank", card("銀行"), at(0));
  const fresh = phone.save();
  const first = phone.before(id);
  phone.study(id, "again", at(1));
  const second = phone.before(id);
  const once = phone.progress(id);
  phone.study(id, "easy", at(2));
  const laptop = Notebook.load(phone.save());
  phone.undo(id, second);
  assert.deepEqual(phone.progress(id).review, once.review);
  // The other device had the answer, and lets go of it. Both agree whichever way round they meet.
  const server = Notebook.load(laptop.save());
  server.merge(Notebook.load(phone.save()));
  phone.merge(laptop);
  assert.equal(phone.fingerprint(), server.fingerprint());
  assert.equal(phone.progress(id).review!.reps, 1);
  phone.undo(id, first);
  phone.merge(server);
  assert.equal(phone.progress(id).review, undefined);
  assert.deepEqual(JSON.parse(phone.save()).words, JSON.parse(fresh).words);
  // Answering again counts as usual.
  phone.study(id, "good", at(3));
  phone.merge(server);
  server.merge(phone);
  assert.equal(server.progress(id).review!.reps, 1);
  assert.equal(server.fingerprint(), phone.fingerprint());
});

test("an answer from a quiz can be taken back too", () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const notebook = new Notebook();
  const { id } = card("銀行");
  notebook.record("bank", card("銀行"), at(0));
  notebook.grade(id, "easy", at(1));
  const other = Notebook.load(notebook.save());
  const before = notebook.before(id);
  notebook.grade(id, "again", at(2));
  notebook.undo(id, before);
  notebook.merge(other);
  assert.equal(notebook.progress(id).review!.state, "review");
});

test("a word picked to come next goes first, on every device, until it is begun or let go", () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const phone = new Notebook();
  const next = (notebook: Notebook, limit = 10, fresh = Infinity) => pickCards([a, b, c, d], (id) => notebook.progress(id), at(60), limit, { fresh, reviews: Infinity });
  phone.study(a, "again", at(0));
  phone.choose(d, true, at(1));
  phone.choose(c, true, at(2));
  assert.deepEqual(next(phone), [d, c, a, b]);
  // It counts as one of the day's new words.
  assert.deepEqual(next(phone, 10, 1), [d, a]);
  const laptop = Notebook.load(phone.save());
  assert.deepEqual(next(laptop), [d, c, a, b]);
  phone.choose(d, false, at(2));
  laptop.merge(Notebook.load(phone.save()));
  assert.deepEqual(next(laptop), [c, a, b, d]);
  assert.equal(laptop.fingerprint(), phone.fingerprint());
  // Two taps within the same second still end with the last one.
  phone.choose(d, true, at(2));
  laptop.merge(phone);
  assert.equal(laptop.progress(d).chosen !== undefined, true);
  // Once begun, it is no longer kept, and is there again if that answer is taken back.
  const before = phone.before(c);
  phone.study(c, "easy", at(3));
  assert.equal(Object.keys(JSON.parse(phone.save()).chosen).length, 1);
  phone.undo(c, before);
  assert.ok(phone.progress(c).chosen);
  assert.deepEqual([stageOf(phone.progress(a)), stageOf(phone.progress(b)), stageOf(phone.progress(c))], ["learning", "new", "next"]);
});

test("a long list can be searched by script, sound or English", () => {
  const rows = decks[1].map((id) => rowOf(dictionary.byId(id)!));
  const find = (query: string) => findRows(rows, query).map((r) => r.traditional);
  for (const query of ["銀行", "银行", "yinhang", "yin2 hang2", "yínháng", "ㄧㄣˊ", "bank"]) assert.ok(find(query).includes("銀行"), query);
  assert.ok(!find("yin1").includes("銀行"));
  assert.ok(!find("ank").includes("銀行"));
  assert.deepEqual(find("(*"), []);
  assert.equal(find("  ").length, rows.length);
});
