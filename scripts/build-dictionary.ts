// Shrinks the 16 MB dictionary to the 9 MB the app needs (about 4 MB when sent over the network), and notes how each word is used and its level.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
