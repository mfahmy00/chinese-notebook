// The study options page, and the daily limits it sets.
import type { Notebook } from "../src/notebook.ts";
import type { Allowance } from "../src/review.ts";
import { changed } from "./account.ts";
import { type Child, h } from "./parts.ts";
import { reminderOptions } from "./reminder.ts";
import { NO_LIMIT, prefs, setStudy, STUDY, type Study } from "./prefs.ts";

const PAGE = "#options";
export const onOptionsPage = () => location.hash === PAGE;
export const optionsLink = () => h("a", { href: PAGE }, "Study options");

// ------------------------------------------------------------------ Daily limits

type Where = "cards" | "quizzes";
/** Words allowed on top of today's limits, after asking for more. It ends with the day, or when the app is closed. */
let extra = { day: "", cards: { fresh: 0, reviews: 0 }, quizzes: { fresh: 0, reviews: 0 } };
const today = () => new Date(Date.now() - 4 * 3_600_000).toDateString();

/** What may still be begun and reviewed today. */
export function allowed(notebook: Notebook, where: Where): Allowance {
  const { fresh, reviews } = prefs().study;
  const done = notebook.doneToday(where, new Date());
  const more = extra.day === today() ? extra[where] : { fresh: 0, reviews: 0 };
  return { fresh: fresh === NO_LIMIT ? Infinity : fresh + more.fresh - done.fresh, reviews: reviews === NO_LIMIT ? Infinity : reviews + more.reviews - done.reviews };
}

/** Says that a daily limit was reached, and lets the person go past it for today. `held` is what waits beyond the limits. */
export function pastLimit(notebook: Notebook, where: Where, held: Allowance, go: () => void): Child[] {
  const study = prefs().study;
  const reviews = held.reviews > 0;
  if (!reviews && !held.fresh) return [];
  const step = Math.min(reviews ? 50 : 10, reviews ? held.reviews : held.fresh);
  const more = () => {
    if (extra.day !== today()) extra = { day: today(), cards: { fresh: 0, reviews: 0 }, quizzes: { fresh: 0, reviews: 0 } };
    // The limit may have been lowered below what was already done.
    const left = allowed(notebook, where);
    if (reviews) extra[where].reviews += step - Math.min(0, left.reviews);
    else extra[where].fresh += step - Math.min(0, left.fresh);
    go();
  };
  return [
    h("p", {}, reviews ? `You've reached your limit of ${study.reviews} reviews for today. ${held.reviews.toLocaleString()} more ${held.reviews === 1 ? "is" : "are"} waiting.`
      : study.fresh ? `That's your ${study.fresh} new words for today. More will be ready tomorrow.` : "New words are turned off."),
    h("div", { class: "play" }, h("button", { type: "button", class: "action quiet-action", click: more }, reviews ? `Review ${step} more` : step === 1 ? "1 more new word" : `${step} more new words`)),
    h("p", {}, optionsLink()),
  ];
}

// ------------------------------------------------------------------ The page

const many = (n: number) => (n === NO_LIMIT ? "No limit" : String(n));
const SIDES = {
  chinese: "Chinese: recall the meaning", english: "English: recall the Chinese",
  sound: "Sound only: recall the meaning", turns: "Take turns: Chinese, then English",
};
const LABELS: { [K in keyof Study]: (choice: Study[K]) => string } = {
  fresh: (n) => (n ? many(n) : "None"), reviews: many, cards: (side) => SIDES[side], quizzes: (side) => SIDES[side],
  round: (n) => (n === NO_LIMIT ? "Everything for today" : `${n} words`),
  spelling: (s) => ({ both: "Pinyin and bopomofo", pinyin: "Pinyin only", bopomofo: "Bopomofo only" })[s],
  autoplay: (on) => (on ? "Play the word when the answer shows" : "Only when I press play"),
  accent: (a) => ({ taiwan: "Taiwan", mainland: "Mainland China" })[a],
  retention: (r) => ({ 0.8: "80%: about a quarter fewer reviews", 0.85: "85%: slightly fewer reviews", 0.9: "90%: Anki's standard", 0.95: "95%: about half again as many reviews" })[r]!,
};

export function optionsView(notebook: () => Notebook, back: string, redraw: () => void): Child[] {
  const study = prefs().study;
  const choose = <K extends keyof Study>(name: K, label: string, note?: string) => {
    const { choices } = STUDY[name];
    return h("div", { class: "field" }, h("label", { for: `option-${name}` }, label),
      h("select", { id: `option-${name}`, change: (event) => {
        setStudy({ [name]: choices[(event.currentTarget as HTMLSelectElement).selectedIndex] });
        changed();
        redraw();
      } }, ...choices.map((choice) => h("option", { selected: choice === study[name] }, LABELS[name](choice as Study[K])))),
      note && h("small", {}, note));
  };
  const group = (title: string, ...parts: Child[]) => h("section", {}, h("h2", {}, title), ...parts);
  const usual = Object.entries(STUDY).every(([name, { from }]) => study[name as keyof Study] === from);
  return [
    h("a", { class: "back", href: back || "#flashcards" }, back === "#today" ? "← Today" : "← Flashcards"),
    h("article", { class: "word-page options" },
      h("h1", {}, "Study options"),
      h("p", { class: "quiet" }, "These apply to flashcards and quizzes, and are saved as you choose."),
      ...reminderOptions(notebook, redraw),
      group("Daily limits",
        choose("fresh", "New words a day", "Each new word comes back several times in its first weeks, so even 10 a day can grow to 50 or more reviews a day within a few months."),
        choose("reviews", "Reviews a day", "Flashcards and your notebook each get these amounts. Your own words from “Quiz these” are never held back.")),
      group("What you're asked",
        choose("cards", "Flashcards start with"),
        choose("quizzes", "Quizzes start with", "In a quiz, English means typing the Chinese.")),
      group("Round size", choose("round", "Words in a round")),
      group("On the card",
        choose("spelling", "Pronunciation written in"),
        choose("autoplay", "Sound"),
        choose("accent", "Voice", "For sound that plays by itself. Both play buttons stay on the card.")),
      group("Memory",
        choose("retention", "How much to remember", "Higher brings words back sooner. At 95% the gaps are less than half as long as at 90%, and at 85% nearly twice as long. It counts from each word's next answer.")),
      !usual && h("button", { type: "button", class: "link", click: () => {
        setStudy(Object.fromEntries(Object.entries(STUDY).map(([name, { from }]) => [name, from])) as Study);
        changed();
        redraw();
      } }, "Go back to the usual options"))];
}
