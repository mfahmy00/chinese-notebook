import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectInput, Dictionary } from "../src/dictionary.ts";
import { loadDictionary } from "../src/load.ts";

const dictionary = loadDictionary();
const found = (query: string) => dictionary.lookup(query).cards.map((c) => c.traditional);

test("recognises what was typed", () => {
  assert.equal(detectInput("bank"), "english");
  assert.equal(detectInput("銀行"), "characters");
  assert.equal(detectInput("ㄧㄣˊ ㄏㄤˊ"), "bopomofo");
  assert.equal(detectInput("yin2 hang2"), "pinyin");
  assert.equal(detectInput("yín háng"), "pinyin");
});

test("a card has every form of the word", () => {
  const [card] = dictionary.lookup("bank").cards;
  assert.equal(card.traditional, "銀行");
  assert.equal(card.simplified, "银行");
  assert.equal(card.pinyin, "yín háng");
  assert.equal(card.bopomofo, "ㄧㄣˊ ㄏㄤˊ");
  assert.deepEqual(card.english, ["bank"]);
  assert.deepEqual(card.partsOfSpeech, ["noun"]);
  assert.deepEqual(card.measureWords, ["家", "個"]);
});

test("everyday English words find the everyday Chinese word first", () => {
  const expected = {
    eat: "吃", "to eat": "吃", "to buy": "買", bank: "銀行", hello: "你好", water: "水", computer: "電腦", love: "愛",
    friend: "朋友", book: "書", happy: "快樂", run: "跑", "thank you": "謝謝", airport: "機場", expensive: "貴",
    cold: "冷", garbage: "垃圾", women: "女人", light: "光",
  };
  for (const [query, word] of Object.entries(expected)) assert.equal(found(query)[0], word, query);
});

test("words with several good answers show them near the top", () => {
  assert.ok(found("teacher").slice(0, 3).includes("老師"));
  assert.ok(found("beautiful").slice(0, 3).includes("漂亮"));
  assert.ok(found("train").slice(0, 4).includes("火車"));
  assert.ok(found("green").slice(0, 3).includes("綠"));
});

test("the same word is found from either script, pinyin or bopomofo", () => {
  for (const query of ["銀行", "银行", "yin2 hang2", "yínháng", "yinhang", "ㄧㄣˊ ㄏㄤˊ"]) assert.ok(found(query).includes("銀行"), query);
});

test("tones narrow a pinyin search", () => {
  assert.ok(found("mai3").includes("買"));
  assert.ok(!found("mai3").includes("賣"));
});

test("text that is both English and pinyin gives both", () => {
  const result = dictionary.lookup("women");
  assert.equal(result.kind, "english");
  assert.equal(result.alsoAsPinyin[0].traditional, "我們");
});

test("one character with several readings gives a card for each", () => {
  assert.deepEqual(new Set(dictionary.readings("行").map((c) => c.pinyin)), new Set(["xíng", "háng", "héng"]));
});

test("a different Taiwan pronunciation is kept", () => {
  const [card] = dictionary.lookup("垃圾").cards;
  assert.equal(card.pinyin, "lā jī");
  assert.deepEqual(card.taiwan, { pinyin: "lè sè", bopomofo: "ㄌㄜˋ ㄙㄜˋ" });
});

test("empty and unknown searches return nothing instead of failing", () => {
  for (const query of ["", "   ", "xyzzyq", "?!", "I want to go home"]) assert.deepEqual(found(query), [], query);
});

const uses = (word: string, pinyin?: string) => dictionary.readings(word).find((c) => !pinyin || c.pinyin === pinyin)!.partsOfSpeech.join(", ");

test("common words have their official uses, for each reading separately", () => {
  const cases: [string, string, string?][] = [
    ["愛", "verb"], ["八", "number"], ["朋友", "noun"], ["貴", "adjective"], ["快樂", "adjective"], ["喜歡", "verb"], ["喝", "verb"], ["夏", "noun", "xià"],
    ["慢慢", "adverb"], ["個", "measure word", "gè"], ["什麼", "pronoun"], ["嗎", "particle", "ma"], ["長", "adjective", "cháng"], ["長", "verb", "zhǎng"], ["工作", "verb, noun"],
  ];
  for (const [word, expected, pinyin] of cases) assert.equal(uses(word, pinyin), expected, word);
  assert.match(uses("北京"), /proper noun/);
});

test("other words are sorted by their definition", () => {
  const cases = { 冰淇淋: "noun", 一石二鳥: "idiom", 早安: "phrase", 下載: "verb", 披薩: "noun", 毛茸茸: "adjective", 刷卡: "verb", 珍珠奶茶: "noun" };
  for (const [word, expected] of Object.entries(cases)) assert.equal(uses(word), expected, word);
});

test("a sentence is split into the longest pieces the dictionary knows", () => {
  assert.deepEqual(dictionary.breakDown("我喜歡學習中文"), ["我", "喜歡", "學習", "中文"]);
  assert.deepEqual(dictionary.breakDown("I want to go home"), ["i", "want to", "go", "home"]);
  assert.deepEqual(dictionary.breakDown("where is the train station"), ["where", "train station"]);
  assert.deepEqual(dictionary.breakDown("xyzzyq"), []);
});

test("a card lists the other ways its characters are read", () => {
  assert.deepEqual(new Set(dictionary.readings("行").find((c) => c.pinyin === "xíng")!.otherReadings), new Set(["háng", "héng"]));
  assert.deepEqual(dictionary.readings("銀行")[0].otherReadings, []);
});

test("the shrunken dictionary the app downloads gives the same cards", () => {
  const line = "銀行\t银行\tyin2 hang2\tbank/CL:家[jia1],個|个[ge4]\tn\t2";
  const small = Dictionary.fromFiles(`${line}\n吃\t\tchi1\tto eat`, { 银行: { frequency: 769 } });
  assert.deepEqual(small.lookup("bank").cards[0], dictionary.lookup("bank").cards[0]);
  assert.equal(small.lookup("eat").cards[0].simplified, "吃");
});

test("tells a phrase it knows from one it only mentions", () => {
  for (const q of ["good morning", "train station", "ice cream", "nice to meet you", "thank you", "to buy", "bank", "銀行", "yin2 hang2"]) assert.equal(dictionary.lookup(q).exact, true, q);
  for (const q of ["how are you", "be careful with"]) assert.equal(dictionary.lookup(q).cards.length === 0 || !dictionary.lookup(q).exact, true, q);
  assert.equal(dictionary.lookup("how are you").exact, false);
});

test("words have their level from Taiwan's list, for each reading and in Taiwan's spellings", () => {
  const level = (word: string, pinyin?: string) => dictionary.readings(word).find((c) => !pinyin || c.pinyin === pinyin)?.level;
  assert.deepEqual(["愛", "銀行", "垃圾", "一邊", "月台", "複習", "臺灣", "台灣"].map((w) => level(w)), [1, 2, 3, 4, 3, 4, 1, 1]);
  assert.deepEqual([level("長", "cháng"), level("長", "zhǎng"), level("還", "hái"), level("還", "huán")], [1, 2, 1, 2]);
  assert.equal(level("珍珠奶茶"), undefined);
});

test("nearly all of Taiwan's list is matched to the dictionary", () => {
  const list = readFileSync(new URL("../data/taiwan-levels.tsv", import.meta.url), "utf8").trim().split("\n");
  const found = list.filter((line) => line.split("\t")[0].replace(/[()]/g, "").split("/").some((w) => dictionary.readings(w).some((c) => c.level)));
  assert.equal(list.length, 14_425);
  assert.ok(found.length / list.length > 0.97, `${found.length} matched`);
});
