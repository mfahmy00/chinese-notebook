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

/** Looking a word up again after reviewing it is a sign it was forgotten. */
function lookedUpAgain(word: SavedWord): boolean {
  return Boolean(word.review && word.searches.at(-1)!.at > word.review.last);
}

export function isDue(word: SavedWord, now: Date): boolean {
  return !word.review || lookedUpAgain(word) || word.review.due <= now.toISOString();
}

export function schedule(word: SavedWord, grade: Grade, now: Date): Review {
  const old = word.review ?? { interval: 0, ease: 2.5, streak: 0, forgotten: 0 };
  const last = now.toISOString();
  const inDays = (days: number) => {
    const day = dayStart(now);
    day.setDate(day.getDate() + days);
    return day.toISOString();
  };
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
  return { due: inDays(interval), last, interval, ease, streak, forgotten: old.forgotten };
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
