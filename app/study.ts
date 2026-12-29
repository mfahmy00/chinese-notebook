// The Today page, with the word of the day and today's review, and the separate Flashcards section.
import { type Card, LEVELS } from "../src/dictionary.ts";
import type { Before, Notebook } from "../src/notebook.ts";
import { cluesFor, deckProgress, faceFor, type Grade, isDue, leftOver, lineUp, pickCards, whenDue } from "../src/review.ts";
import { changed } from "./account.ts";
import { aiSettings } from "./ai.ts";
import { examplesFor } from "./examples.ts";
import { allowed, optionsLink, pastLimit } from "./options.ts";
import { characters, type Child, gradeButtons, gradeHint, h, listenTo, notify, playButtons, undoButton, wordLink } from "./parts.ts";
import { NO_LIMIT, prefs, setPrefs } from "./prefs.ts";
import { speak } from "./voice.ts";
import type { Jobs } from "./worker.ts";

const TODAY = "#today";
const FLASHCARDS = "#flashcards";
const CARDS = /^#cards=([1-7])$/;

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
type Session = {
  level: number; queue: Card[]; total: number; forgotten: Map<string, Card>;
  /** Whether the card is turned over, its word was already said by itself, and its characters are shown although it asks by sound. */
  shown: boolean; said: boolean; peeked: boolean;
  /** How things were before each answer, so answers can be taken back one by one. */
  past: { queue: Card[]; forgotten: Map<string, Card>; before: Before }[];
};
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
      const card = await host.work("daily", { day: today(), level });
      if (card) daily = { key, card };
      return Boolean(card);
    });
  }
  const card = daily?.key === key ? daily.card : null;
  const choose = h("select", { "aria-label": "Level of the word of the day", change: (event) => {
    setPrefs({ daily: Number((event.currentTarget as HTMLSelectElement).value) });
    changed();
    host.redraw();
  } }, ...Array.from({ length: LEVELS }, (_, i) => i + 1).map((n) => h("option", { value: String(n), selected: n === level }, `Level ${n}`)));
  return h("section", { class: "word-page daily", "aria-label": "Word of the day" },
    h("div", { class: "panel-top" }, h("h2", {}, "Word of the day"), h("span", { class: "sort" }, choose)),
    ...(card ? [characters(card), playButtons(card), keepButton(host, card), ...definition(card), examplesFor(host, card)] : [h("p", { class: "quiet" }, "Opening the dictionary…")]));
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
  const { fresh, reviews } = host.notebook().doneToday("cards", now);
  const limit = prefs().study.fresh;
  return [h("div", { class: "panel-top" }, h("h1", {}, "Flashcards"), optionsLink()), h("p", { class: "quiet" }, "Choose a level. The most common words come first."),
    h("p", { class: "today-count" }, `Today: ${fresh}${limit === NO_LIMIT ? "" : ` of ${limit}`} new, ${reviews} reviewed`),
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

/** The next cards of a level that today's limits allow. */
const nextCards = (host: StudyHost, level: number, limit = Infinity) =>
  pickCards(decks![level - 1], (id) => host.notebook().progress(id), new Date(), limit, allowed(host.notebook(), "cards"));

/** What to say once there is nothing left to show: either the day's limit was reached, or all is done. */
function whatIsLeft(host: StudyHost, level: number): Child[] {
  const words = decks![level - 1].map((id) => host.notebook().progress(id));
  const now = new Date();
  // Whatever is still due wasn't offered, so a limit is holding it back.
  return pastLimit(host.notebook(), "cards", { fresh: words.filter((w) => !w.review).length, reviews: words.filter((w) => w.review && isDue(w, now)).length },
    () => { session = null; host.redraw(); });
}

function begin(host: StudyHost, level: number): void {
  if (!decks) return fetchDecks(host);
  const ids = nextCards(host, level, prefs().study.round);
  fetchOnce(host, `cards ${level}`, async () => {
    const queue = await host.work("cards", { ids });
    if (!queue) return false;
    session = { level, queue, total: queue.length, forgotten: new Map(), shown: false, said: false, peeked: false, past: [] };
    return true;
  });
}

function finished(host: StudyHost, { level, total, forgotten }: Session, undo: Child): Child[] {
  const missed = [...forgotten.values()];
  const unsaved = missed.filter((c) => !host.notebook().get(c.id));
  const more = nextCards(host, level, 1).length > 0;
  return [
    h("h1", {}, missed.length ? `${total - missed.length} of ${total} remembered first time` : "You remembered every one."),
    missed.length > 0 && h("p", {}, "These slipped, so they come back soonest:"),
    missed.length > 0 && h("div", { class: "chips" }, ...missed.map((c) => h("span", { class: "chip han" }, `${c.traditional} ${c.pinyin}`))),
    unsaved.length > 0 && h("p", { class: "play" }, h("button", { type: "button", class: "link", click: () => {
      // Dated to its last answer. A later date would count as looking it up again, and bring it straight back.
      for (const card of unsaved) host.notebook().record(card.traditional, card, new Date(host.notebook().progress(card.id).review!.last));
      host.save();
      host.redraw();
    } }, unsaved.length === 1 ? "Add it to my notebook" : "Add them to my notebook")),
    h("div", { class: "play" }, more && h("button", { type: "button", class: "action", "data-focus": true, click: () => { session = null; host.redraw(); } }, `More of Level ${level}`), back(), undo),
    ...(more ? [] : whatIsLeft(host, level)),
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
    const left = whatIsLeft(host, level);
    if (left.length) return [h("h1", {}, "That's enough for today."), ...left, back()];
    const { next } = deckProgress(decks![level - 1], (id) => host.notebook().progress(id), new Date());
    return [h("h1", {}, `You're up to date with Level ${level}.`), h("p", {}, next ? `More to review ${whenDue(next, new Date())}.` : ""), back()];
  }

  const progress = (c: Card) => host.notebook().progress(c.id);
  const show = (change: Partial<Session>) => { Object.assign(current, change); host.redraw(); scrollTo(0, 0); };
  const undo = undoButton(current.past.length ? () => {
    const { queue, forgotten, before } = current.past.pop()!;
    host.notebook().undo(queue[0].id, before);
    host.save();
    // The answer is shown again, ready for another choice.
    show({ queue, forgotten, shown: true, said: true, peeked: false });
  } : null);
  if (!current.queue.length) return finished(host, current, undo);

  const [card] = current.queue;
  const { accent, autoplay, spelling, cards, retention } = prefs().study;
  const face = faceFor({ card, ...progress(card) }, cards);
  const say = (tell = (_: string) => {}) => speak(card, accent, tell);
  const grade = (g: Grade) => {
    current.past.push({ queue: [...current.queue], forgotten: new Map(current.forgotten), before: host.notebook().before(card.id) });
    if (g === "again") current.forgotten.set(card.id, card);
    const now = new Date();
    // A word still being learned stays in the round until its steps are done.
    if (host.notebook().study(card.id, g, now, retention).interval) current.queue.shift();
    current.queue = lineUp(current.queue, progress, now);
    host.save();
    show({ shown: false, said: false, peeked: false });
  };
  const turn = () => {
    show({ shown: true });
    if (autoplay && face !== "listen") say();
  };
  if (face === "listen" && !current.shown && !current.said) {
    current.said = true;
    say();
  }
  const front = face === "listen" && !current.peeked ? [h("p", { class: "clue" }, "Listen. What does it mean?"), listenTo(() => say(notify), () => show({ peeked: true }))]
    : face === "write" ? [h("p", { class: "clue" }, cluesFor(card).join("; ")), characters(card, "nothing", spelling)]
      : [characters(card, "characters", spelling)];
  return [
    h("div", { class: "quiz-top" }, h("span", { class: "quiet" }, `Level ${level} · ${leftOver(current.queue.map(progress))}`), h("span", { class: "row" }, undo, h("a", { href: FLASHCARDS }, "Stop here"))),
    // The whole card can be tapped, like turning over a paper one. The button does the same for keyboards and screen readers.
    h("article", { class: `word-page flashcard${current.shown ? "" : " face-down"}`, click: current.shown ? undefined : turn },
      ...(current.shown
        ? [characters(card, "all", spelling), playButtons(card), keepButton(host, card), ...definition(card), h("h2", {}, "Example sentences"),
            examplesFor(host, card, h("p", { class: "quiet" }, aiSettings() ? "None for this word yet. Add it to your notebook and AI can write some there." : "None for this word yet.")),
            gradeButtons(card, progress(card), grade)]
        : [...front, h("div", { class: "grades" }, h("button", { type: "button", class: "main", "data-focus": true }, "Turn over")), gradeHint(progress(card))])),
  ];
}
