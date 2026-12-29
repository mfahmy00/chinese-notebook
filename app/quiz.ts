import type { Before, Notebook, SavedWord } from "../src/notebook.ts";
import { checkAnswer, cluesFor, faceFor, type Grade, leftOver, lineUp, pickForQuiz, type Verdict } from "../src/review.ts";
import { allowed, pastLimit } from "./options.ts";
import { characters, type Child, gradeButtons, gradeHint, h, listenTo, notify, playButtons, undoButton, wordLink } from "./parts.ts";
import { prefs } from "./prefs.ts";
import { speak } from "./voice.ts";

const PAGE = "#review";

type Host = { notebook: () => Notebook; save: () => void; redraw: () => void };

/** Which words a quiz is about, and where it goes back to. */
type About = { home: string; only: (word: SavedWord) => boolean };
const EVERYTHING: About = { home: "#today", only: () => true };

type Quiz = About & {
  /** Words still to answer. A word being learned stays until its steps are done. */
  queue: string[];
  total: number;
  forgotten: Set<string>;
  /** Null while the question is still open. */
  answer: { typed: string; verdict: Verdict } | null;
  /** Whether the word was already said by itself, and its characters are shown although it asks by sound. */
  said: boolean;
  peeked: boolean;
  /** How things were before each answer, so answers can be taken back one by one. */
  past: { queue: string[]; forgotten: Set<string>; answer: Quiz["answer"]; before: Before }[];
};

let quiz: Quiz | null = null;

export const onQuizPage = () => location.hash === PAGE;

/** The page the quiz was started from. */
export const quizHome = () => quiz?.home ?? EVERYTHING.home;

const quizOf = (words: SavedWord[], about: About): Quiz =>
  ({ ...about, queue: words.map((w) => w.card.id), total: words.length, forgotten: new Set(), answer: null, said: false, peeked: false, past: [] });

/** The words to review now, as far as today's limits allow. */
export const dueWords = (notebook: Notebook, limit = Infinity, only = EVERYTHING.only) => pickForQuiz(notebook.words().filter(only), new Date(), limit, false, allowed(notebook, "quizzes"));

/** When a daily limit holds words back, says so and offers to go on. Nothing otherwise. */
export function heldBack(notebook: Notebook, go: () => void, only = EVERYTHING.only): Child[] {
  const waiting = pickForQuiz(notebook.words().filter(only), new Date(), Infinity);
  return pastLimit(notebook, "quizzes", { fresh: waiting.filter((w) => !w.review).length, reviews: waiting.filter((w) => w.review).length }, go);
}

export function startQuiz(words: SavedWord[], redraw: () => void, about = EVERYTHING): void {
  quiz = quizOf(words, about);
  if (onQuizPage()) redraw();
  else location.hash = PAGE;
}

const homeLink = (home: string) => h("a", { class: "back", href: home }, home === EVERYTHING.home ? "Back to Today" : "Back to Flashcards");

const button = (label: string, click: () => void, props: Record<string, string> = {}, ...more: Child[]) =>
  h("button", { type: "button", class: "action", ...props, click }, label, ...more);

function finished(host: Host, done: Quiz, undo: Child): Child[] {
  const { home, only } = done;
  const next = () => startQuiz(dueWords(host.notebook(), prefs().study.round, only), host.redraw, { home, only });
  const left = dueWords(host.notebook(), Infinity, only);
  const missed = [...done.forgotten].map((id) => host.notebook().get(id)).filter((w) => w !== undefined);
  return [
    h("h1", {}, missed.length ? `${done.total - missed.length} of ${done.total} remembered first time` : "You remembered every one."),
    missed.length > 0 && h("p", {}, "These slipped, so they come back soonest:"),
    missed.length > 0 && h("div", { class: "chips" }, ...missed.map((w) =>
      h("a", { class: "chip han", href: wordLink(w.card.id) }, `${w.card.traditional} ${w.card.pinyin}`))),
    h("div", { class: "play" },
      left.length > 0 && button(`Keep going (${left.length} left)`, next, { "data-focus": "" }),
      homeLink(home), undo),
    ...(left.length ? [] : heldBack(host.notebook(), next, only)),
  ];
}

export function quizView(host: Host): Child[] {
  const notebook = host.notebook();
  // Opened directly, for example after a reload: begin with whatever is due.
  quiz ??= quizOf(dueWords(notebook, prefs().study.round), EVERYTHING);
  const current = quiz;
  if (!current.total) {
    quiz = null;
    return [h("h1", {}, "Nothing to review right now."), homeLink(current.home)];
  }
  // A word may have been removed since the quiz began.
  while (current.queue.length && !notebook.get(current.queue[0])) {
    current.queue.shift();
    current.total--;
  }
  const undo = undoButton(current.past.length ? () => {
    const { before, ...then } = current.past.pop()!;
    notebook.undo(then.queue[0], before);
    // The answer is shown again, ready for another choice.
    Object.assign(current, then, { said: true, peeked: false });
    host.save();
    host.redraw();
  } : null);
  if (!current.queue.length) return finished(host, current, undo);

  const word = notebook.get(current.queue[0])!;
  const { card } = word;
  const progress = (id: string) => notebook.progress(id);
  const { accent, autoplay, spelling, quizzes, retention } = prefs().study;
  const kind = faceFor(word, quizzes);
  const say = (tell = (_: string) => {}) => speak(card, accent, tell);

  const reveal = (typed: string) => {
    current.answer = { typed, verdict: checkAnswer(card, typed) };
    host.redraw();
    if (autoplay && kind !== "listen") say();
  };
  const grade = (g: Grade) => {
    current.past.push({ queue: [...current.queue], forgotten: new Set(current.forgotten), answer: current.answer, before: notebook.before(card.id) });
    if (g === "again") current.forgotten.add(card.id);
    Object.assign(current, { answer: null, said: false, peeked: false });
    const now = new Date();
    if (notebook.grade(card.id, g, now, retention).review!.interval) current.queue.shift();
    current.queue = lineUp(current.queue, progress, now);
    host.save();
    host.redraw();
  };

  const top = h("div", { class: "quiz-top" },
    h("span", { class: "quiet" }, leftOver(current.queue.map(progress))), h("span", { class: "row" }, undo, h("a", { href: current.home }, "Stop here")));
  const meanings = h("ol", { class: "meanings" }, ...card.english.slice(0, 6).map((e) => h("li", {}, e)));

  if (kind !== "write") {
    const listening = kind === "listen" && !current.answer && !current.peeked;
    if (listening && !current.said) {
      current.said = true;
      say();
    }
    return [top, h("article", { class: "word-page" },
      h("p", { class: "clue" }, kind === "listen" ? "Listen. What does it mean?" : "How do you say it, and what does it mean?"),
      listening ? listenTo(() => say(notify), () => { current.peeked = true; host.redraw(); }) : characters(card, current.answer ? "all" : "characters", spelling),
      ...(current.answer
        ? [playButtons(card), meanings, gradeButtons(card, progress(card.id), grade)]
        : [h("div", { class: "grades" }, h("button", { type: "button", class: "main", "data-focus": true, click: () => reveal("") }, "Show answer")), gradeHint(progress(card.id))]))];
  }

  const clue = h("p", { class: "clue" }, cluesFor(card).join("; "));
  if (!current.answer) {
    const field = h("input", { type: "text", "data-focus": true, "aria-label": "Your answer in Chinese", autocomplete: "off", autocapitalize: "none", spellcheck: "false",
      placeholder: "中文, pinyin or ㄅㄆㄇ" }) as HTMLInputElement;
    const submit = (event: Event) => {
      event.preventDefault();
      if (field.value.trim()) reveal(field.value);
    };
    return [top, h("article", { class: "word-page" }, clue, characters(card, "nothing", spelling),
      h("form", { class: "answer", submit }, field, h("button", { type: "submit", class: "action" }, "Check")),
      h("button", { type: "button", class: "link", click: () => reveal("") }, "I don't know"))];
  }

  const { typed, verdict } = current.answer;
  const message: Record<Verdict, string> = {
    right: "Right!",
    untoned: "Right! Check the tones, since you typed none.",
    tones: `Right sound, wrong tone. You typed “${typed.trim()}”.`,
    wrong: typed.trim() ? `Not this time. You typed “${typed.trim()}”.` : "Here it is.",
  };
  // Suggested from what was typed, but the person knows best: a slip of the finger isn't a forgotten word.
  const suggested: Grade = verdict === "wrong" ? "again" : verdict === "tones" ? "hard" : "good";
  return [top, h("article", { class: "word-page" }, clue, characters(card, "all", spelling),
    h("p", { class: `verdict ${suggested === "good" ? "good" : "bad"}`, role: "status" }, message[verdict]),
    playButtons(card), meanings, gradeButtons(card, progress(card.id), grade, suggested))];
}

/** Number keys choose a grade, so quizzes and flashcards can be done without the mouse. */
addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.altKey) return;
  // Ctrl+Z or Z takes the last answer back, as in Anki.
  const undo = event.key.toLowerCase() === "z" && document.querySelector<HTMLElement>('#main [data-key="z"]');
  if (undo) {
    event.preventDefault();
    return undo.click();
  }
  if (event.metaKey || event.ctrlKey) return;
  document.querySelector<HTMLElement>(`#main [data-key="${CSS.escape(event.key)}"]`)?.click();
});
