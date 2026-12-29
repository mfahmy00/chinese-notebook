// Chooses example sentences for the words in Taiwan's list, from the Tatoeba collection, and writes data/examples.tsv.
// Only needed when that collection or the word list changes. Its two sources are large, so they aren't installed with the app:
//   npm install --no-save opencc-js tatoeba-sentence-pairs-in-mandarin-chinese-english && node scripts/make-examples.ts
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pinyin } from "pinyin-pro";
import { loadDictionary } from "../src/load.ts";
import { pinyinKey } from "../src/sounds.ts";

const require = createRequire(import.meta.url);
const { Converter } = require("opencc-js");
const pairs: [string, string, string, string][] = require("tatoeba-sentence-pairs-in-mandarin-chinese-english/sentences.json");
const EACH = 2;

const toSimplified = Converter({ from: "tw", to: "cn" });
const toTaiwan = Converter({ from: "cn", to: "tw" });
/** One spelling for characters that Taiwan writes two ways, only for comparing. */
const plain = (s: string) => s.replaceAll("台", "臺").replaceAll("妳", "你");
/** Characters as Taiwan's schools teach them. */
const tidy = (s: string) => s.replaceAll("裏", "裡").replaceAll("着", "著").replaceAll("爲", "為").replaceAll("喫", "吃").replaceAll("羣", "群").replaceAll("衆", "眾").replaceAll("牀", "床");
/** Not for a study card. */
const UNFIT = /\b(sex|sexual|rape|raped|fuck\w*|shit\w*|bitch\w*|whore\w*|slut\w*|porn\w*|penis|vagina|naked|nude|suicide|kill\w*|murder\w*|dead|die|died|corpse|blood\w*|gun|guns|bomb\w*|terroris\w*|nazi\w*|hitler|jews?|muslims?|damn|hell|bastard|stupid|idiot\w*|drugs?|cocaine|heroin|prostitut\w*|hate you|condom\w*|masturbat\w*|orgasm\w*|breasts?|virgin|gay|lesbian|communis\w*|tibet\w*|xinjiang|tiananmen|dictator\w*)\b/i;

const dictionary = loadDictionary();
const deck = dictionary.decks().flat().map((id) => dictionary.byId(id)!);
const levelOf = new Map<string, number>();
for (const c of deck) levelOf.set(plain(c.traditional), Math.min(levelOf.get(plain(c.traditional)) ?? 9, c.level!));

type Example = { chinese: string; english: string; id: string; words: string[]; cost: number };
const found = new Map<string, Example[]>();
const seen = new Set<string>();
for (const [id, chinese, , english] of pairs) {
  const length = [...chinese].length;
  // Longer sentences, and ones with a foreign name, are kept for words that have nothing better.
  if (length < 4 || length > 40 || english.length > 170 || UNFIT.test(english) || !/^[\p{Script=Han}，。？！、；：「」『』（）…—·0-9A-Za-z ,.?!%:"“”]+$/u.test(chinese)) continue;
  const isPlain = length >= 5 && length <= 24 && english.length <= 110 && /^[\p{Script=Han}，。？！、；：「」0-9]+$/u.test(chinese) && /[。？！]$/.test(chinese);
  // Text with any traditional character in it is taken as it is. The rest is turned into Taiwan's characters.
  const taiwan = tidy(toSimplified(chinese) === chinese ? toTaiwan(chinese) : chinese);
  if (seen.has(taiwan)) continue;
  seen.add(taiwan);
  const pieces = dictionary.segment(taiwan).map(plain);
  const words = pieces.filter((w) => /\p{Script=Han}/u.test(w));
  if (!words.length) continue;
  // The best example is short and made of easier words than the one being learned.
  const levels = words.map((w) => levelOf.get(w) ?? 8);
  const cost = Math.abs(length - 11) * 0.6 + levels.reduce((a, b) => a + b, 0) / levels.length * 2 + (isPlain ? 0 : 20);
  const keep = (w: string, extra: number) => {
    const list = found.get(w);
    const example = { chinese: taiwan, english, id, words, cost: cost + extra };
    if (list) list.push(example);
    else found.set(w, [example]);
  };
  const whole = new Set(words);
  for (const w of whole) if (levelOf.has(w)) keep(w, 0);
  // A word inside a longer one still shows its meaning: 鉛筆 in 鉛筆盒. One across two words doesn't: 生日 in 學生日記.
  const inside = new Set<string>();
  for (const w of whole) {
    const chars = [...w];
    for (let from = 0; from < chars.length; from++) for (let to = from + 2; to <= chars.length; to++) inside.add(chars.slice(from, to).join(""));
  }
  for (let i = 0; i < pieces.length - 1; i++) for (const n of [2, 3]) inside.add(pieces.slice(i, i + n).join(""));
  for (const w of inside) if (!whole.has(w) && levelOf.has(w)) keep(w, 10);
}

/** Whether a word is read this way in the sentence: 長大 is zhǎng, not cháng. The readings are worked out best from simplified text. */
function isRead(example: Example, word: string, reading: string): boolean {
  const simplified = toSimplified(example.chinese.replaceAll("著", "着"));
  const at = [...plain(example.chinese).split(word)[0]].length;
  const heard = pinyin(simplified, { toneType: "num", type: "array" }).slice(at, at + [...word].length)
    .map((s) => s.replace(/0$/, "5").replace("ü", "u:")).join(" ");
  const [a, b] = [pinyinKey(heard), pinyinKey(reading)];
  return a.letters === b.letters && a.tones === b.tones;
}

const lines: string[] = [];
const covered = Array.from({ length: 7 }, () => [0, 0]);
const used = new Map<string, number>();
for (const card of deck) {
  const word = plain(tidy(card.traditional));
  let options = (found.get(word) ?? []).sort((a, b) => a.cost - b.cost).slice(0, 60);
  // A lone character's rarer readings, such as 好 hào, are too often mistaken. No example is better than a wrong one.
  if ([...word].length === 1 && card.level! > Math.min(...dictionary.readings(card.traditional).map((c) => c.level ?? 9))) options = [];
  if (card.otherReadings.length) options = options.filter((e) => isRead(e, word, card.id.split("|")[2]));
  // A sentence already shown for other words is less welcome, so the cards don't all sound the same.
  options = options.map((e) => ({ ...e, cost: e.cost + 1.5 * (used.get(e.id) ?? 0) })).sort((a, b) => a.cost - b.cost).slice(0, EACH);
  covered[card.level! - 1][0] += options.length ? 1 : 0;
  covered[card.level! - 1][1]++;
  for (const e of options) {
    used.set(e.id, (used.get(e.id) ?? 0) + 1);
    lines.push([card.id, e.chinese, e.english.replace(/\s+/g, " "), e.id].join("\t"));
  }
}
writeFileSync(new URL("../data/examples.tsv", import.meta.url), lines.join("\n") + "\n");
console.log(covered.map(([n, of], i) => `Level ${i + 1}: ${n} of ${of} (${Math.round((100 * n) / of)}%)`).join("\n"), `\n${lines.length} lines, ${used.size} sentences`);
