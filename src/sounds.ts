// Pinyin with tone numbers ("ni3 hao3") is the source; tone marks and bopomofo are computed from it.

const MARKS: Record<string, string> = {
  a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", ü: "ǖǘǚǜ",
};

function split(syllable: string): { letters: string; tone: number } | null {
  const m = syllable.replace(/u:/g, "ü").replace(/U:/g, "Ü").match(/^([a-zü]+)([1-5])$/i);
  return m ? { letters: m[1], tone: Number(m[2]) } : null;
}

function markSyllable(syllable: string): string {
  const s = split(syllable);
  if (!s) return syllable;
  if (s.tone === 5) return s.letters;
  const lower = s.letters.toLowerCase();
  // The mark goes on a or e; in "ou" on the o; otherwise on the last vowel.
  let at = lower.search(/[ae]/);
  if (at < 0) at = lower.indexOf("ou");
  if (at < 0) at = Math.max(...[..."iouü"].map((v) => lower.lastIndexOf(v)));
  if (at < 0) return syllable;
  const marked = MARKS[lower[at]][s.tone - 1];
  const isUpper = s.letters[at] !== lower[at];
  return s.letters.slice(0, at) + (isUpper ? marked.toUpperCase() : marked) + s.letters.slice(at + 1);
}

/** "nu:3 er2" → "nǚ ér" */
export function toToneMarks(pinyin: string): string {
  return pinyin.split(" ").map(markSyllable).join(" ");
}

const INITIALS: Record<string, string> = {
  zh: "ㄓ", ch: "ㄔ", sh: "ㄕ", b: "ㄅ", p: "ㄆ", m: "ㄇ", f: "ㄈ", d: "ㄉ", t: "ㄊ", n: "ㄋ", l: "ㄌ",
  g: "ㄍ", k: "ㄎ", h: "ㄏ", j: "ㄐ", q: "ㄑ", x: "ㄒ", r: "ㄖ", z: "ㄗ", c: "ㄘ", s: "ㄙ",
};

const FINALS: Record<string, string> = {
  a: "ㄚ", o: "ㄛ", e: "ㄜ", ai: "ㄞ", ei: "ㄟ", ao: "ㄠ", ou: "ㄡ", an: "ㄢ", en: "ㄣ", ang: "ㄤ", eng: "ㄥ",
  er: "ㄦ", r: "ㄦ", ong: "ㄨㄥ",
  i: "ㄧ", ia: "ㄧㄚ", io: "ㄧㄛ", ie: "ㄧㄝ", iai: "ㄧㄞ", iao: "ㄧㄠ", iou: "ㄧㄡ", ian: "ㄧㄢ", in: "ㄧㄣ",
  iang: "ㄧㄤ", ing: "ㄧㄥ", iong: "ㄩㄥ",
  u: "ㄨ", ua: "ㄨㄚ", uo: "ㄨㄛ", uai: "ㄨㄞ", uei: "ㄨㄟ", uan: "ㄨㄢ", uen: "ㄨㄣ", uang: "ㄨㄤ", ueng: "ㄨㄥ",
  ü: "ㄩ", üe: "ㄩㄝ", üan: "ㄩㄢ", ün: "ㄩㄣ",
};

const SHORT_FINALS: Record<string, string> = { iu: "iou", ui: "uei", un: "uen" };
const TONES = ["", "", "ˊ", "ˇ", "ˋ"];

function bopomofoLetters(letters: string): string | null {
  if (FINALS[letters]) return FINALS[letters];
  // y and w are only spelling: yao = iao, wo = uo, yu = ü.
  if (letters[0] === "y") {
    const rest = letters.slice(1);
    return FINALS[rest[0] === "u" ? "ü" + rest.slice(1) : rest[0] === "i" ? rest : "i" + rest] ?? null;
  }
  if (letters[0] === "w") {
    const rest = letters.slice(1);
    return FINALS[rest[0] === "u" ? rest : "u" + rest] ?? null;
  }
  const initial = Object.keys(INITIALS).find((i) => letters.startsWith(i));
  if (!initial) return null;
  let final = letters.slice(initial.length);
  // zhi, chi, shi, ri, zi, ci, si have no written vowel in bopomofo.
  if (final === "i" && /^(zh|ch|sh|r|z|c|s)$/.test(initial)) return INITIALS[initial];
  // After j, q, x a written "u" is really ü.
  if (/^[jqx]$/.test(initial) && final[0] === "u") final = "ü" + final.slice(1);
  final = SHORT_FINALS[final] ?? final;
  return FINALS[final] ? INITIALS[initial] + FINALS[final] : null;
}

/** "ni3 hao3" → "ㄋㄧˇ ㄏㄠˇ". The neutral-tone dot goes in front, as in Taiwanese textbooks: "˙ㄇㄚ". */
export function toBopomofo(pinyin: string): string {
  return pinyin
    .split(" ")
    .map((syllable) => {
      const s = split(syllable);
      const letters = s && bopomofoLetters(s.letters.toLowerCase());
      if (!s || !letters) return syllable;
      return s.tone === 5 ? "˙" + letters : letters + TONES[s.tone];
    })
    .join(" ");
}

/** Reduces any pinyin spelling ("nǐ hǎo", "ni3hao3", "nihao") to its letters and the tones that were given. */
export function pinyinKey(text: string): { letters: string; tones: string } {
  const COMBINING: Record<string, string> = { "\u0304": "1", "\u0301": "2", "\u030c": "3", "\u0300": "4" };
  let letters = "";
  let tones = "";
  const decomposed = text.toLowerCase().replace(/u:/g, "v").normalize("NFD").replace(/u\u0308/g, "v");
  for (const ch of decomposed) {
    if (/[a-z]/.test(ch)) letters += ch;
    else if (/[1-4]/.test(ch)) tones += ch;
    else if (COMBINING[ch]) tones += COMBINING[ch];
  }
  return { letters, tones };
}
