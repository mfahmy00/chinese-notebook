import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Dictionary } from "./dictionary.ts";

export function loadDictionary(): Dictionary {
  const cedict = createRequire(import.meta.url)("cedict-json");
  const hsk = JSON.parse(readFileSync(new URL("../data/hsk.json", import.meta.url), "utf8"));
  return new Dictionary(cedict, hsk);
}
