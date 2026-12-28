import assert from "node:assert/strict";
import { test } from "node:test";
import { pinyin } from "pinyin-pro";
import { loadDictionary } from "../src/load.ts";
import { plainPhrase } from "../src/prompts.ts";

const dictionary = loadDictionary();
const hear = (text: string) => pinyin(text, { toneType: "num", type: "array" }).map((s) => s.replace(/0$/, "5").replace("ü", "u:"));
const read = (chinese: string) => plainPhrase(dictionary, chinese, "english", hear)!;

test("Chinese is divided into sensible words", () => {
  const cases = { 你會說中文嗎: "你 會 說 中文 嗎", 我想回家: "我 想 回家", 銀行在哪裡: "銀行 在 哪裡", 他長得很高: "他 長得 很 高", 我喜歡學習中文: "我 喜歡 學習 中文" };
  for (const [text, words] of Object.entries(cases)) assert.equal(dictionary.segment(text).join(" "), words);
  assert.deepEqual(dictionary.segment(""), []);
});

test("without AI, pinyin is right for characters with several readings in everyday sentences", () => {
  const cases = {
    "銀行在哪裡？": /^yín háng zài nǎ/, "你還好嗎？": /^nǐ hái hǎo ma$/, "我還書了。": /^wǒ huán shū le$/, "他長得很高。": /^tā zhǎng de hěn gāo$/,
    "路很長。": /^lù hěn cháng$/, "這個音樂讓我快樂。": /yīn yuè ràng wǒ kuài lè$/, "他了解我了。": /^tā liǎo jiě wǒ le$/, "你會說中文嗎？": /^nǐ huì shuō zhōng wén ma$/i,
    "我覺得很好。": /^wǒ jué de hěn hǎo$/, "他正在睡覺。": /shuì jiào$/,
  };
  for (const [text, sound] of Object.entries(cases)) assert.match(read(text).card.pinyin, sound, text);
});

test("a plain translation becomes the same kind of card as any phrase", () => {
  const { card, parts, topics } = read("你好，銀行在哪裡？");
  assert.equal(card.traditional, "你好，銀行在哪裡？");
  assert.equal(card.simplified, "你好，银行在哪里？");
  assert.equal(card.bopomofo.split(" ").length, 7);
  assert.deepEqual(parts.map((p) => p.text), ["你好", "銀行", "在", "哪裡"]);
  assert.deepEqual(topics, []);
});

test("a single dictionary word is that word, and a reply with no Chinese is refused", () => {
  assert.equal(read("回家").card.id, dictionary.readings("回家")[0].id);
  assert.equal(plainPhrase(dictionary, "OK!", "ok", hear), null);
});
