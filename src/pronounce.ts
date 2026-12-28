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
