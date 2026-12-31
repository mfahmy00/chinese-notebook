// Choices about AI answers, the word of the day and studying. They follow the person to their other devices.
import type { Accent } from "../src/pronounce.ts";
import { RETENTION, type Side } from "../src/review.ts";

const KEY = "chinese-notebook-prefs";

/** Stands for "no limit", since a saved file can't hold infinity. */
export const NO_LIMIT = 9999;
/** What each study option can be, and which it is until someone chooses. */
export const STUDY = {
  fresh: { from: 10, choices: [0, 5, 10, 15, 20, 30, 50, NO_LIMIT] },
  reviews: { from: 200, choices: [25, 50, 100, 200, 500, NO_LIMIT] },
  cards: { from: "chinese", choices: ["chinese", "english", "sound", "turns"] as Side[] },
  quizzes: { from: "turns", choices: ["turns", "chinese", "english", "sound"] as Side[] },
  round: { from: 10, choices: [5, 10, 20, 50, NO_LIMIT] },
  spelling: { from: "both", choices: ["both", "pinyin", "bopomofo"] as Spelling[] },
  autoplay: { from: false, choices: [false, true] },
  accent: { from: "taiwan", choices: ["taiwan", "mainland"] as Accent[] },
  retention: { from: RETENTION, choices: [0.8, 0.85, 0.9, 0.95] },
} as const;
export type Spelling = "both" | "pinyin" | "bopomofo";
export type Study = {
  /** New words and reviews a day. Flashcards and the notebook's quizzes each get this many. */
  fresh: number;
  reviews: number;
  /** What the front of a flashcard shows, and what a quiz asks from. */
  cards: Side;
  quizzes: Side;
  round: number;
  spelling: Spelling;
  autoplay: boolean;
  accent: Accent;
  retention: number;
};

export type Prefs = {
  /** Feedback the person asked the AI to remember. */
  wishes: string[];
  /** Level the word of the day comes from, 1 to 7. */
  daily: number;
  /** Whether this person's look-ups count toward World Search. */
  share: boolean;
  study: Study;
  at: string;
};
const MOST_WISHES = 20;

/** Anything missing or unknown becomes the usual choice, so an older or damaged copy still works. */
function tidyStudy(saved: Record<string, unknown> | undefined): Study {
  // The first version kept every option, chosen or not, and began with 20 new words. That 20 wasn't a choice.
  if (saved && saved.fresh === 20 && Object.keys(STUDY).every((name) => Object.hasOwn(saved!, name))) saved = { ...saved, fresh: undefined };
  return Object.fromEntries(Object.entries(STUDY).map(([name, { from, choices }]) =>
    [name, (choices as readonly unknown[]).includes(saved?.[name]) ? saved![name] : from])) as Study;
}

export function prefs(): Prefs {
  let saved: any = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch { /* It can't be read, so it starts over. */ }
  return {
    wishes: Array.isArray(saved?.wishes) ? saved.wishes.filter((w: unknown) => typeof w === "string").slice(-MOST_WISHES) : [],
    daily: [1, 2, 3, 4, 5, 6, 7].includes(saved?.daily) ? saved.daily : 1,
    share: saved?.share !== false,
    study: tidyStudy(saved?.study),
    at: typeof saved?.at === "string" ? saved.at : "",
  };
}
/** The choices as they are saved and sent. Options left as they were are left out, so they follow if the usual one ever changes. */
export function savedPrefs(all: Prefs = prefs()): Omit<Prefs, "study" | "share"> & { study: Partial<Study>; share?: false } {
  const study = Object.fromEntries(Object.entries(all.study).filter(([name, choice]) => choice !== STUDY[name as keyof Study].from));
  const { share, ...rest } = all;
  return { ...rest, study, ...(share ? {} : { share }) };
}
export const setPrefs = (change: Partial<Prefs>) => localStorage.setItem(KEY, JSON.stringify(savedPrefs({ ...prefs(), ...change, at: new Date().toISOString() })));
export const setStudy = (change: Partial<Study>) => setPrefs({ study: { ...prefs().study, ...change } });
/** The newest are kept when there are too many. */
export const addWish = (wish: string) => setPrefs({ wishes: [...prefs().wishes.filter((w) => w !== wish), wish].slice(-MOST_WISHES) });
/** Takes the choices from the account if they were made later than the ones here. */
export function takePrefs(theirs: ReturnType<typeof savedPrefs> | undefined): void {
  if (theirs && theirs.at > prefs().at) localStorage.setItem(KEY, JSON.stringify(theirs));
}
export const forgetPrefs = () => localStorage.removeItem(KEY);
