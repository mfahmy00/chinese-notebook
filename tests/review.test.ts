import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { checkAnswer, cluesFor, faceFor, gapLabel, type Grade, GRADES, isDue, leftOver, lineUp, pack, pickForQuiz, questionFor, type Reviewed, schedule, unpack, whenDue } from "../src/review.ts";

const dictionary = loadDictionary();
const card = (word: string) => dictionary.readings(word)[0];
/** Noon on day n, local time. */
const day = (n: number, hour = 12) => new Date(2026, 0, n, hour);

function notebookWith(...words: string[]) {
  const notebook = new Notebook();
  for (const w of words) notebook.record(w, card(w), day(1, 9));
  return notebook;
}

test("a new word is ready for its first quiz straight away", () => {
  const [word] = notebookWith("銀行").words();
  assert.equal(isDue(word, day(1)), true);
});

/** What each button of a word would say. */
const buttons = (word: Reviewed, now: Date) => GRADES.map((g) => gapLabel(schedule("x", word, g, now), now));
/** Answers in a row, each given when the word is due. */
function after(...grades: Grade[]) {
  let review = schedule("x", {}, grades[0], day(1));
  for (const g of grades.slice(1)) review = schedule("x", { review }, g, new Date(review.due));
  return review;
}

test("the scheduler agrees with the official one, answer by answer", () => {
  // 40 words, 12 answers each, from py-fsrs 6.3.5 without its random variation: grade, stability, difficulty, state, days, minutes, next.
  const words = JSON.parse(readFileSync(new URL("./fixtures/fsrs.json", import.meta.url), "utf8")) as [number, number, number, string, number, number, number][][];
  assert.equal(words.flat().length, 480);
  for (const answers of words) {
    let word: Reviewed = {};
    let at = day(1);
    for (const [grade, stability, difficulty, state, days, minutes, next] of answers) {
      const review = schedule("x", word, GRADES[grade - 1], at);
      const what = JSON.stringify([word, grade, review]);
      assert.equal(review.state, state.toLowerCase(), what);
      assert.ok(Math.abs(review.stability - stability) < 0.005 + stability * 0.005, what);
      assert.ok(Math.abs(review.difficulty - difficulty) < 0.05, what);
      // The gap itself is varied a little, and a better answer always gets a longer one, as in Anki.
      if (days) assert.ok(Math.abs(review.interval - days) <= 2 + days * 0.15, what);
      else assert.ok(Math.abs((Date.parse(review.due) - at.getTime()) / 60_000 - minutes) <= 1, what);
      word = { review };
      at = new Date(day(1).getTime() + next * 60_000);
    }
  }
});

test("a new word goes through Anki's steps of 1 and 10 minutes before its first real gap", () => {
  assert.deepEqual(buttons({}, day(1)).slice(0, 3), ["1 min", "6 min", "10 min"]);
  assert.match(buttons({}, day(1))[3], /^(7|8|9|10) days$/);
  const review = after("good");
  assert.deepEqual([review.state, review.interval], ["learning", 0]);
  assert.deepEqual(buttons({ review }, day(1)).slice(0, 3), ["1 min", "10 min", "2 days"]);
  assert.equal(after("good", "good").state, "review");
  assert.equal(isDue({ review: after("good", "good") }, day(2)), false);
  assert.equal(isDue({ review: after("good", "good") }, day(3, 8)), true);
});

test("gaps grow with every answer, and a better answer gives a longer one", () => {
  let review = after("good", "good");
  for (let i = 0; i < 6; i++) {
    const at = new Date(review.due);
    const gaps = GRADES.map((g) => schedule("x", { review }, g, at).interval);
    assert.deepEqual(gaps, [...gaps].sort((a, b) => a - b));
    assert.equal(new Set(gaps).size, 4);
    assert.ok(gaps[2] > review.interval);
    review = schedule("x", { review }, "good", at);
  }
});

test("a forgotten word is learned again within minutes, then comes back much sooner than before", () => {
  const known = after("good", "good", "good", "good");
  const slipped = schedule("x", { review: known }, "again", new Date(known.due));
  assert.deepEqual([slipped.state, slipped.interval, slipped.lapses], ["relearning", 0, 1]);
  assert.ok(slipped.difficulty > known.difficulty);
  // It stays due, even on another day, until it is remembered.
  assert.equal(isDue({ review: slipped }, new Date(slipped.last)), true);
  const back = schedule("x", { review: slipped }, "good", new Date(slipped.due));
  assert.ok(back.interval >= 1 && back.interval < known.interval / 3, `${known.interval} then ${back.interval}`);
});

test("words learned together drift apart, but a word's gap is the same on every device", () => {
  const gap = (id: string) => schedule(id, { review: after("good", "good", "good", "good") }, "good", day(120)).interval;
  const gaps = Array.from({ length: 40 }, (_, i) => gap(`word ${i}`));
  assert.ok(new Set(gaps).size > 5);
  assert.ok(Math.max(...gaps) < Math.min(...gaps) * 1.3);
  assert.equal(gap("word 1"), gap("word 1"));
});

test("looking a word up again brings it back", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  notebook.grade(id, "easy", day(1));
  assert.equal(isDue(notebook.get(id)!, day(3)), false);
  notebook.record("bank", card("銀行"), day(3));
  assert.equal(isDue(notebook.get(id)!, day(3)), true);
  notebook.grade(id, "good", day(3, 13));
  assert.equal(isDue(notebook.get(id)!, day(4)), false);
});

test("practising the same word all day can't push it months away", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  for (let hour = 5; hour < 24; hour++) notebook.grade(id, "good", day(1, hour));
  assert.ok(notebook.get(id)!.review!.interval <= 4);
});

test("a clock set back doesn't break the schedule", () => {
  const review = after("good", "good");
  const { interval, stability } = schedule("x", { review }, "good", new Date(2025, 5, 1));
  assert.ok(interval >= 1 && Number.isFinite(stability));
});

test("progress from before Anki's scheduler carries over, and stays due when it was", () => {
  const old = (review: object) => Notebook.load(JSON.stringify({ version: 1, words: [{ card: card("銀行"), topics: [], partsOfSpeech: [], searches: [{ query: "x", at: day(1).toISOString() }], review }] }));
  const id = card("銀行").id;
  const known = old({ due: day(21, 4).toISOString(), last: day(1).toISOString(), interval: 20, ease: 2.5, streak: 4, forgotten: 1 });
  // Values worked out from Anki's formula for its own older cards.
  assert.deepEqual(known.get(id)!.review, { due: day(21, 4).toISOString(), last: day(1).toISOString(), interval: 20, state: "review", step: 0, stability: 20, difficulty: 6.414, reps: 4, lapses: 1 });
  assert.ok(known.grade(id, "good", day(21)).review!.interval > 40);
  const hard = old({ due: day(21, 4).toISOString(), last: day(1).toISOString(), interval: 20, ease: 1.3, streak: 4, forgotten: 5 });
  assert.equal(hard.get(id)!.review!.difficulty, 10);
  const forgotten = old({ due: day(5).toISOString(), last: day(5).toISOString(), interval: 0, ease: 2.3, streak: 0, forgotten: 1 });
  assert.equal(isDue(forgotten.get(id)!, day(5)), true);
  assert.deepEqual(forgotten.grade(id, "good", day(5)).review!.state, "review");
  // Loading again changes nothing more, so devices don't keep seeing a difference.
  assert.equal(Notebook.load(known.save()).fingerprint(), known.fingerprint());
});

test("a flashcard's progress survives being packed small, old or new", () => {
  for (const grades of [["again"], ["good"], ["good", "good"], ["easy", "good", "again"], ["easy", "again", "good", "hard"]] as Grade[][]) assert.deepEqual(unpack(pack(after(...grades))), after(...grades));
  const seconds = day(1).getTime() / 1000;
  assert.deepEqual(unpack([seconds, 8, 2.5, 3, 0]), { due: day(9, 4).toISOString(), last: day(1).toISOString(), interval: 8, state: "review", step: 0, stability: 8, difficulty: 7.063, reps: 3, lapses: 0 });
  assert.equal(unpack([seconds, 0, 2.3, 0, 1]).state, "relearning");
});

test("a word being learned comes back when its minutes are up, and at once when nothing else is left", () => {
  const words: Record<string, Reviewed> = { a: { review: schedule("a", {}, "again", day(1)) }, b: { review: schedule("b", {}, "good", day(1)) }, c: {}, d: { review: after("good", "good") } };
  const line = (names: string[], minutes: number) => lineUp(names, (n) => words[n], new Date(day(1).getTime() + minutes * 60_000)).join("");
  assert.equal(line(["a", "b", "c", "d"], 0), "cdab");
  assert.equal(line(["a", "b", "c", "d"], 2), "acdb");
  assert.equal(line(["b", "a", "c"], 11), "abc");
  assert.equal(line(["b", "a"], 0), "ab");
  assert.equal(leftOver(Object.values(words)), "1 new · 2 learning · 1 to review");
});

test("a gap is written in minutes, days, months or years", () => {
  const label = (interval: number) => gapLabel({ ...after("good", "good"), interval }, day(1));
  assert.deepEqual([1, 29, 30, 45, 200, 360, 800].map(label), ["1 day", "29 days", "1 month", "1.5 months", "6.6 months", "1 year", "2.2 years"]);
});

test("a quiz after midnight still belongs to the day before", () => {
  const notebook = notebookWith("銀行");
  notebook.grade(card("銀行").id, "good", day(2, 1));
  const { due, interval } = notebook.grade(card("銀行").id, "good", day(2, 2)).review!;
  assert.equal(interval, 2);
  assert.deepEqual(new Date(due), day(3, 4));
  assert.equal(whenDue(due, day(2, 1)), "in 2 days");
  assert.equal(whenDue(due, day(2)), "tomorrow");
});

test("the quiz takes due words, most looked-up first, and fills up early only when asked", () => {
  const notebook = notebookWith("銀行", "吃", "水", "書");
  notebook.record("eat", card("吃"), day(1, 10));
  notebook.grade(card("書").id, "easy", day(1));
  const names = (early: boolean, limit = 10) => pickForQuiz(notebook.words(), day(1, 13), limit, early).map((w) => w.card.traditional);
  assert.equal(names(false)[0], "吃");
  assert.deepEqual(new Set(names(false)), new Set(["吃", "銀行", "水"]));
  assert.equal(names(true).at(-1), "書");
  assert.equal(names(true, 2).length, 2);
});

test("reading comes first, then writing takes turns with it", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  const kinds: string[] = [];
  const answer = (grade: Grade) => {
    kinds.push(questionFor(notebook.get(id)!));
    notebook.grade(id, grade, new Date(notebook.get(id)!.review?.due ?? day(1)));
  };
  for (const grade of ["good", "good", "good", "good", "again", "good"] as Grade[]) answer(grade);
  assert.deepEqual(kinds, ["read", "write", "read", "write", "read", "read"]);
});

test("a clue never gives away the answer", () => {
  assert.deepEqual(cluesFor(card("電話")), ["telephone", "phone call", "phone number"]);
  assert.deepEqual(cluesFor(card("唸")), []);
});

test("every way of typing the answer is understood", () => {
  const phone = card("電話");
  for (const typed of ["電話", "电话", "diàn huà", "dian4 hua4", "dian4hua4", "Diànhuà", "ㄉㄧㄢˋ ㄏㄨㄚˋ", "ㄉㄧㄢˋㄏㄨㄚˋ"]) assert.equal(checkAnswer(phone, typed), "right", typed);
  assert.equal(checkAnswer(phone, "dianhua"), "untoned");
  for (const typed of ["dian1 hua4", "diǎn huà", "ㄉㄧㄢ ㄏㄨㄚˋ"]) assert.equal(checkAnswer(phone, typed), "tones", typed);
  for (const typed of ["", "  ", "diannao", "電腦", "telephone", "ㄉㄧㄢˋ", "123"]) assert.equal(checkAnswer(phone, typed), "wrong", typed);
});

test("ü, neutral tones and Taiwan readings are accepted", () => {
  assert.equal(checkAnswer(card("女兒"), "nv3 er2"), "right");
  assert.equal(checkAnswer(card("女兒"), "nü3 er2"), "right");
  assert.equal(checkAnswer(card("朋友"), "peng2 you5"), "right");
  assert.equal(checkAnswer(card("朋友"), "ㄆㄥˊ ㄧㄡ˙"), "right");
  assert.equal(checkAnswer(card("朋友"), "ㄆㄥˊ ˙ㄧㄡ"), "right");
  assert.equal(checkAnswer(card("垃圾"), "le4 se4"), "right");
});

test("a backup carries quiz progress, and the newest progress wins", () => {
  const mine = notebookWith("銀行", "吃");
  const theirs = Notebook.load(mine.save());
  const { id } = card("銀行");
  mine.grade(id, "good", day(1));
  theirs.grade(id, "good", day(1));
  theirs.grade(id, "good", day(2));
  mine.grade(card("吃").id, "good", day(3));
  const newest = theirs.get(id)!.review;
  mine.merge(Notebook.load(theirs.save()));
  assert.deepEqual(mine.get(id)!.review, newest);
  assert.equal(mine.get(card("吃").id)!.review!.reps, 1);
});

test("a typed sentence is marked without fussing over punctuation", () => {
  const phrase = { ...card("回家"), traditional: "你好，我想回家。", simplified: "你好，我想回家。", pinyin: "nǐ hǎo wǒ xiǎng huí jiā", bopomofo: "ㄋㄧˇ ㄏㄠˇ ㄨㄛˇ ㄒㄧㄤˇ ㄏㄨㄟˊ ㄐㄧㄚ" };
  for (const typed of ["你好我想回家", "你好,我想回家.", "ni3 hao3, wo3 xiang3 hui2 jia1.", "Nǐ hǎo, wǒ xiǎng huí jiā!"]) assert.equal(checkAnswer(phrase, typed), "right", typed);
});

test("aiming to remember more brings words back sooner, in proportion", () => {
  const review = after("good", "good", "good", "good");
  const gap = (retention: number) => schedule("x", { review }, "good", new Date(review.due), retention).interval;
  const [low, usual, high] = [0.85, 0.9, 0.95].map(gap);
  assert.ok(high < usual * 0.55 && low > usual * 1.5, `${low} ${usual} ${high}`);
});

test("a question starts from the side chosen, unless the English would give the answer away", () => {
  const word = (w: string) => ({ card: card(w) });
  assert.deepEqual((["chinese", "english", "sound", "turns"] as const).map((side) => faceFor(word("電話"), side)), ["read", "write", "listen", "read"]);
  assert.equal(faceFor(word("唸"), "english"), "read");
});

test("cards from the first day of Anki's scheduler, without their first day noted, still open", () => {
  const seconds = day(1).getTime() / 1000;
  const known = unpack([seconds, 8, 5, 2, 0, 8.3]);
  assert.deepEqual([known.interval, known.state, known.first], [8, "review", undefined]);
  const learning = unpack([seconds, 0, 5, 1, 0, 2.3, 10, 1, 0]);
  assert.deepEqual([learning.due, learning.step, learning.state, learning.first], [new Date(day(1).getTime() + 600_000).toISOString(), 1, "learning", undefined]);
  assert.equal(pack(known).length, 6);
  assert.equal(pack(learning).length, 9);
});
