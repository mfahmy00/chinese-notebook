import type { Card } from "../src/dictionary.ts";
import { type Accent, speechFor } from "../src/pronounce.ts";

/** Plays a word. Returns a message for the user when it can't. */
export function speak(card: Card, accent: Accent): string | null {
  if (!("speechSynthesis" in window)) return "This browser can't speak. Try Chrome, Edge or Safari.";
  const speech = speechFor(card, accent);
  const voices = speechSynthesis.getVoices();
  // The language must match exactly: zh-HK voices speak Cantonese.
  const voice = voices.find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(speech.lang.toLowerCase()));
  if (voices.length && !voice) {
    const name = accent === "taiwan" ? "Taiwan" : "mainland";
    return `This device has no ${name} Mandarin voice. You can add one in its language or speech settings.`;
  }
  const utterance = new SpeechSynthesisUtterance(speech.text);
  utterance.lang = speech.lang;
  if (voice) utterance.voice = voice;
  utterance.rate = 0.8;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
  return null;
}
