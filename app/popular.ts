// World Search: what everyone looks up most. Look-ups are counted without names, and people are told before the first one is.
import type { Card } from "../src/dictionary.ts";
import type { Suggestion } from "../src/prompts.ts";
import type { Ranked } from "../server/popular.ts";
import { changed } from "./account.ts";
import type { StudyHost } from "./card.ts";
import { type Child, h, levelBadge, notify, playButtons, wordLink } from "./parts.ts";
import { prefs, setPrefs } from "./prefs.ts";

const PAGE = "#world";
const ADDRESS = "api/popular";
const TOLD = "chinese-notebook-popular-told";
const COUNTED = "chinese-notebook-counted";
const WEEK = 7 * 86_400_000;
export const onPopularPage = () => location.hash === PAGE;

// ------------------------------------------------------------------ Counting

/** Words that have no place on a page for everyone. */
const isUnfit = (card: Card) => /\((vulgar|taboo|derog)|vulgar\)|obscene|\bfuck|\bshit\b|\bcunt\b|\bprostitut/i.test(card.english.join(" "));

/** What this device had counted and when: a word once a week, a sentence once. */
const counted = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(COUNTED) ?? "null") ?? {};
  } catch {
    return {};
  }
};
export const forgetCounted = () => localStorage.removeItem(COUNTED);

/** Says what will be counted, once, as soon as no other notice is in the way. Nothing is counted before that. */
let telling = false;
function tellFirst(): void {
  if (telling) return;
  telling = true;
  const say = () => {
    if (document.querySelector("#notice")!.hasChildNodes() || document.visibilityState !== "visible") return void setTimeout(say, 1000);
    localStorage.setItem(TOLD, "yes");
    notify("New: World Search shows what everyone looks up most. From now on yours count too, without your name.", () => { setPrefs({ share: false }); changed(); notify("Your look-ups won't be counted."); }, "Don't count mine", 20_000);
  };
  setTimeout(say, 1500);
}

const send = async (body: object): Promise<{ text?: boolean }> => {
  const response = await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return response.ok ? response.json() : Promise.reject(new Error(String(response.status)));
};

/** Counts a look-up. A sentence leaves this device only as a fingerprint, unless enough others have looked up the very same one. */
export async function countLookUp({ card, parts }: Pick<Suggestion, "card"> & Partial<Pick<Suggestion, "parts">>): Promise<void> {
  if (!prefs().share || !import.meta.env.PROD) return;
  if (!localStorage.getItem(TOLD)) return tellFirst();
  const now = Date.now();
  const before = counted();
  const isSentence = Boolean(parts?.length);
  const chinese = card.traditional;
  const last = before[card.id] ?? 0;
  if (isUnfit(card) || (isSentence ? last : last > now - WEEK)) return;
  if (isSentence && (chinese.length > 40 || /[\p{N}A-Za-z@]/u.test(chinese))) return;
  try {
    if (!isSentence) await send({ word: card.id });
    else {
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(chinese)));
      const sentence = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      if ((await send({ sentence })).text) await send({ sentence, chinese, english: card.english[0] ?? "" });
    }
    // Only the newest are remembered, so this never grows large.
    localStorage.setItem(COUNTED, JSON.stringify(Object.fromEntries(Object.entries({ ...counted(), [card.id]: now }).sort((a, b) => b[1] - a[1]).slice(0, 1000))));
  } catch { /* Offline, or hosted without it. One look-up more or less doesn't matter. */ }
}

// ------------------------------------------------------------------ The lists

type Shown = { words: { card: Card; count: number }[]; sentences: { suggestion: Suggestion; count: number }[] };
let lists: { at: number; week: Shown; ever: Shown } | null = null;
let state: "" | "asking" | "failed" = "";
/** After a failure it is left alone for a while. */
let retryAt = 0;
let period: "week" | "ever" = "week";

/** Only what this device's own dictionary knows is shown, whatever the server says. */
async function prepareList(host: StudyHost, { words, sentences }: Ranked): Promise<Shown> {
  const cards = new Map(((await host.work("cards", { ids: words.map(([id]) => id) })) ?? []).map((c) => [c.id, c]));
  const phrases = await Promise.all(sentences.map(async ({ chinese, english, count }) => {
    const [suggestion] = (await host.work("plain", { chinese, english })) ?? [];
    return suggestion?.parts.length ? [{ suggestion, count }] : [];
  }));
  return { words: words.flatMap(([id, count]) => { const card = cards.get(id); return card && !isUnfit(card) ? [{ card, count }] : []; }), sentences: phrases.flat() };
}

function load(host: StudyHost, redraw: () => void): void {
  if (state === "asking" || !host.ready() || Date.now() < retryAt || (lists && Date.now() - lists.at < 5 * 60_000)) return;
  state = "asking";
  void (async () => {
    try {
      const response = await fetch(ADDRESS);
      const { week, ever } = (await response.json()) as { week: Ranked; ever: Ranked };
      if (!response.ok) throw new Error();
      lists = { at: Date.now(), week: await prepareList(host, week), ever: await prepareList(host, ever) };
      state = "";
    } catch {
      state = "failed";
      retryAt = Date.now() + 20_000;
    }
    redraw();
  })();
}

const times = (n: number) => `${n.toLocaleString()}×`;
const wordAddress = (host: StudyHost, card: Card) => (host.notebook().get(card.id) ? wordLink(card.id) : `#see=popular/${encodeURIComponent(card.id)}`);
/** Saves something others looked up. It was only seen here, so it isn't counted as a look-up. */
const addButton = (host: StudyHost, card: Card, keep: () => void) => (host.notebook().get(card.id)
  ? h("a", { class: "add", href: wordLink(card.id), "aria-label": `Open ${card.traditional} in my notebook` }, "Saved")
  : h("button", { type: "button", class: "add", "aria-label": `Add ${card.traditional} to my notebook`, click: () => { keep(); host.save(); host.redraw(); notify(`Saved ${card.traditional} to your notebook.`); } }, "+ Add"));

const wordLine = (host: StudyHost) => ({ card, count }: Shown["words"][number]) => h("li", {}, h("a", { href: wordAddress(host, card) },
  h("span", { class: "han word", lang: "zh-Hant" }, card.traditional),
  h("span", { class: "about" }, h("span", {}, card.pinyin, " ", levelBadge(card)), h("span", { class: "meaning" }, card.english.slice(0, 3).join("; "))),
  h("span", { class: "stage", title: `Looked up ${count} times` }, times(count))),
  addButton(host, card, () => host.notebook().record(card.traditional, card)));

/** The popular words now showing, for looking through their cards one by one. */
export const popularWords = (): Card[] => (lists ? lists[period].words.map((w) => w.card) : []);

export function popularView(host: StudyHost): Child[] {
  load(host, () => { if (onPopularPage()) host.redraw(); });
  const tab = (to: typeof period, name: string) => h("button", { type: "button", class: "tab", "aria-pressed": String(period === to), click: () => { period = to; host.redraw(); } }, name);
  const { share } = prefs();
  const top = [h("a", { class: "back", href: "#today" }, "← Today"), h("h1", {}, "World Search"),
    h("p", { class: "quiet" }, "See what everyone else is looking up, and add what you like to your notebook."),
    h("div", { class: "tabs" }, tab("week", "This week"), tab("ever", "All time"))];
  const privacy = h("section", { class: "privacy" }, h("h2", {}, "How it's counted"),
    h("p", {}, "Without names. Only a count is kept, not who looked something up. A word shows after it was looked up twice. The text of a sentence isn't sent until three people have looked up the same one, so what only you have written never leaves your device this way."),
    h("p", { class: "row" }, h("span", {}, share ? "Your look-ups are counted." : "Your look-ups aren't counted."),
      h("button", { type: "button", class: "link", click: () => { setPrefs({ share: !share }); localStorage.setItem(TOLD, "yes"); changed(); host.redraw(); } }, share ? "Don't count mine" : "Count mine")));
  if (!lists) return [...top, h("p", { class: "quiet", role: "status" }, state === "failed" ? "The list can't be reached. Check your connection and come back." : "Counting…"), privacy];

  const { words, sentences } = lists[period];
  const phrase = ({ suggestion, count }: Shown["sentences"][number]) => {
    const { card } = suggestion;
    return h("li", { class: "popular-sentence" }, h("p", { class: "row" }, h("span", { class: "han big", lang: "zh-Hant" }, card.traditional), h("span", { class: "stage" }, times(count))),
      h("p", { class: "quiet" }, card.pinyin), h("p", {}, card.english[0]),
      h("div", { class: "sentence-tools" }, playButtons(card), addButton(host, card, () => host.notebook().recordSuggestion(card.traditional, suggestion))));
  };
  return [...top,
    h("h2", {}, "Words"),
    words.length ? h("ol", { class: "words browse ranked" }, ...words.map(wordLine(host)))
      : h("p", { class: "quiet" }, period === "week" ? "Nothing yet this week. A word shows here once it has been looked up twice." : "Nothing yet. A word shows here once it has been looked up twice."),
    h("h2", {}, "Sentences"),
    sentences.length ? h("ol", { class: "ranked" }, ...sentences.map(phrase)) : h("p", { class: "quiet" }, "None yet. A sentence shows here once three people have looked up the same one."),
    privacy];
}

/** A few of them for the Today page, once there are some. */
export function popularNow(host: StudyHost, redraw: () => void): Child[] {
  load(host, redraw);
  const words = lists?.week.words.slice(0, 5) ?? [];
  return [h("h2", { class: "title" }, "World Search"),
    words.length > 0 && h("p", { class: "quiet" }, "Looked up most this week"),
    words.length > 0 && h("div", { class: "chips" }, ...words.map(({ card }) => h("a", { class: "chip", href: wordAddress(host, card) }, h("span", { class: "han big", lang: "zh-Hant" }, card.traditional), card.pinyin))),
    h("p", { class: "play" }, h("a", { href: PAGE }, words.length ? "See what everyone is looking up" : "See what other people look up"))];
}
