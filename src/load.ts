import { readFileSync } from "node:fs";
import { Dictionary } from "./dictionary.ts";
import { prepareEntries } from "./prepare.ts";

export function loadDictionary(): Dictionary {
  return new Dictionary(prepareEntries(), JSON.parse(readFileSync(new URL("../data/hsk.json", import.meta.url), "utf8")));
}
