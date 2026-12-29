import type { Notebook, SavedWord } from "../src/notebook.ts";
import { checkAnswer, cluesFor, type Grade, pickForQuiz, questionFor, schedule, type Verdict, whenDue } from "../src/review.ts";
import { characters, type Child, h, playButtons, wordLink } from "./parts.ts";

export const QUIZ_SIZE = 10;
const PAGE = "#review";

type Host = { notebook: () => Notebook; save: () => void; redraw: () => void; picture: (word: SavedWord) => HTMLElement | null };

type Quiz = {
  /** Words still to answer. A forgotten word goes to the back and is asked again. */
  queue: string[];
  total: number;
  forgotten: Set<string>;
  /** Null while the question is still open. */
  answer: { typed: string; verdict: Verdict } | null;
};

let quiz: Quiz | null = null;

export const onQuizPage = () => location.hash === PAGE;

export function startQuiz(words: SavedWord[], redraw: () => void): void {
  quiz = { queue: words.map((w) => w.card.id), total: words.length, forgotten: new Set(), answer: null };
  if (onQuizPage()) redraw();
  else location.hash = PAGE;
}

const button = (label: string, click: () => void, props: Record<string, string> = {}, ...more: Child[]) =>
  h("button", { type: "button", class: "action", ...props, click }, label, ...more);

function finished(host: Host, done: Quiz): Child[] {
  const words = host.notebook().words();
  const left = pickForQuiz(words, new Date(), Infinity);
  const missed = [...done.forgotten].map((id) => host.notebook().get(id)).filter((w) => w !== undefined);
  return [
    h("h1", {}, missed.length ? `${done.total - missed.length} of ${done.total} remembered first time` : "You remembered every one."),
    missed.length > 0 && h("p", {}, "You'll see these again tomorrow:"),
    missed.length > 0 && h("div", { class: "chips" }, ...missed.map((w) =>
      h("a", { class: "chip han", href: wordLink(w.card.id) }, `${w.card.traditional} ${w.card.pinyin}`))),
    h("div", { class: "play" },
      left.length > 0 && button(`Keep going (${left.length} left)`, () => startQuiz(left.slice(0, QUIZ_SIZE), host.redraw), { "data-focus": "" }),
      h("a", { class: "back", href: "#today" }, "Back to Today")),
  ];
}

export function quizView(host: Host): Child[] {
  const notebook = host.notebook();
  // Opened directly, for example after a reload: begin with whatever is due.
  quiz ??= (() => {
    const words = pickForQuiz(notebook.words(), new Date(), QUIZ_SIZE);
    return { queue: words.map((w) => w.card.id), total: words.length, forgotten: new Set<string>(), answer: null };
  })();
  const current = quiz;
  if (!current.total) {
    quiz = null;
    return [h("h1", {}, "Nothing to review right now."), h("a", { class: "back", href: "#today" }, "Back to Today")];
  }
  // A word may have been removed since the quiz began.
  while (current.queue.length && !notebook.get(current.queue[0])) {
    current.queue.shift();
    current.total--;
  }
  if (!current.queue.length) {
    quiz = null;
    return finished(host, current);
  }

  const word = notebook.get(current.queue[0])!;
  const { card } = word;
  const kind = questionFor(word);

  const reveal = (typed: string) => {
    current.answer = { typed, verdict: checkAnswer(card, typed) };
    host.redraw();
  };
  const grade = (g: Grade) => {
    current.queue.shift();
    if (g === "forgot") {
      current.forgotten.add(card.id);
      current.queue.push(card.id);
    }
    current.answer = null;
    notebook.grade(card.id, g);
    host.save();
    host.redraw();
  };
  const gradeButton = (g: Grade, label: string, key: string, main = false) => {
    const next = whenDue(schedule(word, g, new Date()).due, new Date());
    return h("button", { type: "button", class: main ? "main" : "", "data-key": key, "data-focus": main || undefined, click: () => grade(g) },
      label, h("small", {}, g === "forgot" ? "again in this quiz" : next));
  };

  // A picture is a clue to the word, so a reading question holds it back until the answer.
  const picture = host.picture(word);
  const top = h("div", { class: "quiz-top" },
    h("span", { class: "quiet" }, `${current.queue.length} to go`), h("a", { href: "#today" }, "Stop here"));
  const meanings = h("ol", { class: "meanings" }, ...card.english.slice(0, 6).map((e) => h("li", {}, e)));

  if (kind === "read") {
    return [top, h("article", { class: "word-page" },
      h("p", { class: "clue" }, "How do you say it, and what does it mean?"),
      characters(card, current.answer ? "all" : "characters"),
      ...(current.answer
        ? [playButtons(card), meanings, picture && h("div", { class: "picture" }, picture), h("div", { class: "grades" },
            gradeButton("forgot", "Forgot", "1"), gradeButton("almost", "Almost", "2"), gradeButton("knew", "Knew it", "3", true))]
        : [h("div", { class: "grades" }, h("button", { type: "button", class: "main", "data-focus": true, click: () => reveal("") }, "Show answer"))]))];
  }

  const clue = h("div", {}, h("p", { class: "clue" }, cluesFor(card).join("; ")), picture && h("div", { class: "picture" }, picture));
  if (!current.answer) {
    const field = h("input", { type: "text", "data-focus": true, "aria-label": "Your answer in Chinese", autocomplete: "off", autocapitalize: "none", spellcheck: "false",
      placeholder: "中文, pinyin or ㄅㄆㄇ" }) as HTMLInputElement;
    const submit = (event: Event) => {
      event.preventDefault();
      if (field.value.trim()) reveal(field.value);
    };
    return [top, h("article", { class: "word-page" }, clue, characters(card, "nothing"),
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
  const earned: Grade = verdict === "wrong" ? "forgot" : verdict === "tones" ? "almost" : "knew";
  const slipped = earned !== "knew";
  return [top, h("article", { class: "word-page" }, clue, characters(card),
    h("p", { class: `verdict ${slipped ? "bad" : "good"}`, role: "status" }, message[verdict]),
    playButtons(card), meanings,
    h("div", { class: "grades" },
      slipped && typed.trim() && gradeButton("knew", "Count it as right", "2"),
      gradeButton(earned, "Next", "1", true)))];
}

/** Number keys choose a grade, so quizzes and flashcards can be done without the mouse. */
addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) return;
  document.querySelector<HTMLElement>(`#main [data-key="${CSS.escape(event.key)}"]`)?.click();
});
