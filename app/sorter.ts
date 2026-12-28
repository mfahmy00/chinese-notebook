import type { Notebook } from "../src/notebook.ts";
import { checkSorting, sortWordsPrompt } from "../src/prompts.ts";
import { AiProblem, aiSettings, askClaude } from "./ai.ts";
import { notify } from "./parts.ts";

const BATCH = 20;
/** Words already sent once. One the AI skips isn't sent over and over; it waits for the app to be opened again. */
const sent = new Set<string>();
let running = false;
let complained = false;

export const isSorting = (id: string) => running && sent.has(id);

/** Sorts whatever nobody has sorted, a batch at a time, in the background. */
export async function sortInBackground(host: { notebook: () => Notebook; sorted: () => void }): Promise<void> {
  if (running || !aiSettings() || !navigator.onLine) return;
  running = true;
  try {
    for (;;) {
      const words = host.notebook().toSort().filter((w) => !sent.has(w.card.id)).slice(0, BATCH);
      if (!words.length) break;
      words.forEach((w) => sent.add(w.card.id));
      try {
        host.notebook().applySorting(checkSorting(await askClaude(sortWordsPrompt(words)), words));
      } catch (error) {
        // Try these again after the next save.
        words.forEach((w) => sent.delete(w.card.id));
        throw error;
      }
      complained = false;
      host.sorted();
    }
  } catch (error) {
    if (!complained) notify(`Your words weren't sorted. ${error instanceof AiProblem ? error.message : "The AI's answer couldn't be read."}`);
    complained = true;
  } finally {
    running = false;
    document.dispatchEvent(new Event("sorted"));
  }
}
