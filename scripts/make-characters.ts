// Combines two free collections into what the app knows about characters: data/characters.tsv (parts, origins) and data/strokes.txt.gz
// (how each is written). Only needed when those collections change. Put dictionary.txt and graphics.txt from Make Me a Hanzi
// (https://github.com/skishore/makemeahanzi) and graphicsZhHant.txt from AnimCJK (https://github.com/parsimonhi/animCJK) in one folder:
//   node scripts/make-characters.ts <folder>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { soundLink } from "../src/characters.ts";
import { loadDictionary } from "../src/load.ts";

const folder = process.argv[2];
const lines = (file: string) => new Map(readFileSync(join(folder, file), "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((o) => [o.character as string, o]));
type Strokes = { strokes: string[]; medians: number[][][] };
type Origin = { type: string; hint?: string; semantic?: string; phonetic?: string };
type Entry = { definition?: string; pinyin: string[]; decomposition: string; etymology?: Origin; radical: string; matches: (number[] | null)[] };
const entries = lines("dictionary.txt") as Map<string, Entry>;
const common = lines("graphics.txt") as Map<string, Strokes>;
const taiwan = lines("graphicsZhHant.txt") as Map<string, Strokes>;
const dictionary = loadDictionary();

// ------------------------------------------------------------------ Parts

const isShape = (c: string) => /[⿰-⿻]/.test(c);
type Tree = { char: string; children: Tree[]; text: string };
/** Reads a description such as ⿰女馬: side by side, 女 and 馬. */
function parse(chars: string[]): Tree {
  const char = chars.shift()!;
  const children = isShape(char) ? Array.from({ length: /[⿲⿳]/.test(char) ? 3 : 2 }, () => parse(chars)) : [];
  return { char, children, text: char + children.map((c) => c.text).join("") };
}
/** A nested description that is itself a character is called by that character's name. */
const named = new Map([...entries].filter(([, e]) => isShape(e.decomposition[0]) && !e.decomposition.includes("？")).map(([c, e]) => [e.decomposition, c]));

/** The parts someone can name, each with the place in the description it came from. */
function partsOf(char: string): { char: string; path: number[] }[] {
  const { decomposition } = entries.get(char) ?? {};
  if (!decomposition || !isShape(decomposition[0])) return [];
  const walk = (tree: Tree, path: number[]): { char: string; path: number[] }[] => {
    if (!tree.children.length) return [{ char: tree.char, path }];
    const name = path.length ? named.get(tree.text) : undefined;
    return name && name !== char ? [{ char: name, path }] : tree.children.flatMap((c, i) => walk(c, [...path, i]));
  };
  // A drawing of a thing, such as 馬, was never put together from parts. Nor is one part among pieces without a name worth showing.
  if (entries.get(char)!.etymology?.type === "pictographic") return [];
  const parts = walk(parse([...decomposition]), []);
  return parts.filter((p) => p.char !== "？").length > 1 || (parts.length > 1 && !decomposition.includes("？")) ? parts : [];
}

/**
 * Sounds that this collection explains wrongly: a part that carries the meaning is named as giving the sound (這 from 辶). They were
 * found by looking at every one whose sound is nothing like its character's.
 */
const NOT_SOUNDS = new Set([..."月辶宀癶氵彐垂刍卄亻皿艹罒言夫羊頁巾十几彳扌攵戈匕酉片日川玄丩亏口欠"]);

function originOf(char: string): Origin | undefined {
  const origin = entries.get(char)?.etymology;
  if (origin?.type !== "pictophonetic") return origin;
  // One or two have stray characters in front.
  const phonetic = origin.phonetic?.match(/[\p{Script=Han}\u2e80-\u2fdf]/u)?.[0];
  if (!phonetic) return { type: "none" };
  if (soundLink(dictionary, char, phonetic) !== "none") return { ...origin, phonetic };
  // 拿 is a hand 手 that joins 合, which has nothing to do with its sound.
  return NOT_SOUNDS.has(phonetic) || char === "拿" ? { type: "none" } : { ...origin, phonetic };
}

// ------------------------------------------------------------------ Which characters

const written = (c: string) => taiwan.has(c) || common.has(c);
const wanted = new Set(dictionary.characters().filter((c) => written(c) || entries.has(c)));
for (const c of wanted) for (const p of partsOf(c)) if (p.char !== "？") if (entries.has(p.char) || written(p.char)) wanted.add(p.char);

const tidy = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const rows = [...wanted].map((c) => {
  const origin = originOf(c);
  const kind = origin?.type === "pictophonetic" ? "sound" : origin?.type === "ideographic" ? "idea" : origin?.type === "pictographic" ? "picture" : "";
  const count = (taiwan.get(c) ?? common.get(c))?.strokes.length ?? 0;
  const known = dictionary.readings(c).length > 0;
  return [c, partsOf(c).map((p) => p.char).join(""), kind, kind === "sound" ? origin!.semantic ?? "" : "", kind === "sound" ? origin!.phonetic ?? "" : "",
    kind ? tidy(origin!.hint) : "", entries.get(c)?.radical ?? "", String(count), taiwan.has(c) ? "1" : "",
    // Parts that aren't words of their own get their name from here.
    known ? "" : tidy(entries.get(c)?.definition), known ? "" : entries.get(c)?.pinyin[0] ?? ""].join("\t");
});
writeFileSync(new URL("../data/characters.tsv", import.meta.url), `${rows.join("\n")}\n`);

// ------------------------------------------------------------------ Strokes

const middle = (m: number[][]) => [0, 1].map((k) => m.reduce((sum, p) => sum + p[k], 0) / m.length);
/** For each stroke, which of the character's parts it belongs to, so a part can be coloured. -1 when that isn't known. */
function owners(char: string, { medians }: Strokes): number[] {
  const parts = partsOf(char);
  const { matches } = entries.get(char) ?? {};
  const base = common.get(char);
  if (!parts.length || !matches || !base) return [];
  const ownerOf = (path: number[] | null) => (path ? parts.findIndex((p) => p.path.every((step, i) => path[i] === step)) : -1);
  const theirs = base.medians.map(middle);
  // The two collections may order strokes differently, so each is matched to the nearest.
  return medians.map(middle).map(([x, y]) => {
    const far = theirs.map(([a, b]) => Math.hypot(a - x, b - y));
    return ownerOf(matches[far.indexOf(Math.min(...far))]);
  });
}
const strokes = [...wanted].filter(written).map((c) => {
  const g = taiwan.get(c) ?? common.get(c)!;
  return JSON.stringify({ character: c, strokes: g.strokes, medians: g.medians, owners: owners(c, g) });
});
writeFileSync(new URL("../data/strokes.txt.gz", import.meta.url), gzipSync(strokes.join("\n"), { level: 9 }));
console.log(`${rows.length} characters, ${strokes.length} with strokes, ${[...wanted].filter((c) => taiwan.has(c)).length} in Taiwan's order`);
