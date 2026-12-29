// What is known about characters: their parts, how they came to be, and which others share a part.
import type { Card, Dictionary } from "./dictionary.ts";
import { pinyinKey } from "./sounds.ts";

/** How close a part's sound is to its character's: the same syllable, a rhyme, something alike, or nothing one can hear today. */
export type SoundLink = "same" | "rhyme" | "close" | "none";

/** Splits a syllable into its beginning and end, spelling both the way they sound: "you" is "iou", "wu" is "u". */
function syllable(pinyin: string): [start: string, end: string] {
  const letters = pinyinKey(pinyin).letters.replace(/^yu/, "v").replace(/^y(?=[aeo])/, "i").replace(/^yi/, "i").replace(/^w(?=[aeio])/, "u").replace(/^wu/, "u").replace(/^([jqx])u/, "$1v");
  const [, start = "", end] = letters.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])?(.*)$/)!;
  return [start, end];
}
/** Beginnings made in the same part of the mouth, which old sound parts often swap: 江 jiāng from 工 gōng. */
const ALIKE = [["b", "p", "m", "f"], ["d", "t", "n", "l"], ["g", "k", "h", "j", "q", "x"], ["z", "c", "s", "zh", "ch", "sh", "r", "j", "q", "x"]];

export const soundLink = (dictionary: Dictionary, char: string, part: string): SoundLink => closest(dictionary, char, part).link;

/** Compares every reading of both, since only one may fit: 動 dòng has 重 for its reading zhòng. */
function closest(dictionary: Dictionary, char: string, part: string): { link: SoundLink; pinyin: string } {
  const sounds = (c: string) => dictionary.readings(BASE[c] ?? c).map((r) => [...syllable(r.pinyin), r.pinyin] as const);
  const core = (end: string) => end.replace(/^[iuv](?=[aeo])/, "");
  let best: { link: SoundLink; pinyin: string } = { link: "none", pinyin: sounds(part)[0]?.[2] ?? "" };
  for (const [a, x] of sounds(char)) {
    for (const [b, y, pinyin] of sounds(part)) {
      if (a === b && x === y) return { link: "same", pinyin };
      if (core(x) === core(y)) best = best.link === "rhyme" ? best : { link: "rhyme", pinyin };
      else if (best.link === "none" && x.at(-1) === y.at(-1) && ALIKE.some((g) => g.includes(a) && g.includes(b))) best = { link: "close", pinyin };
    }
  }
  return best;
}

/** The shapes some characters take when they are part of another, and the character each stands for. */
export const BASE: Record<string, string> = {
  扌: "手", 氵: "水", 氺: "水", 亻: "人", 忄: "心", "⺗": "心", 糹: "糸", "⺮": "竹", 艹: "艸", 辶: "辵", 釒: "金", 飠: "食", 犭: "犬", 刂: "刀", "⺼": "肉",
  攵: "攴", 礻: "示", 衤: "衣", 灬: "火", "⺩": "玉", "⻊": "足", 罒: "网", 爫: "爪", 訁: "言", 歺: "歹", "⺌": "小", 牜: "牛", 覀: "西", "⺶": "羊", "⺊": "卜", 卩: "卪", 冫: "冰",
};
/** What common parts are called. The dictionary lists what a character means as a word, which isn't always what it means as a part. */
const NAMES: Record<string, string> = {
  手: "hand", 水: "water", 人: "person", 心: "heart, feelings", 糸: "silk, thread", 竹: "bamboo", 艸: "grass, plants", 辵: "walking, going", 金: "metal, gold", 食: "food, eating",
  犬: "dog, animals", 刀: "knife", 肉: "flesh, the body", 攴: "to strike, an action", 示: "altar, spirits", 衣: "clothes", 火: "fire", 玉: "jade", 王: "jade, or a king", 足: "foot", 网: "net", 爪: "claw, a hand from above", 言: "speech",
  口: "mouth", 木: "tree, wood", 土: "earth", 女: "woman", 日: "sun", 目: "eye", 宀: "roof", 貝: "shell, money", 疒: "sickness", 禾: "grain", 虫: "insect", 頁: "head", 車: "vehicle", 石: "stone", 广: "building, shelter",
  山: "mountain", 彳: "a step, a road", 大: "big", 馬: "horse", 力: "strength", 門: "door", 雨: "rain, weather", 魚: "fish", 鳥: "bird", 隹: "short-tailed bird", 酉: "wine jar", 阝: "hill (on the left) or town (on the right)",
  田: "field", 米: "rice", 子: "child", 尸: "body", 巾: "cloth", 囗: "enclosure", 弓: "bow", 戈: "halberd, weapon", 冖: "cover", 冰: "ice", 八: "eight, to divide", 十: "ten", 又: "right hand, again", 寸: "inch, a hand", 小: "small",
  穴: "cave, hole", 立: "to stand", 耳: "ear", 舟: "boat", 羽: "feather", 歹: "death, remains", 欠: "to yawn, an open mouth", 斤: "axe", 月: "moon, or flesh", 厂: "cliff", 匚: "box", 皿: "dish", 黑: "black", 鬼: "ghost", 革: "leather", 骨: "bone", 走: "to run", 身: "body", 角: "horn", 豆: "bean", 里: "village", 西: "west", "？": "a piece that isn't a character by itself", 卪: "a kneeling person", 儿: "legs", 廴: "a long step", 幺: "tiny thread", 廾: "two hands", 夂: "slow feet", 彡: "hair, decoration", 亠: "lid", 冂: "border", 勹: "to wrap", 凵: "open box", 丶: "dot", 丿: "slash", 一: "one, a line", 丨: "a line down", 乙: "a bend", 犮: "a running dog", 士: "scholar", 工: "work, a tool", 己: "oneself", 干: "shield", 牛: "ox", 羊: "sheep",
};

type Entry = { parts: string[]; kind: "" | "sound" | "idea" | "picture"; semantic: string; phonetic: string; hint: string; radical: string; strokes: number; taiwan: boolean; name: string; pinyin: string };

export type Part = { char: string; name: string; pinyin: string; /** What it does in the character, where that is known. */ role: "meaning" | "sound" | ""; link?: SoundLink };
export type Relative = { char: string; pinyin: string; level?: number };
export type CharacterInfo = {
  char: string;
  /** Its readings in the dictionary. A part that isn't a word has none, only a name. */
  readings: Card[];
  name: string;
  /** The character this is a form of: 手 for 扌. */
  base?: string;
  kind: Entry["kind"];
  hint: string;
  parts: Part[];
  strokes: number;
  /** Whether its strokes are in the order Taiwan teaches. */
  taiwan: boolean;
  /** Words of the levels that it is in, most useful first. */
  words: Card[];
  /** Characters of the levels that it is part of, by what it does in them. */
  gives: { meaning: Relative[]; sound: Relative[]; other: Relative[] };
};
/** A part worth knowing, and how many characters of the levels it helps with. */
export type Building = { char: string; name: string; pinyin: string; count: number; examples: string };

const WORDS_SHOWN = 12;

export class Characters {
  readonly #entries = new Map<string, Entry>();
  readonly #dictionary: Dictionary;
  /** Characters of the levels, easiest first, with the level they first come up in. */
  readonly #levels = new Map<string, number>();

  readonly #cards: Card[];

  constructor(text: string, dictionary: Dictionary) {
    this.#dictionary = dictionary;
    for (const line of text.split("\n").filter(Boolean)) {
      const [char, parts, kind, semantic, phonetic, hint, radical, strokes, taiwan, name, pinyin] = line.split("\t");
      this.#entries.set(char, { parts: [...parts], kind: kind as Entry["kind"], semantic, phonetic, hint, radical, strokes: Number(strokes), taiwan: taiwan === "1", name, pinyin });
    }
    this.#cards = dictionary.decks().flat().map((id) => dictionary.byId(id)!);
    for (const { traditional, level } of this.#cards) for (const c of traditional) if (/\p{Script=Han}/u.test(c) && !this.#levels.has(c)) this.#levels.set(c, level!);
  }

  #name(char: string): string {
    const base = BASE[char] ?? char;
    if (NAMES[base]) return NAMES[base];
    // Notes about the character, such as "component in 青", are no name for it.
    const senses = this.#dictionary.readings(base).flatMap((r) => r.english).concat(this.#entries.get(char)?.name.split(/[;,]/)[0] ?? "");
    return senses.map((s) => s.replace(/\([^)]*\)/g, "").trim()).find((s) => s && s.length < 40 && !s.includes("...") && !/radical|component|variant|surname|^used /i.test(s) && !/\p{Script=Han}/u.test(s)) ?? "";
  }
  #pinyin(char: string): string {
    const base = BASE[char] ?? char;
    const pinyin = this.#dictionary.readings(base)[0]?.pinyin ?? this.#entries.get(char)?.pinyin ?? "";
    return pinyin === "xx" ? "" : pinyin;
  }
  /** What a part does, for characters made of one part for the meaning and one for the sound. */
  #role(entry: Entry, part: string): Part["role"] {
    if (entry.kind === "sound") return part === entry.phonetic ? "sound" : part === entry.semantic ? "meaning" : "";
    return "";
  }
  #relative = (char: string): Relative => ({ char, pinyin: this.#pinyin(char), level: this.#levels.get(char) });

  about(char: string): CharacterInfo | null {
    const entry = this.#entries.get(char);
    const readings = this.#dictionary.readings(char);
    if (!entry && !readings.length) return null;
    const { kind = "", hint = "", strokes = 0, taiwan = false } = entry ?? {};
    const base = BASE[char];
    const parts = (entry?.parts ?? []).map((part): Part => {
      const role = this.#role(entry!, part);
      return { char: part, name: this.#name(part), pinyin: this.#pinyin(part), role, ...(role === "sound" ? closest(this.#dictionary, char, part) : {}) };
    });

    const gives: CharacterInfo["gives"] = { meaning: [], sound: [], other: [] };
    const me = base ?? char;
    for (const other of this.#levels.keys()) {
      const theirs = this.#entries.get(other);
      const part = other !== char && theirs?.parts.find((p) => p === char || (BASE[p] ?? p) === me);
      if (!part) continue;
      const role = this.#role(theirs!, part);
      if (role === "sound" && soundLink(this.#dictionary, other, part) === "none") gives.other.push(this.#relative(other));
      else gives[role || "other"].push(this.#relative(other));
    }
    const words = this.#cards.filter((card) => card.traditional !== char && card.traditional.includes(char)).slice(0, WORDS_SHOWN);
    return { char, readings, name: this.#name(char), ...(base ? { base } : {}), kind, hint, parts, strokes, taiwan, words, gives };
  }

  /** The parts that help with the most characters, for their meaning and for their sound. */
  building(): { meaning: Building[]; sound: Building[] } {
    const found = { meaning: new Map<string, string[]>(), sound: new Map<string, string[]>() };
    for (const char of this.#levels.keys()) {
      const entry = this.#entries.get(char);
      for (const part of new Set(entry?.parts ?? [])) {
        const role = this.#role(entry!, part);
        const helps = role === "meaning" || (role === "sound" && soundLink(this.#dictionary, char, part) !== "none");
        if (!helps) continue;
        const key = BASE[part] ?? part;
        found[role as "meaning" | "sound"].set(key, [...(found[role as "meaning" | "sound"].get(key) ?? []), char]);
      }
    }
    const list = (of: Map<string, string[]>, least: number): Building[] =>
      [...of].filter(([, chars]) => chars.length >= least).sort((a, b) => b[1].length - a[1].length)
        .map(([char, chars]) => ({ char, name: this.#name(char), pinyin: this.#pinyin(char), count: chars.length, examples: chars.slice(0, 5).join("") }));
    return { meaning: list(found.meaning, 5), sound: list(found.sound, 3) };
  }
}
