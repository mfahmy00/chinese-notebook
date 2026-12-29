// How a character is written: drawing it, playing it stroke by stroke, and tracing it with a finger.
import type HanziWriter from "hanzi-writer";

export type Strokes = { strokes: string[]; medians: number[][][]; /** Which part of the character each stroke belongs to, or -1. */ owners: number[] };

/** Only characters someone looked at are kept. The number changes when the collection does, so an old copy isn't used with new parts. */
const STORE = "chinese-notebook-strokes-1";
export const forgetStrokes = async () => { if ("caches" in window) await caches.delete(STORE).catch(() => {}); };

/** "none" when nobody has recorded this character, and "offline" when it can't be fetched now. */
export async function strokesOf(char: string): Promise<Strokes | "none" | "offline"> {
  const address = new URL(`strokes/${char.codePointAt(0)!.toString(16)}.json`, location.href.split("#")[0]).href;
  const store = "caches" in window ? await caches.open(STORE).catch(() => null) : null;
  const kept = await store?.match(address).catch(() => undefined);
  if (kept) return kept.json();
  try {
    const response = await fetch(address);
    if (response.status === 404 || !response.headers.get("content-type")?.includes("json")) return "none";
    if (!response.ok) return "offline";
    void store?.put(address, response.clone()).catch(() => { /* No room. It is still shown. */ });
    return await response.json();
  } catch {
    return "offline";
  }
}

const SVG = "http://www.w3.org/2000/svg";
/** Draws the strokes, each with a class of its own. Strokes without one are left out. */
export function drawing(strokes: string[], look: (i: number) => string | null, label: string): SVGElement {
  const picture = document.createElementNS(SVG, "svg");
  picture.setAttribute("viewBox", "0 0 1024 1024");
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", label);
  const all = document.createElementNS(SVG, "g");
  // The collection counts upwards from the baseline, as fonts do.
  all.setAttribute("transform", "translate(0 900) scale(1 -1)");
  strokes.forEach((d, i) => {
    const name = look(i);
    if (name === null) return;
    const stroke = document.createElementNS(SVG, "path");
    stroke.setAttribute("d", d);
    stroke.setAttribute("class", name);
    all.append(stroke);
  });
  picture.append(all);
  return picture;
}

/** The library wants plain colours, so the app's own are read from the page, light or dark. */
function colour(name: string): string {
  const probe = document.createElement("i");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const found = getComputedStyle(probe).color;
  probe.remove();
  return found;
}

export type Pen = {
  play: () => void;
  /** Lets the person write it. With `help`, over a pale outline. Without, from memory. */
  write: (help: boolean, news: { stroke: (done: number, missed: boolean) => void; finished: (mistakes: number) => void }) => void;
};

export async function penFor(box: HTMLElement, char: string, data: Strokes): Promise<Pen> {
  const { default: Writer } = await import("hanzi-writer");
  const size = box.clientWidth;
  const writer: HanziWriter = Writer.create(box, char, {
    width: size, height: size, padding: size * 0.05,
    charDataLoader: () => data,
    strokeColor: colour("--ink"), outlineColor: colour("--line"), drawingColor: colour("--blue"), highlightColor: colour("--blue"),
    strokeAnimationSpeed: 1.2, delayBetweenStrokes: 220, drawingWidth: Math.max(18, size * 0.07),
  });
  return {
    play() {
      writer.cancelQuiz();
      void writer.showOutline({ duration: 0 });
      void writer.animateCharacter();
    },
    write(help, { stroke, finished }) {
      writer.cancelQuiz();
      void (help ? writer.showOutline({ duration: 0 }) : writer.hideOutline({ duration: 0 }));
      void writer.quiz({
        showHintAfterMisses: help ? 2 : 3, highlightOnComplete: true, leniency: 1.2,
        onCorrectStroke: ({ strokeNum }) => stroke(strokeNum + 1, false),
        onMistake: ({ strokeNum }) => stroke(strokeNum, true),
        onComplete: ({ totalMistakes }) => finished(totalMistakes),
      });
    },
  };
}
