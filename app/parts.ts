import type { Card } from "../src/dictionary.ts";
import { gapLabel, type Grade, GRADES, type Reviewed, schedule } from "../src/review.ts";
import { prefs, type Spelling } from "./prefs.ts";
import { speak } from "./voice.ts";

export type Child = Node | string | null | false | undefined;
type Props = Record<string, string | boolean | EventListener | undefined>;

/** Builds an element. Text is always inserted as text, so nothing typed or imported can run as code. */
export function h(tag: string, props: Props, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") el.addEventListener(name, value);
    else if (value === true) el.setAttribute(name, "");
    else if (typeof value === "string") el.setAttribute(name, value);
  }
  el.append(...children.filter((c): c is Node | string => Boolean(c)));
  return el;
}

const noticeBox = document.querySelector<HTMLElement>("#notice")!;
let noticeTimer = 0;
export function notify(text: string, undo?: () => void, label = "Undo", time = 8000): void {
  clearTimeout(noticeTimer);
  noticeBox.replaceChildren(text);
  if (undo) noticeBox.append(h("button", { type: "button", click: () => { noticeBox.replaceChildren(); undo(); } }, label));
  noticeTimer = window.setTimeout(() => noticeBox.replaceChildren(), time);
}

/** A word's level in Taiwan's official list. Nothing for words that aren't on it. */
export const levelBadge = (card: Card) =>
  card.level ? h("span", { class: "level", title: `Level ${card.level} of 7 in Taiwan's official word list` }, `Level ${card.level}`) : null;

export const wordLink = (id: string) => `#word=${encodeURIComponent(id)}`;

export const playButtons = (card: Card) =>
  h("div", { class: "play" }, ...(["taiwan", "mainland"] as const).map((accent) =>
    h("button", { type: "button", class: "action", click: () => speak(card, accent, notify) }, accent === "taiwan" ? "▶ Taiwan" : "▶ Mainland")));

export const charLink = (char: string) => `#char=${encodeURIComponent(char)}`;

/**
 * Each character in a practice-book square, with bopomofo down its right side and pinyin below.
 * A quiz hides the sound, or everything. Hidden parts are left out of the page, but keep their space. Someone who reads only one of
 * the two spellings can have the other left out altogether.
 */
export function characters(card: Card, show: "all" | "characters" | "nothing" = "all", spelling: Spelling = "both"): HTMLElement {
  const chars = [...card.traditional];
  const bopomofo = card.bopomofo.split(" ");
  const pinyin = card.pinyin.split(" ");
  // Punctuation has no sound, so it sits between the squares. A few entries, such as 3Q, spell a letter as a syllable.
  const isSounded = chars.length === pinyin.length ? () => true : (c: string) => /\p{Script=Han}/u.test(c);
  const count = chars.filter(isSounded).length;
  if (count !== pinyin.length) {
    return h("div", { class: "plain-word" },
      h("p", { class: "han", lang: "zh-Hant" }, show === "nothing" ? "\u00a0" : card.traditional),
      show === "all" && spelling !== "bopomofo" && h("p", {}, card.pinyin), show === "all" && spelling !== "pinyin" && h("p", { class: "han" }, card.bopomofo));
  }
  let i = 0;
  return h("div", { class: `squares${spelling === "pinyin" ? " no-bopomofo" : ""}`, "data-count": count > 5 ? "many" : String(count) }, ...chars.map((char) => {
    if (!isSounded(char)) return char.trim() ? h("span", { class: "han mark" }, char) : null;
    const [sound, spelled] = [bopomofo[i], pinyin[i]];
    i++;
    const [, dot, symbols, tone] = sound.match(/^(˙?)(.*?)([ˊˇˋ]?)$/)!;
    return h("div", { class: "square" },
      // Once the answer shows, a character leads to its own page.
      show === "all" ? h("a", { class: "han box", lang: "zh-Hant", href: charLink(char), title: `How ${char} is written and built` }, char)
        : h("span", { class: "han box", lang: "zh-Hant" }, show !== "nothing" && char),
      spelling !== "pinyin" && (show === "all"
        ? h("span", { class: "han bopomofo", role: "img", "aria-label": sound },
            dot && h("i", { class: "dot" }, dot), ...[...symbols].map((s) => h("i", {}, s)), tone && h("i", { class: "tone" }, tone))
        : h("span", { class: "bopomofo" })),
      spelling !== "bopomofo" && h("span", { class: "pinyin" }, show === "all" ? spelled : "\u00a0"));
  }));
}

const ANSWERS: Record<Grade, [string, string]> = {
  again: ["Again", "I forgot it"], hard: ["Hard", "I remembered, but it took effort"], good: ["Good", "I remembered it"], easy: ["Easy", "I knew it at once"],
};
/** Anki's four answers, each with the time until the word comes back. The suggested one is filled in, and Enter chooses it. */
export const gradeButtons = (card: Card, word: Reviewed, grade: (g: Grade) => void, suggested: Grade = "good") => {
  const now = new Date();
  return h("div", { class: "grades four" }, ...GRADES.map((g, i) =>
    h("button", { type: "button", class: g === suggested ? "main" : "", title: ANSWERS[g][1], "data-key": String(i + 1), "data-focus": g === suggested, click: () => grade(g) },
      ANSWERS[g][0], h("small", {}, gapLabel(schedule(card.id, word, g, now, prefs().study.retention), now)))));
};
/** Said below a new word's question only. Choosing Hard for a forgotten word is the mistake that spoils the timing most. */
export const gradeHint = (word: Reviewed) => !word.review && h("p", { class: "quiet hint" }, "Then say how it went. If you forgot, choose Again, even if it was close. Hard means you remembered.");

/** Said once below a word, on pages for looking and not for answering. */
export const characterHint = () => h("p", { class: "quiet hint" }, "Tap a character to see how it's written and what it's made of.");

/** Shown in place of the word when only its sound is asked about. Someone who can't hear it can still go on. */
export const listenTo = (play: () => void, showCharacters: () => void) =>
  h("div", { class: "listen" },
    h("button", { type: "button", class: "action listen-again", "aria-label": "Play the word again", "data-key": "r", click: (event) => { event.stopPropagation(); play(); } }, "▶"),
    h("button", { type: "button", class: "link", click: (event) => { event.stopPropagation(); showCharacters(); } }, "Can't hear it? Show the characters"));
/** Takes back the last answer. */
export const undoButton = (undo: (() => void) | null) => undo && h("button", { type: "button", class: "link", "data-key": "z", click: undo }, "Undo");
