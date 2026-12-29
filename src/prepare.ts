// Gives every dictionary entry its linguistic uses. Used while building the app and in tests, never on the phone.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type RawEntry, USE_CODES } from "./dictionary.ts";
import { pinyinKey } from "./sounds.ts";
import { idOf, learnUses, type Uses } from "./uses.ts";

const require = createRequire(import.meta.url);

/**
 * Matches Taiwan's word list to the dictionary, reading by reading: 長 cháng and 長 zhǎng have different levels.
 * The list writes alternatives as 哪裡/哪兒 and optional parts as 沒(有)用, and marks spoken tone changes the dictionary doesn't.
 */
export function levelsFor(entries: RawEntry[], list: string): Map<RawEntry, string> {
  const byWord = new Map<string, RawEntry[]>();
  for (const e of entries) byWord.set(e.traditional, [...(byWord.get(e.traditional) ?? []), e]);
  const forms = (text: string) => (/[(（]/.test(text) ? [text.replace(/[(（][^)）]*[)）]/g, ""), text.replace(/[()（）]/g, "")] : [text]);
  const sound = (pinyin: string) => { const k = pinyinKey(pinyin); return k.letters + k.tones; };
  const levels = new Map<RawEntry, string>();
  // The easiest level counts when a word is listed twice, so it is seen when it is first learned.
  const give = (e: RawEntry, level: string) => { if (level < (levels.get(e) ?? "9")) levels.set(e, level); };
  for (const line of list.trim().split("\n")) {
    // The list sometimes has the phonetic letter ɑ for a.
    const [words, pinyins, level] = line.replaceAll("ɑ", "a").split("\t");
    const sounds = pinyins.split("/").flatMap(forms);
    for (const [i, word] of words.split("/").flatMap(forms).entries()) {
      const spoken = sounds[i] ?? sounds[0] ?? "";
      for (const spelling of new Set([word, word.replaceAll("臺", "台"), word.replaceAll("台", "臺")])) {
        // The dictionary calls some everyday Taiwan spellings variants, such as 月台 and 複習. They count when nothing better has that spelling.
        const all = byWord.get(spelling) ?? [];
        const proper = all.filter((e) => !/^(old |erhua )?variant of|^surname [A-Z]/.test(e.english[0]));
        const found = proper.length ? proper : all.filter((e) => !/^surname [A-Z]/.test(e.english[0]));
        const taiwan = (e: RawEntry) => e.english.map((g) => g.match(/Taiwan pr\. \[([^\]]+)\]/)?.[1]).find(Boolean) ?? "";
        const heard = found.filter((e) => sound(e.pinyin) === sound(spoken) || sound(taiwan(e)) === sound(spoken));
        // Failing an exact match, the letters alone settle it, and a word with one reading needs no settling.
        const close = heard.length ? heard : found.filter((e) => pinyinKey(e.pinyin).letters === pinyinKey(spoken).letters);
        const matched = close.length ? close : found.length === 1 ? found : [];
        // 加 in the list means "to add", not its other entry, "Canada".
        const ordinary = matched.filter((e) => !/^[A-Z]/.test(e.pinyin) && !/^(see|used in) /.test(e.english[0]));
        for (const e of ordinary.length ? ordinary : matched) give(e, level);
      }
    }
  }
  return levels;
}

export function prepareEntries(): RawEntry[] {
  const entries: RawEntry[] = require("cedict-json");
  // The uses given in China's official word list, for each reading of a word separately.
  const official: Record<string, string> = JSON.parse(readFileSync(new URL("../data/uses.json", import.meta.url), "utf8"));
  const read = (codes: string): Uses => [...codes].map((c) => USE_CODES[c]);
  const isName = (e: RawEntry) => /^[A-Z]/.test(e.pinyin);
  const known = entries.flatMap((entry) => { const codes = official[idOf(entry)]; return codes && !isName(entry) ? [{ entry, uses: read(codes) }] : []; });
  const guess = learnUses(known, require("pos/lexicon"));
  const codeOf = Object.fromEntries(Object.entries(USE_CODES).map(([code, use]) => [use, code]));
  const levels = levelsFor(entries, readFileSync(new URL("../data/taiwan-levels.tsv", import.meta.url), "utf8"));
  return entries.map((entry) => {
    const level = levels.get(entry) ?? "";
    const codes = official[idOf(entry)];
    // The official list calls 北京 and 中文 simply nouns. They are names as well.
    if (codes) return { ...entry, level, uses: isName(entry) ? `${codes}z` : codes };
    return { ...entry, level, uses: guess(entry).map((use) => codeOf[use]).join("") };
  });
}
