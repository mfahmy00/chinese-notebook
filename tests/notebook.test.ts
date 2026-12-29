import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";
import type { PartOfSpeech } from "../src/dictionary.ts";
import { Notebook, type Topic } from "../src/notebook.ts";
import { accentOf, pickVoices, speechFor } from "../src/pronounce.ts";

const dictionary = loadDictionary();
const card = (word: string) => dictionary.readings(word)[0];
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + (n - 1) * 86_400_000);

test("searching the same word again adds to its history, not a second copy", () => {
  const notebook = new Notebook();
  notebook.record("bank", card("銀行"), day(1));
  notebook.record("yinhang", card("银行"), day(3));
  assert.equal(notebook.words().length, 1);
  assert.deepEqual(notebook.words()[0].searches.map((s) => s.query), ["bank", "yinhang"]);
});

test("history keeps every search, newest first", () => {
  const notebook = new Notebook();
  notebook.record("bank", card("銀行"), day(1));
  notebook.record("eat", card("吃"), day(2));
  notebook.record("bank", card("銀行"), day(3));
  assert.deepEqual(notebook.history().map((h) => h.query), ["bank", "eat", "bank"]);
  assert.deepEqual(notebook.words().map((w) => w.card.traditional), ["銀行", "吃"]);
});

test("words group by topic and by part of speech", () => {
  const notebook = new Notebook();
  const bank = notebook.record("bank", card("銀行"));
  const eat = notebook.record("eat", card("吃"));
  notebook.categorize(bank.card.id, { topics: ["work & money", "places"] });
  const { words, topics, uses } = notebook.browse({});
  assert.equal(words.length, 2);
  assert.deepEqual([...topics], [["places", 1], ["work & money", 1], ["unsorted", 1]]);
  assert.deepEqual([...uses], [["noun", 1], ["verb", 1]]);
  assert.deepEqual(notebook.browse({ topic: "places" }).words, [bank]);
  assert.deepEqual(notebook.browse({ topic: "unsorted" }).words, [eat]);
});

test("topic and linguistic use combine, and the counts say what each choice would show", () => {
  const notebook = new Notebook();
  for (const word of ["水", "吃", "喝"]) notebook.categorize(notebook.record(word, card(word)).card.id, { topics: ["food & drink"] });
  notebook.categorize(notebook.record("走", card("走")).card.id, { topics: ["travel & transport"] });
  const { words, topics, uses } = notebook.browse({ topic: "food & drink", use: "verb" });
  assert.deepEqual(new Set(words.map((w) => w.card.traditional)), new Set(["吃", "喝"]));
  assert.deepEqual([...topics], [["food & drink", 2], ["travel & transport", 1]]);
  assert.deepEqual([...uses], [["noun", 1], ["verb", 2]]);
  const none = notebook.browse({ topic: "travel & transport", use: "noun" });
  assert.deepEqual(none.words, []);
  assert.equal(none.topics.get("travel & transport"), 0);
});

test("words sort by recent, most looked up, or pinyin", () => {
  const notebook = new Notebook();
  notebook.record("water", card("水"), day(1));
  notebook.record("water", card("水"), day(2));
  notebook.record("love", card("愛"), day(3));
  notebook.record("bank", card("銀行"), day(4));
  const order = (sort: "recent" | "most" | "pinyin") => notebook.browse({ sort }).words.map((w) => w.card.traditional).join(" ");
  assert.equal(order("recent"), "銀行 愛 水");
  assert.equal(order("most"), "水 銀行 愛");
  assert.equal(order("pinyin"), "愛 水 銀行");
});

test("looking a word up again keeps the categories you chose", () => {
  const notebook = new Notebook();
  const { card: bank } = notebook.record("bank", card("銀行"));
  notebook.categorize(bank.id, { topics: ["places"], partsOfSpeech: ["noun", "verb"] });
  notebook.record("bank", bank);
  assert.deepEqual(notebook.get(bank.id)!.topics, ["places"]);
  assert.deepEqual(notebook.get(bank.id)!.partsOfSpeech, ["noun", "verb"]);
});

test("made-up categories and missing words are refused", () => {
  const notebook = new Notebook();
  const { card: bank } = notebook.record("bank", card("銀行"));
  assert.throws(() => notebook.categorize(bank.id, { topics: ["misc" as never] }), /Unknown topic/);
  assert.throws(() => notebook.categorize("nope", { topics: [] }), /not in the notebook/);
});

test("a new word connects to saved words that share a character", () => {
  const notebook = new Notebook();
  for (const word of ["電腦", "吃", "火車"]) notebook.record(word, card(word));
  const phone = notebook.record("phone", card("電話"));
  assert.deepEqual(notebook.related(phone.card.id).map((r) => [r.word.card.traditional, r.shared]), [["電腦", ["電"]]]);
});

test("saving and reopening loses nothing", () => {
  const notebook = new Notebook();
  const bank = notebook.record("bank", card("銀行"), day(1));
  notebook.categorize(bank.card.id, { topics: ["places"] });
  notebook.record("垃圾", card("垃圾"), day(2));
  const reopened = Notebook.load(notebook.save());
  assert.deepEqual(reopened.words(), notebook.words());
  assert.throws(() => Notebook.load('{"version":2,"words":[]}'), /unknown format/);
});

test("removing a word removes its history", () => {
  const notebook = new Notebook();
  const bank = notebook.record("bank", card("銀行"));
  assert.equal(notebook.remove(bank.card.id), true);
  assert.deepEqual(notebook.history(), []);
});

test("speech uses the script of the chosen accent and warns about ambiguous characters", () => {
  assert.deepEqual(speechFor(card("銀行"), "taiwan"), { text: "銀行", lang: "zh-TW", mayMisread: false });
  assert.deepEqual(speechFor(card("銀行"), "mainland"), { text: "银行", lang: "zh-CN", mayMisread: false });
  assert.equal(speechFor(card("行"), "taiwan").mayMisread, true);
});

test("restoring a backup adds what's missing and repeats nothing", () => {
  const phone = new Notebook();
  phone.record("bank", card("銀行"), day(1));
  const laptop = Notebook.load(phone.save());
  laptop.record("yinhang", card("銀行"), day(2));
  laptop.record("eat", card("吃"), day(3));
  laptop.categorize(card("銀行").id, { topics: ["places"] });
  phone.merge(laptop);
  phone.merge(laptop);
  assert.deepEqual(phone.words(), laptop.words());
});

test("a backup never replaces topics you chose since", () => {
  const mine = new Notebook();
  mine.record("bank", card("銀行"));
  const theirs = Notebook.load(mine.save());
  theirs.categorize(card("銀行").id, { topics: ["places"] }, day(2));
  mine.categorize(card("銀行").id, { topics: ["work & money"] }, day(3));
  mine.merge(theirs);
  assert.deepEqual(mine.words()[0].topics, ["work & money"]);
});

test("a file that isn't a notebook is refused", () => {
  for (const text of ["{}", "null", "[1]", "hello"]) assert.throws(() => Notebook.load(text));
});

const sorting = (word: string, topic: Topic) => ({ id: card(word).id, topics: [topic], partsOfSpeech: ["adverb" as const] });

test("AI sorts what nobody has sorted, and the dictionary's linguistic use wins", () => {
  const notebook = new Notebook();
  notebook.record("bank", card("銀行"));
  notebook.record("hello", { ...card("你好"), partsOfSpeech: [] });
  assert.equal(notebook.toSort().length, 2);
  notebook.applySorting([sorting("銀行", "work & money"), sorting("你好", "everyday basics")]);
  const [bank, hello] = ["銀行", "你好"].map((w) => notebook.get(card(w).id)!);
  assert.deepEqual([bank.topics, bank.topicsBy, bank.partsOfSpeech], [["work & money"], "ai", ["noun"]]);
  assert.deepEqual(hello.partsOfSpeech, ["adverb"]);
  assert.equal(notebook.toSort().length, 0);
});

test("AI never changes a topic you chose, even if you chose none", () => {
  const notebook = new Notebook();
  notebook.record("bank", card("銀行"));
  notebook.record("eat", card("吃"));
  notebook.categorize(card("銀行").id, { topics: ["places"] });
  notebook.categorize(card("吃").id, { topics: [] });
  assert.equal(notebook.toSort().length, 0);
  notebook.applySorting([sorting("銀行", "work & money"), sorting("吃", "home")]);
  assert.deepEqual(notebook.get(card("銀行").id)!.topics, ["places"]);
  assert.deepEqual(notebook.get(card("吃").id)!.topics, []);
});

test("a phrase is saved with its words, browsed as a sentence, and survives a backup", () => {
  const notebook = new Notebook();
  const phrase = { ...card("回家"), id: "phrase|我想回家", traditional: "我想回家。", english: ["I want to go home."], partsOfSpeech: ["sentence" as const] };
  const part = { text: "回家", pinyin: "huí jiā", bopomofo: "", id: card("回家").id, meaning: "to return home" };
  const grammar = [{ point: "想 + verb", brief: "Wanting to." }];
  notebook.recordSuggestion("i want to go home", { card: phrase, parts: [part], note: "To anyone.", literal: "I want return-home", grammar, topics: ["home"] });
  const copy = Notebook.load(notebook.save());
  assert.deepEqual(copy.browse({ topic: "home", use: "sentence" }).words[0].parts, [part]);
  assert.equal(copy.words()[0].topicsBy, "ai");
  assert.deepEqual([...copy.grammar()].map(([point, list]) => [point, list.length]), [["想 + verb", 1]]);
});

test("when two copies meet, a topic you chose beats one AI chose", () => {
  const ai = new Notebook();
  ai.record("bank", card("銀行"), day(1));
  const you = Notebook.load(ai.save());
  ai.applySorting([sorting("銀行", "work & money")]);
  you.categorize(card("銀行").id, { topics: ["places"] });
  ai.merge(you);
  assert.deepEqual(ai.words()[0].topics, ["places"]);
});

test("a grammar lesson is kept, saved and restored", () => {
  const notebook = new Notebook();
  notebook.saveLesson({ point: "想 + verb", structure: "想 + verb", explanation: ["Yes."], english: "", examples: [], mistakes: [] });
  const other = new Notebook();
  other.merge(Notebook.load(notebook.save()));
  assert.deepEqual(other.lesson("想 + verb")!.explanation, ["Yes."]);
  assert.equal(other.lesson("了"), undefined);
});

/** Merges two copies both ways round and checks they agree. */
function agree(a: Notebook, b: Notebook): Notebook {
  const [x, y] = [Notebook.load(a.save()), Notebook.load(b.save())];
  x.merge(b);
  y.merge(a);
  assert.equal(x.fingerprint(), y.fingerprint());
  return x;
}
function twoDevices() {
  const phone = new Notebook();
  phone.record("bank", card("銀行"), day(1));
  phone.record("eat", card("吃"), day(1));
  return [phone, Notebook.load(phone.save())] as const;
}

test("two devices end up the same, and the later choice wins", () => {
  const [phone, laptop] = twoDevices();
  phone.categorize(card("銀行").id, { topics: ["places"] }, day(2));
  laptop.categorize(card("銀行").id, { topics: ["work & money"], partsOfSpeech: ["noun", "verb"] }, day(3));
  laptop.record("water", card("水"), day(3));
  phone.grade(card("吃").id, "knew", day(4));
  const both = agree(phone, laptop);
  assert.deepEqual(both.get(card("銀行").id)!.topics, ["work & money"]);
  assert.deepEqual(both.get(card("銀行").id)!.partsOfSpeech, ["noun", "verb"]);
  assert.equal(both.words().length, 3);
  assert.equal(both.get(card("吃").id)!.review!.streak, 1);
});

test("a word removed on one device goes from the other, and stays gone", () => {
  const [phone, laptop] = twoDevices();
  phone.remove(card("銀行").id, day(2));
  const both = agree(phone, laptop);
  assert.deepEqual(both.words().map((w) => w.card.traditional), ["吃"]);
  both.merge(laptop);
  assert.equal(both.words().length, 1);
});

test("a word looked up again after being removed, or put back, is kept", () => {
  const [phone, laptop] = twoDevices();
  phone.remove(card("銀行").id, day(2));
  laptop.record("bank", card("銀行"), day(3));
  assert.equal(agree(phone, laptop).words().length, 2);

  const [a, b] = twoDevices();
  const word = a.get(card("銀行").id)!;
  a.remove(word.card.id, day(2));
  b.merge(a);
  a.putBack(word, day(2.5));
  assert.equal(agree(a, b).words().length, 2);
});

test("choosing no topic on one device isn't undone by AI on the other", () => {
  const [phone, laptop] = twoDevices();
  phone.categorize(card("銀行").id, { topics: [] }, day(2));
  laptop.applySorting([sorting("銀行", "work & money")]);
  assert.deepEqual(agree(phone, laptop).get(card("銀行").id)!.topics, []);
});

const suggestion = (note: string, inDepth: boolean) => ({
  card: { ...card("回家"), id: "phrase|我想回家", traditional: "我想回家", pinyin: inDepth ? "right" : "guessed", english: ["I want to go home"], partsOfSpeech: ["sentence" as const] },
  parts: [{ text: "回家", pinyin: "huí jiā", bopomofo: "", id: card("回家").id, meaning: "" }],
  note, literal: inDepth ? "I want return-home" : "", grammar: inDepth ? [{ point: "想 + verb", brief: "Wanting." }] : [], topics: [],
});

test("AI's details replace a plain translation of the same phrase, never the other way round, on every device", () => {
  const phone = new Notebook();
  phone.recordSuggestion("go home", suggestion("Translated by Google.", false), day(1));
  const laptop = Notebook.load(phone.save());
  phone.recordSuggestion("go home", suggestion("To anyone.", true), day(2));
  laptop.recordSuggestion("go home", suggestion("Translated by Google.", false), day(3));
  const both = agree(phone, laptop).words()[0];
  assert.deepEqual([both.card.pinyin, both.note, both.literal], ["right", "To anyone.", "I want return-home"]);
  phone.recordSuggestion("go home", suggestion("Translated by Google.", false), day(4));
  assert.equal(phone.words()[0].note, "To anyone.");
});

test("a lesson rewritten after feedback replaces the old one on every device", () => {
  const lesson = (text: string) => ({ point: "了", structure: "", explanation: [text], english: "", examples: [], mistakes: [] });
  const phone = new Notebook();
  phone.saveLesson(lesson("old"), day(1));
  const laptop = Notebook.load(phone.save());
  laptop.saveLesson(lesson("better"), day(2));
  assert.deepEqual(agree(phone, laptop).lesson("了")!.explanation, ["better"]);
});

test("saved words follow a better dictionary, but uses you chose stay", () => {
  const notebook = new Notebook();
  const old = (word: string, uses: PartOfSpeech[]) => ({ ...card(word), partsOfSpeech: uses });
  notebook.record("love", old("愛", ["verb", "adjective"]));
  notebook.record("bank", old("銀行", ["noun", "adverb"]));
  notebook.record("hello", old("吃", []));
  notebook.categorize(card("銀行").id, { partsOfSpeech: ["verb"] });
  notebook.applySorting([{ ...sorting("吃", "food & drink"), partsOfSpeech: ["noun"] }]);
  assert.equal(notebook.refresh(["愛", "銀行", "吃"].map(card)), true);
  assert.deepEqual(["愛", "銀行", "吃"].map((w) => notebook.get(card(w).id)!.partsOfSpeech), [["verb"], ["verb"], ["verb"]]);
  assert.equal(notebook.refresh(["愛", "銀行", "吃"].map(card)), false);
});

test("words can be browsed and sorted by level, together with other categories, and phrases aren't counted", () => {
  const notebook = new Notebook();
  for (const [i, w] of ["垃圾", "愛", "銀行", "珍珠奶茶"].entries()) notebook.record(w, card(w), day(i + 1));
  notebook.recordSuggestion("go home", suggestion("", true), day(9));
  const { levels } = notebook.browse({});
  assert.deepEqual([...levels], [["1", 1], ["2", 1], ["3", 1], ["unsorted", 1]]);
  assert.deepEqual(notebook.browse({ level: "2" }).words.map((w) => w.card.traditional), ["銀行"]);
  assert.deepEqual([...notebook.browse({ use: "verb" }).levels], [["1", 1]]);
  assert.deepEqual(notebook.browse({ sort: "level" }).words.slice(0, 3).map((w) => w.card.traditional), ["愛", "銀行", "垃圾"]);
});

test("what earlier versions noted about pictures is left behind, so two devices agree again", () => {
  const notebook = new Notebook();
  notebook.record("bank", card("銀行"), day(1));
  const old = JSON.parse(notebook.save());
  Object.assign(old.words[0], { picture: "bank building", photo: { at: "x", own: true }, noPicture: false });
  const loaded = Notebook.load(JSON.stringify(old));
  assert.equal(loaded.fingerprint(), notebook.fingerprint());
  assert.equal(loaded.words()[0].card.traditional, "銀行");
});

test("only Mandarin voices are used, best first", () => {
  const accents = { "zh-TW": "taiwan", zh_TW: "taiwan", "cmn-TW": "taiwan", "zh-Hant-TW": "taiwan", "zh-Hant": "taiwan", "zh-CN": "mainland", zh_CN: "mainland", "cmn-Hans-CN": "mainland", zh: "mainland",
    "zh-HK": null, "zh-Hant-HK": null, "yue-HK": null, "zh-CN-liaoning": null, "en-US": null, "ja-JP": null };
  for (const [lang, accent] of Object.entries(accents)) assert.equal(accentOf(lang), accent, lang);
  const voices = [{ lang: "en-US" }, { lang: "zh-HK" }, { lang: "zh-CN", localService: true }, { lang: "zh-TW", localService: false }, { lang: "zh-TW", localService: true }];
  assert.deepEqual(pickVoices(voices, "taiwan").map(({ voice }) => voices.indexOf(voice)), [4, 3, 2]);
  assert.deepEqual(pickVoices(voices, "mainland").map(({ voice }) => voices.indexOf(voice)), [2, 4, 3]);
  assert.deepEqual(pickVoices([{ lang: "zh-HK" }], "taiwan"), []);
});
