// The dictionary lives here, off the main thread, so typing never stutters while it loads or searches.
import { type Card, Dictionary, type LookupResult } from "../src/dictionary.ts";
import type { Lesson, Part, Topic } from "../src/notebook.ts";
import { checkLesson, checkSentences, checkTranslation, plainPhrase, type Suggestion } from "../src/prompts.ts";

export type Answer = { id: number; query: string; result: LookupResult; pieces: string[] };
export type FromWorker = { type: "ready" } | { type: "failed" } | ({ type: "answer" } & Answer) | { type: "done"; id: number; result: unknown };

/** A sentence with the words it is made of. `source` is its number in the Tatoeba collection, or "ai". */
export type Example = { card: Card; parts: Part[]; source: string };

/** Jobs that need the dictionary, and what each gives back. Null means the AI's reply didn't hold up. */
export type Jobs = {
  translation: { input: { reply: string }; result: Suggestion[] | null };
  sentences: { input: { reply: string; word: string; topics: Topic[] }; result: Suggestion[] | null };
  lesson: { input: { reply: string; point: string }; result: Lesson | null };
  plain: { input: { chinese: string; english: string }; result: Suggestion[] | null };
  cards: { input: { ids: string[] }; result: Card[] | null };
  examples: { input: { id: string }; result: Example[] | null };
  decks: { input: Record<string, never>; result: string[][] | null };
  daily: { input: { day: number; level: number }; result: Card | null };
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

let folder = "";
let examples: Promise<Map<string, [chinese: string, english: string, source: string][]>> | null = null;

/** Example sentences are fetched when a word is first shown with them, so the app doesn't wait for them to start. */
function loadExamples() {
  return (examples ??= fetch(new URL("examples.tsv", folder)).then(async (response) => {
    if (!response.ok) throw new Error(`examples.tsv: ${response.status}`);
    const found = new Map<string, [string, string, string][]>();
    for (const line of (await response.text()).trim().split("\n")) {
      const [id, chinese, english, source] = line.split("\t");
      found.set(id, [...(found.get(id) ?? []), [chinese, english, source]]);
    }
    return found;
  }).catch((error) => {
    // Tried again for the next word.
    examples = null;
    throw error;
  }));
}

/** The sentence was chosen for one reading of a word, which is surer than working it out: 還 is huán here, not hái. */
function withWord({ card, parts }: Suggestion, word: Card): Omit<Example, "source"> {
  const at = parts.some((p) => p.id === word.id) ? -1 : parts.findIndex((p) => p.text === word.traditional);
  if (at < 0) return { card, parts };
  const right = parts.map((p, i) => (i === at ? { text: p.text, pinyin: word.pinyin, bopomofo: word.bopomofo, id: word.id, meaning: word.english[0] ?? "" } : p));
  return { parts: right, card: { ...card, pinyin: right.map((p) => p.pinyin).join(" "), bopomofo: right.map((p) => p.bopomofo).join(" ") } };
}

/** Chinese without pinyin, made into a phrase with it. */
async function sound(dictionary: Dictionary, chinese: string, english: string): Promise<Suggestion | null> {
  const { pinyin } = await import("pinyin-pro");
  return plainPhrase(dictionary, chinese, english, (text) => pinyin(text, { toneType: "num", type: "array" }).map((s) => s.replace(/0$/, "5").replace("ü", "u:")));
}

async function work(dictionary: Dictionary, { job, input }: Job): Promise<Jobs[keyof Jobs]["result"]> {
  switch (job) {
    case "translation": return checkTranslation(input.reply, dictionary);
    case "sentences": return checkSentences(input.reply, input.word, input.topics, dictionary);
    case "lesson": return checkLesson(input.reply, input.point, dictionary);
    case "plain": {
      const made = await sound(dictionary, input.chinese, input.english);
      return made && [made];
    }
    case "examples": {
      const made = await Promise.all(((await loadExamples()).get(input.id) ?? []).map(async ([chinese, english, source]) => ({ made: await sound(dictionary, chinese, english), source })));
      const word = dictionary.byId(input.id);
      return made.flatMap((m) => (m.made && word ? [{ ...withWord(m.made, word), source: m.source }] : []));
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
    folder = message.folder;
    loading = load(folder);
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
