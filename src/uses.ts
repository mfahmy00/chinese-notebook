// Works out how a word is used in a sentence from its English definition. Learns from words whose use is officially known: what their
// definitions look like tells what the others are. It runs once, when the dictionary is prepared, not on the phone.
import type { PartOfSpeech, RawEntry } from "./dictionary.ts";

export type Uses = PartOfSpeech[];
export const idOf = (e: RawEntry) => `${e.traditional}|${e.simplified}|${e.pinyin}`;

const REMARK = /\([^)]*\)/g;
/** What kinds of word an English word can be, most usual first: { high: ["JJ", "NN"] }. */
export type EnglishKinds = Record<string, string[]>;

/** The signs of use in a definition: "to eat" is a verb, "CL:" marks a noun, "high" is an English adjective. */
function signs(e: RawEntry, english: EnglishKinds): string[] {
  const found = new Set<string>();
  const meanings = e.english.filter((g) => !/^(CL:|Taiwan pr\.|also |see |variant|old variant|erhua variant|abbr\.)/i.test(g)).flatMap((g) => g.split(/;/)).slice(0, 4);
  if (e.english.some((g) => /CL:/.test(g))) found.add("CL");
  meanings.forEach((meaning, i) => {
    const first = i === 0 ? "1" : "";
    const remark = meaning.match(/\(([^)]*)\)/)?.[1].toLowerCase() ?? "";
    for (const word of ["adverb", "particle", "classifier", "conjunction", "preposition", "prefix", "suffix", "interj", "exclam", "onom", "pronoun", "grammatical", "of a person", "used"]) if (remark.includes(word) || (i === 0 && meaning.toLowerCase().startsWith(word))) found.add(`note:${word}`);
    const words = meaning.toLowerCase().replace(REMARK, " ").replace(/[^a-z' -]/g, " ").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    if (words[0] === "to" && words.length > 1) {
      found.add(`${first}to`);
      if (words[1] === "be") found.add(`${first}to be`);
      return;
    }
    const last = words.at(-1)!;
    const kinds = (word: string) => (Object.hasOwn(english, word) ? english[word] : []).map((k) => k.slice(0, 2));
    const [usual, ...others] = kinds(last);
    found.add(`${first}${words.length === 1 ? "only" : "end"} kind:${usual ?? "unknown"}`);
    for (const k of others) found.add(`${first}may be:${k}`);
    if (words.length > 1) found.add(`${first}start kind:${kinds(words[0])[0] ?? "unknown"}`).add(`${first}kinds:${kinds(words[0])[0]} ${usual}`);
    found.add(`${first}start:${words[0]}`).add(`${first}end:${last}`).add(`${first}tail:${last.slice(-3)}`).add(`${first}length:${Math.min(words.length, 4)}`);
    if (words.length === 1) found.add(`${first}only:${last}`);
    if (words.length > 2 && words.slice(1).includes("of")) found.add(`${first}has of`);
  });
  found.add(`characters:${Math.min([...e.traditional].length, 4)}`);
  return [...found];
}

const LEARNED = ["noun", "verb", "adjective", "adverb", "pronoun", "number", "measure word", "preposition", "conjunction", "particle", "interjection"] as const;

/** Finds how strongly each sign points to each use, by going over the known words until the answers fit (logistic regression). */
export function learnUses(known: { entry: RawEntry; uses: Uses }[], english: EnglishKinds): (e: RawEntry) => Uses {
  const weights = new Map<string, Float64Array>();
  const zero = () => new Float64Array(LEARNED.length);
  const base = zero();
  const examples = known.map(({ entry, uses }) => ({ signs: signs(entry, english), uses: LEARNED.map((u) => (uses.includes(u) ? 1 : 0)) }));
  const counts = new Map<string, number>();
  for (const { signs } of examples) for (const s of signs) counts.set(s, (counts.get(s) ?? 0) + 1);
  // A sign seen once or twice says more about chance than about grammar.
  for (const e of examples) e.signs = e.signs.filter((s) => counts.get(s)! >= 3);
  const chance = (list: string[], u: number) => {
    let sum = base[u];
    for (const s of list) sum += weights.get(s)?.[u] ?? 0;
    return 1 / (1 + Math.exp(-sum));
  };
  for (let round = 0; round < 12; round++) {
    const step = 0.25 / (1 + round * 0.4);
    // The order is mixed the same way every time, so the same words always give the same result.
    for (let i = 0; i < examples.length; i++) {
      const { signs, uses } = examples[(i * 7919 + round * 104729) % examples.length];
      for (let u = 0; u < LEARNED.length; u++) {
        const error = uses[u] - chance(signs, u);
        base[u] += step * error * 0.2;
        for (const s of signs) {
          let w = weights.get(s);
          if (!w) weights.set(s, (w = zero()));
          w[u] += step * (error - 0.004 * w[u]);
        }
      }
    }
  }
  return (entry) => {
    const text = entry.english.join("; ");
    if (/\(idiom\)|\(proverb\)/.test(text)) return ["idiom"];
    if (/^[A-Z]/.test(entry.pinyin)) return ["proper noun"];
    // Things said as a whole: "Good morning!", "you're welcome".
    if (/^[^;(]*[!?]\s*$|^(hello|goodbye|good (morning|afternoon|evening|night)|you're welcome|thank you|excuse me|no problem)\b/i.test(entry.english[0])) return ["phrase"];
    const list = signs(entry, english);
    const ranked = LEARNED.map((use, u) => ({ use, p: chance(list, u) })).sort((a, b) => b.p - a.p);
    if (ranked[0].p < 0.45) return [];
    return ranked.filter((r, i) => i === 0 || (i === 1 && r.p > 0.6)).map((r) => r.use);
  };
}
