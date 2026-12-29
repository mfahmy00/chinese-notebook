// Checks the example sentences written by AI for words that the Tatoeba collection lacks. Reads lines of "word/pinyin=Chinese=English"
// from the files given, and adds the sound ones to data/examples-written.tsv. The pinyin is only needed when a word has several readings.
//   node scripts/check-written.ts sentences.txt
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadDictionary } from "../src/load.ts";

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
      // Two entries that sound the same, such as 薰, can share a sentence.
      : new Set(cards.map((c) => c.pinyin)).size > 1 ? `several readings: ${cards.map((c) => compact(c.id.split("|")[2])).join(", ")}`
        : !chinese.includes(word) ? "the word isn't in it"
          : !/^[\p{Script=Han}，。？！、；：「」《》A-Z0-9]+[。？！]$/u.test(chinese) ? "odd characters"
            : !/[.?!"]$/.test(english) ? "English has no ending"
              : [...chinese].some((c) => /\p{Script=Han}/u.test(c) && !dictionary.readings(c).some((r) => r.traditional === c)) ? "a character that isn't traditional" : "";
  if (wrong) problems.push(`${wrong}: ${line}`);
  else for (const { id } of cards) kept.set(`${id}\t${chinese}`, [id, chinese, english].join("\t"));
}
writeFileSync(file, [...kept.values()].join("\n") + "\n");
console.log(`${kept.size} kept`, problems.length ? `\n${problems.join("\n")}` : "");
