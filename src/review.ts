import { BasicLearningStepsStrategy, type CardInput, type FSRS, fsrs, GenSeedStrategyWithCardId, Rating, State, StrategyMode } from "ts-fsrs";
import type { Card } from "./dictionary.ts";
import type { SavedWord } from "./notebook.ts";
import { pinyinKey } from "./sounds.ts";

/** Anki's four answers. "again" is forgotten; "hard" is remembered, but with effort. */
export type Grade = "again" | "hard" | "good" | "easy";
export const GRADES: Grade[] = ["again", "hard", "good", "easy"];

export type Review = {
  /** When the word should come back. */
  due: string;
  last: string;
  /** Days between the last review and the next. 0 while it is still being learned, when it comes back within minutes. */
  interval: number;
  /** "learning" is a new word, "relearning" one that was known and then forgotten, and "review" one that is known. */
  state: "learning" | "relearning" | "review";
  /** How far through the steps of 1 and 10 minutes a word being learned is. */
  step: number;
  /** How many days it takes until the chance of remembering drops to 90%. */
  stability: number;
  /** 1 for an easy word, up to 10. */
  difficulty: number;
  /** How often it was answered, and how often forgotten after it was known. */
  reps: number;
  lapses: number;
  /** The review day it was first answered, as a day number. Missing for words begun before this was noted. */
  first?: number;
};

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Anki's standard: a word comes back when the chance of remembering it has dropped to 90%. */
export const RETENTION = 0.9;
/**
 * Anki's scheduler, FSRS, with Anki's own settings: learn a new word in steps of 1 and 10 minutes, and vary longer gaps by a few days
 * so words learned together don't all come back together. The word itself decides how its gap varies, so the gap shown on a button is
 * the one it gets, on every device.
 */
const schedulers = new Map<number, FSRS>();
function anki(retention: number): FSRS {
  let made = schedulers.get(retention);
  if (!made) {
    made = fsrs({ request_retention: retention, enable_fuzz: true, learning_steps: ["1m", "10m"], relearning_steps: ["10m"] });
    made.useStrategy(StrategyMode.SEED, GenSeedStrategyWithCardId("id"));
    // In Anki, Hard repeats the step the word is on. The library would go back to a time between the first two.
    made.useStrategy(StrategyMode.LEARNING_STEPS, (settings, state, step) => {
      const answers = BasicLearningStepsStrategy(settings, state, step);
      return state === State.Learning && step > 0 ? { ...answers, [Rating.Hard]: { scheduled_minutes: 10, next_step: step } } : answers;
    });
    schedulers.set(retention, made);
  }
  return made;
}
const RATING = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy } as const;
const STATE = { learning: State.Learning, relearning: State.Relearning, review: State.Review } as const;

/** A review day runs from 4 a.m., so a late-night quiz still counts as today. */
function dayStart(at: Date): Date {
  const day = new Date(at);
  day.setHours(day.getHours() < 4 ? -20 : 4, 0, 0, 0);
  return day;
}

/** What reviewing needs to know. A flashcard's word may never have been looked up, so it can have no searches. */
export type Reviewed = Pick<SavedWord, "review"> & Partial<Pick<SavedWord, "searches">> & {
  /** When it was picked to be learned next, in seconds, while it is still new. */
  chosen?: number;
};

/** Looking a word up again after reviewing it is a sign it was forgotten. */
function lookedUpAgain(word: Reviewed): boolean {
  return Boolean(word.review && (word.searches?.at(-1)?.at ?? "") > word.review.last);
}

/** Being learned, or learned again after a slip. It is never left for another day: its next step can always be taken now, as in Anki. */
const isLearning = (word: Reviewed) => word.review?.interval === 0;

export function isDue(word: Reviewed, now: Date): boolean {
  return !word.review || isLearning(word) || lookedUpAgain(word) || word.review.due <= now.toISOString();
}

/** The start of a review day, some days after another moment. */
function daysAfter(at: Date, days: number): string {
  const day = dayStart(at);
  day.setDate(day.getDate() + days);
  return day.toISOString();
}

/** Review days are given to the scheduler as plain dates, so it counts them from 4 a.m. where the person is, like the rest of the app. */
function plainDate(at: Date): Date {
  const day = dayStart(at);
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 12));
}
/** The review day a moment belongs to, as a number that is the same on every device in the same place. */
const dayNumber = (at: Date) => Math.floor(plainDate(at).getTime() / DAY);
const round = (n: number, places: number) => Number(n.toFixed(places));

/** What an answer does to a word: Anki's scheduler decides. `id` only varies longer gaps a little. */
export function schedule(id: string, word: Reviewed, grade: Grade, now: Date, retention = RETENTION): Review {
  const old = word.review;
  const today = plainDate(now);
  const before = old && plainDate(new Date(old.last));
  const { card } = anki(retention).next({
    id, due: today, stability: old?.stability ?? 0, difficulty: old?.difficulty ?? 0, elapsed_days: 0, scheduled_days: old?.interval ?? 0,
    learning_steps: old?.step ?? 0, reps: old?.reps ?? 0, lapses: old?.lapses ?? 0, state: old ? STATE[old.state] : State.New,
    // A clock that was set back must not count as negative days.
    ...(before ? { last_review: before < today ? before : today } : {}),
  } as CardInput, today, RATING[grade]);
  const interval = card.scheduled_days;
  const first = old ? old.first : dayNumber(now);
  return {
    due: interval ? daysAfter(now, interval) : new Date(now.getTime() + card.due.getTime() - today.getTime()).toISOString(),
    last: now.toISOString(), interval, state: card.state === State.Review ? "review" : card.state === State.Learning ? "learning" : "relearning",
    step: card.learning_steps, stability: round(card.stability, 3), difficulty: round(card.difficulty, 3), reps: card.reps, lapses: card.lapses,
    ...(first !== undefined ? { first } : {}),
  };
}

/** How reviews were kept before the app used Anki's scheduler. */
export type OldReview = { due: string; last: string; interval: number; ease: number; streak: number; forgotten: number };

/** Carries earlier progress over, by the formula Anki uses for its own older cards. The word stays due when it was. */
export function fromOld(old: Review | OldReview): Review {
  if ("stability" in old) return old;
  const { due, last, interval, ease, streak, forgotten } = old;
  const known = streak > 0 && interval > 0;
  const stability = known ? interval : anki(RETENTION).init_stability(Rating.Again);
  const w = anki(RETENTION).parameters.w;
  const growth = Math.exp(w[8]) * stability ** -w[9] * Math.expm1(0.1 * w[10]);
  const difficulty = Math.min(10, Math.max(1, 11 - (ease - 1) / growth));
  return {
    due, last, interval: known ? interval : 0, state: known ? "review" : "relearning", step: 0,
    stability: round(stability, 3), difficulty: round(difficulty, 3), reps: Math.max(1, streak), lapses: forgotten,
  };
}

/**
 * A flashcard's review in few letters, since there can be thousands: last seen in seconds, interval, difficulty, reps, lapses, stability.
 * While it is being learned three more follow: minutes until it is due, step, and 1 if it was known before. The day it was first
 * answered comes last, where that is known. The length tells which of these there are.
 */
export type Packed = [number, number, number, number, number, number, ...([] | [number] | [number, number, number] | [number, number, number, number])];
/** Before Anki's scheduler: last seen, interval, ease, streak, times forgotten. */
export type OldPacked = [number, number, number, number, number];
export function pack(r: Review): Packed {
  const main = [Math.floor(Date.parse(r.last) / 1000), r.interval, r.difficulty, r.reps, r.lapses, r.stability] as const;
  const steps = r.interval ? [] : [Math.round((Date.parse(r.due) - Date.parse(r.last)) / MINUTE), r.step, r.state === "relearning" ? 1 : 0];
  return [...main, ...steps, ...(r.first !== undefined ? [r.first] : [])] as Packed;
}
export function unpack(packed: Packed | OldPacked): Review {
  const last = new Date(packed[0] * 1000);
  const interval = packed[1];
  const due = (minutes = 0) => (interval ? daysAfter(last, interval) : new Date(last.getTime() + minutes * MINUTE).toISOString());
  if (packed.length === 5) {
    const [, , ease, streak, forgotten] = packed;
    return fromOld({ due: due(), last: last.toISOString(), interval, ease, streak, forgotten });
  }
  const [, , difficulty, reps, lapses, stability] = packed;
  const [minutes, step, again] = interval ? [0, 0, 0] : packed.slice(6);
  const first = packed.length === 7 || packed.length === 10 ? packed.at(-1) : undefined;
  return { due: due(minutes), last: last.toISOString(), interval, state: interval ? "review" : again ? "relearning" : "learning", step, stability, difficulty, reps, lapses, ...(first !== undefined ? { first } : {}) };
}

/**
 * What to ask next, first to last. A word being learned comes back once its minutes are up. Until then the others go first, and when
 * only words being learned are left, there is no waiting.
 */
export function lineUp<T>(queue: T[], progress: (item: T) => Reviewed, now: Date): T[] {
  const items = queue.map((item) => ({ item, word: progress(item) }));
  const learning = items.filter(({ word }) => isLearning(word)).sort((a, b) => a.word.review!.due.localeCompare(b.word.review!.due));
  const ready = learning.filter(({ word }) => word.review!.due <= now.toISOString());
  return [...ready, ...items.filter(({ word }) => !isLearning(word)), ...learning.slice(ready.length)].map(({ item }) => item);
}

/** What is left in a round, the way Anki counts it: "7 new · 2 learning · 1 to review". */
export function leftOver(words: Reviewed[]): string {
  const learning = words.filter(isLearning).length;
  const fresh = words.filter((w) => !w.review).length;
  const review = words.length - learning - fresh;
  return [fresh && `${fresh} new`, learning && `${learning} learning`, review && `${review} to review`].filter(Boolean).join(" · ");
}

/** The gap an answer gives, for its button: "10 min", "3 days", "2.5 months". */
export function gapLabel({ interval, due }: Review, now: Date): string {
  const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (!interval) return `${Math.max(1, Math.round((Date.parse(due) - now.getTime()) / MINUTE))} min`;
  if (interval < 30) return some(interval, "day");
  return interval < 350 ? some(round(interval / 30.4, 1), "month") : some(round(interval / 365, 1), "year");
}

/** How many words may still be begun and reviewed today. Words being learned always may: stopping halfway through their steps would undo them. */
export type Allowance = { fresh: number; reviews: number };
const NO_LIMIT: Allowance = { fresh: Infinity, reviews: Infinity };

/** What was already done today, from the words themselves, so it is right on every device. A word begun today doesn't count as a review. */
export function doneToday(reviews: Iterable<Review>, now: Date): Allowance {
  const done = { fresh: 0, reviews: 0 };
  const start = dayStart(now).toISOString();
  const today = dayNumber(now);
  for (const { last, first } of reviews) {
    if (first === today) done.fresh++;
    else if (last >= start) done.reviews++;
  }
  return done;
}

/** Keeps to what is still allowed today, in the same order. */
function within<T extends { word: Reviewed }>(items: T[], left: Allowance): T[] {
  let { fresh, reviews } = left;
  return items.filter(({ word }) => isLearning(word) || (word.review ? reviews-- > 0 : fresh-- > 0));
}

/** The next cards of a deck: new ones picked by hand, then those due for review, longest waiting first, then new ones in the deck's order. */
export function pickCards(deck: string[], progress: (id: string) => Reviewed, now: Date, limit: number, left = NO_LIMIT): string[] {
  const seen = deck.map((id) => ({ id, word: progress(id) }));
  const due = seen.filter(({ word }) => word.review && isDue(word, now)).sort((a, b) => a.word.review!.due.localeCompare(b.word.review!.due));
  const fresh = seen.filter(({ word }) => !word.review);
  const chosen = fresh.filter(({ word }) => word.chosen).sort((a, b) => a.word.chosen! - b.word.chosen!);
  return within([...chosen, ...due, ...fresh.filter(({ word }) => !word.chosen)], left).slice(0, limit).map(({ id }) => id);
}

/** How far you are in a deck. A word counts as learned once it is past its first steps, until it is forgotten. */
export function deckProgress(deck: string[], progress: (id: string) => Reviewed, now: Date): { seen: number; learned: number; due: number; next?: string } {
  const seen = deck.map(progress).filter((w) => w.review);
  return {
    seen: seen.length,
    learned: seen.filter((w) => w.review!.state === "review").length,
    due: seen.filter((w) => isDue(w, now)).length,
    next: seen.map((w) => w.review!.due).sort()[0],
  };
}

/** Due words first, most looked-up first. With `early`, words that aren't due yet fill the remaining places. */
export function pickForQuiz(words: SavedWord[], now: Date, limit: number, early = false, left = NO_LIMIT): SavedWord[] {
  const due = words
    .filter((w) => isDue(w, now))
    .sort((a, b) => b.searches.length - a.searches.length || (a.review?.due ?? "").localeCompare(b.review?.due ?? ""));
  const later = words.filter((w) => !isDue(w, now)).sort((a, b) => a.review!.due.localeCompare(b.review!.due));
  return within([...due, ...(early ? later : [])].map((word) => ({ word })), left).slice(0, limit).map(({ word }) => word);
}

/** Where someone is with a word: not begun, picked to come next, in its first steps, or past them. */
export type Stage = "new" | "next" | "learning" | "learned";
export const stageOf = ({ review, chosen }: Reviewed): Stage => (review ? (review.state === "review" ? "learned" : "learning") : chosen ? "next" : "new");

/** "now", "tomorrow" or "in 5 days" */
export function whenDue(due: string, now: Date): string {
  const days = Math.round((dayStart(new Date(due)).getTime() - dayStart(now).getTime()) / DAY);
  return days <= 0 ? "now" : days === 1 ? "tomorrow" : `in ${days} days`;
}

/** Meanings that can be shown as a question. Some definitions contain the answer: "variant of 吃[chi1]". */
export const cluesFor = (card: Card): string[] => card.english.filter((e) => !/\p{Script=Han}/u.test(e)).slice(0, 3);

/** Recognising a word is easier than producing it, so a new or forgotten word starts with reading, and then the two take turns. */
export function questionFor({ card, review }: Pick<SavedWord, "card" | "review">): "read" | "write" {
  if (!review || (review.interval === 0 && review.step === 0)) return "read";
  return review.reps % 2 === 1 && cluesFor(card).length ? "write" : "read";
}

/** What a question starts from: the Chinese, the English, only the sound, or Chinese and English in turn. */
export type Side = "chinese" | "english" | "sound" | "turns";
/** The question to ask. A word whose meanings would all give it away is shown in Chinese instead. */
export function faceFor(word: Pick<SavedWord, "card" | "review">, side: Side): "read" | "write" | "listen" {
  if (side === "turns") return questionFor(word);
  return side === "sound" ? "listen" : side === "english" && cluesFor(word.card).length ? "write" : "read";
}

/** "untoned" is a right answer typed without tones; "tones" is the right sound with a wrong tone. */
export type Verdict = "right" | "untoned" | "tones" | "wrong";

/** Accepts either script, pinyin typed any way, or bopomofo, and the Taiwan reading where there is one. */
export function checkAnswer(card: Card, typed: string): Verdict {
  const answer = typed.trim();
  if (!answer) return "wrong";
  const squeeze = (s: string) => s.replace(/[\s\p{P}]/gu, "").toLowerCase();
  if ([card.traditional, card.simplified].some((w) => squeeze(w) === squeeze(answer))) return "right";
  const readings = card.taiwan ? [card, card.taiwan] : [card];
  if (/\p{Script=Han}/u.test(answer)) return "wrong";

  if (/\p{Script=Bopomofo}/u.test(answer)) {
    const mine = answer.replace(/[\sˉ\p{P}]/gu, "");
    // Keyboards put the neutral-tone dot last, textbooks first.
    const spellings = readings.flatMap((r) => [r.bopomofo, r.bopomofo.replace(/˙(\S+)/g, "$1˙")]).map((b) => b.replace(/\s/g, ""));
    if (spellings.includes(mine)) return "right";
    const bare = (s: string) => s.replace(/[ˊˇˋ˙]/g, "");
    return spellings.some((s) => bare(s) === bare(mine)) ? "tones" : "wrong";
  }

  const mine = pinyinKey(answer);
  const matches = readings.map((r) => pinyinKey(r.pinyin)).filter((k) => k.letters === mine.letters);
  if (!mine.letters || !matches.length) return "wrong";
  if (matches.some((k) => k.tones === mine.tones)) return "right";
  return mine.tones ? "tones" : "untoned";
}
