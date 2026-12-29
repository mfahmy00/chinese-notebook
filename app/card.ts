// What a word's card holds, wherever it is shown: flashcards, the lists they come from and the word of the day.
import type { Card } from "../src/dictionary.ts";
import type { Notebook } from "../src/notebook.ts";
import { type Child, h, wordLink } from "./parts.ts";
import type { Jobs } from "./worker.ts";

export type StudyHost = {
  notebook: () => Notebook;
  save: () => void;
  redraw: () => void;
  ready: () => boolean;
  /** A word of this level was picked to come next, so the round prepared before is out of date. */
  chose: (deck: string) => void;
  work: <K extends keyof Jobs>(job: K, input: Jobs[K]["input"]) => Promise<Jobs[K]["result"]>;
};

/** Saves a word the page offers, or opens it when it is already in the notebook. */
export function keepButton(host: StudyHost, card: Card): HTMLElement {
  if (host.notebook().get(card.id)) return h("a", { href: wordLink(card.id) }, "Open in my notebook");
  return h("button", { type: "button", class: "link", click: () => {
    host.notebook().record(card.traditional, card);
    host.save();
    host.redraw();
  } }, "Add to my notebook");
}

/** Everything the dictionary says about a word. */
export function definition(card: Card): Child[] {
  const fact = (name: string, value: Child) => value && [h("dt", {}, name), h("dd", {}, value)];
  const han = (text: string, lang = "zh-Hant") => h("span", { class: "han big", lang }, text);
  return [
    h("ol", { class: "meanings" }, ...card.english.map((e) => h("li", {}, e))),
    h("dl", {}, ...[
      fact("Linguistic use", card.partsOfSpeech.join(", ")),
      fact("Simplified", card.simplified !== card.traditional && han(card.simplified, "zh-Hans")),
      fact("In Taiwan", card.taiwan && `${card.taiwan.pinyin} ${card.taiwan.bopomofo}`),
      fact("Also read", card.otherReadings.join(", ")),
      fact("Measure words", card.measureWords.length > 0 && han(card.measureWords.join("、"))),
    ].flatMap((f) => f || [])),
  ];
}
