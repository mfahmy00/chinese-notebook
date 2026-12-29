// Shrinks the 16 MB dictionary to the 9 MB the app needs (about 4 MB when sent over the network), and notes how each word is used and its level.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { prepareEntries } from "../src/prepare.ts";

const at = (path: string) => new URL(`../${path}`, import.meta.url);

const lines = prepareEntries().map((e) =>
  [e.traditional, e.simplified === e.traditional ? "" : e.simplified, e.pinyin, e.english.join("/"), e.uses, e.level].join("\t"),
);

mkdirSync(at("public"), { recursive: true });
writeFileSync(at("public/dictionary.txt"), lines.join("\n"));
copyFileSync(at("data/hsk.json"), at("public/hsk.json"));
copyFileSync(at("data/examples.tsv"), at("public/examples.tsv"));
