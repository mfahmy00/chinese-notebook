import { type Card, PARTS_OF_SPEECH, type PartOfSpeech } from "./dictionary.ts";
import { type Allowance, doneToday, fromOld, type Grade, type OldPacked, pack, type Packed, type Review, type Reviewed, schedule, unpack } from "./review.ts";
import type { Sorting, Suggestion } from "./prompts.ts";
import { pinyinKey } from "./sounds.ts";

export const TOPICS = [
  "everyday basics", "food & drink", "home", "family & people", "body & health", "feelings",
  "travel & transport", "places", "work & money", "school & study", "technology", "nature & weather",
  "animals", "time & numbers", "shopping & clothes", "hobbies & sports", "culture & society",
] as const;
export type Topic = (typeof TOPICS)[number];

/** One word of a phrase. There is no id when the dictionary couldn't confirm it. */
export type Part = { text: string; pinyin: string; bopomofo: string; id: string | null; meaning: string };

/** Something in a phrase worth a lesson, such as "想 + verb". */
export type GrammarPoint = { point: string; brief: string };

export type Lesson = {
  point: string;
  /** When it was written. A lesson rewritten after your feedback replaces the older one everywhere. */
  at?: string;
  /** The pattern as a formula: "subject + 想 + verb". */
  structure: string;
  explanation: string[];
  /** How it differs from English. */
  english: string;
  examples: Suggestion[];
  mistakes: { wrong: string; right: string; why: string }[];
};

/** A word or a whole phrase. Both are saved, sorted and quizzed the same way. */
export type SavedWord = {
  card: Card;
  topics: Topic[];
  /** Who chose the topics. AI never changes what you chose, including choosing none. */
  topicsBy?: "ai" | "you";
  /** The words a phrase is made of. Missing for a single word. */
  parts?: Part[];
  /** When AI last wrote this phrase's details. Between two devices, the later version wins. */
  improved?: string;
  /** When to use it. */
  note?: string;
  /** The phrase in English, word for word, to show how the Chinese is built. */
  literal?: string;
  grammar?: GrammarPoint[];
  partsOfSpeech: PartOfSpeech[];
  /** Everything typed that led here, oldest first. Its length is how often the word was looked up. */
  searches: { query: string; at: string }[];
  /** When you last changed its categories. Between two devices, the later change wins. */
  changed?: string;
  /** Missing until the word's first quiz. */
  review?: Review;
};

/** Whether AI has already written this phrase's details. Those saved before `improved` was noted are known by what they contain. */
export const isInDepth = (word: SavedWord) => Boolean(word.improved || word.literal || word.grammar?.length);

/** Stands for "no category yet" when browsing. */
export const UNSORTED = "unsorted";
export type SortBy = "recent" | "most" | "pinyin" | "level";
/** A level is "1" to "7", or UNSORTED for words not on Taiwan's list. */
export type Browse = { topic?: string; use?: string; level?: string; sort?: SortBy };
const LEVELS = ["1", "2", "3", "4", "5", "6", "7"];

type Saved = { version: 1; words: SavedWord[]; lessons?: Lesson[]; removed?: Record<string, string>; studied?: Record<string, Packed | OldPacked>; undone?: Record<string, number[]>; chosen?: Record<string, number> };

/** A word's progress just before an answer, for taking that answer back. */
export type Before = { review?: Review; studied?: Packed };
const seconds = (review: Review) => Math.floor(Date.parse(review.last) / 1000);
const UNDONE_FOR = 60 * 86_400;

/** The word collection. It holds no file or database code, so the same class works on a phone, web page or server. */
export class Notebook {
  readonly #words = new Map<string, SavedWord>();
  readonly #lessons = new Map<string, Lesson>();
  /** When each word was removed, so another device removes it too instead of bringing it back. */
  readonly #removed = new Map<string, string>();
  /** Words studied with flashcards. They needn't be in the notebook, which holds only what you chose to keep. */
  readonly #studied = new Map<string, Packed>();
  /** Answers taken back, by the second they were given. Another device may already have one, and would otherwise bring it back. */
  readonly #undone = new Map<string, number[]>();
  /** New flashcards picked to come next, by the second that was done. Below zero when it was taken back, so another device lets go of it too. */
  readonly #chosen = new Map<string, number>();

  /** Saves a word, or adds another search to one already saved. The user's own categories are never overwritten. */
  record(query: string, card: Card, at: Date = new Date()): SavedWord {
    const search = { query: query.trim(), at: at.toISOString() };
    const existing = this.#words.get(card.id);
    if (existing) {
      existing.searches.push(search);
      if (!existing.partsOfSpeech.length) existing.partsOfSpeech = [...card.partsOfSpeech];
      return existing;
    }
    const word: SavedWord = { card, topics: [], partsOfSpeech: [...card.partsOfSpeech], searches: [search] };
    const studied = this.#studied.get(card.id);
    if (studied) word.review = unpack(studied);
    this.#words.set(card.id, word);
    return word;
  }

  get(id: string): SavedWord | undefined {
    return this.#words.get(id);
  }

  /** All words, most recently looked up first. */
  words(): SavedWord[] {
    const last = (w: SavedWord) => w.searches.at(-1)!.at;
    return [...this.#words.values()].sort((a, b) => last(b).localeCompare(last(a)));
  }

  /** Every search ever made, newest first. */
  history(): { query: string; at: string; id: string }[] {
    return [...this.#words.values()]
      .flatMap((w) => w.searches.map((s) => ({ ...s, id: w.card.id })))
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  categorize(id: string, change: { topics?: Topic[]; partsOfSpeech?: PartOfSpeech[] }, at: Date = new Date()): SavedWord {
    const word = this.#words.get(id);
    if (!word) throw new Error(`"${id}" is not in the notebook`);
    for (const t of change.topics ?? []) if (!TOPICS.includes(t)) throw new Error(`Unknown topic: ${t}`);
    for (const p of change.partsOfSpeech ?? []) if (!PARTS_OF_SPEECH.includes(p)) throw new Error(`Unknown part of speech: ${p}`);
    if (change.topics) {
      word.topics = [...new Set(change.topics)];
      word.topicsBy = "you";
    }
    if (change.partsOfSpeech) word.partsOfSpeech = [...new Set(change.partsOfSpeech)];
    word.changed = at.toISOString();
    return word;
  }

  /** Saves something the AI suggested, already sorted. */
  recordSuggestion(query: string, suggestion: Suggestion, at: Date = new Date()): SavedWord {
    this.record(query, suggestion.card, at);
    return this.enrich(suggestion, at)!;
  }

  /** Adds what a suggestion knows to a phrase already saved, without counting it as looked up again. */
  enrich({ card, parts, note, literal, grammar, topics }: Suggestion, at: Date = new Date()): SavedWord | undefined {
    const word = this.#words.get(card.id);
    if (!word) return undefined;
    // AI knows more about a phrase than a plain translation does, so it may replace one, but not the other way round.
    const fromAi = Boolean(literal || grammar.length);
    if (parts.length && (fromAi || !isInDepth(word))) {
      Object.assign(word, { card, parts });
      if (note) word.note = note;
      if (fromAi) Object.assign(word, { literal, grammar, improved: at.toISOString() });
    }
    if (topics.length && !word.topics.length && !word.topicsBy) Object.assign(word, { topics: [...topics], topicsBy: "ai" });
    return word;
  }

  /** Words nobody has sorted yet, newest first. */
  toSort(): SavedWord[] {
    return this.words().filter((w) => !w.topics.length && !w.topicsBy);
  }

  /** Fills in what is missing. If you sorted a word while the AI was thinking, yours stays. */
  applySorting(sorted: Sorting[]): void {
    for (const { id, topics, partsOfSpeech } of sorted) {
      const word = this.#words.get(id);
      if (!word) continue;
      if (!word.partsOfSpeech.length) word.partsOfSpeech = partsOfSpeech;
      if (!word.topics.length && !word.topicsBy) Object.assign(word, { topics, topicsBy: "ai" });
    }
  }

  /**
   * Brings saved words up to date with a better dictionary. Uses you chose yourself stay: they are known by differing from what the
   * dictionary said when the word was saved. Tells whether anything changed.
   */
  refresh(cards: Card[]): boolean {
    let changed = false;
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
    for (const card of cards) {
      const word = this.#words.get(card.id);
      if (!word || word.parts || JSON.stringify(word.card) === JSON.stringify(card)) continue;
      const untouched = same(word.partsOfSpeech, word.card.partsOfSpeech) || (!word.card.partsOfSpeech.length && !word.changed);
      if (untouched && card.partsOfSpeech.length) word.partsOfSpeech = [...card.partsOfSpeech];
      word.card = card;
      changed = true;
    }
    return changed;
  }

  /** Every grammar point in the saved phrases, with the phrases that use it. */
  grammar(): Map<string, SavedWord[]> {
    const points = new Map<string, SavedWord[]>();
    for (const word of this.words()) {
      for (const { point } of word.grammar ?? []) points.set(point, [...(points.get(point) ?? []), word]);
    }
    return points;
  }

  lesson(point: string): Lesson | undefined {
    return this.#lessons.get(point);
  }

  saveLesson(lesson: Lesson, at: Date = new Date()): void {
    this.#lessons.set(lesson.point, { ...lesson, at: at.toISOString() });
  }

  /** Records a quiz answer and decides when the word comes back. */
  grade(id: string, grade: Grade, at: Date = new Date(), retention?: number): SavedWord {
    const word = this.#words.get(id);
    if (!word) throw new Error(`"${id}" is not in the notebook`);
    word.review = schedule(id, this.progress(id), grade, at, retention);
    return word;
  }

  /** How well a word is known, whether from quizzes, flashcards or both. The latest answer counts. */
  progress(id: string): Reviewed {
    const word = this.#words.get(id);
    const packed = this.#studied.get(id);
    const studied = packed && unpack(packed);
    const review = studied && studied.last > (word?.review?.last ?? "") ? studied : word?.review ?? studied;
    const chosen = this.#chosen.get(id) ?? 0;
    return { ...(review ? { review } : chosen > 0 ? { chosen } : {}), ...(word ? { searches: word.searches } : {}) };
  }

  /** Picks a new word to come first in the next round of flashcards, or takes that back. */
  choose(id: string, on: boolean, at: Date = new Date()): void {
    const second = Math.floor(at.getTime() / 1000);
    // Always later than the choice it replaces, even within the same second.
    this.#chosen.set(id, Math.max(second, Math.abs(this.#chosen.get(id) ?? 0) + 1) * (on ? 1 : -1));
  }

  /** Records a flashcard answer. A word that is also in the notebook has it count there too. */
  study(id: string, grade: Grade, at: Date = new Date(), retention?: number): Review {
    const review = schedule(id, this.progress(id), grade, at, retention);
    this.#studied.set(id, pack(review));
    const word = this.#words.get(id);
    if (word) word.review = review;
    return review;
  }

  before(id: string): Before {
    const review = this.#words.get(id)?.review;
    const studied = this.#studied.get(id);
    return { ...(review ? { review } : {}), ...(studied ? { studied } : {}) };
  }

  /** Takes the last answer to a word back, on every device. */
  undo(id: string, before: Before): void {
    const { review } = this.progress(id);
    if (review) this.#undone.set(id, [...new Set([...this.#undone.get(id) ?? [], seconds(review)])].sort((a, b) => a - b));
    if (before.studied) this.#studied.set(id, before.studied);
    else this.#studied.delete(id);
    const word = this.#words.get(id);
    if (word && before.review) word.review = before.review;
    else if (word) {
      // It may have been added to the notebook since, and then it takes what the flashcards know.
      const studied = before.studied && unpack(before.studied);
      if (studied) word.review = studied;
      else delete word.review;
    }
  }

  /** How many known words come due at each moment, and whether more of them are the notebook's own. For the study reminder. */
  upcoming(): { due: Record<string, number>; mostlyMine: boolean } {
    const due: Record<string, number> = {};
    const now = new Date().toISOString();
    let [mine, others] = [0, 0];
    for (const id of new Set([...this.#words.keys(), ...this.#studied.keys()])) {
      const { review } = this.progress(id);
      if (!review) continue;
      due[review.due] = (due[review.due] ?? 0) + 1;
      if (review.due <= now) this.#words.has(id) ? mine++ : others++;
    }
    return { due, mostlyMine: mine > 0 && mine >= others };
  }

  /** What was done today, with flashcards or in quizzes. A word studied both ways counts where it was last answered. */
  doneToday(where: "cards" | "quizzes", now: Date): Allowance {
    const day = now.getTime() / 1000 - 2 * 86_400;
    if (where === "cards") return doneToday([...this.#studied.values()].filter(([last]) => last > day).map(unpack), now);
    return doneToday([...this.#words.values()].flatMap(({ card, review }) => (review && seconds(review) !== this.#studied.get(card.id)?.[0] ? [review] : [])), now);
  }

  /**
   * The words in one topic, one linguistic use, or both, with how many words each choice would show.
   * A word in two topics is found under both. UNSORTED finds words that have none.
   */
  browse({ topic, use, level, sort = "recent" }: Browse): { words: SavedWord[]; topics: Map<string, number>; uses: Map<string, number>; levels: Map<string, number> } {
    const inTopic = (w: SavedWord, name?: string) => name === undefined || (name === UNSORTED ? !w.topics.length : (w.topics as string[]).includes(name));
    const inUse = (w: SavedWord, name?: string) => name === undefined || (name === UNSORTED ? !w.partsOfSpeech.length : (w.partsOfSpeech as string[]).includes(name));
    // Phrases have no level of their own, so they are left out of the counting instead of being called unlisted.
    const inLevel = (w: SavedWord, name?: string) => name === undefined || (!w.parts && String(w.card.level ?? UNSORTED) === name);
    const all = this.words();
    const count = (names: readonly string[], chosen: string | undefined, matches: (w: SavedWord, name: string) => boolean) => {
      const counts = [...names, UNSORTED].map((name) => [name, all.filter((w) => matches(w, name)).length] as const);
      // An empty category is left out, unless it is the one being looked at.
      return new Map(counts.filter(([name, n]) => n > 0 || name === chosen));
    };
    const words = all.filter((w) => inTopic(w, topic) && inUse(w, use) && inLevel(w, level));
    if (sort === "most") words.sort((a, b) => b.searches.length - a.searches.length);
    if (sort === "level") words.sort((a, b) => (a.card.level ?? 9) - (b.card.level ?? 9));
    if (sort === "pinyin") {
      const key = (w: SavedWord) => pinyinKey(w.card.pinyin);
      words.sort((a, b) => key(a).letters.localeCompare(key(b).letters, "en") || key(a).tones.localeCompare(key(b).tones));
    }
    return {
      words,
      topics: count(TOPICS, topic, (w, name) => inTopic(w, name) && inUse(w, use) && inLevel(w, level)),
      uses: count(PARTS_OF_SPEECH, use, (w, name) => inUse(w, name) && inTopic(w, topic) && inLevel(w, level)),
      levels: count(LEVELS, level, (w, name) => inLevel(w, name) && inTopic(w, topic) && inUse(w, use)),
    };
  }

  /** Words you already know that share a character with this one: 電話 → 電腦, 說話. */
  related(id: string): { word: SavedWord; shared: string[] }[] {
    const target = this.#words.get(id);
    if (!target) return [];
    const characters = new Set(target.card.traditional);
    return this.words()
      .filter((w) => w !== target && w.card.traditional !== target.card.traditional)
      .map((word) => ({ word, shared: [...new Set(word.card.traditional)].filter((c) => characters.has(c)) }))
      .filter((r) => r.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length);
  }

  /**
   * Brings in another copy of the notebook, from a backup or another device. Nothing is lost or duplicated, a word removed on
   * either side goes unless it was used again afterwards, and both sides end up the same whichever way round they are merged.
   */
  merge(other: Notebook): void {
    for (const [id, theirs] of other.#undone) this.#undone.set(id, [...new Set([...this.#undone.get(id) ?? [], ...theirs])].sort((a, b) => a - b));
    const isUndone = (id: string, second: number) => this.#undone.get(id)?.includes(second) ?? false;
    for (const { card, review } of this.#words.values()) if (review && isUndone(card.id, seconds(review))) delete this.#words.get(card.id)!.review;
    for (const lesson of other.#lessons.values()) {
      const mine = this.#lessons.get(lesson.point);
      if (!mine || (lesson.at ?? "") > (mine.at ?? "")) this.#lessons.set(lesson.point, lesson);
    }
    for (const theirs of other.#words.values()) {
      const mine = this.#words.get(theirs.card.id);
      if (!mine) {
        const copy = structuredClone(theirs);
        if (copy.review && isUndone(copy.card.id, seconds(copy.review))) delete copy.review;
        this.#words.set(theirs.card.id, copy);
        continue;
      }
      const seen = new Set(mine.searches.map((s) => s.at + s.query));
      mine.searches.push(...theirs.searches.filter((s) => !seen.has(s.at + s.query)));
      mine.searches.sort((a, b) => a.at.localeCompare(b.at));
      const later = (theirs.changed ?? "") > (mine.changed ?? "");
      const same = theirs.changed === mine.changed;
      if (later || (same && !mine.topics.length && !mine.topicsBy)) {
        mine.topics = [...theirs.topics];
        if (theirs.topicsBy) mine.topicsBy = theirs.topicsBy;
        else delete mine.topicsBy;
      }
      if (later) {
        mine.partsOfSpeech = [...theirs.partsOfSpeech];
        mine.changed = theirs.changed;
      } else if (!mine.partsOfSpeech.length) mine.partsOfSpeech = [...theirs.partsOfSpeech];
      if ((theirs.improved ?? "") > (mine.improved ?? "")) {
        const { card, parts, note, literal, grammar, improved } = theirs;
        Object.assign(mine, { card, parts, note, literal, grammar, improved });
      }
      if (theirs.parts) mine.parts ??= theirs.parts;
      if (theirs.note) mine.note ??= theirs.note;
      if (theirs.literal) mine.literal ??= theirs.literal;
      if (theirs.grammar) mine.grammar ??= theirs.grammar;
      if (theirs.review && theirs.review.last > (mine.review?.last ?? "") && !isUndone(mine.card.id, seconds(theirs.review))) mine.review = { ...theirs.review };
    }
    for (const [id, [last]] of this.#studied) if (isUndone(id, last)) this.#studied.delete(id);
    for (const [id, theirs] of other.#studied) {
      if (isUndone(id, theirs[0])) continue;
      const mine = this.#studied.get(id);
      // Two answers in the same second are settled the same way on both sides.
      if (!mine || theirs[0] > mine[0] || (theirs[0] === mine[0] && String(theirs) > String(mine))) this.#studied.set(id, [...theirs]);
    }
    for (const [id, theirs] of other.#chosen) if (Math.abs(theirs) > Math.abs(this.#chosen.get(id) ?? 0)) this.#chosen.set(id, theirs);
    for (const [id, at] of other.#removed) if (at > (this.#removed.get(id) ?? "")) this.#removed.set(id, at);
    for (const [id, at] of this.#removed) {
      const word = this.#words.get(id);
      if (word && at >= word.searches.at(-1)!.at && at >= (word.changed ?? "")) this.#words.delete(id);
    }
  }

  remove(id: string, at: Date = new Date()): boolean {
    if (!this.#words.delete(id)) return false;
    this.#removed.set(id, at.toISOString());
    return true;
  }

  /** Undoes a removal, on every device. */
  putBack(word: SavedWord, at: Date = new Date()): void {
    this.#words.set(word.card.id, { ...word, changed: at.toISOString() });
    this.#removed.delete(word.card.id);
  }

  save(): string {
    // Once a word was begun, having picked it no longer matters.
    const chosen = [...this.#chosen].filter(([id]) => !this.#studied.has(id) && !this.#words.get(id)?.review);
    return JSON.stringify({ version: 1, words: [...this.#words.values()], ...(this.#lessons.size ? { lessons: [...this.#lessons.values()] } : {}), ...(this.#removed.size ? { removed: Object.fromEntries(this.#removed) } : {}), ...(this.#studied.size ? { studied: Object.fromEntries(this.#studied) } : {}), ...(this.#undone.size ? { undone: Object.fromEntries(this.#undone) } : {}), ...(chosen.length ? { chosen: Object.fromEntries(chosen) } : {}) } satisfies Saved);
  }

  /** The same text for the same content, whatever order it was added in. For telling whether two copies differ. */
  fingerprint(): string {
    const tidy = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(tidy)
        : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, tidy(v)]))
          : value;
    const data = JSON.parse(this.save()) as Saved;
    const by = (key: (x: any) => string) => (a: any, b: any) => (key(a) < key(b) ? -1 : 1);
    return JSON.stringify(tidy({ ...data, words: data.words.sort(by((w) => w.card.id)), lessons: data.lessons?.sort(by((l) => l.point)) }));
  }

  static load(json: string): Notebook {
    const data = JSON.parse(json) as Saved;
    if (!Array.isArray(data?.words)) throw new Error("This file is not a saved notebook");
    if (data.version !== 1) throw new Error(`This notebook was saved in an unknown format (version ${data.version})`);
    const notebook = new Notebook();
    // Words once had pictures. What was noted about them is left out, so two devices don't keep seeing a difference.
    for (const { picture, photo, noPicture, ...w } of data.words as (SavedWord & Record<"picture" | "photo" | "noPicture", unknown>)[]) notebook.#words.set(w.card.id, w.review ? { ...w, review: fromOld(w.review) } : w);
    for (const l of data.lessons ?? []) notebook.#lessons.set(l.point, l);
    for (const [id, at] of Object.entries(data.removed ?? {})) notebook.#removed.set(id, at);
    for (const [id, packed] of Object.entries(data.studied ?? {})) notebook.#studied.set(id, packed.length === 5 ? pack(unpack(packed)) : packed);
    for (const [id, at] of Object.entries(data.chosen ?? {})) notebook.#chosen.set(id, at);
    // Devices that haven't been opened for two months are no longer waited for.
    const longAgo = Date.now() / 1000 - UNDONE_FOR;
    for (const [id, all] of Object.entries(data.undone ?? {})) {
      const recent = all.filter((second) => second > longAgo);
      if (recent.length) notebook.#undone.set(id, recent);
    }
    return notebook;
  }
}
