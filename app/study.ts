// The Today page, with the word of the day and today's review, and the separate Flashcards section.
import { type Card, LEVELS } from "../src/dictionary.ts";
import type { Notebook } from "../src/notebook.ts";
import { deckProgress, type Grade, pickCards, scheduleCard, whenDue } from "../src/review.ts";
import { changed } from "./account.ts";
import { aiSettings } from "./ai.ts";
import { examplesFor } from "./examples.ts";
import { characters, type Child, h, playButtons, wordLink } from "./parts.ts";
import { prefs, setPrefs } from "./prefs.ts";
import type { Jobs } from "./worker.ts";

const TODAY = "#today";
const FLASHCARDS = "#flashcards";
const CARDS = /^#cards=([1-7])$/;
const AT_ONCE = 10;

export const onTodayPage = () => location.hash === TODAY;
const levelIn = (hash: string) => Number(hash.match(CARDS)?.[1] ?? 0);
const openLevel = () => levelIn(location.hash);
/** The list of levels, or a round of cards. */
export const onCards = (hash: string) => hash === FLASHCARDS || levelIn(hash) > 0;
export const onCardsPage = () => onCards(location.hash);

export type StudyHost = {
  notebook: () => Notebook;
  save: () => void;
  redraw: () => void;
  ready: () => boolean;
  work: <K extends keyof Jobs>(job: K, input: Jobs[K]["input"]) => Promise<Jobs[K]["result"]>;
};

/** "Basic" and so on, as Taiwan's list groups its levels. */
export const stage = (level: number) => (level <= 3 ? "basic" : level <= 5 ? "intermediate" : "advanced");

/** Days counted by the person's own calendar, so the word changes at their midnight. */
const today = (now = new Date()) => Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);

let decks: string[][] | null = null;
let daily: { key: string; card: Card } | null = null;
type Session = { level: number; queue: Card[]; total: number; forgotten: Map<string, Card>; shown: boolean };
let session: Session | null = null;
/** Work already asked of the dictionary, so drawing the page twice doesn't ask twice. */
const asked = new Set<string>();

/** Asks the dictionary for something the page needs, then draws the page again. */
function fetchOnce(host: StudyHost, key: string, get: () => Promise<boolean>): void {
  if (!host.ready() || asked.has(key)) return;
  asked.add(key);
  void get().then((worked) => {
    asked.delete(key);
    if (worked && (onTodayPage() || onCardsPage())) host.redraw();
  });
}
const fetchDecks = (host: StudyHost) => fetchOnce(host, "decks", async () => Boolean(decks = await host.work("decks", {})));

// ------------------------------------------------------------------ The Today page

/** Saves a word the page offers, or opens it when it is already in the notebook. */
function keepButton(host: StudyHost, card: Card): HTMLElement {
  if (host.notebook().get(card.id)) return h("a", { href: wordLink(card.id) }, "Open in my notebook");
  return h("button", { type: "button", class: "link", click: () => {
    host.notebook().record(card.traditional, card);
    host.save();
    host.redraw();
  } }, "Add to my notebook");
}

/** Everything the dictionary says about a word. */
function definition(card: Card): Child[] {
  const fact = (name: string, value: Child) => value && [h("dt", {}, name), h("dd", {}, value)];
  const han = (text: string, lang = "zh-Hant") => h("span", { class: "han big", lang }, text);
  return [
    h("ol", { class: "meanings" }, ...card.english.map((e) => h("li", {}, e))),
    h("dl", {}, ...[
      fact("Linguistic use", card.partsOfSpeech.join(", ")),
      fact("Simplified", card.simplified !== card.traditional && han(card.simplified, "zh-Hans")),
      fact("In Taiwan", card.taiwan && `${card.taiwan.pinyin} ${card.taiwan.bopomofo}`),
      fact("Also read", card.otherReadings.join(", ")),
      fact("Measure words", card.measureWords.length > 0 && han(card.measureWords.join("、"))),
    ].flatMap((f) => f || [])),
  ];
}

function wordOfTheDay(host: StudyHost): Child {
  const level = prefs().daily;
  const key = `${today()} ${level}`;
  if (daily?.key !== key) {
    fetchOnce(host, `daily ${key}`, async () => {
      const card = await host.work("daily", { day: today(), ...(level ? { level } : {}) });
      if (card) daily = { key, card };
      return Boolean(card);
    });
  }
  const card = daily?.key === key ? daily.card : null;
  const choose = h("select", { "aria-label": "Level of the word of the day", change: (event) => {
    setPrefs({ daily: Number((event.currentTarget as HTMLSelectElement).value) });
    changed();
    host.redraw();
  } }, ...["Levels 2 to 4", ...Array.from({ length: LEVELS }, (_, i) => `Level ${i + 1}`)].map((label, i) => h("option", { value: String(i), selected: i === level }, label)));
  return h("section", { class: "word-page daily", "aria-label": "Word of the day" },
    h("div", { class: "panel-top" }, h("h2", {}, "Word of the day"), h("span", { class: "sort" }, choose)),
    ...(card ? [characters(card), playButtons(card), keepButton(host, card), ...definition(card), examplesFor(host.work, card)] : [h("p", { class: "quiet" }, "Opening the dictionary…")]));
}

export const todayView = (host: StudyHost, review: Child[]): Child[] =>
  [h("div", { class: "study" }, wordOfTheDay(host), h("section", { "aria-label": "Review" }, ...review))];

// ------------------------------------------------------------------ Flashcards

function levels(host: StudyHost): Child[] {
  if (!decks) fetchDecks(host);
  // Coming back here ends a finished round, so choosing its level again starts a new one.
  if (!session?.queue.length) session = null;
  const now = new Date();
  const progress = (id: string) => host.notebook().progress(id);
  return [h("h1", {}, "Flashcards"), h("p", { class: "quiet" }, "Choose a level. The most common words come first."),
    decks ? h("ul", { class: "levels" }, ...decks.map((deck, i) => {
      const { seen, learned, due } = deckProgress(deck, progress, now);
      return h("li", {}, h("a", { href: `#cards=${i + 1}` },
        h("strong", {}, `Level ${i + 1}`), h("span", { class: "quiet" }, stage(i + 1)),
        h("span", { class: "status" }, due ? `${due} to review` : learned === deck.length ? "All learned" : seen ? "Continue" : "Start"),
        h("progress", { max: String(deck.length), value: String(learned), "aria-hidden": "true" }),
        h("small", {}, `${learned.toLocaleString()} of ${deck.length.toLocaleString()} learned`)));
    })) : h("p", { class: "quiet" }, "Opening the dictionary…")];
}

const back = () => h("a", { class: "back", href: FLASHCARDS }, "All levels");

function begin(host: StudyHost, level: number): void {
  if (!decks) return fetchDecks(host);
  const ids = pickCards(decks[level - 1], (id) => host.notebook().progress(id), new Date(), AT_ONCE);
  fetchOnce(host, `cards ${level}`, async () => {
    const queue = await host.work("cards", { ids });
    if (!queue) return false;
    session = { level, queue, total: queue.length, forgotten: new Map(), shown: false };
    return true;
  });
}

function finished(host: StudyHost, { level, total, forgotten }: Session): Child[] {
  const missed = [...forgotten.values()];
  const unsaved = missed.filter((c) => !host.notebook().get(c.id));
  const more = pickCards(decks![level - 1], (id) => host.notebook().progress(id), new Date(), 1).length > 0;
  return [
    h("h1", {}, missed.length ? `${total - missed.length} of ${total} remembered first time` : "You remembered every one."),
    missed.length > 0 && h("p", {}, "You'll see these again tomorrow:"),
    missed.length > 0 && h("div", { class: "chips" }, ...missed.map((c) => h("span", { class: "chip han" }, `${c.traditional} ${c.pinyin}`))),
    unsaved.length > 0 && h("p", { class: "play" }, h("button", { type: "button", class: "link", click: () => {
      // Dated to its last answer. A later date would count as looking it up again, and bring it straight back.
      for (const card of unsaved) host.notebook().record(card.traditional, card, new Date(host.notebook().progress(card.id).review!.last));
      host.save();
      host.redraw();
    } }, unsaved.length === 1 ? "Add it to my notebook" : "Add them to my notebook")),
    h("div", { class: "play" }, more && h("button", { type: "button", class: "action", "data-focus": true, click: () => { session = null; host.redraw(); } }, `More of Level ${level}`), back()),
  ];
}

export function cardsView(host: StudyHost): Child[] {
  const level = openLevel();
  if (!level) return levels(host);
  if (session?.level !== level) {
    session = null;
    begin(host, level);
    return [h("p", { class: "quiet" }, "Opening the dictionary…"), back()];
  }
  const current = session;
  if (!current.total) {
    const { next } = deckProgress(decks![level - 1], (id) => host.notebook().progress(id), new Date());
    return [h("h1", {}, `You're up to date with Level ${level}.`), h("p", {}, next ? `More to review ${whenDue(next, new Date())}.` : ""), back()];
  }
  if (!current.queue.length) return finished(host, current);

  const [card] = current.queue;
  const grade = (g: Grade) => {
    current.queue.shift();
    if (g === "forgot") {
      current.forgotten.set(card.id, card);
      current.queue.push(card);
    }
    current.shown = false;
    host.notebook().study(card.id, g);
    host.save();
    host.redraw();
    scrollTo(0, 0);
  };
  const gradeButton = (g: Grade, label: string, key: string, main = false) =>
    h("button", { type: "button", class: main ? "main" : "", "data-key": key, "data-focus": main, click: () => grade(g) }, label,
      h("small", {}, g === "forgot" ? "again soon" : whenDue(scheduleCard(host.notebook().progress(card.id), g, new Date()).due, new Date())));
  const turn = () => { current.shown = true; host.redraw(); scrollTo(0, 0); };
  return [
    h("div", { class: "quiz-top" }, h("span", { class: "quiet" }, `Level ${level} · ${current.queue.length} to go`), h("a", { href: FLASHCARDS }, "Stop here")),
    // The whole card can be tapped, like turning over a paper one. The button does the same for keyboards and screen readers.
    h("article", { class: `word-page flashcard${current.shown ? "" : " face-down"}`, click: current.shown ? undefined : turn },
      characters(card, current.shown ? "all" : "characters"),
      ...(current.shown
        ? [playButtons(card), keepButton(host, card), ...definition(card), h("h2", {}, "Example sentences"),
            examplesFor(host.work, card, h("p", { class: "quiet" }, aiSettings() ? "None for this word yet. Add it to your notebook and AI can write some there." : "None for this word yet.")),
            h("div", { class: "grades" },
            gradeButton("forgot", "Forgot", "1"), gradeButton("almost", "Almost", "2"), gradeButton("knew", "Knew it", "3", true))]
        : [h("div", { class: "grades" }, h("button", { type: "button", class: "main", "data-focus": true }, "Turn over"))])),
  ];
}
