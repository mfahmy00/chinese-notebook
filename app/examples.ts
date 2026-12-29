// Example sentences written by people, for words in Taiwan's list. They are free and work without a connection.
import type { Card } from "../src/dictionary.ts";
import { type Child, h, notify } from "./parts.ts";
import { speak } from "./voice.ts";
import type { Example, Jobs } from "./worker.ts";

type Work = <K extends keyof Jobs>(job: K, input: Jobs[K]["input"]) => Promise<Jobs[K]["result"]>;
const known = new Map<string, Example[]>();

/** The sentence with the word being learned standing out. */
function marked(sentence: string, { traditional }: Card): Child[] {
  const word = [traditional, traditional.replaceAll("臺", "台"), traditional.replaceAll("台", "臺")].find((w) => sentence.includes(w));
  if (!word) return [sentence];
  const at = sentence.indexOf(word);
  return [sentence.slice(0, at), h("mark", {}, word), sentence.slice(at + word.length)];
}

const row = (word: Card) => ({ card, source }: Example) => h("li", {},
  h("p", { class: "han", lang: "zh-Hant" }, ...marked(card.traditional, word)),
  h("button", { type: "button", class: "say", "aria-label": `Play: ${card.traditional}`, click: () => {
    const problem = speak(card, "taiwan");
    if (problem) notify(problem);
  } }, "▶"),
  h("p", { class: "quiet" }, card.pinyin),
  h("p", {}, card.english[0]),
  h("a", { class: "credit", href: `https://tatoeba.org/sentences/show/${source}`, target: "_blank", rel: "noopener" }, "Tatoeba"));

/** Fills itself in once the sentences are found. When there are none it shows `none`, or nothing. */
export function examplesFor(work: Work, word: Card, none: Child = null): HTMLElement {
  const box = h("div", { class: "examples" });
  const show = (list: Example[]) => box.replaceChildren(...(list.length ? [h("ul", {}, ...list.map(row(word)))] : none ? [none] : []));
  const ready = known.get(word.id);
  if (ready) show(ready);
  else {
    void work("examples", { id: word.id }).then((list) => {
      if (list) known.set(word.id, list);
      show(list ?? []);
    });
  }
  return box;
}
