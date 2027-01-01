import "@fontsource/lxgw-wenkai-tc/400.css";
import "./style.css";
import { type Card, PARTS_OF_SPEECH } from "../src/dictionary.ts";
import { isInDepth, Notebook, type SavedWord, TOPICS } from "../src/notebook.ts";
import type { Suggestion } from "../src/prompts.ts";
import { lessonLink, lessonView, openLesson } from "./grammar-page.ts";
import { pickForQuiz, whenDue } from "../src/review.ts";
import { account, accountsOffered, changed, startAccounts } from "./account.ts";
import { accountView, onAccountPage } from "./account-page.ts";
import { aiSettings, forgetAi } from "./ai.ts";
import { forgetAnswers } from "./answers.ts";
import { characterHint, characters, type Child, h, levelBadge, notify, playButtons, wordLink } from "./parts.ts";
import { notebookView, onNotebookPage, returnToPlace } from "./notebook-page.ts";
import { countLookUp, forgetCounted, onPopularPage, popularNow, popularView } from "./popular.ts";
import { forgetPrefs, NO_LIMIT, prefs } from "./prefs.ts";
import { onSettingsPage, settingsView } from "./settings-page.ts";
import { forgetWriting, onWritePage, writeView, writingInvitation } from "./write-page.ts";
import { isSorting, sortInBackground } from "./sorter.ts";
import { examplesFor } from "./examples.ts";
import { exampleSentences, goDeeper, type Host, translate, translation } from "./suggest.ts";
import { onOptionsPage, optionsLink, optionsView } from "./options.ts";
import { dueWords, heldBack, onQuizPage, quizHome, quizView, startQuiz } from "./quiz.ts";
import { forgetPlaces, returnToRow } from "./browse.ts";
import type { StudyHost } from "./card.ts";
import { onCharacterPage } from "./character-page.ts";
import { cardsView, onCards, onCardsPage, onTodayPage, stage, startOver, todayView } from "./study.ts";
import { findGoogle, googleReady } from "./google.ts";
import { followUpdates, giveFile, keepOffline, onApplePhone, onHomeScreen } from "./phone.ts";
import { findReminders, noteForReminder, remindersOff, stopReminders } from "./reminder.ts";
import { onChangedElsewhere, openNotebook, saveNotebook } from "./store.ts";
import { forgetStrokes } from "./strokes.ts";
import { findVoice, forgetSounds } from "./voice.ts";
import type { Answer, FromWorker, Jobs, ToWorker } from "./worker.ts";

const main = document.querySelector<HTMLElement>("#main")!;
const aside = document.querySelector<HTMLElement>("#saved")!;
const input = document.querySelector<HTMLInputElement>("#q")!;

let { notebook, damaged } = openNotebook();
let answer: Answer | null = null;
let dictionaryState: "loading" | "ready" | "failed" = "loading";
let lastPick = "";
/** The view a word was opened from, for its "back" link. */
let cameFrom = "";

const RECENT = 8;

/** When this copy of the app was made. Filled in by the build. */
declare const __BUILT__: string;

// ------------------------------------------------------------------ Dictionary

let latest = 0;
let jobId = 0;
const jobs = new Map<number, (result: any) => void>();
/** A search confirmed with Enter or pasted, waiting for its answer. */
let entered = "";
let worker = startWorker();
const ask = (message: ToWorker) => worker.postMessage(message);

function startWorker(): Worker {
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  w.addEventListener("message", (event: MessageEvent<FromWorker>) => {
    const message = event.data;
    if (message.type === "done") {
      jobs.get(message.id)?.(message.result);
      jobs.delete(message.id);
      return;
    }
    if (message.type === "answer") {
      if (message.id !== latest) return;
      answer = message;
      if (entered === message.query) enter();
    } else {
      dictionaryState = message.type;
      // By now the dictionary is in the browser's own cache, so storing it doesn't download it twice.
      if (message.type === "ready") {
        keepOffline();
        void refreshWords();
      }
    }
    // A word or quiz on screen is left alone: redrawing it would wipe a half-typed answer.
    if (!location.hash || onTodayPage() || onCardsPage() || onPopularPage()) showMain();
  });
  w.postMessage({ type: "load", folder: new URL(".", location.href).href } satisfies ToWorker);
  return w;
}

const work = <K extends keyof Jobs>(job: K, input: Jobs[K]["input"]) => new Promise<Jobs[K]["result"]>((resolve) => {
  jobs.set(++jobId, resolve);
  ask({ type: "job", id: jobId, job, input } as ToWorker);
});

function search(): void {
  latest++;
  const query = input.value.trim();
  // The previous results stay up until the new ones arrive, so the list doesn't flicker while typing.
  if (!query) answer = null;
  else ask({ type: "search", id: latest, query });
}

// ------------------------------------------------------------------ Helpers

function openWordId(): string | null {
  const match = location.hash.match(/^#word=(.+)$/);
  try {
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}
const formatDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function save(): void {
  if (!saveNotebook(notebook)) notify("This browser's storage is full, so that change wasn't saved. Save a backup to keep your words.");
  showSaved();
  changed();
  sort();
  noteForReminder(() => notebook);
}

/** Empties this device: when signing out, or when what was here belongs to someone else. */
async function clearDevice(): Promise<void> {
  notebook = new Notebook();
  saveNotebook(notebook);
  forgetAi();
  forgetPrefs();
  await forgetAnswers();
  forgetPlaces();
  forgetCounted();
  forgetWriting();
  await forgetSounds();
  await forgetStrokes();
  await stopReminders();
  // Photos kept by earlier versions, which had pictures.
  indexedDB.deleteDatabase("chinese-notebook-pictures");
  showSaved();
}

/** Words saved under an older dictionary get what the current one knows, such as better linguistic uses. */
const refreshed = new Set<string>();
async function refreshWords(): Promise<void> {
  const ids = notebook.words().filter((w) => !w.parts && !refreshed.has(w.card.id)).map((w) => w.card.id);
  if (!ids.length || dictionaryState !== "ready") return;
  const cards = await work("cards", { ids });
  if (!cards) return;
  ids.forEach((id) => refreshed.add(id));
  if (!notebook.refresh(cards)) return;
  save();
  if (onNotebookPage() || onTodayPage()) showMain();
}

const studying: StudyHost = { notebook: () => notebook, save, redraw: () => showMain(), chose: startOver, ready: () => dictionaryState === "ready", work };

const sort = () => void sortInBackground({
  notebook: () => notebook,
  sorted: () => {
    if (!saveNotebook(notebook)) return;
    changed();
    showSaved();
    if (onNotebookPage()) showMain();
  },
});

const host: Host = {
  notebook: () => notebook,
  save,
  checkTranslation: (reply) => work("translation", { reply }),
  plainPhrase: (chinese, english) => work("plain", { chinese, english }),
  checkSentences: (reply, { card, topics }) => work("sentences", { reply, word: card.traditional, topics }),
  checkLesson: (reply, point) => work("lesson", { reply, point }),
  redrawLesson: () => showMain(),
  wishesChanged: () => changed(),
  keep: (suggestion, query) => {
    keepSuggestion(suggestion, query);
    notify(`Saved ${suggestion.card.traditional} to your notebook.`);
    host.redraw();
  },
  redraw: () => { if (!location.hash) showMain(); },
  choose: (suggestion, query) => {
    keepSuggestion(suggestion, query);
    location.hash = wordLink(suggestion.card.id);
  },
};

function keepSuggestion(suggestion: Suggestion, query: string): void {
  const { id } = suggestion.card;
  // The same phrase from the same search again, now perhaps from AI: not another look-up, but it may know more.
  if (lastPick === query + id && notebook.get(id)) notebook.enrich(suggestion);
  else {
    notebook.recordSuggestion(query, suggestion);
    void countLookUp(suggestion);
  }
  lastPick = query + id;
  save();
}

// ------------------------------------------------------------------ Search results

/**
 * Acts on a confirmed search. Chinese goes straight into the notebook: you met it somewhere and want to keep it.
 * An English word may have several answers, so you still choose.
 */
function enter(): void {
  const { query, result } = answer!;
  entered = "";
  if (!result.cards.length || !result.exact) {
    void translate(host, query);
  } else if (result.kind === "characters") {
    const [first, ...others] = result.cards;
    pick(first, query, !others.length);
    if (others.length) notify(`Saved ${first.traditional} (${first.pinyin}). If you meant another reading, tap it.`);
  }
}

/** The query is the one these results answer, which can be a moment behind what is in the search box. */
function pick(card: Card, query: string, open = true): void {
  // Going back and opening the same result again is one search, not two.
  if (lastPick !== query + card.id || !notebook.get(card.id)) {
    lastPick = query + card.id;
    notebook.record(query, card);
    save();
    void countLookUp({ card });
  }
  if (open) location.hash = wordLink(card.id);
}

const resultRow = (query: string) => (card: Card) =>
  h("li", {}, h("button", { type: "button", class: "result", click: () => pick(card, query) },
    h("span", { class: "han word", lang: "zh-Hant" }, card.traditional),
    h("span", { class: "details" },
      h("span", { class: "sound" }, h("span", {}, card.pinyin), h("span", { class: "han" }, card.bopomofo),
        card.simplified !== card.traditional && h("span", { class: "han", lang: "zh-Hans" }, `简 ${card.simplified}`), levelBadge(card)),
      h("span", { class: "meaning" }, card.english.slice(0, 3).join("; "))),
    h("span", { class: "status" }, notebook.get(card.id) ? "In notebook" : "Save")));

const tryButton = (text: string) =>
  h("button", { type: "button", class: "chip han", click: () => { input.value = text; input.dispatchEvent(new Event("input")); } }, text);

function failedView(): Child[] {
  const again = () => {
    worker.terminate();
    dictionaryState = "loading";
    worker = startWorker();
    search();
    showMain();
  };
  return [h("p", {}, "The dictionary didn't load. Check your connection, then try again."),
    h("p", { class: "play" }, h("button", { type: "button", class: "action", click: again }, "Try again"))];
}

/** The opening page: nothing but the search box, in the middle of the screen. */
const atHome = () => !location.hash && !input.value.trim() && dictionaryState !== "failed";

function resultsView(): Child[] {
  if (dictionaryState === "failed") return failedView();
  if (atHome()) return [];
  if (!answer) return [dictionaryState === "loading" && h("p", { class: "quiet" }, "Opening the dictionary…")];
  const { query, result, pieces } = answer;
  if (!result.cards.length) {
    return [translation(host, query, false),
      pieces.length ? h("p", {}, "Or look up its parts:") : h("p", { class: "quiet" }, "This isn't in the dictionary."),
      pieces.length > 0 && h("div", { class: "chips" }, ...pieces.map(tryButton))];
  }
  const cards = h("ul", { class: "results" }, ...result.cards.map(resultRow(query)));
  // The dictionary only mentions this phrase, so a translation answers it better than the words that happen to contain it.
  if (!result.exact) return [translation(host, query, false), h("h2", {}, "Related words in the dictionary"), cards];
  return [
    h("h1", { class: "small" }, "Which one did you mean?"),
    cards,
    ...(result.alsoAsPinyin.length
      ? [h("h2", {}, `If “${query}” was pinyin`), h("ul", { class: "results" }, ...result.alsoAsPinyin.map(resultRow(query)))]
      : []),
    translation(host, query, true),
  ];
}

/** Today's review, on the Today page. Someone with no words yet is shown how to begin instead. */
function reviewPanel(): Child[] {
  const now = new Date();
  const words = notebook.words();
  if (!words.length) {
    return [h("h2", { class: "title" }, "Every word and phrase you look up is kept for you."),
      h("p", {}, "Search any way you like. Choose the word you meant and it goes into your notebook, and comes back here to review."),
      h("div", { class: "chips" }, ...["bank", "I want to go home", "銀行", "yin2 hang2", "ㄧㄣˊ ㄏㄤˊ"].map(tryButton))];
  }
  const due = dueWords(notebook);
  const { round } = prefs().study;
  const start = (early: boolean, label: string) =>
    h("div", { class: "play" }, h("button", { type: "button", class: "action", click: () => startQuiz(early ? pickForQuiz(words, now, round, true) : dueWords(notebook, round), showMain) }, label));
  if (due.length) {
    return [h("h2", { class: "title" }, due.length === 1 ? "1 word to review" : `${due.length} words to review`),
      h("p", {}, "Words come back at growing gaps as you remember them, and sooner if you look them up again."),
      start(false, due.length > round ? `Review ${round}` : "Start review"), h("p", { class: "row" }, optionsLink(), remindersOff() && h("a", { href: "#options" }, "Remind me every day"))];
  }
  const held = heldBack(notebook, () => startQuiz(dueWords(notebook, round), showMain));
  if (held.length) return [h("h2", { class: "title" }, "You're done for today."), ...held];
  const next = pickForQuiz(words, now, 1, true)[0].review!.due;
  return [h("h2", { class: "title" }, "You're done for today."), h("p", {}, `More to review ${whenDue(next, now)}.`), start(true, round === NO_LIMIT ? "Practice them all anyway" : "Practice anyway"), h("p", { class: "row" }, optionsLink(), remindersOff() && h("a", { href: "#options" }, "Remind me every day"))];
}

// ------------------------------------------------------------------ Word page

function picker(word: SavedWord, field: "topics" | "partsOfSpeech", title: string): HTMLElement {
  const chosen = () => word[field] as string[];
  const summary = h("span", { class: "chosen" });
  const describe = () => {
    const byAi = field === "topics" && word.topicsBy === "ai" ? " (chosen by AI)" : "";
    summary.textContent = chosen().length ? chosen().join(", ") + byAi : field === "topics" && isSorting(word.card.id) ? "AI is choosing…" : "not chosen yet";
  };
  describe();
  const toggle = (name: string): EventListener => (event) => {
    const next = chosen().includes(name) ? chosen().filter((n) => n !== name) : [...chosen(), name];
    notebook.categorize(word.card.id, { [field]: next });
    (event.currentTarget as HTMLElement).setAttribute("aria-pressed", String(next.includes(name)));
    describe();
    save();
  };
  const box = h("details", { open: chosen().length === 0 && !aiSettings() },
    h("summary", {}, h("strong", {}, title), " ", summary),
    h("div", { class: "chips" }, ...(field === "topics" ? TOPICS : PARTS_OF_SPEECH).map((name) =>
      h("button", { type: "button", class: "chip", "aria-pressed": String(chosen().includes(name)), click: toggle(name) }, name))));
  // The AI may finish while this page is open. Only these buttons are refreshed, so nothing else on the page is disturbed.
  document.addEventListener("sorted", function refresh() {
    if (!box.isConnected) return document.removeEventListener("sorted", refresh);
    describe();
    for (const button of box.querySelectorAll("button")) button.setAttribute("aria-pressed", String(chosen().includes(button.textContent!)));
  });
  return box;
}

/** The words a phrase is made of, each ready to save. */
function phraseWords(word: SavedWord): Child {
  const query = word.card.traditional;
  const parts = [...new Map(word.parts!.flatMap((p) => (p.id ? [[p.id, { ...p, id: p.id }] as const] : []))).values()];
  const missing = parts.filter((p) => !notebook.get(p.id));
  const keep = (list: typeof parts) => async () => {
    const cards = await work("cards", { ids: list.map((p) => p.id) });
    if (!cards?.length) return notify("The dictionary isn't ready yet. Try again in a moment.");
    for (const card of cards) notebook.record(query, card);
    save();
    showMain();
  };
  return h("section", {}, h("h2", {}, "Words in this phrase"),
    h("ul", { class: "words" }, ...parts.map((part) => {
      const saved = notebook.get(part.id);
      return saved ? wordItem(saved) : h("li", {}, h("button", { type: "button", class: "unsaved", "aria-label": `Save ${part.text}`, click: keep([part]) },
        h("span", { class: "han word", lang: "zh-Hant" }, part.text), h("span", {}, part.pinyin), h("span", { class: "meaning" }, part.meaning), h("span", { class: "status" }, "Save")));
    })),
    missing.length > 1 && h("div", { class: "play" }, h("button", { type: "button", class: "action", click: keep(missing) }, `Save all ${missing.length} words`)));
}

function wordView(word: SavedWord): Child[] {
  const { card } = word;
  const related = notebook.related(card.id);
  const remove = () => {
    notebook.remove(card.id);
    save();
    location.hash = cameFrom;
    notify(`Removed ${card.traditional}.`, () => {
      notebook.putBack(word);
      save();
      location.hash = wordLink(card.id);
    });
  };
  const fact = (name: string, ...value: Child[]) => [h("dt", {}, name), h("dd", {}, ...value)];
  return [
    h("a", { class: "back", href: cameFrom || "#" }, cameFrom ? (cameFrom.startsWith("#today") ? "← Today" : cameFrom === "#world" ? "← World Search" : cameFrom.startsWith("#write") ? "← My writing" : onCards(cameFrom) ? "← Flashcards" : "← Notebook") : input.value.trim() ? "← Back to results" : "← Home"),
    h("article", { class: "word-page" },
      characters(card), characterHint(),
      playButtons(card),
      word.parts ? h("p", { class: "clue" }, card.english.join("; ")) : h("ol", { class: "meanings" }, ...card.english.map((e) => h("li", {}, e))),
      word.note && h("p", { class: "quiet" }, word.note),
      word.literal && h("p", { class: "literal" }, `Word for word: ${word.literal}`),
      Boolean(word.grammar?.length) && h("section", {}, h("h2", {}, "Grammar in this phrase"),
        h("ul", { class: "points" }, ...word.grammar!.map(({ point, brief }) => h("li", {}, h("a", { href: lessonLink(point) },
          h("strong", {}, point), h("span", {}, brief), h("span", { class: "status" }, notebook.lesson(point) ? "Open lesson" : "Learn this")))))),
      h("dl", {},
        ...fact("Simplified", card.simplified === card.traditional ? "same as traditional" : h("span", { class: "han big", lang: "zh-Hans" }, card.simplified)),
        ...(card.taiwan ? fact("In Taiwan", card.taiwan.pinyin, " ", h("span", { class: "han" }, card.taiwan.bopomofo)) : []),
        ...(card.otherReadings.length ? fact("Also read", card.otherReadings.join(", "), h("small", {}, "The voice may say one of these instead.")) : []),
        ...(card.measureWords.length ? fact("Measure words", h("span", { class: "han big", lang: "zh-Hant" }, card.measureWords.join("、"))) : []),
        ...(word.parts ? [] : fact("Taiwan level", card.level ? `${card.level} of 7 (${stage(card.level)})` : "not on the list")),
        ...fact("Next review", word.review ? whenDue(word.review.due, new Date()) : "now")),
      picker(word, "topics", "Topic"),
      picker(word, "partsOfSpeech", "Linguistic use"),
      word.parts && !isInDepth(word) && h("section", {}, h("h2", {}, "Want to understand it better?"),
        h("button", { type: "button", class: "action", click: () => {
          // Asked in the person's own words, so the AI can offer better ways to say it, not just explain this one.
          const query = word.searches[0].query;
          input.value = query;
          search();
          location.hash = "";
          void goDeeper(host, query);
        } }, "Go deeper with AI")),
      word.parts ? phraseWords(word) : exampleSentences(host, word, examplesFor(studying, card)),
      related.length > 0 && h("section", {}, h("h2", {}, "Shares a character with"),
        h("ul", { class: "words" }, ...related.slice(0, 12).map((r) => wordItem(r.word)))),
      h("section", {}, h("h2", {}, `Looked up ${word.searches.length === 1 ? "once" : `${word.searches.length} times`}`),
        h("ul", { class: "searches" }, ...word.searches.slice(-10).reverse().map((s) =>
          h("li", {}, h("span", { class: "han" }, `“${s.query}”`), " ", h("time", { datetime: s.at }, formatDay(s.at)))))),
      h("button", { type: "button", class: "remove", click: remove }, "Remove from notebook")),
  ];
}

// ------------------------------------------------------------------ My words

const wordItem = (word: SavedWord) =>
  h("li", { class: word.parts ? "phrase" : "" }, h("a", { href: wordLink(word.card.id) },
    h("span", { class: "han word", lang: "zh-Hant" }, word.card.traditional),
    h("span", {}, word.card.pinyin),
    h("span", { class: "meaning" }, word.card.english[0] ?? ""), levelBadge(word.card)));

async function download(): Promise<void> {
  const given = await giveFile(`chinese-notebook-${new Date().toISOString().slice(0, 10)}.json`, notebook.save());
  if (!given) notify("The backup couldn't be saved from here. Update iOS, then try again.");
}

/** How to install the app, shown only in Safari on an iPhone or iPad. */
const installHelp = () => onApplePhone && !onHomeScreen && h("details", {},
  h("summary", {}, h("strong", {}, "Add to your Home Screen")),
  h("ol", { class: "steps" },
    h("li", {}, "If you have saved words, save a backup to Files first. The Home Screen app keeps its own notebook, separate from Safari's."),
    h("li", {}, "Tap Share, then Add to Home Screen. In newer versions of iOS, Share is behind the ••• button."),
    h("li", {}, "Open 生字簿 from your Home Screen and choose Restore a backup.")));

async function restore(event: Event): Promise<void> {
  const field = event.currentTarget as HTMLInputElement;
  const file = field.files?.[0];
  if (!file) return;
  try {
    const before = notebook.words().length;
    const backup = await file.text();
    notebook.merge(Notebook.load(backup));
    save();
    showMain();
    notify(`Backup restored. Words added: ${notebook.words().length - before}.`);
  } catch {
    notify("That file isn't a notebook backup, so nothing was changed.");
  }
  field.value = "";
}

function showSaved(): void {
  const words = notebook.words();
  document.querySelector("#total")!.textContent = words.length ? String(words.length) : "";
  const due = dueWords(notebook).length;
  document.querySelector("#due")!.textContent = due ? String(due) : "";
  const restoreButton = h("label", { class: "link" }, "Restore a backup", h("input", { type: "file", accept: ".json,application/json", change: (e) => void restore(e) }));
  const credits = h("p", {}, "Dictionary: ", h("a", { href: "https://www.mdbg.net/chinese/dictionary?page=cc-cedict" }, "CC-CEDICT"),
    " (", h("a", { href: "https://creativecommons.org/licenses/by-sa/4.0/" }, "CC BY-SA 4.0"), "). Levels: Taiwan's National Academy for Educational Research (TBCL). Characters: Make Me a Hanzi and AnimCJK (", h("a", { href: "characters-license.txt" }, "LGPL"), ", ", h("a", { href: "strokes/license.txt" }, "Arphic"), "). Example sentences: ", h("a", { href: "https://tatoeba.org" }, "Tatoeba"), " (", h("a", { href: "https://creativecommons.org/licenses/by/2.0/fr/" }, "CC BY 2.0"), "), some changed to Taiwan's characters.",
    h("br", {}), `This version: ${new Date(__BUILT__).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`);
  const ai = h("a", { href: "#settings" }, aiSettings() ? "AI settings" : googleReady() ? "Add AI for in-depth answers and sorting" : "Turn on AI translation and sorting");
  if (!words.length) {
    aside.replaceChildren(h("div", { class: "keep" }, ...[ai, installHelp(), restoreButton, credits].filter((c) => c !== false)));
    return;
  }
  aside.replaceChildren(
    h("h2", { class: "title" }, "Recent words"),
    h("ul", { class: "words" }, ...words.slice(0, RECENT).map(wordItem)),
    h("p", { class: "play" }, h("a", { href: "#notebook" }, words.length > RECENT ? `See all ${words.length} words by category` : "Browse by category")),
    h("div", { class: "keep" },
      ai,
      installHelp(),
      account()
        ? h("p", {}, "Your words are saved in your account, ", h("a", { href: "#account" }, account()!.name), ".")
        : h("p", {}, `Your words are kept in this ${onHomeScreen ? "app" : "browser"} only. `,
            accountsOffered().accounts ? h("a", { href: "#account" }, "Create an account to keep them safe and on every device") : "Save a backup now and then, or to move them to another device", "."),
      h("button", { type: "button", class: "link", click: () => void download() }, "Save a backup"), restoreButton, credits));
}

// ------------------------------------------------------------------ Showing things

function showMain(): void {
  const id = openWordId();
  const word = id ? notebook.get(id) : undefined;
  if ((onQuizPage() || onTodayPage() || onCardsPage()) && input.value) {
    input.value = "";
    search();
  }
  const quiz = onQuizPage() ? quizView({ notebook: () => notebook, save, redraw: showMain }) : null;
  const cards = onCardsPage() ? (dictionaryState === "failed" ? failedView() : cardsView(studying)) : null;
  const today = onTodayPage();
  const browsing = onNotebookPage();
  const settings = onSettingsPage();
  const options = onOptionsPage();
  const popular = onPopularPage();
  const writing = onWritePage();
  const lesson = openLesson();
  const signing = onAccountPage();
  main.replaceChildren(...(quiz ?? cards ?? (today ? (dictionaryState === "failed" ? failedView() : todayView(studying, [...reviewPanel(), ...writingInvitation(), ...popularNow(studying, () => { if (onTodayPage()) showMain(); })])) : browsing ? notebookView(notebook, showMain) : writing ? writeView({ ...host, checkReview: (reply, written) => work("review", { reply, written }), redraw: () => { if (onWritePage()) showMain(); } }) : popular ? popularView(studying) : options ? optionsView(() => notebook, cameFrom, () => { showSaved(); showMain(); }) : settings ? settingsView(() => { showSaved(); changed(); sort(); }) : lesson !== null ? lessonView(host, lesson) : signing ? accountView({
    words: notebook.words().length, aiKey: Boolean(aiSettings()), clear: clearDevice, redraw: () => { if (onAccountPage()) showMain(); },
  }) : word ? wordView(word) : resultsView())).filter((c): c is Node | string => Boolean(c)));
  // On a phone, the word list gives way while you are searching or reading a word.
  document.body.classList.toggle("busy", Boolean(quiz || cards || word || settings || options || popular || writing || lesson !== null || signing || input.value.trim()));
  document.body.classList.toggle("browsing", browsing);
  document.body.classList.toggle("home", atHome());
  // Flashcards are only for studying: no search box, word list or anything else around them.
  document.body.classList.toggle("studying", Boolean(cards));
  for (const link of document.querySelectorAll("nav a")) {
    const here = link.id === "to-notebook" ? browsing : link.id === "to-account" ? signing : link.id === "to-cards" ? Boolean(cards) || (Boolean(quiz) && quizHome() !== "#today") : today || popular || (Boolean(quiz) && quizHome() === "#today");
    if (here) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  // The word list and search box could show the answers, so quizzes and flashcards clear both away.
  document.body.classList.toggle("quizzing", Boolean(quiz || cards));
  // On a phone each row of categories scrolls sideways, so bring the chosen one into view.
  for (const chip of main.querySelectorAll<HTMLElement>(".filters .chip[aria-current]")) {
    const row = chip.parentElement!;
    row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }
  // On a small phone, moving to the button below a flashcard would scroll the word itself out of sight.
  main.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: Boolean(cards) });
}

/** Enter may come before the answer does, so the search is noted and acted on when its answer arrives. */
function confirm(query: string): void {
  entered = query;
  if (answer?.query === query) enter();
}

let typing = 0;
input.addEventListener("input", (event) => {
  // While a Chinese keyboard is still composing, the text isn't what the user means yet.
  if ((event as InputEvent).isComposing) return;
  if (location.hash) {
    history.pushState(null, "", location.pathname + location.search);
    cameFrom = "";
  }
  if ((event as InputEvent).inputType === "insertFromPaste" && /\p{Script=Han}/u.test(input.value)) confirm(input.value.trim());
  else entered = "";
  clearTimeout(typing);
  typing = window.setTimeout(() => { search(); showMain(); }, 120);
});
input.addEventListener("compositionend", () => input.dispatchEvent(new Event("input")));
document.querySelector("form")!.addEventListener("submit", (event) => {
  event.preventDefault();
  input.blur();
  // Pressing Enter on a search left over from before goes back to its results.
  const query = input.value.trim();
  if (query && location.hash) location.hash = "";
  else if (query) confirm(query);
});
for (const link of document.querySelectorAll("[data-home]")) {
  link.addEventListener("click", () => {
    input.value = "";
    search();
    showMain();
  });
}
addEventListener("hashchange", () => {
  // Moving between related words keeps the original way back.
  if (!openWordId() && !onOptionsPage() && !onCharacterPage()) cameFrom = onNotebookPage() || onTodayPage() || onPopularPage() || onWritePage() || onCardsPage() ? location.hash : "";
  showMain();
  if (!returnToRow()) scrollTo(0, onNotebookPage() ? returnToPlace() : 0);
});
onChangedElsewhere(() => { notebook = openNotebook().notebook; showSaved(); showMain(); });

if (onNotebookPage() || onTodayPage() || onPopularPage() || onCardsPage()) cameFrom = location.hash;
// Decided before anything loads, so a page opened directly doesn't first flash the opening one.
document.body.classList.toggle("home", atHome());
showSaved();
showMain();
/** The account link, with the person's initial once they are signed in. */
document.addEventListener("account", () => {
  const link = document.querySelector<HTMLElement>("#to-account")!;
  const mine = account();
  link.hidden = !accountsOffered().accounts;
  link.setAttribute("aria-label", mine ? `Account: ${mine.name}` : "Sign in");
  link.textContent = mine ? mine.name[0].toUpperCase() : "Sign in";
  link.classList.toggle("initial", Boolean(mine));
  showSaved();
});
void startAccounts({
  notebook: () => notebook,
  received: () => {
    saveNotebook(notebook);
    noteForReminder(() => notebook);
    void refreshWords();
    showSaved();
    // The Today page and notebook show the new words at once. Anything being read or typed is left alone.
    if (onNotebookPage() || onTodayPage() || onOptionsPage()) showMain();
  },
});
/** Checked again whenever the app is returned to, since it can stay open for days. */
const checkGoogle = () => {
  void findVoice();
  void findReminders().then((changed) => { if (changed && (onOptionsPage() || onTodayPage())) showMain(); });
  void findGoogle().then((changed) => {
    if (!changed) return;
    showSaved();
    if (!location.hash) showMain();
  });
};
followUpdates(() => !input.value.trim() && (!location.hash || onTodayPage() || onPopularPage() || location.hash.startsWith("#flashcards")));
checkGoogle();
noteForReminder(() => notebook);
addEventListener("online", checkGoogle);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  checkGoogle();
  // It may be a new day, with a new word and more to review.
  showSaved();
  if (onTodayPage()) showMain();
});
sort();
if (damaged) notify("Your saved words couldn't be read. The original was kept in this browser, and you can restore a backup from the Today page.");
