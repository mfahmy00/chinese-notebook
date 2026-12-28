import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import { Notebook } from "../src/notebook.ts";
import { checkAnswer, cluesFor, type Grade, isDue, pickForQuiz, questionFor, whenDue } from "../src/review.ts";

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

test("gaps grow each time you remember: 1, 3, 8, 20 days", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  const gaps: number[] = [];
  let today = 1;
  for (let i = 0; i < 4; i++) {
    const { interval } = notebook.grade(id, "knew", day(today)).review!;
    gaps.push(interval);
    assert.equal(isDue(notebook.get(id)!, day(today + interval - 1)), false);
    today += interval;
    assert.equal(isDue(notebook.get(id)!, day(today, 8)), true);
  }
  assert.deepEqual(gaps, [1, 3, 8, 20]);
});

test("a forgotten word stays due, starts over, and grows more slowly afterwards", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  for (const [n, grade] of [[1, "knew"], [2, "knew"], [5, "forgot"], [5, "forgot"]] as [number, Grade][]) notebook.grade(id, grade, day(n));
  const word = notebook.get(id)!;
  assert.equal(isDue(word, day(5, 13)), true);
  assert.equal(word.review!.forgotten, 1);
  assert.equal(word.review!.ease, 2.3);
  assert.equal(notebook.grade(id, "knew", day(5, 13)).review!.interval, 1);
});

test("almost brings a word back sooner than knowing it", () => {
  const after = (grade: Grade) => {
    const notebook = notebookWith("銀行");
    const { id } = card("銀行");
    for (const n of [1, 2, 5]) notebook.grade(id, "knew", day(n));
    return notebook.grade(id, grade, day(13)).review!.interval;
  };
  assert.equal(after("almost"), 10);
  assert.equal(after("knew"), 20);
});

test("looking a word up again brings it back, and it keeps its gap instead of growing", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  for (const n of [1, 2, 5]) notebook.grade(id, "knew", day(n));
  assert.equal(isDue(notebook.get(id)!, day(7)), false);
  notebook.record("bank", card("銀行"), day(7));
  assert.equal(isDue(notebook.get(id)!, day(7)), true);
  const { review } = notebook.grade(id, "knew", day(7, 13));
  assert.equal(review!.interval, 8);
  assert.equal(isDue(notebook.get(id)!, day(8)), false);
});

test("practising the same word all day can't push it months away", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  for (let hour = 8; hour < 20; hour++) notebook.grade(id, "knew", day(1, hour));
  assert.equal(notebook.get(id)!.review!.interval, 1);
});

test("gaps stop at a year", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  let at = day(1);
  for (let i = 0; i < 12; i++) at = new Date(notebook.grade(id, "knew", at).review!.due);
  assert.equal(notebook.get(id)!.review!.interval, 365);
});

test("a quiz after midnight still belongs to the day before", () => {
  const notebook = notebookWith("銀行");
  const { due } = notebook.grade(card("銀行").id, "knew", day(2, 1)).review!;
  assert.deepEqual(new Date(due), day(2, 4));
  assert.equal(whenDue(due, day(2, 1)), "tomorrow");
});

test("the quiz takes due words, most looked-up first, and fills up early only when asked", () => {
  const notebook = notebookWith("銀行", "吃", "水", "書");
  notebook.record("eat", card("吃"), day(1, 10));
  notebook.grade(card("書").id, "knew", day(1));
  const names = (early: boolean, limit = 10) => pickForQuiz(notebook.words(), day(1, 13), limit, early).map((w) => w.card.traditional);
  assert.equal(names(false)[0], "吃");
  assert.deepEqual(new Set(names(false)), new Set(["吃", "銀行", "水"]));
  assert.equal(names(true).at(-1), "書");
  assert.equal(names(true, 2).length, 2);
});

test("reading comes first, then writing takes turns with it", () => {
  const notebook = notebookWith("銀行");
  const { id } = card("銀行");
  const kinds = [1, 2, 5, 13].map((n) => {
    const kind = questionFor(notebook.get(id)!);
    notebook.grade(id, "knew", day(n));
    return kind;
  });
  assert.deepEqual(kinds, ["read", "write", "read", "write"]);
});

test("a clue never gives away the answer", () => {
  assert.deepEqual(cluesFor(card("電話")), ["telephone", "phone call", "phone number"]);
  assert.deepEqual(cluesFor(card("一點兒")), []);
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
  mine.grade(id, "knew", day(1));
  theirs.grade(id, "knew", day(1));
  theirs.grade(id, "knew", day(2));
  mine.grade(card("吃").id, "knew", day(3));
  const newest = theirs.get(id)!.review;
  mine.merge(Notebook.load(theirs.save()));
  assert.deepEqual(mine.get(id)!.review, newest);
  assert.equal(mine.get(card("吃").id)!.review!.streak, 1);
});

test("a typed sentence is marked without fussing over punctuation", () => {
  const phrase = { ...card("回家"), traditional: "你好，我想回家。", simplified: "你好，我想回家。", pinyin: "nǐ hǎo wǒ xiǎng huí jiā", bopomofo: "ㄋㄧˇ ㄏㄠˇ ㄨㄛˇ ㄒㄧㄤˇ ㄏㄨㄟˊ ㄐㄧㄚ" };
  for (const typed of ["你好我想回家", "你好,我想回家.", "ni3 hao3, wo3 xiang3 hui2 jia1.", "Nǐ hǎo, wǒ xiǎng huí jiā!"]) assert.equal(checkAnswer(phrase, typed), "right", typed);
});
