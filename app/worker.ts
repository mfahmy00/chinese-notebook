// The dictionary lives here, off the main thread, so typing never stutters while it loads or searches.
import { type Building, type CharacterInfo, Characters } from "../src/characters.ts";
import { type Card, Dictionary, type LookupResult } from "../src/dictionary.ts";
import type { Lesson, Part, Topic } from "../src/notebook.ts";
import { type Row, rowOf } from "../src/rows.ts";
import { checkLesson, checkSentences, checkTranslation, checkReview, plainPhrase, type Review, type Suggestion } from "../src/prompts.ts";

export type Answer = { id: number; query: string; result: LookupResult; pieces: string[] };
export type FromWorker = { type: "ready" } | { type: "failed" } | ({ type: "answer" } & Answer) | { type: "done"; id: number; result: unknown };

/** A sentence with the words it is made of. `source` is its number in the Tatoeba collection, or "ai". */
export type Example = { card: Card; parts: Part[]; source: string };

/** Jobs that need the dictionary, and what each gives back. Null means the AI's reply didn't hold up. */
export type Jobs = {
  translation: { input: { reply: string }; result: Suggestion[] | null };
  sentences: { input: { reply: string; word: string; topics: Topic[] }; result: Suggestion[] | null };
  review: { input: { reply: string; written: string }; result: Review | null };
  lesson: { input: { reply: string; point: string }; result: Lesson | null };
  plain: { input: { chinese: string; english: string }; result: Suggestion[] | null };
  cards: { input: { ids: string[] }; result: Card[] | null };
  examples: { input: { id: string }; result: Example[] | null };
  /** `found` is null for something the app knows nothing about. */
  character: { input: { char: string }; result: { found: CharacterInfo | null } | null };
  building: { input: Record<string, never>; result: { meaning: Building[]; sound: Building[] } | null };
  rows: { input: { level: number }; result: Row[] | null };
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

let characters: Promise<Characters> | null = null;
/** What characters are made of, read when it is first asked about. */
function loadCharacters(dictionary: Dictionary) {
  return (characters ??= fetch(new URL("characters.tsv", folder)).then(async (response) => {
    if (!response.ok) throw new Error(`characters.tsv: ${response.status}`);
    return new Characters(await response.text(), dictionary);
  }).catch((error) => {
    characters = null;
    throw error;
  }));
}

/** Chinese without pinyin, made into a phrase with it. */
async function sound(dictionary: Dictionary, chinese: string, english: string, known?: Card): Promise<Suggestion | null> {
  const { pinyin } = await import("pinyin-pro");
  return plainPhrase(dictionary, chinese, english, (text) => pinyin(text, { toneType: "num", type: "array" }).map((s) => s.replace(/0$/, "5").replace("ü", "u:")), known);
}

async function work(dictionary: Dictionary, { job, input }: Job): Promise<Jobs[keyof Jobs]["result"]> {
  switch (job) {
    case "translation": return checkTranslation(input.reply, dictionary);
    case "sentences": return checkSentences(input.reply, input.word, input.topics, dictionary);
    case "review": return checkReview(input.reply, input.written, dictionary, (chinese, english) => sound(dictionary, chinese, english));
    case "lesson": return checkLesson(input.reply, input.point, dictionary);
    case "plain": {
      const made = await sound(dictionary, input.chinese, input.english);
      return made && [made];
    }
    case "examples": {
      const word = dictionary.byId(input.id);
      const made = await Promise.all(((await loadExamples()).get(input.id) ?? []).map(async ([chinese, english, source]) => ({ made: await sound(dictionary, chinese, english, word), source })));
      return made.flatMap((m) => {
        if (!m.made) return [];
        const { card, parts } = m.made;
        // A sentence that is a single entry in the dictionary, such as 恭喜發財, has no parts but itself.
        return [{ card, parts: parts.length ? parts : [{ text: card.traditional, pinyin: card.pinyin, bopomofo: card.bopomofo, id: card.id, meaning: card.english[0] ?? "" }], source: m.source }];
      });
    }
    case "cards": return input.ids.flatMap((id) => dictionary.byId(id) ?? []);
    case "character": return { found: (await loadCharacters(dictionary)).about(input.char) };
    case "building": return (await loadCharacters(dictionary)).building();
    case "rows": return dictionary.decks()[input.level - 1].map((id) => rowOf(dictionary.byId(id)!));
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
