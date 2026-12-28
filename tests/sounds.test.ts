import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pinyinKey, toBopomofo, toToneMarks } from "../src/sounds.ts";

test("tone marks land on the right vowel", () => {
  const cases = {
    "ni3 hao3": "nǐ hǎo", "xie4 xie5": "xiè xie", "nu:3 er2": "nǚ ér", "liu2 shui3": "liú shuǐ",
    "gou3": "gǒu", "xiong2": "xióng", "Bei3 jing1": "Běi jīng", "E4 guo2": "È guó", "lu:e4": "lüè",
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(toToneMarks(from), to);
});

test("bopomofo handles the spellings pinyin hides", () => {
  const cases = {
    "ni3 hao3": "ㄋㄧˇ ㄏㄠˇ", "yu2": "ㄩˊ", "xue2": "ㄒㄩㄝˊ", "jun1": "ㄐㄩㄣ", "lu:4": "ㄌㄩˋ", "lu4": "ㄌㄨˋ",
    "wo3": "ㄨㄛˇ", "you3": "ㄧㄡˇ", "yong4": "ㄩㄥˋ", "shi4": "ㄕˋ", "zi4": "ㄗˋ", "gui4": "ㄍㄨㄟˋ", "ma5": "˙ㄇㄚ",
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(toBopomofo(from), to);
});

test("text that isn't pinyin is left alone", () => {
  assert.equal(toToneMarks("K shu1"), "K shū");
  assert.equal(toBopomofo("K shu1"), "K ㄕㄨ");
});

test("bopomofo agrees with an independent list of about 11,000 words", () => {
  const list: Record<string, string> = JSON.parse(readFileSync(new URL("./fixtures/bopomofo.json", import.meta.url), "utf8"));
  // A few keys in that list are not numbered pinyin ("bu4 lìyú"), so they can't be compared. It writes the neutral dot last, we write it first.
  const usable = Object.entries(list).filter(([pinyin]) => /^([a-zü:]+[1-5] ?)+$/i.test(pinyin));
  const dotLast = (s: string) => s.replace(/˙(\S+)/g, "$1˙");
  assert.ok(usable.length > 11000);
  const wrong = usable.filter(([pinyin, expected]) => dotLast(toBopomofo(pinyin)) !== expected);
  assert.deepEqual(wrong, []);
});

test("every way of typing pinyin reduces to the same letters", () => {
  assert.deepEqual(pinyinKey("nǐ hǎo"), { letters: "nihao", tones: "33" });
  assert.deepEqual(pinyinKey("ni3hao3"), { letters: "nihao", tones: "33" });
  assert.deepEqual(pinyinKey("Ni hao"), { letters: "nihao", tones: "" });
  assert.deepEqual(pinyinKey("lǜ"), pinyinKey("lu:4"));
});
