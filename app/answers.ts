// Answers already paid for, kept on this device so that asking the same thing again is instant and free.
import type { Suggestion } from "../src/prompts.ts";

const MOST = 500;
type Answer = { at: number; found: Suggestion[] };

async function use<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chinese-notebook-answers", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("answers").createIndex("at", "at");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction("answers", "readwrite").objectStore("answers"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** "I want to go home." and "i want  to go home" are the same question. A question mark is kept, since it changes the meaning. */
export const sameQuestion = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.。]+$/, "");

// Storage can be refused or full. Then the question is simply asked again.
export const recall = (question: string): Promise<Suggestion[] | null> =>
  use<Answer | undefined>((s) => s.get(question)).then((a) => a?.found ?? null, () => null);

export async function remember(question: string, found: Suggestion[]): Promise<void> {
  try {
    await use((s) => s.put({ at: Date.now(), found } satisfies Answer, question));
    if ((await use((s) => s.count())) > MOST) {
      const oldest = await use((s) => s.index("at").getKey(IDBKeyRange.lowerBound(0)));
      if (oldest !== undefined) await use((s) => s.delete(oldest));
    }
  } catch {
    // Not kept. Nothing else depends on it.
  }
}
export const forgetAnswers = () => use((s) => s.clear()).catch(() => {});
