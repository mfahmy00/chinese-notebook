// Shrinks the 16 MB dictionary to the 9 MB the app needs (about 4 MB when sent over the network).
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { RawEntry } from "../src/dictionary.ts";

const entries: RawEntry[] = createRequire(import.meta.url)("cedict-json");
const at = (path: string) => new URL(`../${path}`, import.meta.url);

const lines = entries.map((e) =>
  [e.traditional, e.simplified === e.traditional ? "" : e.simplified, e.pinyin, e.english.join("/")].join("\t"),
);

mkdirSync(at("public"), { recursive: true });
writeFileSync(at("public/dictionary.txt"), lines.join("\n"));
copyFileSync(at("data/hsk.json"), at("public/hsk.json"));
