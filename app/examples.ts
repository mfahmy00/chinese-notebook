// Example sentences for words in Taiwan's list. They are free and work without a connection. Tapping one takes it apart word by word.
import type { Card } from "../src/dictionary.ts";
import type { Notebook, Part } from "../src/notebook.ts";
import { type Child, h, notify } from "./parts.ts";
import { speak } from "./voice.ts";
import type { Example, Jobs } from "./worker.ts";

type Host = {
  notebook: () => Notebook;
  save: () => void;
  work: <K extends keyof Jobs>(job: K, input: Jobs[K]["input"]) => Promise<Jobs[K]["result"]>;
};
const known = new Map<string, Example[]>();

/** The sentence with the word being learned standing out. */
function marked(sentence: string, { traditional }: Card): Child[] {
  const word = [traditional, traditional.replaceAll("臺", "台"), traditional.replaceAll("台", "臺")].find((w) => sentence.includes(w));
  if (!word) return [sentence];
  const at = sentence.indexOf(word);
  return [sentence.slice(0, at), h("mark", {}, word), sentence.slice(at + word.length)];
}

/** Each word of the sentence once, with what it means and a way into the notebook. */
function breakdown(host: Host, { card: sentence, parts }: Example): HTMLElement {
  const words = [...new Map(parts.map((p) => [p.id ?? p.text, p])).values()];
  const status = (part: Part): HTMLElement | null => {
    if (!part.id) return null;
    if (host.notebook().get(part.id)) return h("span", { class: "quiet kept" }, "In notebook");
    const add = h("button", { type: "button", class: "link", "aria-label": `Add ${part.text} to my notebook`, click: async () => {
      const [card] = await host.work("cards", { ids: [part.id!] }) ?? [];
      if (!card) return notify("The dictionary isn't ready yet. Try again in a moment.");
      host.notebook().record(sentence.traditional, card);
      host.save();
      add.replaceWith(status(part)!);
    } }, "Add");
    return add;
  };
  return h("ul", { class: "pieces" }, ...words.map((part) => h("li", {},
    h("span", { class: "han word", lang: "zh-Hant" }, part.text), h("span", { class: "quiet" }, part.pinyin), h("span", {}, part.meaning), status(part))));
}

const row = (host: Host, word: Card) => (example: Example) => {
  const { card, source } = example;
  const label = h("span", { class: "status" }, "Word by word");
  const pieces = h("div", {});
  const open = h("button", { type: "button", class: "sentence", "aria-expanded": "false", click: () => {
    const opening = !pieces.hasChildNodes();
    pieces.replaceChildren(...(opening ? [breakdown(host, example)] : []));
    open.setAttribute("aria-expanded", String(opening));
    label.textContent = opening ? "Close" : "Word by word";
  } },
  h("span", { class: "han", lang: "zh-Hant" }, ...marked(card.traditional, word)), h("span", { class: "quiet" }, card.pinyin), h("span", {}, card.english[0]), label);
  return h("li", {}, open,
    h("button", { type: "button", class: "say", "aria-label": `Play: ${card.traditional}`, click: () => {
      const problem = speak(card, "taiwan");
      if (problem) notify(problem);
    } }, "▶"),
    pieces,
    source === "ai" ? h("span", { class: "credit" }, "Written by AI")
      : h("a", { class: "credit", href: `https://tatoeba.org/sentences/show/${source}`, target: "_blank", rel: "noopener" }, "Tatoeba"));
};

/** Fills itself in once the sentences are found. When there are none it shows `none`, or nothing. */
export function examplesFor(host: Host, word: Card, none: Child = null): HTMLElement {
  const box = h("div", { class: "examples" });
  const show = (list: Example[]) => box.replaceChildren(...(list.length ? [h("ul", {}, ...list.map(row(host, word)))] : none ? [none] : []));
  const ready = known.get(word.id);
  if (ready) show(ready);
  else {
    void host.work("examples", { id: word.id }).then((list) => {
      if (list) known.set(word.id, list);
      show(list ?? []);
    });
  }
  return box;
}
