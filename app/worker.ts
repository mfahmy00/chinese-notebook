// The dictionary lives here, off the main thread, so typing never stutters while it loads or searches.
import { type Card, Dictionary, type LookupResult } from "../src/dictionary.ts";
import type { Lesson, Topic } from "../src/notebook.ts";
import { checkLesson, checkSentences, checkTranslation, plainPhrase, type Suggestion } from "../src/prompts.ts";

export type Answer = { id: number; query: string; result: LookupResult; pieces: string[] };
export type FromWorker = { type: "ready" } | { type: "failed" } | ({ type: "answer" } & Answer) | { type: "done"; id: number; result: unknown };

/** Jobs that need the dictionary, and what each gives back. Null means the AI's reply didn't hold up. */
export type Jobs = {
  translation: { input: { reply: string }; result: Suggestion[] | null };
  sentences: { input: { reply: string; word: string; topics: Topic[] }; result: Suggestion[] | null };
  lesson: { input: { reply: string; point: string }; result: Lesson | null };
  plain: { input: { chinese: string; english: string }; result: Suggestion[] | null };
  cards: { input: { ids: string[] }; result: Card[] | null };
  decks: { input: Record<string, never>; result: string[][] | null };
  daily: { input: { day: number; level?: number }; result: Card | null };
};
type Job = { [K in keyof Jobs]: { job: K; input: Jobs[K]["input"] } }[keyof Jobs];
export type ToWorker = { type: "load"; folder: string } | { type: "search"; id: number; query: string } | ({ type: "job"; id: number } & Job);

const send = (message: FromWorker) => postMessage(message);

async function load(folder: string): Promise<Dictionary | null> {
  const get = async (file: string) => {
    const response = await fetch(new URL(file, folder));
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    return response;
  };
  try {
    const [words, stats] = await Promise.all([get("dictionary.txt").then((r) => r.text()), get("hsk.json").then((r) => r.json())]);
    const dictionary = Dictionary.fromFiles(words, stats);
    send({ type: "ready" });
    return dictionary;
  } catch {
    send({ type: "failed" });
    return null;
  }
}

async function work(dictionary: Dictionary, { job, input }: Job): Promise<Jobs[keyof Jobs]["result"]> {
  switch (job) {
    case "translation": return checkTranslation(input.reply, dictionary);
    case "sentences": return checkSentences(input.reply, input.word, input.topics, dictionary);
    case "lesson": return checkLesson(input.reply, input.point, dictionary);
    case "plain": {
      const { pinyin } = await import("pinyin-pro");
      const made = plainPhrase(dictionary, input.chinese, input.english, (text) => pinyin(text, { toneType: "num", type: "array" }).map((s) => s.replace(/0$/, "5").replace("ü", "u:")));
      return made && [made];
    }
    case "cards": return input.ids.flatMap((id) => dictionary.byId(id) ?? []);
    case "decks": return dictionary.decks();
    case "daily": return dictionary.wordOfTheDay(input.day, input.level) ?? null;
  }
}

let loading: Promise<Dictionary | null> = Promise.resolve(null);

addEventListener("message", async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "load") {
    loading = load(message.folder);
    return;
  }
  const dictionary = await loading;
  if (message.type === "job") {
    let result: unknown = null;
    try {
      if (dictionary) result = await work(dictionary, message);
    } catch {
      // The reply wasn't in the agreed shape. Null tells the page so.
    }
    send({ type: "done", id: message.id, result });
    return;
  }
  if (!dictionary) return;
  const result = dictionary.lookup(message.query);
  send({ type: "answer", id: message.id, query: message.query, result, pieces: result.cards.length ? [] : dictionary.breakDown(message.query) });
});
