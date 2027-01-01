import type { Notebook } from "../src/notebook.ts";
import { describeLesson, lessonPrompt } from "../src/prompts.ts";
import { AiProblem, aiSettings } from "./ai.ts";
import { feedbackBox } from "./feedback.ts";
import { type Child, h, wordLink } from "./parts.ts";
import { askWithFeedback, type Host, suggestionRow } from "./suggest.ts";

const PAGE = "#grammar=";
export const lessonLink = (point: string) => PAGE + encodeURIComponent(point);
export function openLesson(): string | null {
  if (!location.hash.startsWith(PAGE)) return null;
  try {
    return decodeURIComponent(location.hash.slice(PAGE.length));
  } catch {
    return null;
  }
}

/** Someone who came here from checking their writing goes back there, also after looking at a phrase in between. */
let fromWriting = false;
addEventListener("hashchange", ({ oldURL }) => {
  if (openLesson() === null) return;
  const before = oldURL.split("#")[1] ?? "";
  fromWriting = before.startsWith("write") || (fromWriting && before.startsWith("word="));
});

/** Lessons being written, and those that failed with the reason. */
const pending = new Map<string, "working" | string>();
/** What the AI said back about your feedback, shown until the app is closed. */
const replies = new Map<string, string>();

async function write(host: Host, point: string, feedback?: string): Promise<void> {
  const redraw = () => { if (openLesson() === point) host.redrawLesson(); };
  const phrase = host.notebook().grammar().get(point)?.[0]?.card;
  const old = host.notebook().lesson(point);
  pending.set(point, "working");
  redraw();
  try {
    const prompt = lessonPrompt(point, { chinese: phrase?.traditional ?? "", english: phrase?.english[0] ?? "" });
    const { answer, reply } = await askWithFeedback(prompt, old ? describeLesson(old) : "", feedback);
    const lesson = await host.checkLesson(answer, point);
    if (!lesson) throw new AiProblem("The lesson didn't pass the dictionary check, so it isn't shown. Try again.");
    host.notebook().saveLesson(lesson);
    host.save();
    pending.delete(point);
    replies.set(point, reply);
  } catch (error) {
    pending.set(point, error instanceof AiProblem ? error.message : "Something went wrong. Try again.");
  }
  redraw();
}

export function lessonView(host: Host, point: string): Child[] {
  const notebook: Notebook = host.notebook();
  const lesson = notebook.lesson(point);
  const phrases = notebook.grammar().get(point) ?? [];
  const back = fromWriting ? h("a", { class: "back", href: "#write" }, "← My writing") : h("a", { class: "back", href: phrases[0] ? wordLink(phrases[0].card.id) : "#notebook" }, phrases[0] ? `← ${phrases[0].card.traditional}` : "← Notebook");
  const title = h("h1", { class: "point" }, point);
  if (!lesson) {
    if (!aiSettings()) return [back, h("article", { class: "word-page" }, title, h("p", {}, "Lessons are written by AI. "), h("a", { href: "#settings" }, "Turn on AI"))];
    const state = pending.get(point);
    // Opening the page is asking for the lesson. After a failure it waits for you to try again.
    if (!state) void Promise.resolve().then(() => write(host, point));
    return [back, h("article", { class: "word-page" }, title,
      !state || state === "working"
        ? h("p", { class: "working", role: "status" }, "Writing your lesson…")
        : h("div", {}, h("p", { class: "verdict bad", role: "status" }, state), h("button", { type: "button", class: "link", click: () => void write(host, point) }, "Try again")))];
  }
  // A rewrite in progress, or one that failed, leaves the lesson you have in place.
  const state = pending.get(point);
  const news = state === "working" ? h("p", { class: "working", role: "status" }, "Rewriting your lesson…")
    : state ? h("p", { class: "verdict bad", role: "status" }, state)
      : replies.get(point) ? h("p", { class: "reply", role: "status" }, replies.get(point)!) : null;
  return [back, h("article", { class: "word-page lesson" }, title, news,
    lesson.structure && h("p", { class: "structure han" }, lesson.structure),
    ...lesson.explanation.map((text) => h("p", {}, text)),
    lesson.english && h("section", {}, h("h2", {}, "Compared with English"), h("p", {}, lesson.english)),
    h("section", {}, h("h2", {}, "Examples"), h("ul", { class: "results" }, ...lesson.examples.map((s) => suggestionRow(host, s, s.card.traditional)))),
    lesson.mistakes.length > 0 && h("section", {}, h("h2", {}, "Common mistakes"),
      h("ul", { class: "mistakes" }, ...lesson.mistakes.map((m) => h("li", {},
        h("p", { class: "han wrong" }, h("span", { class: "sign" }, "✗ "), m.wrong), h("p", { class: "han right" }, h("span", { class: "sign" }, "✓ "), m.right), h("p", { class: "quiet" }, m.why))))),
    phrases.length > 0 && h("section", {}, h("h2", {}, "In your notebook"),
      h("ul", { class: "words" }, ...phrases.map((w) => h("li", { class: "phrase" }, h("a", { href: wordLink(w.card.id) },
        h("span", { class: "han word", lang: "zh-Hant" }, w.card.traditional), h("span", { class: "meaning" }, w.card.english[0] ?? "")))))),
    state !== "working" && feedbackBox((said) => void write(host, point, said), host.wishesChanged))];
}
