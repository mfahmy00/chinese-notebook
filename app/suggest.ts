// Ways to say something. The dictionary comes first, then Google, and AI when the person asks to go deeper.
// Everything is checked against the dictionary before it is shown.
import type { Lesson, Notebook, SavedWord } from "../src/notebook.ts";
import { describe, type Prompt, replyIn, sentencesPrompt, type Suggestion, translatePrompt, withFeedback, withWishes } from "../src/prompts.ts";
import { AiProblem, aiSettings, askClaude } from "./ai.ts";
import { recall, remember, sameQuestion } from "./answers.ts";
import { feedbackBox } from "./feedback.ts";
import { askGoogle, findGoogle, googleReady } from "./google.ts";
import { type Child, h } from "./parts.ts";
import { prefs } from "./prefs.ts";
import { writingLink } from "./write-page.ts";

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
  /** The person asked for something to be remembered. */
  wishesChanged: () => void;
  /** Saves a suggestion and stays on the page. */
  keep: (suggestion: Suggestion, query: string) => void;
  /** Saves a suggestion and opens it. */
  choose: (suggestion: Suggestion, query: string) => void;
};
type Kind = "google" | "ai" | "sentences";
type Request = { about: string; state: "working" | "done" | "failed"; found: Suggestion[]; problem: string; saved: boolean; reply: string };
type Answered = { found: Suggestion[] | null; reply?: string };

/** The latest request of each kind. An answer that arrives after a newer question is ignored. */
const latest: Record<Kind, Request | null> = { google: null, ai: null, sentences: null };
const about = (kind: Kind, what: string) => (latest[kind]?.about === what ? latest[kind] : null);

async function run(host: Host, kind: Kind, what: string, ask: () => Promise<Answered>, again = false): Promise<Suggestion[]> {
  if (kind !== "google" && !aiSettings()) {
    location.hash = "#settings";
    return [];
  }
  const request: Request = { about: what, state: "working", found: [], problem: "", saved: false, reply: "" };
  latest[kind] = request;
  // Each AI model and Google answer differently, so each has its own saved answers.
  const question = [kind === "sentences" ? kind : "translation", kind === "google" ? kind : aiSettings()!.model, sameQuestion(what)].join("|");
  const before = again ? null : await recall<Suggestion[]>(question);
  if (before) {
    Object.assign(request, { state: "done", found: before, saved: true });
    if (latest[kind] === request) host.redraw();
    return before;
  }
  host.redraw();
  try {
    const { found, reply = "" } = await ask();
    if (!found?.length) throw new AiProblem(kind === "google" ? "That translation couldn't be read. Try different words." : "The AI's answer didn't pass the dictionary check, so it isn't shown. Try again.");
    Object.assign(request, { state: "done", found, reply });
    void remember(question, found);
  } catch (error) {
    Object.assign(request, { state: "failed", problem: error instanceof AiProblem ? error.message : "Something went wrong. Try again." });
  }
  if (latest[kind] === request) host.redraw();
  return request.found;
}

/** Sends a prompt with everything the person has asked to have remembered, and their feedback on the last answer if they gave any. */
export async function askWithFeedback(prompt: Prompt, previous: string, feedback?: string): Promise<{ answer: string; reply: string }> {
  const full = withWishes(prompt, prefs().wishes);
  const answer = await askClaude(feedback ? withFeedback(full, previous, feedback) : full);
  return { answer, reply: feedback ? replyIn(answer) : "" };
}

const isChinese = (text: string) => /\p{Script=Han}/u.test(text);

/** Chinese you look up is kept without asking: you met it somewhere and want to remember it. */
const keepChinese = (host: Host, query: string, [best]: Suggestion[]) => { if (best && isChinese(query)) host.keep(best, query); };

/** What Enter and the Translate button do: Google if this site has it, since it is free and quick. Otherwise AI. */
export async function translate(host: Host, query: string): Promise<void> {
  // Never turns to AI, which costs money, without making sure the free way is really missing.
  if (!googleReady()) await findGoogle();
  if (!googleReady()) return goDeeper(host, query);
  keepChinese(host, query, await run(host, "google", query, async () => {
    const translated = await askGoogle(query, isChinese(query) ? "en" : "zh-TW");
    const found = await (isChinese(query) ? host.plainPhrase(query, translated) : host.plainPhrase(translated, query));
    // The credit stays with a saved phrase. A single dictionary word needs none: everything on its card is the dictionary's.
    return { found: found && found.map((s) => (s.parts.length ? { ...s, note: "Translated by Google." } : s)) };
  }));
}

/** AI, when you want more than a translation: natural ways to say it, when to use each, and the grammar. */
export async function goDeeper(host: Host, query: string, { again = false, feedback }: { again?: boolean; feedback?: string } = {}): Promise<void> {
  const previous = describe(about("ai", query)?.found ?? []);
  keepChinese(host, query, await run(host, "ai", query, async () => {
    const { answer, reply } = await askWithFeedback(translatePrompt(query, [...host.notebook().grammar().keys()]), previous, feedback);
    return { found: await host.checkTranslation(answer), reply };
  }, again || Boolean(feedback)));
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

type Actions = { again: () => void; fresh?: () => void; feedback?: (said: string) => void };

function outcome(host: Host, request: Request, title: string, { again, fresh, feedback }: Actions): Child[] {
  const byAi = Boolean(feedback);
  if (request.state === "working") return [h("p", { class: "working", role: "status" }, byAi ? "Asking the AI…" : "Translating…")];
  if (request.state === "failed") {
    return [h("p", { class: "verdict bad", role: "status" }, request.problem),
      h("div", { class: "row" }, h("button", { type: "button", class: "link", click: again }, "Try again"), byAi && h("a", { href: "#settings" }, "AI settings"))];
  }
  return [h("h2", {}, title),
    request.reply && h("p", { class: "reply", role: "status" }, request.reply),
    h("ul", { class: "results" }, ...request.found.map((s) => suggestionRow(host, s, request.about))),
    byAi && request.saved && h("p", { class: "credit" }, "This is the answer from last time, so it cost nothing. ", h("button", { type: "button", class: "link", click: fresh }, "Ask again")),
    byAi ? feedbackBox(feedback!, host.wishesChanged)
      : h("p", { class: "credit" }, h("a", { href: "https://translate.google.com", target: "_blank", rel: "noopener" }, "Translated by Google"), ". It may be stiff, and characters with several readings may get the wrong pinyin.")];
}

/** Everything beyond the dictionary for what is in the search box: Google first, then the offer to go deeper with AI. */
export function translation(host: Host, query: string, inDictionary: boolean): HTMLElement {
  const google = about("google", query);
  const ai = about("ai", query);
  const deeper = () => void goDeeper(host, query);
  const parts: Child[] = [];
  // Someone who typed a whole sentence in Chinese may have written it themselves.
  const mine = isChinese(query) && !inDictionary && h("p", {}, h("a", { href: writingLink(query) }, "Did you write this? Check my Chinese"));
  if (google) parts.push(...outcome(host, google, "How to say it", { again: () => void translate(host, query) }));
  else if (!inDictionary && !(ai && !googleReady())) parts.push(h("button", { type: "button", class: "action", click: () => void translate(host, query) }, `Translate “${query}”`));
  else if (inDictionary && googleReady()) parts.push(h("button", { type: "button", class: "link", click: () => void translate(host, query) }, "Translate with Google"));
  if (ai) {
    parts.push(h("div", { class: "deeper" }, ...outcome(host, ai, "In depth, from AI", {
      again: deeper, fresh: () => void goDeeper(host, query, { again: true }), feedback: (said) => void goDeeper(host, query, { feedback: said }),
    }).filter((c): c is Node | string => Boolean(c))));
  } else if (inDictionary || google?.state === "done" || google?.state === "failed") {
    parts.push(h("div", { class: "deeper" }, h("button", { type: "button", class: "action quiet-action", click: deeper }, "Go deeper with AI"),
      h("small", {}, aiSettings() ? "Natural ways to say it, when to use each, and the grammar. Uses a little of your credit." : "Natural ways to say it, when to use each, and the grammar. Needs your own AI key.")));
  }
  return h("section", { class: "suggested" }, ...parts, mine);
}

/** Example sentences on a word's page. Only this section is redrawn. */
export function exampleSentences(host: Host, word: SavedWord, written: HTMLElement): HTMLElement {
  const { card } = word;
  const section = h("section", {});
  const own: Host = { ...host, redraw: () => { if (section.isConnected) draw(); }, choose: (s) => host.choose(s, card.traditional) };
  const ask = (again = false, feedback?: string) => {
    const previous = describe(about("sentences", card.id)?.found ?? []);
    const known = host.notebook().words().filter((w) => !w.parts).map((w) => w.card);
    void run(own, "sentences", card.id, async () => {
      const { answer, reply } = await askWithFeedback(sentencesPrompt(card, known), previous, feedback);
      return { found: await host.checkSentences(answer, word), reply };
    }, again || Boolean(feedback));
  };
  const draw = () => {
    const request = about("sentences", card.id);
    section.replaceChildren(...(request
      ? outcome(own, request, "Example sentences", { again: () => ask(), fresh: () => ask(true), feedback: (said) => ask(true, said) })
      : [h("h2", {}, "Example sentences"), written, h("button", { type: "button", class: "link", click: () => ask() }, "Write some with words I know")]).filter((c): c is Node | string => Boolean(c)));
  };
  draw();
  return section;
}
