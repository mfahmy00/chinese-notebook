import { pinyinKey, toBopomofo, toToneMarks } from "./sounds.ts";

export type Reading = { pinyin: string; bopomofo: string };

export type Card = Reading & {
  id: string;
  traditional: string;
  simplified: string;
  english: string[];
  /** Present when Taiwan says the word differently, e.g. 垃圾: lā jī / lè sè. */
  taiwan?: Reading;
  /** Other ways the same characters are read: 行 xíng is also háng. */
  otherReadings: string[];
  measureWords: string[];
  /** Empty when neither the vocabulary list nor the definition tells us; the AI fills those in. */
  partsOfSpeech: PartOfSpeech[];
  /** HSK 3.0 level, 7 meaning 7–9. */
  level?: number;
  /** Rank in everyday use: 1 is the most common word. */
  frequency?: number;
};

export const PARTS_OF_SPEECH = [
  "noun", "verb", "adjective", "adverb", "pronoun", "number", "measure word",
  "preposition", "conjunction", "particle", "interjection", "phrase", "idiom", "proper noun", "sentence",
] as const;
export type PartOfSpeech = (typeof PARTS_OF_SPEECH)[number];

export type RawEntry = { traditional: string; simplified: string; pinyin: string; english: string[] };
export type WordStats = Record<string, { frequency: number; pos: string[]; level?: number }>;

export type InputKind = "characters" | "bopomofo" | "pinyin" | "english";
export type LookupResult = {
  kind: InputKind;
  cards: Card[];
  /** False for an English phrase the dictionary only mentions: "how are you" is part of "How are you getting by?", but no word means it. */
  exact: boolean;
  /** "women" is an English word and also the pinyin of 我們: the second reading goes here. */
  alsoAsPinyin: Card[];
};

const HSK_POS: Record<string, PartOfSpeech> = {
  n: "noun", s: "noun", t: "noun", tg: "noun", f: "noun", v: "verb", a: "adjective", b: "adjective", z: "adjective",
  d: "adverb", r: "pronoun", m: "number", mq: "number", q: "measure word", qv: "measure word", qt: "measure word",
  p: "preposition", c: "conjunction", cc: "conjunction", u: "particle", y: "particle",
  e: "interjection", o: "interjection", l: "phrase",
};

export function detectInput(text: string): InputKind {
  if (/\p{Script=Han}/u.test(text)) return "characters";
  if (/\p{Script=Bopomofo}/u.test(text)) return "bopomofo";
  if (/[a-zü:][1-5](\s|[a-z]|$)/i.test(text) || /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i.test(text)) return "pinyin";
  return "english";
}

function partsOfSpeech(raw: RawEntry, stats: WordStats[string] | undefined): PartOfSpeech[] {
  const text = raw.english.join("; ");
  if (/\(idiom\)/.test(text)) return ["idiom"];
  if (/^[A-Z]/.test(raw.pinyin)) return ["proper noun"];
  const listed = [...new Set((stats?.pos ?? []).flatMap((p) => HSK_POS[p] ?? []))];
  if (listed.length) return listed;
  if (/^(\([^)]*\) )?to /.test(raw.english[0] ?? "")) return ["verb"];
  if (raw.english.every((e) => /^classifier for/.test(e))) return ["measure word"];
  return [];
}

const reading = (numbered: string): Reading => ({ pinyin: toToneMarks(numbered), bopomofo: toBopomofo(numbered) });

/** English definitions compared without "to", articles or bracketed remarks: "(coll.) to eat" → "eat". */
const plain = (s: string) =>
  s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}' -]/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/^(to be|to|a|an|the) (?=.)/, "");

/** Not worth offering on their own when a phrase is split up. */
const FILLER = new Set(["a", "an", "the", "to", "of", "is", "are", "am", "do", "does", "be"]);

const IRREGULAR: Record<string, string> = {
  women: "woman", men: "man", children: "child", feet: "foot", teeth: "tooth", mice: "mouse",
};

const MINOR = /^(old |erhua |archaic |japanese )?variant of|^surname |^used in |^see |\((literary|dialect|old|archaic|slang|bound form|classical)\b/i;

export class Dictionary {
  readonly #entries: RawEntry[];
  #byBopomofo?: Map<string, RawEntry[]>;
  readonly #stats: WordStats;
  readonly #byCharacters = new Map<string, RawEntry[]>();
  readonly #byPinyin = new Map<string, RawEntry[]>();
  readonly #byEnglishWord = new Map<string, Set<RawEntry>>();

  /** Reads the two files made by scripts/build-dictionary.ts. */
  static fromFiles(tsv: string, stats: WordStats): Dictionary {
    const entries = tsv.split("\n").map((line) => {
      const [traditional, simplified, pinyin, english] = line.split("\t");
      return { traditional, simplified: simplified || traditional, pinyin, english: english.split("/") };
    });
    return new Dictionary(entries, stats);
  }

  constructor(entries: RawEntry[], stats: WordStats) {
    this.#entries = entries;
    this.#stats = stats;
    const add = (map: Map<string, RawEntry[]>, key: string, e: RawEntry) => {
      const list = map.get(key);
      if (list) list.push(e);
      else map.set(key, [e]);
    };
    for (const e of entries) {
      add(this.#byCharacters, e.traditional, e);
      if (e.simplified !== e.traditional) add(this.#byCharacters, e.simplified, e);
      add(this.#byPinyin, pinyinKey(e.pinyin).letters, e);
      for (const word of new Set(e.english.flatMap((g) => plain(g).split(" ")))) {
        const set = this.#byEnglishWord.get(word);
        if (set) set.add(e);
        else this.#byEnglishWord.set(word, new Set([e]));
      }
    }
  }

  lookup(text: string, limit = 8): LookupResult {
    const query = text.trim();
    const kind = detectInput(query);
    if (!query) return { kind, cards: [], alsoAsPinyin: [], exact: true };
    const cards = (list: RawEntry[]) => list.slice(0, limit).map((e) => this.#card(e));
    if (kind === "characters") return { kind, cards: cards(this.#common(this.#byCharacters.get(query) ?? [])), alsoAsPinyin: [], exact: true };
    if (kind === "bopomofo") return { kind, cards: cards(this.#searchBopomofo(query)), alsoAsPinyin: [], exact: true };
    const asPinyin = this.#searchPinyin(query);
    if (kind === "pinyin") return { kind, cards: cards(asPinyin), alsoAsPinyin: [], exact: true };
    const asEnglish = this.#searchEnglish(query);
    if (!asEnglish.length && asPinyin.length) return { kind: "pinyin", cards: cards(asPinyin), alsoAsPinyin: [], exact: true };
    return { kind, cards: cards(asEnglish), alsoAsPinyin: cards(asPinyin), exact: !plain(query).includes(" ") || this.#means(plain(query)) };
  }

  /** Every reading of an exact word, in either script. */
  readings(word: string): Card[] {
    return this.#common(this.#byCharacters.get(word) ?? []).map((e) => this.#card(e));
  }

  /** The word with exactly this id. */
  byId(id: string): Card | undefined {
    return this.readings(id.split("|")[0]).find((c) => c.id === id);
  }

  /** Splits text that has no entry of its own into the longest pieces that do: 我喝水 → 我, 喝, 水. */
  breakDown(text: string): string[] {
    const chinese = detectInput(text) === "characters";
    const parts = chinese ? [...text] : plain(text).split(" ");
    const known = (piece: string) => (chinese ? this.#byCharacters.has(piece) : this.#means(piece));
    const pieces: string[] = [];
    let start = 0;
    while (start < parts.length) {
      let end = Math.min(parts.length, start + 8);
      let piece = parts.slice(start, end).join(chinese ? "" : " ");
      while (end > start && !known(piece)) {
        end--;
        piece = parts.slice(start, end).join(chinese ? "" : " ");
      }
      if (piece && !FILLER.has(piece) && !pieces.includes(piece)) pieces.push(piece);
      start = Math.max(end, start + 1);
    }
    return pieces;
  }

  /**
   * Divides Chinese into dictionary words, preferring few and common ones: 說中文 is 說 and 中文, not 說中 and 文.
   * Characters the dictionary lacks stand alone.
   */
  segment(chinese: string): string[] {
    const chars = [...chinese];
    const cost = (word: string, length: number) => {
      const entries = this.#byCharacters.get(word);
      if (!entries) return length === 1 ? 60 : Infinity;
      return Math.min(length > 1 ? 35 : 50, 50 - Math.max(...entries.map((e) => this.#commonness(e))));
    };
    const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
    for (let end = 1; end <= chars.length; end++) {
      best[end] = { cost: Infinity, from: end - 1 };
      for (let from = Math.max(0, end - 8); from < end; from++) {
        const total = best[from].cost + cost(chars.slice(from, end).join(""), end - from);
        if (total < best[end].cost) best[end] = { cost: total, from };
      }
    }
    const words: string[] = [];
    for (let end = chars.length; end > 0; end = best[end].from) words.unshift(chars.slice(best[end].from, end).join(""));
    return words;
  }

  /** Whether some word plainly has this English meaning: "to go home (in a ceremonial procession)" doesn't count for "go home". */
  #means(english: string): boolean {
    const [first, ...rest] = english.split(" ").map((w) => this.#byEnglishWord.get(w));
    if (!first || rest.some((s) => !s)) return false;
    for (const e of first) {
      if (e.english.some((g) => !g.includes("(") && g.split(/[;,]/).some((part) => plain(part) === english))) return true;
    }
    return false;
  }

  #otherReadings(e: RawEntry): string[] {
    const mine = toToneMarks(e.pinyin.toLowerCase());
    const all = (this.#byCharacters.get(e.traditional) ?? [])
      .filter((o) => o.traditional === e.traditional)
      .map((o) => toToneMarks(o.pinyin.toLowerCase()));
    return [...new Set(all)].filter((p) => p !== mine);
  }

  #card(e: RawEntry): Card {
    const stats = this.#stats[e.simplified];
    const measures = e.english.flatMap((g) => g.match(/CL:([^)]+)/)?.[1].split(",") ?? []);
    const taiwan = e.english.map((g) => g.match(/^Taiwan pr\. \[([^\]]+)\]/)?.[1]).find(Boolean);
    const english = e.english.filter((g) => !g.startsWith("CL:") && !/^Taiwan pr\. \[/.test(g)).map((g) => g.replace(/\s*\(CL:[^)]+\)/, ""));
    return {
      id: `${e.traditional}|${e.simplified}|${e.pinyin}`,
      traditional: e.traditional,
      simplified: e.simplified,
      ...reading(e.pinyin),
      english,
      ...(taiwan ? { taiwan: reading(taiwan) } : {}),
      otherReadings: this.#otherReadings(e),
      measureWords: [...new Set(measures.map((m) => m.split(/[|[]/)[0]))],
      partsOfSpeech: partsOfSpeech({ ...e, english }, stats),
      ...(stats?.level ? { level: stats.level } : {}),
      ...(stats ? { frequency: stats.frequency } : {}),
    };
  }

  /** 0 for words outside the vocabulary list, up to 40 for the most common. */
  #commonness(e: RawEntry): number {
    const rank = this.#stats[e.simplified]?.frequency;
    return rank ? Math.max(0, 40 - 8 * Math.log10(rank)) : 0;
  }

  #common(list: RawEntry[]): RawEntry[] {
    const score = (e: RawEntry) => this.#commonness(e) + Math.min(e.english.length, 8) - (MINOR.test(e.english[0]) ? 20 : 0) - (/^[A-Z]/.test(e.pinyin) ? 15 : 0);
    return [...list].sort((a, b) => score(b) - score(a));
  }

  #searchPinyin(query: string): RawEntry[] {
    const { letters, tones } = pinyinKey(query);
    const hits = this.#byPinyin.get(letters) ?? [];
    return this.#common(tones ? hits.filter((e) => pinyinKey(e.pinyin).tones === tones) : hits);
  }

  #searchBopomofo(query: string): RawEntry[] {
    const key = (s: string) => s.replace(/[\sˉ]/g, "");
    // Built on the first bopomofo search, since most visits never need it.
    if (!this.#byBopomofo) {
      this.#byBopomofo = new Map();
      for (const e of this.#entries) {
        const k = key(toBopomofo(e.pinyin));
        const list = this.#byBopomofo.get(k);
        if (list) list.push(e);
        else this.#byBopomofo.set(k, [e]);
      }
    }
    return this.#common(this.#byBopomofo.get(key(query)) ?? []);
  }

  #searchEnglish(query: string): RawEntry[] {
    const wanted = plain(query);
    if (!wanted) return [];
    // Definitions are written in the singular, so "women" also has to look for "woman".
    const singular = IRREGULAR[wanted] ?? wanted.replace(/(?<=[^s])s$/, "");
    const found = this.#searchExactEnglish(wanted);
    if (singular === wanted) return found.map((s) => s.e);
    const merged = [...found, ...this.#searchExactEnglish(singular)].sort((a, b) => b.score - a.score);
    return [...new Set(merged.map((s) => s.e))];
  }

  #searchExactEnglish(wanted: string): { e: RawEntry; score: number }[] {
    const sets = wanted.split(" ").map((w) => this.#byEnglishWord.get(w));
    if (sets.some((s) => !s)) return [];
    const phrase = ` ${wanted} `;
    const scored: { e: RawEntry; score: number }[] = [];
    for (const e of sets[0]!) {
      if (!sets.every((s) => s!.has(e))) continue;
      let best = 0;
      // Commonness is counted per character, so a rare reading must not borrow it: 那 nà is common, 那 nuó "beautiful" is not.
      const commonness = MINOR.test(e.english[0]) ? 0 : this.#commonness(e);
      e.english.forEach((gloss, i) => {
        // An exact meaning beats a mention, and a word's first meaning beats its sixth.
        const exact = gloss.split(/[;,]/).some((part) => plain(part) === wanted);
        const mentioned = ` ${plain(gloss)} `.includes(phrase);
        if (!exact && !mentioned) return;
        const minor = MINOR.test(gloss);
        // "hello (when answering the phone)" is a narrower answer to "hello" than plain "hello".
        const narrowed = exact && !minor && /\((when|used|as) /.test(gloss);
        const score = (exact ? 100 : 30) - 6 * i - (minor ? 40 : 0) - (narrowed ? 30 : 0) + (minor ? 0 : commonness);
        if (score > best) best = score;
      });
      if (best > 0) scored.push({ e, score: best });
    }
    return scored.sort((a, b) => b.score - a.score);
  }
}
