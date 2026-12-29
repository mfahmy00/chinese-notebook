import type { Card } from "./dictionary.ts";

export type Accent = "taiwan" | "mainland";
export type Speech = {
  text: string;
  lang: "zh-TW" | "zh-CN";
  /** True when these characters have several readings, so a computer voice may say the wrong one (行: xíng or háng). */
  mayMisread: boolean;
};

/** What to hand to the device's voice. Playing it is the screen's job. */
export function speechFor(card: Card, accent: Accent): Speech {
  const mayMisread = card.otherReadings.length > 0;
  return accent === "taiwan"
    ? { text: card.traditional, lang: "zh-TW", mayMisread }
    : { text: card.simplified, lang: "zh-CN", mayMisread };
}

/** The accent a voice speaks Mandarin with. Null for anything else, above all Hong Kong voices: they speak Cantonese. Edge also has two mainland dialects. Android writes zh_TW, others cmn-TW or zh-Hant-TW. */
export function accentOf(lang: string): Accent | null {
  const [language, ...rest] = lang.toLowerCase().split(/[-_]/);
  if (language !== "zh" && language !== "cmn") return null;
  if (rest.some((part) => ["hk", "mo", "yue", "liaoning", "shaanxi"].includes(part))) return null;
  if (rest.includes("tw")) return "taiwan";
  if (rest.includes("cn") || rest.includes("sg") || !rest.length || rest[0] === "hans") return "mainland";
  return rest[0] === "hant" ? "taiwan" : null;
}

/** The voices worth trying, best first: the right accent before the other, and ones on the device before ones that need a connection. */
export function pickVoices<V extends { lang: string; localService?: boolean }>(voices: V[], accent: Accent): { voice: V; accent: Accent }[] {
  const found = voices.flatMap((voice) => {
    const has = accentOf(voice.lang);
    return has ? [{ voice, accent: has }] : [];
  });
  const rank = (v: (typeof found)[number]) => (v.accent === accent ? 0 : 2) + (v.voice.localService === false ? 1 : 0);
  return found.sort((a, b) => rank(a) - rank(b));
}
