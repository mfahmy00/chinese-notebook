import { type Browse, type Notebook, type SavedWord, type SortBy, UNSORTED } from "../src/notebook.ts";
import { pickForQuiz } from "../src/review.ts";
import { type Child, h, levelBadge, wordLink } from "./parts.ts";
import { lessonLink } from "./grammar-page.ts";
import { pictureImage } from "./pictures.ts";
import { QUIZ_SIZE, startQuiz } from "./quiz.ts";

const PAGE = "#notebook";
export const onNotebookPage = () => location.hash === PAGE || location.hash.startsWith(`${PAGE}?`);

const SORTS: Record<SortBy, string> = { recent: "Recently looked up", most: "Most looked up", pinyin: "Pinyin, A to Z", level: "Level, easiest first" };
const categoryLabel = (name: string) => (name === UNSORTED ? "not sorted yet" : name);

const levelLabel = (name: string) => (name === UNSORTED ? "not on the list" : `Level ${name}`);

/** The choices live in the address, so the back button, a reload or a bookmark returns to the same view. */
function readChoices(): Browse {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const sort = params.get("sort");
  return {
    topic: params.get("topic") ?? undefined,
    use: params.get("use") ?? undefined,
    level: params.get("level") ?? undefined,
    sort: sort && sort in SORTS ? (sort as SortBy) : "recent",
  };
}
function linkTo(choices: Browse): string {
  const params = new URLSearchParams();
  if (choices.topic) params.set("topic", choices.topic);
  if (choices.use) params.set("use", choices.use);
  if (choices.level) params.set("level", choices.level);
  if (choices.sort && choices.sort !== "recent") params.set("sort", choices.sort);
  return params.size ? `${PAGE}?${params}` : PAGE;
}

/** Where you were in the list, so opening a word and coming back doesn't lose your place. */
let place = { view: "", scroll: 0 };
export function returnToPlace(): number {
  return place.view === location.hash ? place.scroll : 0;
}

function entry(word: SavedWord): HTMLElement {
  const { card } = word;
  const times = word.searches.length;
  return h("li", {}, h("a", { class: word.parts ? "phrase" : "", href: wordLink(card.id), click: () => { place = { view: location.hash, scroll: scrollY }; } },
    h("span", { class: "han word", lang: "zh-Hant" }, card.traditional),
    h("span", { class: "details" },
      h("span", { class: "sound" }, h("span", {}, card.pinyin), h("span", { class: "han" }, card.bopomofo),
        card.simplified !== card.traditional && h("span", { class: "han", lang: "zh-Hans" }, `简 ${card.simplified}`), levelBadge(card)),
      h("span", { class: "gist" }, card.english.slice(0, 2).join("; ")),
      h("span", { class: "tags" }, [...(word.topics.length ? word.topics : ["no topic yet"]), ...word.partsOfSpeech, times > 1 && `${times} look-ups`].filter(Boolean).join(" · "))), pictureImage(word, "")));
}

/** Grammar points from the saved phrases. Each opens its lesson. */
function grammarList(notebook: Notebook): HTMLElement | null {
  const points = notebook.grammar();
  return points.size ? h("section", { "aria-label": "Grammar" }, h("h2", {}, "Grammar lessons"),
    h("div", { class: "chips" }, ...[...points].map(([point, phrases]) => h("a", { class: "chip", href: lessonLink(point) }, point, h("span", { class: "count" }, String(phrases.length)))))) : null;
}

export function notebookView(notebook: Notebook, redraw: () => void): Child[] {
  const total = notebook.words().length;
  if (!total) {
    return [h("h1", {}, "Your notebook is empty."), h("p", {}, "Look up a word above and choose it. It will be kept here.")];
  }
  const choices = readChoices();
  const { words, topics, uses, levels } = notebook.browse(choices);

  const filter = (title: string, field: "topic" | "use" | "level", counts: Map<string, number>, label = categoryLabel) => {
    const option = (name: string | undefined, text: string, count?: number) =>
      h("a", { class: "chip", href: linkTo({ ...choices, [field]: name }), "aria-current": choices[field] === name ? "true" : undefined },
        text, count !== undefined && h("span", { class: "count" }, String(count)));
    return h("section", { "aria-label": title }, h("h2", {}, title),
      h("div", { class: "chips" }, option(undefined, "All"), ...[...counts].map(([name, count]) => option(name, label(name), count))));
  };

  const sort = h("select", { change: (event) => { location.hash = linkTo({ ...choices, sort: (event.currentTarget as HTMLSelectElement).value as SortBy }); } },
    ...Object.entries(SORTS).map(([value, text]) => h("option", { value, selected: value === choices.sort }, text)));

  const chosen = [choices.topic, choices.use].filter((c) => c !== undefined).map(categoryLabel).concat(choices.level ? levelLabel(choices.level) : []).join(", ");
  return [h("div", { class: "notebook" },
    h("div", { class: "filters" }, filter("Topic", "topic", topics), filter("Linguistic use", "use", uses), filter("Taiwan level", "level", levels, levelLabel), grammarList(notebook)),
    h("div", {},
      h("div", { class: "list-top" },
        h("h1", {}, chosen || "All words", " ", h("span", { class: "count" }, String(words.length))),
        h("label", { class: "sort" }, "Sort ", sort),
        words.length > 0 && h("button", { type: "button", class: "action", click: () => startQuiz(pickForQuiz(words, new Date(), QUIZ_SIZE, true), redraw) }, "Quiz these")),
      words.length
        ? h("ul", { class: "entries" }, ...words.map(entry))
        : h("p", {}, "No words match these choices. ", h("a", { href: PAGE }, "Show all words"))))];
}
