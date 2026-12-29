// One character: how it is written, what it is made of, and the words and characters it helps to understand.
import type { Building, CharacterInfo, Part, Relative } from "../src/characters.ts";
import { keepButton, type StudyHost } from "./card.ts";
import { charLink, type Child, h, levelBadge, playButtons } from "./parts.ts";
import { drawing, penFor, type Strokes, strokesOf } from "./strokes.ts";

const PAGE = /^#char=(.+)$/;
export const isCharacter = (hash: string) => PAGE.test(hash);
export const onCharacterPage = () => isCharacter(location.hash);

const known = new Map<string, CharacterInfo | null>();
let built: { meaning: Building[]; sound: Building[] } | null = null;
const asked = new Set<string>();
/** Asks the dictionary once, then draws the page again if it is still showing what was asked for. */
function ask(host: StudyHost, what: string, get: () => Promise<boolean>): void {
  if (!host.ready() || asked.has(what)) return;
  asked.add(what);
  const page = location.hash;
  void get().then((worked) => {
    asked.delete(what);
    if (worked && location.hash === page) host.redraw();
  });
}

/** Goes one step back, whatever page that was. Opened by itself, for example from a bookmark, it leads to the list of parts. */
const back = () => h("a", { class: "back", href: "#flashcards=characters", click: (event) => {
  if (history.length < 2) return;
  event.preventDefault();
  history.back();
} }, "← Back");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ------------------------------------------------------------------ How it is written

/** The square to watch and write in, and the character built up one stroke at a time. */
function writing(char: string, info: CharacterInfo): HTMLElement {
  const box = h("div", { class: "canvas" });
  const news = h("p", { class: "quiet", role: "status" }, "Opening the strokes…");
  const buttons = h("div", { class: "pen-buttons" });
  const order = h("div", {});
  const section = h("section", { class: "writing", "aria-label": "How it's written" }, h("div", { class: "square-frame" }, box), news, buttons, order);

  void strokesOf(char).then(async (data) => {
    if (typeof data === "string") {
      box.replaceChildren(h("span", { class: "han", lang: "zh-Hant" }, char));
      news.textContent = data === "none" ? "There is no stroke order for this character." : "Seeing the strokes needs a connection the first time. After that they are kept on this device.";
      return;
    }
    order.replaceChildren(strokeOrder(char, data), h("p", { class: "quiet small" }, info.taiwan ? "In the order taught in Taiwan." : "This one comes from a mainland Chinese collection. Taiwan may write a stroke or two differently."));
    // Still drawn, in case the part that plays it can't be loaded.
    box.replaceChildren(drawing(data.strokes, () => "ink", char));
    news.textContent = plural(data.strokes.length, "stroke");
    // The page may have been left while waiting.
    if (!box.isConnected) return;
    const pen = await penFor(box, char, data).catch(() => null);
    if (!pen || !box.isConnected) return;
    box.querySelector("svg[role=img]")?.remove();
    const total = data.strokes.length;
    const watch = () => { box.classList.remove("writing-now"); news.textContent = plural(total, "stroke"); pen.play(); };
    const write = (help: boolean) => () => {
      box.classList.add("writing-now");
      // Clear of the header, which would otherwise catch the first touch and scroll the page away.
      box.scrollIntoView({ block: "center" });
      news.textContent = help ? `Trace stroke 1 of ${total} with your finger.` : `From memory: stroke 1 of ${total}.`;
      pen.write(help, {
        stroke: (done, missed) => { news.textContent = missed ? `Not that one. Try stroke ${done + 1} again.` : done < total ? `Good. Stroke ${done + 1} of ${total}.` : ""; },
        finished: (mistakes) => {
          box.classList.remove("writing-now");
          news.textContent = mistakes ? `Done, with ${plural(mistakes, "slip")}.${help ? "" : " Trace it once more?"}` : help ? "Perfect. Now try it from memory." : "Perfect, from memory!";
        },
      });
    };
    const button = (label: string, click: () => void, main = false) => h("button", { type: "button", class: `action${main ? "" : " quiet-action"}`, click }, label);
    buttons.replaceChildren(button("▶ Watch", watch, true), button("Trace it", write(true)), button("From memory", write(false)));
    pen.play();
  });
  return section;
}

/** Small squares as in a school book, each with one stroke more, the newest standing out. */
const strokeOrder = (char: string, { strokes }: Strokes) =>
  h("ol", { class: "stroke-order", "aria-label": `${char} in ${plural(strokes.length, "stroke")}` }, ...strokes.map((_, n) =>
    h("li", {}, drawing(strokes, (i) => (i < n ? "ink" : i === n ? "newest" : null), `Stroke ${n + 1}`))));

// ------------------------------------------------------------------ What it is made of

const LINKS = { same: "Gives the sound: the same syllable", rhyme: "Gives the sound: it rhymes", close: "Gives the sound: it's close", none: "Once hinted at the sound, but the two have drifted apart" };
const TONES = ["tone-a", "tone-b", "tone-c", "tone-d"];
/** The part for the meaning is always blue and the one for the sound red. Others take the colours in turn. */
function toneOf(parts: Part[], i: number): string {
  if (i < 0) return "ink";
  if (parts.some((p) => p.role)) return parts[i].role === "meaning" ? "tone-a" : parts[i].role === "sound" ? "tone-b" : "tone-c";
  return TONES[i % TONES.length];
}

function madeOf(char: string, { parts, kind, hint }: CharacterInfo): HTMLElement | null {
  if (!parts.length && !hint) return null;
  const picture = h("div", { class: "in-parts" });
  if (parts.length) {
    void strokesOf(char).then((data) => {
      if (typeof data !== "string" && data.owners.some((o) => o >= 0)) picture.replaceChildren(drawing(data.strokes, (i) => toneOf(parts, data.owners[i] ?? -1), `${char}, its parts in colour`));
    });
  }
  const line = (part: Part, i: number) => {
    const isPiece = part.char === "？";
    const words = [h("span", { class: `han word ${toneOf(parts, i)}`, lang: "zh-Hant" }, isPiece ? "▢" : part.char),
      h("span", { class: "about" }, h("span", {}, part.pinyin && h("strong", {}, part.pinyin), part.pinyin && part.name && " · ", part.name || (part.pinyin ? "" : "a component")),
        part.role && h("span", { class: "quiet" }, part.role === "meaning" ? "Hints at the meaning" : LINKS[part.link ?? "none"]))];
    return h("li", {}, isPiece ? h("div", { class: "part" }, ...words) : h("a", { class: "part", href: charLink(part.char) }, ...words));
  };
  const story = hint && (kind === "sound" ? null : h("p", { class: "memory" }, h("strong", {}, "How to remember it: "), `${hint}${/[.!?]$/.test(hint) ? "" : "."}`));
  return h("section", { "aria-label": "What it's made of" }, h("h2", {}, kind === "picture" ? "It began as a picture" : "What it's made of"),
    parts.length > 0 && h("div", { class: "made-of" }, picture, h("ul", {}, ...parts.map(line))), story);
}

// ------------------------------------------------------------------ Where it is used

const MOST = 40;
function family(title: string, note: string, all: Relative[]): HTMLElement | null {
  if (!all.length) return null;
  const chips = h("div", { class: "chips" });
  const draw = (upTo: number) => chips.replaceChildren(...all.slice(0, upTo).map((r) => h("a", { class: "chip", href: charLink(r.char) }, h("span", { class: "han big", lang: "zh-Hant" }, r.char), r.pinyin)),
    ...(all.length > upTo ? [h("button", { type: "button", class: "chip", click: () => draw(all.length) }, `${all.length - upTo} more`)] : []));
  draw(MOST);
  return h("section", {}, h("h2", {}, title), h("p", { class: "quiet" }, note), chips);
}

export function characterView(host: StudyHost): Child[] {
  let char = "";
  try {
    [char] = [...decodeURIComponent(location.hash.match(PAGE)![1])];
  } catch { /* An address typed wrong. */ }
  if (!known.has(char)) {
    ask(host, `about ${char}`, async () => {
      const info = await host.work("character", { char });
      // Nothing also comes back when the file couldn't be read, so that is asked again another time.
      if (info) known.set(char, info.found);
      return Boolean(info);
    });
    return [back(), h("p", { class: "quiet" }, "Opening the dictionary…")];
  }
  const info = known.get(char);
  if (!info) return [back(), h("p", {}, `There is nothing about “${char}” here.`)];

  const { readings, name, base, words, gives } = info;
  const reading = (card: (typeof readings)[number]) => h("li", {},
    h("p", {}, h("strong", { class: "reading" }, card.pinyin), " ", h("span", { class: "han" }, card.bopomofo), " ", levelBadge(card)),
    h("p", {}, card.english.slice(0, 4).join("; ")), keepButton(host, card));
  const me = base ?? char;
  return [back(), h("article", { class: "word-page character" },
    h("h1", { class: "han", lang: "zh-Hant" }, char),
    base && h("p", {}, "The form that ", h("a", { class: "han big", href: charLink(base) }, base), ` (${name}) takes inside other characters.`),
    !readings.length && !base && name && h("p", {}, name),
    readings.length > 0 && h("ul", { class: "readings" }, ...readings.map(reading)),
    readings.length > 0 && playButtons(readings[0]),
    writing(char, info),
    madeOf(char, info),
    words.length > 0 && h("section", {}, h("h2", {}, "Words with it"),
      h("ul", { class: "words browse" }, ...words.map((card) => h("li", {}, h("a", { href: `#see=${card.level}/${encodeURIComponent(card.id)}~${encodeURIComponent(char)}` },
        h("span", { class: "han word", lang: "zh-Hant" }, card.traditional), h("span", { class: "about" }, h("span", {}, card.pinyin), h("span", { class: "meaning" }, card.english.join("; "))), levelBadge(card)))))),
    family(`${me} for the meaning`, `Characters where it hints at ${name || "the meaning"}.`, gives.meaning),
    family(`${me} for the sound`, "Characters that sound like it, or close to it.", gives.sound),
    family(gives.meaning.length || gives.sound.length ? `Also with ${me}` : `Characters with ${me}`, "It is one of their parts.", gives.other))];
}

// ------------------------------------------------------------------ The list of parts

const SHOWN = 40;
/** The Characters side of the Flashcards section. */
export function buildingView(host: StudyHost): Child[] {
  if (!built) {
    ask(host, "building", async () => {
      const found = await host.work("building", {});
      if (found) built = found;
      return Boolean(found);
    });
    return [h("p", { class: "quiet" }, "Opening the dictionary…")];
  }
  const item = (b: Building, detail: string) => h("li", {}, h("a", { href: charLink(b.char) },
    h("span", { class: "han word", lang: "zh-Hant" }, b.char), h("span", { class: "about" }, h("span", {}, detail), h("span", { class: "meaning han", lang: "zh-Hant" }, b.examples)), h("span", { class: "stage" }, `in ${b.count}`)));
  const list = (all: Building[], detail: (b: Building) => string) => {
    const box = h("ul", { class: "words browse" }, ...all.slice(0, SHOWN).map((b) => item(b, detail(b))));
    const more = h("button", { type: "button", class: "link", click: () => { box.append(...all.slice(SHOWN).map((b) => item(b, detail(b)))); more.remove(); } }, `Show all ${all.length}`);
    return [box, all.length > SHOWN && more];
  };
  return [
    h("p", {}, "Most characters have two parts: one hints at the meaning, the other at the sound. In 媽 (mā, mother), 女 means woman and 馬 is said mǎ. Knowing the common parts makes new characters easier to guess and to remember."),
    h("p", { class: "quiet" }, "Tap one to see how it's written and where it's used. Tapping a character on any word card does the same."),
    h("h2", {}, "Parts for the meaning"), ...list(built.meaning, (b) => b.name),
    h("h2", {}, "Parts for the sound"), ...list(built.sound, (b) => [b.pinyin, b.name].filter(Boolean).join(" · "))];
}
