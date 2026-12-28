// Phrases and example sentences suggested by AI, checked against the dictionary before they are shown.
import type { Lesson, Notebook, SavedWord } from "../src/notebook.ts";
import { sentencesPrompt, type Suggestion, translatePrompt } from "../src/prompts.ts";
import { AiProblem, aiSettings, askClaude } from "./ai.ts";
import { recall, remember, sameQuestion } from "./answers.ts";
import { askGoogle, googleReady } from "./google.ts";
import { type Child, h } from "./parts.ts";

/** What suggestions and lessons need from the page that shows them. */
export type Host = {
  notebook: () => Notebook;
  save: () => void;
  checkTranslation: (reply: string) => Promise<Suggestion[] | null>;
  plainPhrase: (chinese: string, english: string) => Promise<Suggestion[] | null>;
  checkSentences: (reply: string, word: SavedWord) => Promise<Suggestion[] | null>;
  checkLesson: (reply: string, point: string) => Promise<Lesson | null>;
  redraw: () => void;
  redrawLesson: () => void;
  /** Saves a suggestion and stays on the page. */
  keep: (suggestion: Suggestion, query: string) => void;
  /** Saves a suggestion and opens it. */
  choose: (suggestion: Suggestion, query: string) => void;
};
type Request = { about: string; state: "working" | "done" | "failed"; found: Suggestion[]; problem: string; by?: "google"; saved?: boolean };

/** The latest request of each kind. An answer that arrives after a newer question is ignored. */
const latest: { translation: Request | null; sentences: Request | null } = { translation: null, sentences: null };

/** Whether anything here can translate: your own AI, or the free translator this site offers. */
export const canTranslate = () => Boolean(aiSettings()) || googleReady();

async function run(host: Host, kind: "translation" | "sentences", about: string, ask: () => Promise<Suggestion[] | null>, { by, again = false }: { by?: "google"; again?: boolean } = {}): Promise<Suggestion[]> {
  if (!by && !aiSettings()) {
    location.hash = "#settings";
    return [];
  }
  const request: Request = { about, state: "working", found: [], problem: "", by };
  latest[kind] = request;
  // Each AI model and Google answer differently, so each has its own saved answers.
  const question = [kind, by ?? aiSettings()!.model, sameQuestion(about)].join("|");
  const before = again ? null : await recall(question);
  if (before) {
    Object.assign(request, { state: "done", found: before, saved: true });
    if (latest[kind] === request) host.redraw();
    return before;
  }
  host.redraw();
  try {
    const found = await ask();
    if (!found?.length) throw new AiProblem(by ? "That translation couldn't be read. Try different words." : "The AI's answer didn't pass the dictionary check, so it isn't shown. Try again.");
    Object.assign(request, { state: "done", found });
    void remember(question, found);
  } catch (error) {
    Object.assign(request, { state: "failed", problem: error instanceof AiProblem ? error.message : "Something went wrong. Try again." });
  }
  if (latest[kind] === request) host.redraw();
  return request.found;
}

/** Chinese you look up is kept without asking: you met it somewhere and want to remember it. */
export async function translate(host: Host, query: string, again = false): Promise<void> {
  const isChinese = /\p{Script=Han}/u.test(query);
  const known = [...host.notebook().grammar().keys()];
  const [best] = !aiSettings() && googleReady()
    ? await run(host, "translation", query, async () => {
        const translated = await askGoogle(query, isChinese ? "en" : "zh-TW");
        const found = await (isChinese ? host.plainPhrase(query, translated) : host.plainPhrase(translated, query));
        // The credit stays with a saved phrase. A single dictionary word needs none: everything on its card is the dictionary's.
        return found && found.map((s) => (s.parts.length ? { ...s, note: "Translated by Google." } : s));
      }, { by: "google", again })
    : await run(host, "translation", query, async () => host.checkTranslation(await askClaude(translatePrompt(query, known))), { again });
  if (best && isChinese) host.keep(best, query);
}

export function suggestionRow(host: Host, suggestion: Suggestion, query: string): HTMLElement {
  const { card, note } = suggestion;
  return h("li", {}, h("button", { type: "button", class: "result phrase", click: () => host.choose(suggestion, query) },
    h("span", { class: "han word", lang: "zh-Hant" }, card.traditional),
    h("span", { class: "details" },
      h("span", {}, card.pinyin), h("span", { class: "han" }, card.bopomofo),
      card.simplified !== card.traditional && h("span", { class: "han", lang: "zh-Hans" }, `简 ${card.simplified}`),
      suggestion.literal && h("span", { class: "literal" }, `Word for word: ${suggestion.literal}`),
      h("span", { class: "meaning" }, note || card.english[0])),
    h("span", { class: "status" }, host.notebook().get(card.id) ? "In notebook" : "Save")));
}

function outcome(host: Host, request: Request, title: string, again: (fresh?: boolean) => void): Child[] {
  if (request.state === "working") return [h("p", { class: "working", role: "status" }, request.by ? "Translating…" : "Asking the AI…")];
  if (request.state === "failed") {
    return [h("p", { class: "verdict bad", role: "status" }, request.problem),
      h("div", { class: "row" }, h("button", { type: "button", class: "link", click: () => again() }, "Try again"), h("a", { href: "#settings" }, "AI settings"))];
  }
  return [h("h2", {}, title), h("ul", { class: "results" }, ...request.found.map((s) => suggestionRow(host, s, request.about))),
    request.saved && !request.by && h("p", { class: "credit" }, "This is the answer from last time, so it cost nothing. ",
      h("button", { type: "button", class: "link", click: () => again(true) }, "Ask again")),
    request.by && h("p", { class: "credit" }, h("a", { href: "https://translate.google.com", target: "_blank", rel: "noopener" }, "Translated by Google"),
      ". This is a machine translation: it may be stiff, and characters with several readings may get the wrong pinyin. ", h("a", { href: "#settings" }, "AI gives natural phrasing and grammar lessons"), ".")];
}

/** The translation of what is in the search box, or the button that asks for one. */
export function translation(host: Host, query: string, inDictionary: boolean): HTMLElement {
  const again = (fresh = false) => void translate(host, query, fresh);
  const request = latest.translation;
  if (request?.about === query) return h("section", { class: "suggested" }, ...outcome(host, request, "How to say it", again));
  return h("section", { class: "suggested" },
    h("button", { type: "button", class: inDictionary ? "link" : "action", click: () => again() }, inDictionary ? aiSettings() ? "Not sure which? Ask the AI" : "Translate it instead" : `Translate “${query}”`));
}

/** Example sentences on a word's page. Only this section is redrawn, so an open photo search beside it is left alone. */
export function exampleSentences(host: Host, word: SavedWord): HTMLElement {
  const { card } = word;
  const section = h("section", {});
  const own: Host = { ...host, redraw: () => { if (section.isConnected) draw(); }, choose: (s) => host.choose(s, card.traditional) };
  const again = (fresh = false) => void run(own, "sentences", card.id, async () =>
    host.checkSentences(await askClaude(sentencesPrompt(card, host.notebook().words().filter((w) => !w.parts).map((w) => w.card))), word), { again: fresh });
  const draw = () => section.replaceChildren(...(latest.sentences?.about === card.id
    ? outcome(own, latest.sentences, "Example sentences", again)
    : [h("h2", {}, "Example sentences"), h("button", { type: "button", class: "link", click: () => again() }, "Write some with words I know")]).filter((c): c is Node | string => Boolean(c)));
  draw();
  return section;
}
