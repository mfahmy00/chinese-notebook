// Gives every dictionary entry its linguistic uses. Used while building the app and in tests, never on the phone.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type RawEntry, USE_CODES } from "./dictionary.ts";
import { idOf, learnUses, type Uses } from "./uses.ts";

const require = createRequire(import.meta.url);

export function prepareEntries(): RawEntry[] {
  const entries: RawEntry[] = require("cedict-json");
  // The uses given in China's official word list, for each reading of a word separately.
  const official: Record<string, string> = JSON.parse(readFileSync(new URL("../data/uses.json", import.meta.url), "utf8"));
  const read = (codes: string): Uses => [...codes].map((c) => USE_CODES[c]);
  const isName = (e: RawEntry) => /^[A-Z]/.test(e.pinyin);
  const known = entries.flatMap((entry) => { const codes = official[idOf(entry)]; return codes && !isName(entry) ? [{ entry, uses: read(codes) }] : []; });
  const guess = learnUses(known, require("pos/lexicon"));
  const codeOf = Object.fromEntries(Object.entries(USE_CODES).map(([code, use]) => [use, code]));
  return entries.map((entry) => {
    const codes = official[idOf(entry)];
    // The official list calls 北京 and 中文 simply nouns. They are names as well.
    if (codes) return { ...entry, uses: isName(entry) ? `${codes}z` : codes };
    return { ...entry, uses: guess(entry).map((use) => codeOf[use]).join("") };
  });
}
