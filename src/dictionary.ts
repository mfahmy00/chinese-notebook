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
  /** The most usual first. Empty when its definition doesn't tell; the AI fills those in. */
  partsOfSpeech: PartOfSpeech[];
  /** Level 1 to 7 in Taiwan's official word list (TBCL), which the TOCFL exam follows. Missing for words not on it. */
  level?: number;
  /** Rank in everyday use: 1 is the most common word. */
  frequency?: number;
};

export const PARTS_OF_SPEECH = [
  "noun", "verb", "adjective", "adverb", "pronoun", "number", "measure word",
  "preposition", "conjunction", "particle", "interjection", "phrase", "idiom", "proper noun", "sentence",
] as const;
export type PartOfSpeech = (typeof PARTS_OF_SPEECH)[number];

export type RawEntry = { traditional: string; simplified: string; pinyin: string; english: string[]; uses?: string; level?: string };
export type WordStats = Record<string, { frequency: number }>;

export type InputKind = "characters" | "bopomofo" | "pinyin" | "english";
export type LookupResult = {
  kind: InputKind;
  cards: Card[];
  /** False for an English phrase the dictionary only mentions: "how are you" is part of "How are you getting by?", but no word means it. */
  exact: boolean;
  /** "women" is an English word and also the pinyin of 我們: the second reading goes here. */
  alsoAsPinyin: Card[];
};

/** How uses are written in the dictionary file: "nv" is noun and verb. They are worked out when the app is built (src/uses.ts). */
export const USE_CODES: Record<string, PartOfSpeech> = {
  n: "noun", v: "verb", a: "adjective", d: "adverb", r: "pronoun", m: "number", q: "measure word", p: "preposition",
  c: "conjunction", u: "particle", e: "interjection", h: "phrase", i: "idiom", z: "proper noun",
};

export function detectInput(text: string): InputKind {
  if (/\p{Script=Han}/u.test(text)) return "characters";
  if (/\p{Script=Bopomofo}/u.test(text)) return "bopomofo";
  if (/[a-zü:][1-5](\s|[a-z]|$)/i.test(text) || /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i.test(text)) return "pinyin";
  return "english";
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

/** An entry that only points to another spelling: "variant of 家具[jia1 ju4]". */
const ONLY_VARIANT = /^(?:old |erhua |archaic )?variant of ([^|[\s,]+)(?:\|[^[\s]+)?\[([^\]]+)\]$/;
export const LEVELS = 7;
const DAILY_USES: PartOfSpeech[] = ["noun", "verb", "adjective", "adverb", "idiom"];
const idOf = (e: RawEntry) => `${e.traditional}|${e.simplified}|${e.pinyin}`;

export class Dictionary {
  readonly #entries: RawEntry[];
  #decks?: string[][];
  /** Words that can be the word of the day, by level. */
  readonly #pools = new Map<number, Card[]>();
  #byBopomofo?: Map<string, RawEntry[]>;
  readonly #stats: WordStats;
  readonly #byCharacters = new Map<string, RawEntry[]>();
  readonly #byPinyin = new Map<string, RawEntry[]>();
  readonly #byEnglishWord = new Map<string, Set<RawEntry>>();

  /** Reads the two files made by scripts/build-dictionary.ts. */
  static fromFiles(tsv: string, stats: WordStats): Dictionary {
    const entries = tsv.split("\n").map((line) => {
      const [traditional, simplified, pinyin, english, uses, level] = line.split("\t");
      return { traditional, simplified: simplified || traditional, pinyin, english: english.split("/"), uses, level };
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

  /** Every character that words are written with, in traditional form. */
  characters(): string[] {
    return [...new Set(this.#entries.flatMap((e) => [...e.traditional].filter((c) => /\p{Script=Han}/u.test(c))))];
  }

  /** The word with exactly this id. */
  byId(id: string): Card | undefined {
    return this.readings(id.split("|")[0]).find((c) => c.id === id);
  }

  /**
   * The words of each level, most common first: decks()[0] is level 1. A word with two spellings of the same meaning, such as
   * 臺灣 and 台灣, comes once.
   */
  decks(): string[][] {
    return (this.#decks ??= this.#makeDecks());
  }

  #makeDecks(): string[][] {
    const decks: string[][] = Array.from({ length: LEVELS }, () => []);
    const seen = new Set<string>();
    const ranked = new Set<string>();
    const ranks = new Map<string, number>();
    const spelling = (e: RawEntry) => (ONLY_VARIANT.test(e.english[0]) ? 2 : e.traditional.includes("裏") ? 1 : 0);
    const words = this.#entries.filter((e) => e.level).sort((a, b) => Number(a.level) - Number(b.level) || spelling(a) - spelling(b));
    for (const e of words) {
      const key = `${e.simplified}|${e.pinyin}|${this.#meanings(e)[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      decks[Number(e.level) - 1].push(idOf(e));
      // How common a word is counts its characters, whichever way they are read. The easiest reading is nearly always the usual one, so
      // the others, such as 好 hào, step back.
      ranks.set(idOf(e), (this.#stats[e.simplified]?.frequency ?? 1e6) + (ranked.has(e.simplified) ? 2000 : 0));
      ranked.add(e.simplified);
    }
    for (const deck of decks) deck.sort((a, b) => ranks.get(a)! - ranks.get(b)!);
    return decks;
  }

  /**
   * One word for each day, the same on every device, with none repeated until all have had a turn. `day` is any count that goes up
   * by one a day.
   */
  wordOfTheDay(day: number, level: number): Card | undefined {
    let pool = this.#pools.get(level);
    if (!pool) {
      const ids = this.decks()[level - 1] ?? [];
      // A particle or a lone character says little without a sentence around it.
      pool = ids.flatMap((id) => this.byId(id) ?? []).filter((c) => [...c.traditional].length > 1 && !MINOR.test(c.english[0]) && c.partsOfSpeech.some((p) => DAILY_USES.includes(p)));
      this.#pools.set(level, pool);
    }
    // A step that shares no factor with the number of words visits each of them once, far from the one before.
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    let step = Math.floor(pool.length * 0.618) || 1;
    while (gcd(step, pool.length) > 1) step++;
    return pool[(((day % pool.length) + pool.length) * step) % pool.length];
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

  /** What an entry means. One that only points to another spelling borrows that word's meanings. */
  #meanings(e: RawEntry): string[] {
    const [, word, pinyin] = e.english.every((g) => ONLY_VARIANT.test(g)) ? e.english[0].match(ONLY_VARIANT)! : [];
    const target = word && this.#byCharacters.get(word)?.find((o) => o.traditional === word && o.pinyin === pinyin && !ONLY_VARIANT.test(o.english[0]));
    return target ? [...target.english, ...e.english] : e.english;
  }

  #card(e: RawEntry): Card {
    const stats = this.#stats[e.simplified];
    const meanings = this.#meanings(e);
    const measures = meanings.flatMap((g) => g.match(/CL:([^)]+)/)?.[1].split(",") ?? []);
    const taiwan = meanings.map((g) => g.match(/^Taiwan pr\. \[([^\]]+)\]/)?.[1]).find(Boolean);
    const english = meanings.filter((g) => !g.startsWith("CL:") && !/^Taiwan pr\. \[/.test(g)).map((g) => g.replace(/\s*\(CL:[^)]+\)/, ""));
    return {
      id: idOf(e),
      traditional: e.traditional,
      simplified: e.simplified,
      ...reading(e.pinyin),
      english,
      ...(taiwan ? { taiwan: reading(taiwan) } : {}),
      otherReadings: this.#otherReadings(e),
      measureWords: [...new Set(measures.map((m) => m.split(/[|[]/)[0]))],
      partsOfSpeech: [...(e.uses ?? "")].flatMap((code) => USE_CODES[code] ?? []),
      ...(e.level ? { level: Number(e.level) } : {}),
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
