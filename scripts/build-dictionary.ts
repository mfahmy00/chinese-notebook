// Shrinks the 16 MB dictionary to the 9 MB the app needs (about 4 MB when sent over the network), and notes how each word is used and its level.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { prepareEntries } from "../src/prepare.ts";

const at = (path: string) => new URL(`../${path}`, import.meta.url);

const lines = prepareEntries().map((e) =>
  [e.traditional, e.simplified === e.traditional ? "" : e.simplified, e.pinyin, e.english.join("/"), e.uses, e.level].join("\t"),
);

mkdirSync(at("public"), { recursive: true });
writeFileSync(at("public/dictionary.txt"), lines.join("\n"));
copyFileSync(at("data/hsk.json"), at("public/hsk.json"));
// Sentences people wrote come first. The ones written by AI, for words those lack, say so.
const examples = readFileSync(at("data/examples.tsv"), "utf8").trim();
const written = readFileSync(at("data/examples-written.tsv"), "utf8").trim().split("\n").map((line) => `${line}\tai`);
writeFileSync(at("public/examples.tsv"), [examples, ...written].join("\n"));

copyFileSync(at("data/characters.tsv"), at("public/characters.tsv"));
// How each character is written, in a file of its own, so only the ones looked at are fetched. There are thousands, so they are
// written again only when the collection changed.
const collection = at("data/strokes.txt.gz");
const stamp = at("public/strokes/size.txt");
const size = String(statSync(collection).size);
if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== size) {
  rmSync(at("public/strokes"), { recursive: true, force: true });
  mkdirSync(at("public/strokes"), { recursive: true });
  for (const line of gunzipSync(readFileSync(collection)).toString().split("\n")) {
    const { character, ...rest } = JSON.parse(line);
    const notice = "Made in December 2026 from AnimCJK and Make Me a Hanzi. Arphic Public License: see license.txt.";
    writeFileSync(at(`public/strokes/${character.codePointAt(0).toString(16)}.json`), JSON.stringify({ ...rest, notice }));
  }
  copyFileSync(at("data/strokes-LICENSE.txt"), at("public/strokes/license.txt"));
  writeFileSync(stamp, size);
}
