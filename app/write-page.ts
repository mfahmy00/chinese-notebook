// Check my Chinese: someone writes something themselves, and AI rates it, corrects it and says what to learn from it.
import { type Aspect, ASPECTS, describeReview, LONGEST_WRITING, type Mistake, type Review, reviewPrompt, type Suggestion } from "../src/prompts.ts";
import { AiProblem, aiSettings } from "./ai.ts";
import { recall, remember, sameQuestion } from "./answers.ts";
import { feedbackBox } from "./feedback.ts";
import { lessonLink } from "./grammar-page.ts";
import { type Child, h, notify, playButtons, wordLink } from "./parts.ts";
import { askWithFeedback, type Host } from "./suggest.ts";

const PAGE = /^#write(?:=(.*))?$/;
export const writingLink = (text = "") => (text ? `#write=${encodeURIComponent(text)}` : "#write");
export const onWritePage = () => PAGE.test(location.hash);

type WriteHost = Omit<Host, "redraw"> & { redraw: () => void; checkReview: (reply: string, written: string) => Promise<Review | null> };

/** What is in the two boxes. It stays while the app is open, so looking at a word or lesson doesn't lose it. */
const draft = { written: "", meant: "" };
type Check = { written: string; meant: string; state: "working" | "done" | "failed"; review?: Review; problem: string; reply: string; saved: boolean };
let latest: Check | null = null;

async function check(host: WriteHost, { again = false, feedback }: { again?: boolean; feedback?: string } = {}): Promise<void> {
  const before = latest?.review;
  // Feedback is about the text that was checked, whatever is in the box by now.
  const { written, meant } = feedback && latest ? latest : { written: draft.written.trim(), meant: draft.meant.trim() };
  const mine: Check = latest = { written, meant, state: "working", problem: "", reply: "", saved: false };
  const question = ["review", aiSettings()!.model, sameQuestion(written), sameQuestion(meant)].join("|");
  host.redraw();
  const old = again || feedback ? null : await recall<Review>(question);
  if (old) Object.assign(mine, { state: "done", review: old, saved: true });
  else {
    try {
      const { answer, reply } = await askWithFeedback(reviewPrompt(written, meant, [...host.notebook().grammar().keys()]), before ? describeReview(before) : "", feedback);
      const review = await host.checkReview(answer, written);
      if (!review) throw new AiProblem("The AI's answer didn't pass the dictionary check, so it isn't shown. Try again.");
      Object.assign(mine, { state: "done", review, reply });
      void remember(question, review);
    } catch (error) {
      Object.assign(mine, { state: "failed", problem: error instanceof AiProblem ? error.message : "Something went wrong. Try again." });
    }
  }
  // A newer check has taken its place.
  if (latest === mine) host.redraw();
}

// ------------------------------------------------------------------ The result

const NAMES: Record<Aspect, string> = { grammar: "Grammar", words: "Word choice", natural: "Sounds natural" };
const KINDS: Record<Mistake["kind"], string> = { word: "Vocabulary", grammar: "Grammar", character: "Wrong character" };
const verdict = (score: number) => (score === 10 ? "Just like a native speaker" : score >= 8 ? "Very good" : score >= 6 ? "Clear, with some mistakes" : score >= 4 ? "Getting there" : "Hard to follow");

/** What was written, with each mistake marked and numbered like the list below it. */
function marked(written: string, mistakes: Mistake[]): Child[] {
  const pieces: Child[] = [];
  const spots = mistakes.map((m, i) => ({ from: m.wrong ? written.indexOf(m.wrong) : -1, text: m.wrong, n: i + 1 })).filter((s) => s.from >= 0).sort((a, b) => a.from - b.from || b.text.length - a.text.length);
  let at = 0;
  for (const { from, text, n } of spots) {
    // One inside another is only in the list.
    if (from < at) continue;
    pieces.push(written.slice(at, from), h("mark", { class: "slip" }, text, h("sup", {}, String(n))));
    at = from + text.length;
  }
  return [...pieces, written.slice(at)];
}

/** Saves a sentence without counting it in World Search: it is the person's own writing. */
function keep(host: WriteHost, suggestion: Suggestion, point?: string): void {
  const notebook = host.notebook();
  // What an earlier check taught about the same sentence stays.
  const before = notebook.get(suggestion.card.id)?.grammar ?? [];
  const grammar = [...before, ...suggestion.grammar.filter((g) => !before.some((b) => b.point === g.point))];
  notebook.recordSuggestion(suggestion.card.traditional, { ...suggestion, grammar });
  host.save();
  if (!point) notify(`Saved ${suggestion.card.traditional} to your notebook.`);
}

const savedOr = (host: WriteHost, suggestion: Suggestion) => (host.notebook().get(suggestion.card.id)
  ? h("a", { href: wordLink(suggestion.card.id) }, "Open in my notebook")
  : h("button", { type: "button", class: "link", click: () => { keep(host, suggestion); host.redraw(); } }, "Save this sentence"));

const sentenceBox = (host: WriteHost, suggestion: Suggestion) => h("li", {},
  h("p", { class: "han big", lang: "zh-Hant" }, suggestion.card.traditional), h("p", { class: "quiet" }, suggestion.card.pinyin), h("p", {}, suggestion.card.english[0] ?? ""),
  suggestion.note && h("p", { class: "quiet" }, suggestion.note),
  h("div", { class: "sentence-tools" }, playButtons(suggestion.card), savedOr(host, suggestion)));

function mistakeItem(host: WriteHost, review: Review) {
  const notebook = host.notebook();
  const learn = ({ card, point, sentence }: Mistake): Child => {
    if (card) {
      const name = [h("span", { class: "han" }, card.traditional), ` ${card.pinyin}`];
      return notebook.get(card.id) ? h("a", { href: wordLink(card.id) }, "In your notebook: ", ...name)
        : h("button", { type: "button", class: "action quiet-action", click: () => { notebook.record(card.traditional, card); host.save(); notify(`Saved ${card.traditional} to your notebook.`); host.redraw(); } }, "Save ", ...name);
    }
    if (!point) return null;
    const phrase = review.corrected[sentence];
    const isSaved = Boolean(notebook.lesson(point));
    return h("a", { class: isSaved ? "" : "action quiet-action", href: lessonLink(point), click: () => { if (phrase.parts.length) keep(host, phrase, point); } }, isSaved ? `Open the lesson: ${point}` : `Save a lesson: ${point}`);
  };
  return (m: Mistake) => h("li", {},
    h("p", { class: "status" }, KINDS[m.kind]),
    m.wrong ? h("p", { class: "han wrong" }, h("span", { class: "sign" }, "✗ "), m.wrong) : h("p", { class: "quiet" }, "Something is missing"),
    h("p", { class: "han right" }, h("span", { class: "sign" }, "✓ "), m.right), h("p", {}, m.why), h("div", { class: "learn" }, learn(m)));
}

function result(host: WriteHost, done: Check): Child[] {
  const review = done.review!;
  const { score, aspects, summary, corrected, mistakes, others } = review;
  return [h("article", { class: "word-page review" },
    done.reply && h("p", { class: "reply", role: "status" }, done.reply),
    h("div", { class: "score" }, h("p", { class: "mark", "aria-label": `${score} out of 10` }, h("strong", {}, String(score)), h("span", {}, "/10")), h("div", {}, h("h2", {}, verdict(score)), h("p", {}, summary))),
    h("dl", { class: "aspects" }, ...ASPECTS.flatMap((a) => [h("dt", {}, NAMES[a]), h("dd", {}, h("progress", { max: "5", value: String(aspects[a]), "aria-hidden": "true" }), ` ${aspects[a]} of 5`)])),
    h("section", {}, h("h2", {}, "What you wrote"), h("p", { class: "han big mine" }, ...marked(done.written, mistakes))),
    mistakes.length > 0 && h("section", {}, h("h2", {}, mistakes.length === 1 ? "1 thing to fix" : `${mistakes.length} things to fix`), h("ol", { class: "mistakes numbered" }, ...mistakes.map(mistakeItem(host, review)))),
    h("section", {}, h("h2", {}, mistakes.length ? "Corrected" : "Nothing to correct"), h("ul", { class: "fixed" }, ...corrected.map((s) => sentenceBox(host, s)))),
    others.length > 0 && h("section", {}, h("h2", {}, "Other ways to say it"), h("ul", { class: "fixed" }, ...others.map((s) => sentenceBox(host, s)))),
    done.saved && h("p", { class: "credit" }, "This is the answer from last time, so it cost nothing. ", h("button", { type: "button", class: "link", click: () => void check(host, { again: true }) }, "Check it again")),
    feedbackBox((said) => void check(host, { feedback: said }), host.wishesChanged))];
}

// ------------------------------------------------------------------ The page

export function writeView(host: WriteHost): Child[] {
  const given = location.hash.match(PAGE)?.[1];
  if (given) {
    try {
      const text = decodeURIComponent(given).slice(0, LONGEST_WRITING);
      if (text !== draft.written) Object.assign(draft, { written: text, meant: "" });
    } catch { /* An address typed wrong. */ }
    // Kept in the box from here on, so changing it isn't undone by the address.
    history.replaceState(null, "", "#write");
  }
  const back = h("a", { class: "back", href: "#today" }, "← Today");
  const title = [h("h1", {}, "Check my Chinese"), h("p", { class: "quiet" }, "Write something in Chinese yourself. AI rates it, shows what to fix, and turns your mistakes into words and lessons for your notebook.")];
  if (!aiSettings()) return [back, ...title, h("p", {}, "This needs your own AI key. Each check costs roughly a cent or two."), h("p", { class: "play" }, h("a", { class: "action", href: "#settings" }, "Turn on AI"))];

  const problem = h("p", { class: "verdict bad", role: "status" });
  const written = h("textarea", { id: "written", rows: "3", maxlength: String(LONGEST_WRITING), lang: "zh-Hant", class: "han", placeholder: "我昨天去學校了。", input: () => { draft.written = written.value; } }) as HTMLTextAreaElement;
  const meant = h("input", { id: "meant", type: "text", maxlength: "200", autocomplete: "off", placeholder: "I went to school yesterday.", input: () => { draft.meant = meant.value; } }) as HTMLInputElement;
  written.value = draft.written;
  meant.value = draft.meant;
  const working = latest?.state === "working";
  const submit = (event: Event) => {
    event.preventDefault();
    if (!/\p{Script=Han}/u.test(written.value)) {
      problem.textContent = "Write it in Chinese characters first.";
      return written.focus();
    }
    void check(host);
  };
  const isSame = latest && latest.written === draft.written.trim() && latest.meant === draft.meant.trim();
  return [back, ...title,
    h("form", { class: "write", submit },
      h("div", { class: "field" }, h("label", { for: "written" }, "Your Chinese"), written),
      h("div", { class: "field" }, h("label", { for: "meant" }, "What you wanted to say, in English (optional)"), meant),
      problem,
      h("div", { class: "play" }, h("button", { type: "submit", class: "action", disabled: working }, latest?.state === "done" && !isSame ? "Check the new version" : "Check it"), h("small", {}, "Uses a little of your credit."))),
    ...(working ? [h("p", { class: "working", role: "status" }, "Reading your Chinese…")]
      : latest?.state === "failed" ? [h("p", { class: "verdict bad", role: "status" }, latest.problem), h("button", { type: "button", class: "link", click: () => void check(host) }, "Try again")]
        : latest ? result(host, latest) : [])];
}

/** On the Today page. */
export const writingInvitation = (): Child[] => [h("h2", { class: "title" }, "Check my Chinese"), h("p", {}, "Write a sentence yourself, and see how good it is and what to fix."),
  h("p", { class: "play" }, h("a", { href: writingLink() }, "Write something"))];
/** Nothing of it stays for the next person on this device. */
export function forgetWriting(): void {
  latest = null;
  Object.assign(draft, { written: "", meant: "" });
}
