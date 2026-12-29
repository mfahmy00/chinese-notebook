import type { Card } from "../src/dictionary.ts";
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
export function notify(text: string, undo?: () => void): void {
  clearTimeout(noticeTimer);
  noticeBox.replaceChildren(text);
  if (undo) noticeBox.append(h("button", { type: "button", click: () => { noticeBox.replaceChildren(); undo(); } }, "Undo"));
  noticeTimer = window.setTimeout(() => noticeBox.replaceChildren(), 8000);
}

/** A word's level in Taiwan's official list. Nothing for words that aren't on it. */
export const levelBadge = (card: Card) =>
  card.level ? h("span", { class: "level", title: `Level ${card.level} of 7 in Taiwan's official word list` }, `Level ${card.level}`) : null;

export const wordLink = (id: string) => `#word=${encodeURIComponent(id)}`;

export const playButtons = (card: Card) =>
  h("div", { class: "play" }, ...(["taiwan", "mainland"] as const).map((accent) =>
    h("button", { type: "button", class: "action", click: () => {
      const problem = speak(card, accent);
      if (problem) notify(problem);
    } }, accent === "taiwan" ? "▶ Taiwan" : "▶ Mainland")));

/**
 * Each character in a practice-book square, with bopomofo down its right side and pinyin below.
 * A quiz hides the sound, or everything. Hidden parts are left out of the page, but keep their space.
 */
export function characters(card: Card, show: "all" | "characters" | "nothing" = "all"): HTMLElement {
  const chars = [...card.traditional];
  const bopomofo = card.bopomofo.split(" ");
  const pinyin = card.pinyin.split(" ");
  // Punctuation has no sound, so it sits between the squares. A few entries, such as 3Q, spell a letter as a syllable.
  const isSounded = chars.length === pinyin.length ? () => true : (c: string) => /\p{Script=Han}/u.test(c);
  const count = chars.filter(isSounded).length;
  if (count !== pinyin.length) {
    return h("div", { class: "plain-word" },
      h("p", { class: "han", lang: "zh-Hant" }, show === "nothing" ? "\u00a0" : card.traditional),
      show === "all" && h("p", {}, card.pinyin), show === "all" && h("p", { class: "han" }, card.bopomofo));
  }
  let i = 0;
  return h("div", { class: "squares", "data-count": count > 5 ? "many" : String(count) }, ...chars.map((char) => {
    if (!isSounded(char)) return char.trim() ? h("span", { class: "han mark" }, char) : null;
    const [sound, spelled] = [bopomofo[i], pinyin[i]];
    i++;
    const [, dot, symbols, tone] = sound.match(/^(˙?)(.*?)([ˊˇˋ]?)$/)!;
    return h("div", { class: "square" },
      h("span", { class: "han box", lang: "zh-Hant" }, show !== "nothing" && char),
      show === "all"
        ? h("span", { class: "han bopomofo", role: "img", "aria-label": sound },
            dot && h("i", { class: "dot" }, dot), ...[...symbols].map((s) => h("i", {}, s)), tone && h("i", { class: "tone" }, tone))
        : h("span", { class: "bopomofo" }),
      h("span", { class: "pinyin" }, show === "all" ? spelled : "\u00a0"));
  }));
}
