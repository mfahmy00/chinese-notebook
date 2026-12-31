// The page of a level, or of the notebook's words or sentences: its whole list to look through, and one card after another.
// Looking changes nothing about when a word comes back, and nothing of it is kept but the place where someone stopped.
import type { Card } from "../src/dictionary.ts";
import type { Notebook, SavedWord } from "../src/notebook.ts";
import { deckProgress, isDue, leftOver, pickForQuiz, stageOf, whenDue } from "../src/review.ts";
import { findRows, type Row, rowOf } from "../src/rows.ts";
import { definition, keepButton, type StudyHost } from "./card.ts";
import { examplesFor } from "./examples.ts";
import { characterHint, characters, type Child, h, playButtons } from "./parts.ts";
import { popularWords } from "./popular.ts";
import { prefs } from "./prefs.ts";
import { dueWords, heldBack, startQuiz } from "./quiz.ts";
import { speak } from "./voice.ts";

/** "1" to "7" for a level, or a part of the notebook. */
type Deck = string;
/** World Search has its own list. Its cards are looked through like those of any other. */
const POPULAR = "popular";
const DECK = /^#deck=([1-7]|saved|words|sentences)$/;
/** After ~ comes the character whose page the card was opened from, which is then the way back. */
const CARD = /^#see=([1-7]|saved|words|sentences|popular)\/([^~]+)(?:~(.+))?$/;
export const deckLink = (deck: Deck) => (deck === POPULAR ? "#world" : `#deck=${deck}`);
const cardLink = (deck: Deck, id: string, from = "") => `#see=${deck}/${encodeURIComponent(id)}${from && `~${from}`}`;
export const isBrowsing = (hash: string) => DECK.test(hash) || CARD.test(hash);
const isLevel = (deck: Deck) => /^\d$/.test(deck);

/** The parts of the notebook that can be studied apart. A sentence is anything saved as several words. */
export const MINE: Record<string, { name: string; only: (word: SavedWord) => boolean }> = {
  words: { name: "Words", only: (w) => !w.parts },
  sentences: { name: "Sentences and phrases", only: (w) => Boolean(w.parts) },
  saved: { name: "Everything together", only: () => true },
};
const nameOf = (deck: Deck) => (deck === POPULAR ? "World Search" : isLevel(deck) ? `Level ${deck}` : `My ${deck === "saved" ? "notebook" : deck}`);

// ------------------------------------------------------------------ What is in a deck

const levels = new Map<Deck, Row[]>();
const cards = new Map<string, Card>();
const asked = new Set<string>();
/** Whether the page on screen is still waiting for the dictionary. */
let opening = false;
/** Asks the dictionary once, then draws the page again if it is waiting for something, whichever page that is by now. */
function ask(host: StudyHost, what: string, get: () => Promise<boolean>): void {
  if (!host.ready() || asked.has(what)) return;
  asked.add(what);
  void get().then((worked) => {
    asked.delete(what);
    if (worked && opening && isBrowsing(location.hash)) host.redraw();
  });
}

/** Null while the dictionary is still opening. */
function rowsOf(host: StudyHost, deck: Deck): Row[] | null {
  if (deck === POPULAR) return popularWords().map(rowOf);
  if (!isLevel(deck)) return host.notebook().browse({ sort: "recent" }).words.filter(MINE[deck].only).map((w) => rowOf(w.card));
  const rows = levels.get(deck);
  if (!rows) {
    ask(host, `rows ${deck}`, async () => {
      const found = await host.work("rows", { level: Number(deck) });
      if (found) levels.set(deck, found);
      return Boolean(found);
    });
  }
  return rows ?? null;
}

// ------------------------------------------------------------------ Where someone stopped

const PLACES = "chinese-notebook-places";
const places = (): Record<Deck, string> => {
  try {
    return JSON.parse(localStorage.getItem(PLACES) ?? "null") ?? {};
  } catch {
    return {};
  }
};
export const forgetPlaces = () => localStorage.removeItem(PLACES);

/** What was typed in a list's own search box. Swiping then goes through what was found. */
let search = { deck: "", query: "" };
/** The card just looked at, so going back to the list shows it there. */
let justSeen = "";

// ------------------------------------------------------------------ The list

const AT_A_TIME = 60;
/** How much of the list was drawn, so drawing the page again doesn't pull it out from under someone scrolling. */
let reached = { list: "", rows: 0 };
const STAGES = { new: "", next: "Up next", learning: "Learning", learned: "Learned" };

function stageBadge(notebook: Notebook, id: string): Child {
  const stage = stageOf(notebook.progress(id));
  return stage !== "new" && h("span", { class: `stage ${stage}` }, STAGES[stage]);
}

/** Draws the start of a list, and more each time its end comes near, since a level can hold almost 5,000 words. */
function list(host: StudyHost, deck: Deck, rows: Row[]): HTMLElement {
  const box = h("ul", { class: "words browse" });
  const item = (row: Row) => h("li", { "data-id": row.id }, h("a", { href: cardLink(deck, row.id) },
    h("span", { class: "han word", lang: "zh-Hant" }, row.traditional),
    h("span", { class: "about" }, h("span", {}, row.pinyin), h("span", { class: "meaning" }, row.english)),
    stageBadge(host.notebook(), row.id)));
  const name = `${deck} ${search.query}`;
  let drawn = 0;
  const end = h("li", { class: "end", "aria-hidden": "true" });
  const more = (upTo = drawn + AT_A_TIME) => {
    end.before(...rows.slice(drawn, upTo).map(item));
    drawn = Math.min(rows.length, Math.max(drawn, upTo));
    reached = { list: name, rows: drawn };
    if (drawn >= rows.length) end.remove();
  };
  box.append(end);
  more(Math.max(AT_A_TIME, reached.list === name ? reached.rows : 0, rows.findIndex((r) => r.id === justSeen) + AT_A_TIME));
  const watcher = new IntersectionObserver((seen) => {
    if (!seen.some((s) => s.isIntersecting)) return;
    more();
    // Asked again, in case the end is still in view.
    watcher.unobserve(end);
    if (drawn < rows.length) watcher.observe(end);
  }, { rootMargin: "800px" });
  if (drawn < rows.length) watcher.observe(end);
  return box;
}

/** Scrolls to the card someone comes back from. False when there is none, and the page starts at its top. */
export function returnToRow(): boolean {
  if (!DECK.test(location.hash) || !justSeen) {
    reached = { list: "", rows: 0 };
    return false;
  }
  const row = document.querySelector<HTMLElement>(`.browse [data-id="${CSS.escape(justSeen)}"]`);
  justSeen = "";
  row?.scrollIntoView({ block: "center" });
  return Boolean(row);
}

/** The way into studying a part of the notebook. It is the same review as on the Today page. */
function studyMine(host: StudyHost, deck: Deck): Child[] {
  const { only } = MINE[deck];
  const notebook = host.notebook();
  const { round } = prefs().study;
  const about = { home: deckLink(deck), only };
  const due = dueWords(notebook, Infinity, only);
  const button = (label: string, words: () => SavedWord[]) => h("button", { type: "button", class: "action", click: () => startQuiz(words(), host.redraw, about) }, label);
  if (due.length) return [h("div", { class: "play" }, button("Study", () => dueWords(notebook, round, only)), h("span", { class: "quiet" }, leftOver(due)))];
  const held = heldBack(notebook, () => startQuiz(dueWords(notebook, round, only), host.redraw, about), only);
  if (held.length) return held;
  const mine = notebook.words().filter(only);
  const next = pickForQuiz(mine, new Date(), 1, true)[0]?.review?.due;
  return [h("div", { class: "play" }, button("Practice anyway", () => pickForQuiz(mine, new Date(), round, true)), h("span", { class: "quiet" }, next ? `Up to date. More ${whenDue(next, new Date())}.` : ""))];
}

function listView(host: StudyHost, deck: Deck, study: Child[], note: string): Child[] {
  const back = h("a", { class: "back", href: "#flashcards" }, "← Flashcards");
  const rows = rowsOf(host, deck);
  opening = !rows;
  if (!rows) return [back, h("p", { class: "quiet" }, "Opening the dictionary…")];
  const progress = (id: string) => host.notebook().progress(id);
  const { learned } = deckProgress(rows.map((r) => r.id), progress, new Date());
  const title = [back, h("h1", {}, nameOf(deck)),
    h("p", { class: "quiet" }, `${note}${learned.toLocaleString()} of ${rows.length.toLocaleString()} learned`)];
  if (!rows.length) return [...title, h("p", {}, deck === "sentences" ? "Sentences and phrases you translate and save will be here." : "Words you look up and save will be here.")];

  if (search.deck !== deck) search = { deck, query: "" };
  const place = places()[deck];
  const at = rows.findIndex((r) => r.id === place);
  const box = h("div", {});
  const count = h("p", { class: "quiet", role: "status" });
  const show = () => {
    const found = findRows(rows, search.query);
    count.textContent = search.query.trim() ? (found.length ? `${found.length.toLocaleString()} found` : "Nothing found here.") : "";
    box.replaceChildren(list(host, deck, found));
  };
  const field = h("input", { type: "search", class: "find", "aria-label": `Find in ${nameOf(deck)}`, placeholder: "Find a word in this list", autocomplete: "off", autocapitalize: "none", spellcheck: "false", value: search.query,
    input: (event) => { search.query = (event.currentTarget as HTMLInputElement).value; show(); } });
  show();
  return [...title, ...study,
    h("h2", {}, isLevel(deck) ? "All words, most common first" : "Everything here, newest first"),
    h("p", { class: "quiet" }, "Tap one to see its card, then swipe through the rest. Looking doesn't change your reviews."),
    // Only worth offering once someone got past the first screen.
    at > 0 && h("p", {}, h("a", { href: cardLink(deck, place), click: () => { search.query = ""; } }, `Continue from ${rows[at].traditional} (${(at + 1).toLocaleString()} of ${rows.length.toLocaleString()})`)),
    field, count, box];
}

// ------------------------------------------------------------------ One card after another

/** The way the last swipe went, so the next card comes in from that side. */
let came = 0;
let said = "";

/** Lets the card follow a finger sideways, and moves on once it has gone far enough. Up and down still scrolls. */
function swipes(card: HTMLElement, go: (step: number) => boolean): void {
  let start: { x: number; y: number } | null = null;
  let sideways = false;
  card.addEventListener("touchstart", ({ touches: [touch, second] }) => {
    // The edges belong to the phone's own way back.
    start = !second && touch.clientX > 24 && touch.clientX < innerWidth - 24 ? { x: touch.clientX, y: touch.clientY } : null;
    sideways = false;
    card.style.transition = "none";
  }, { passive: true });
  card.addEventListener("touchmove", (event) => {
    if (!start) return;
    const [x, y] = [event.touches[0].clientX - start.x, event.touches[0].clientY - start.y];
    if (!sideways && Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) start = null;
    else if (Math.abs(x) > 10) sideways = true;
    if (!start || !sideways) return;
    event.preventDefault();
    card.style.transform = `translateX(${x}px)`;
    card.style.opacity = String(1 - Math.min(0.6, Math.abs(x) / innerWidth));
  }, { passive: false });
  const settle = () => { card.style.transition = card.style.transform = card.style.opacity = ""; };
  card.addEventListener("touchend", (event) => {
    if (!start || !sideways) return;
    const x = event.changedTouches[0].clientX - start.x;
    start = null;
    if (Math.abs(x) < 70 || !go(x < 0 ? 1 : -1)) settle();
  });
  card.addEventListener("touchcancel", () => { start = null; settle(); });
}

function cardView(host: StudyHost, deck: Deck, id: string, from = ""): Child[] {
  const back = from ? h("a", { class: "back", href: `#char=${from}`, click: (event) => {
    if (history.length < 2) return;
    event.preventDefault();
    history.back();
  } }, `← ${decodeURIComponent(from)}`) : h("a", { class: "back", href: deckLink(deck) }, `← ${nameOf(deck)}`);
  const all = rowsOf(host, deck);
  opening = !all;
  if (!all) return [back, h("p", { class: "quiet" }, "Opening the dictionary…")];
  const found = search.deck === deck ? findRows(all, search.query) : all;
  const rows = found.some((r) => r.id === id) ? found : all;
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0) return [back, h("p", {}, "That word isn't in this list anymore.")];

  const notebook = host.notebook();
  const cardOf = (word: string) => notebook.get(word)?.card ?? cards.get(word);
  // The next few are fetched along with this one, so swiping doesn't wait.
  const near = rows.slice(Math.max(0, at - 2), at + 16).map((r) => r.id).filter((word) => !cardOf(word));
  const card = cardOf(id);
  const fetchNear = async () => {
    const found = await host.work("cards", { ids: near });
    for (const c of found ?? []) cards.set(c.id, c);
    return Boolean(found);
  };
  if (near.length) ask(host, `cards ${near[0]}`, fetchNear);
  justSeen = id;
  const go = (step: number): boolean => {
    const next = rows[at + step];
    if (!next) return false;
    came = step;
    // Takes this card's place in the history, so going back leads to the list, not through every card. The event is sent by hand, at
    // once: the browser's own comes a moment later, and quick swipes would be lost.
    history.replaceState(null, "", cardLink(deck, next.id, from));
    dispatchEvent(new HashChangeEvent("hashchange"));
    return true;
  };
  const step = (label: string, by: number, key: string) =>
    h("button", { type: "button", class: "step", "aria-label": label, "data-key": key, disabled: !rows[at + by], click: () => go(by) }, by < 0 ? "←" : "→");

  const top = h("div", { class: "quiz-top" }, back, h("span", { class: "quiet" }, `${(at + 1).toLocaleString()} of ${rows.length.toLocaleString()}${rows === all ? "" : " found"}`));
  const bar = (middle: Child) => h("div", { class: "grades steps-bar" }, step("Previous word", -1, "ArrowLeft"), middle, step("Next word", 1, "ArrowRight"));
  opening = !card;
  // The list already knows the word itself, so someone going fast sees it at once, and no step is lost while the rest comes.
  if (!card) {
    const face = h("article", { class: "word-page flashcard see" }, h("p", { class: "han early", lang: "zh-Hant" }, rows[at].traditional), h("p", {}, rows[at].pinyin), h("p", {}, rows[at].english), bar(null));
    swipes(face, go);
    return [top, face];
  }
  localStorage.setItem(PLACES, JSON.stringify({ ...places(), [deck]: id }));
  const { accent, autoplay, spelling } = prefs().study;
  if (said !== id) {
    said = id;
    if (autoplay) speak(card, accent, () => {});
  }
  const progress = notebook.progress(id);
  const stage = stageOf(progress);
  const choose = (on: boolean) => () => { notebook.choose(id, on); host.chose(deck); host.save(); host.redraw(); };
  const middle = !isLevel(deck) || progress.review
    ? h("span", { class: "quiet" }, !progress.review ? "Not studied yet" : isDue(progress, new Date()) ? (stage === "learned" ? "Ready to review" : "Learning") : `Learned · back ${whenDue(progress.review.due, new Date())}`)
    : h("button", { type: "button", class: stage === "next" ? "" : "main", "aria-pressed": String(stage === "next"), click: choose(stage !== "next") },
        stage === "next" ? "✓ Up next" : "Learn this word", stage === "next" && h("small", {}, "tap to undo"));
  const face = h("article", { class: `word-page flashcard see${came ? (came > 0 ? " from-right" : " from-left") : ""}` },
    characters(card, "all", spelling), characterHint(), playButtons(card), keepButton(host, card), ...definition(card), h("h2", {}, "Example sentences"),
    examplesFor(host, card, h("p", { class: "quiet" }, "None for this one yet.")),
    bar(middle));
  came = 0;
  swipes(face, go);
  return [top, face];
}

/** `level` gives a level's way into studying, and what to say about it. */
export function browseView(host: StudyHost, level: (n: number) => { study: Child[]; note: string }): Child[] {
  const [, deck, id, from] = location.hash.match(CARD) ?? [];
  if (id) return cardView(host, deck, decodeURIComponent(id), from);
  const [, open] = location.hash.match(DECK)!;
  const { study, note } = isLevel(open) ? level(Number(open)) : { study: studyMine(host, open), note: "" };
  return listView(host, open, study, note);
}
