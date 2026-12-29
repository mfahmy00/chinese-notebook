// Says words aloud. The site's own voice comes first, since it works on any device. Without it, or without a connection, the device's voice is used.
import type { Card } from "../src/dictionary.ts";
import { type Accent, pickVoices, speechFor } from "../src/pronounce.ts";

type Tell = (text: string) => void;

const ADDRESS = "api/speak";
/** Sounds already heard, kept on the device so they play at once and offline. */
const STORE = "chinese-notebook-sounds";
const MOST_KEPT = 500;
/** An eighth of a second of silence. Phones let a page make sound only in answer to a tap, so this is played while the word is fetched. */
const SILENCE = `data:audio/wav;base64,${btoa(`RIFF${"\x0c\x04\0\0"}WAVEfmt ${"\x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0"}data${"\xe8\x03\0\0"}${"\x80".repeat(1000)}`)}`;

let siteVoice = false;
export const siteSpeaks = () => siteVoice;
/** Asks whether this site has its own voice. A check that fails for lack of a connection changes nothing. */
export async function findVoice(): Promise<void> {
  try {
    const response = await fetch(ADDRESS);
    siteVoice = response.ok && (await response.json()).voice === true;
  } catch (error) {
    // A page instead of an answer means this copy of the app is hosted without it.
    if (error instanceof SyntaxError) siteVoice = false;
  }
}

const player = new Audio();
const nameOf = (text: string, accent: Accent) => new URL(`sounds/${accent}/${encodeURIComponent(text)}`, location.href).href;

/** The names of the stored sounds, so it is known at once whether one can be played offline. */
const kept = new Set<string>();
if ("caches" in window) void caches.open(STORE).then((store) => store.keys()).then((names) => names.forEach(({ url }) => kept.add(url))).catch(() => {});

/** Null when it can't be had, for whatever reason. The device's voice is tried next. */
async function sound(text: string, accent: Accent): Promise<Blob | null> {
  const store = await caches.open(STORE).catch(() => null);
  const kept = await store?.match(nameOf(text, accent)).catch(() => undefined);
  if (kept) return kept.blob();
  if (!siteVoice) return null;
  try {
    const response = await fetch(ADDRESS, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, accent }), signal: AbortSignal.timeout(6000),
    });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/")) return null;
    const copy = response.clone();
    const blob = await response.blob();
    if (store) {
      void store.put(nameOf(text, accent), copy).then(async () => {
        const names = await store.keys();
        await Promise.all(names.slice(0, Math.max(0, names.length - MOST_KEPT)).map((name) => store.delete(name)));
      }).catch(() => { /* No room. It still plays. */ });
    }
    return blob;
  } catch {
    return null;
  }
}
export async function forgetSounds(): Promise<void> {
  player.pause();
  kept.clear();
  if ("caches" in window) await caches.delete(STORE).catch(() => {});
}

let turn = 0;
let address = "";

/** Plays a word, and tells the person when it can't. A newer tap always wins over an older one. */
export function speak(card: Card, accent: Accent, tell: Tell): void {
  const mine = ++turn;
  // Lets iPhones play it even when the switch on the side is set to silent, as a video would.
  const { audioSession } = navigator as { audioSession?: { type: string } };
  if (audioSession) audioSession.type = "playback";
  const { text } = speechFor(card, accent);
  player.pause();
  if ("speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
  // Nothing may come between the tap and the device's voice, or phones refuse it.
  if (!("caches" in window) || (!siteVoice && !kept.has(nameOf(text, accent)))) return sayOnDevice(card, accent, tell, mine);

  player.src = SILENCE;
  player.play().catch(() => {});
  void (async () => {
    const blob = await sound(text, accent);
    if (mine !== turn) return;
    try {
      if (!blob) throw new Error("no sound");
      URL.revokeObjectURL(address);
      address = URL.createObjectURL(blob);
      player.src = address;
      await player.play();
      kept.add(nameOf(text, accent));
    } catch {
      if (mine === turn) sayOnDevice(card, accent, tell, mine);
    }
  })();
}
// Browsers load their voices late, and only once asked.
if ("speechSynthesis" in window) speechSynthesis.getVoices();

/** Held on to, because some browsers stop speaking when a phrase is tidied away. */
let speaking: SpeechSynthesisUtterance | null = null;

const NONE = "This device has no Chinese voice, so it can't play words. You can add one in its language or speech settings, or try Chrome or Edge.";
const SILENT = "This device's Chinese voice didn't start. Try again, or try another browser.";

function sayOnDevice(card: Card, accent: Accent, tell: Tell, mine: number): void {
  if (!("speechSynthesis" in window)) return tell("This browser can't speak. Try Chrome, Edge or Safari.");
  const all = speechSynthesis.getVoices();
  const voices = pickVoices(all, accent);
  if (all.length && !voices.length) return tell(NONE);
  if (voices.length && voices[0].accent !== accent) {
    const names = { taiwan: "Taiwan", mainland: "mainland" };
    tell(`This device has no ${names[accent]} Mandarin voice, so you're hearing its ${names[voices[0].accent]} one.`);
  }

  // Some voices are listed but never make a sound, so the next one gets a chance.
  const attempt = (i: number) => {
    const choice = voices[i];
    const { text, lang } = speechFor(card, choice?.accent ?? accent);
    const utterance = speaking = new SpeechSynthesisUtterance(text);
    utterance.lang = choice?.voice.lang.replace("_", "-") ?? lang;
    if (choice) utterance.voice = choice.voice;
    utterance.rate = 0.8;
    let settled = false;
    const failed = () => {
      if (settled || mine !== turn || speaking !== utterance) return;
      settled = true;
      clearTimeout(patience);
      if (i + 1 < voices.length) {
        speechSynthesis.cancel();
        attempt(i + 1);
      } else tell(SILENT);
    };
    const patience = setTimeout(failed, 3000);
    const started = () => { settled = true; clearTimeout(patience); };
    utterance.addEventListener("start", started);
    utterance.addEventListener("end", started);
    utterance.addEventListener("error", failed);
    speechSynthesis.speak(utterance);
    // Chrome can be left paused, and then stays silent.
    speechSynthesis.resume();
  };
  attempt(0);
}
