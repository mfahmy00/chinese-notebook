// Checks the example sentences written by AI for words that the Tatoeba collection lacks. Reads lines of "word/pinyin=Chinese=English"
// from the files given, and adds the sound ones to data/examples-written.tsv. The pinyin is only needed when a word has several readings.
//   node scripts/check-written.ts sentences.txt
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { loadDictionary } from "../src/load.ts";

const { Converter } = createRequire(import.meta.url)("opencc-js");
const toTaiwan = Converter({ from: "cn", to: "tw" });
const dictionary = loadDictionary();
const deck = new Set(dictionary.decks().flat());
const file = new URL("../data/examples-written.tsv", import.meta.url);
const kept = new Map<string, string>();
if (existsSync(file)) for (const line of readFileSync(file, "utf8").trim().split("\n")) kept.set(line.split("\t").slice(0, 2).join("\t"), line);
const problems: string[] = [];
const compact = (pinyin: string) => pinyin.replace(/\s/g, "").toLowerCase();

for (const line of process.argv.slice(2).flatMap((path) => readFileSync(path, "utf8").trim().split("\n"))) {
  const [head, chinese, english, ...rest] = line.split("=");
  const [word, pinyin] = head.split("/");
  const cards = dictionary.readings(word).filter((c) => c.traditional === word && deck.has(c.id) && (!pinyin || compact(c.id.split("|")[2]) === pinyin));
  const wrong = rest.length || !english ? "not three parts"
    : !cards.length ? "no such card"
      : cards.length > 1 ? `several readings: ${cards.map((c) => compact(c.id.split("|")[2])).join(", ")}`
        : !chinese.includes(word) ? "the word isn't in it"
          : !/^[\p{Script=Han}，。？！、；：「」A-Z0-9]+[。？！]$/u.test(chinese) ? "odd characters"
            : !/[.?!"]$/.test(english) ? "English has no ending"
              : [...chinese].some((c) => /\p{Script=Han}/u.test(c) && !dictionary.readings(c).some((r) => r.traditional === c)) ? "a character that isn't traditional" : "";
  if (wrong) problems.push(`${wrong}: ${line}`);
  else kept.set(`${cards[0].id}\t${chinese}`, [cards[0].id, chinese, english].join("\t"));
  const taiwan = toTaiwan(chinese);
  if (!wrong && taiwan !== chinese && !/[台只]/.test(chinese)) problems.push(`look at: ${chinese} → ${taiwan}`);
}
writeFileSync(file, [...kept.values()].join("\n") + "\n");
console.log(`${kept.size} kept`, problems.length ? `\n${problems.join("\n")}` : "");
