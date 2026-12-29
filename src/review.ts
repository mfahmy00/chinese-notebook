import type { Card } from "./dictionary.ts";
import type { SavedWord } from "./notebook.ts";
import { pinyinKey } from "./sounds.ts";

export type Grade = "forgot" | "almost" | "knew";

export type Review = {
  /** When the word should come back. */
  due: string;
  last: string;
  /** Days between the last review and the next. */
  interval: number;
  /** How fast the gaps grow: 2.5 for an easy word, down to 1.3 for one you keep forgetting. */
  ease: number;
  /** Reviews remembered in a row. */
  streak: number;
  forgotten: number;
};

const LONGEST_GAP = 365;
const HARDEST = 1.3;

/** A review day runs from 4 a.m., so a late-night quiz still counts as today. */
function dayStart(at: Date): Date {
  const day = new Date(at);
  day.setHours(day.getHours() < 4 ? -20 : 4, 0, 0, 0);
  return day;
}

/** What reviewing needs to know. A flashcard's word may never have been looked up, so it can have no searches. */
export type Reviewed = Pick<SavedWord, "review"> & Partial<Pick<SavedWord, "searches">>;

/** Looking a word up again after reviewing it is a sign it was forgotten. */
function lookedUpAgain(word: Reviewed): boolean {
  return Boolean(word.review && (word.searches?.at(-1)?.at ?? "") > word.review.last);
}

export function isDue(word: Reviewed, now: Date): boolean {
  return !word.review || lookedUpAgain(word) || word.review.due <= now.toISOString();
}

/** The start of a review day, some days after another moment. */
function daysAfter(at: Date, days: number): string {
  const day = dayStart(at);
  day.setDate(day.getDate() + days);
  return day.toISOString();
}

export function schedule(word: Reviewed, grade: Grade, now: Date): Review {
  const old = word.review ?? { interval: 0, ease: 2.5, streak: 0, forgotten: 0 };
  const last = now.toISOString();
  if (grade === "forgot") {
    // Missing it twice in one sitting is one slip, not two.
    const slip = !word.review || old.streak > 0;
    return {
      due: last, last, interval: 0, streak: 0,
      ease: slip ? Math.max(HARDEST, old.ease - 0.2) : old.ease,
      forgotten: old.forgotten + (slip ? 1 : 0),
    };
  }
  // Extra practice, or a word just looked up, proves little: it keeps its gap but doesn't earn a longer one.
  const earned = !word.review || (word.review.due <= last && !lookedUpAgain(word));
  let { interval, ease, streak } = old;
  if (!earned) {
    interval = Math.max(1, interval);
    streak = Math.max(1, streak);
  } else if (grade === "almost") {
    interval = Math.max(1, Math.ceil(interval * 1.2));
    ease = Math.max(HARDEST, ease - 0.15);
  } else {
    interval = streak === 0 ? 1 : streak === 1 ? 3 : Math.round(interval * ease);
    streak++;
  }
  interval = Math.min(LONGEST_GAP, interval);
  return { due: daysAfter(now, interval), last, interval, ease, streak, forgotten: old.forgotten };
}

/** A flashcard known at first sight was learned before, so it starts with a gap of about a week instead of a day. */
export function scheduleCard(word: Reviewed, grade: Grade, now: Date): Review {
  const at = now.toISOString();
  const known = !word.review && !word.searches && grade === "knew";
  return schedule(known ? { review: { due: at, last: at, interval: 3, ease: 2.5, streak: 2, forgotten: 0 } } : word, grade, now);
}

/** A flashcard's review in few letters, since there can be thousands: last seen in seconds, interval, ease, streak, times forgotten. */
export type Packed = [number, number, number, number, number];
export const pack = (r: Review): Packed => [Math.floor(Date.parse(r.last) / 1000), r.interval, Math.round(r.ease * 100) / 100, r.streak, r.forgotten];
export function unpack([seconds, interval, ease, streak, forgotten]: Packed): Review {
  const last = new Date(seconds * 1000);
  return { due: interval ? daysAfter(last, interval) : last.toISOString(), last: last.toISOString(), interval, ease, streak, forgotten };
}

/** The next cards of a deck: those due for review, longest waiting first, then new ones in the deck's order. */
export function pickCards(deck: string[], progress: (id: string) => Reviewed, now: Date, limit: number): string[] {
  const seen = deck.map((id) => ({ id, word: progress(id) }));
  const due = seen.filter(({ word }) => word.review && isDue(word, now)).sort((a, b) => a.word.review!.due.localeCompare(b.word.review!.due));
  return [...due, ...seen.filter(({ word }) => !word.review)].slice(0, limit).map(({ id }) => id);
}

/** How far you are in a deck. A word counts as learned while you remember it. */
export function deckProgress(deck: string[], progress: (id: string) => Reviewed, now: Date): { seen: number; learned: number; due: number; next?: string } {
  const seen = deck.map(progress).filter((w) => w.review);
  return {
    seen: seen.length,
    learned: seen.filter((w) => w.review!.streak > 0).length,
    due: seen.filter((w) => isDue(w, now)).length,
    next: seen.map((w) => w.review!.due).sort()[0],
  };
}

/** Due words first, most looked-up first. With `early`, words that aren't due yet fill the remaining places. */
export function pickForQuiz(words: SavedWord[], now: Date, limit: number, early = false): SavedWord[] {
  const due = words
    .filter((w) => isDue(w, now))
    .sort((a, b) => b.searches.length - a.searches.length || (a.review?.due ?? "").localeCompare(b.review?.due ?? ""));
  const later = words.filter((w) => !isDue(w, now)).sort((a, b) => a.review!.due.localeCompare(b.review!.due));
  return [...due, ...(early ? later : [])].slice(0, limit);
}

/** "now", "tomorrow" or "in 5 days" */
export function whenDue(due: string, now: Date): string {
  const days = Math.round((dayStart(new Date(due)).getTime() - dayStart(now).getTime()) / 86_400_000);
  return days <= 0 ? "now" : days === 1 ? "tomorrow" : `in ${days} days`;
}

/** Meanings that can be shown as a question. Some definitions contain the answer: "variant of 吃[chi1]". */
export const cluesFor = (card: Card): string[] => card.english.filter((e) => !/\p{Script=Han}/u.test(e)).slice(0, 3);

/** Recognising a word is easier than producing it, so a word starts with reading and then takes turns. */
export function questionFor(word: SavedWord): "read" | "write" {
  return (word.review?.streak ?? 0) % 2 === 1 && cluesFor(word.card).length ? "write" : "read";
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
