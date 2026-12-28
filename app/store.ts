import { Notebook } from "../src/notebook.ts";

const KEY = "chinese-notebook";

/** Opens the saved notebook. If it can't be read, the original is set aside instead of being overwritten. */
export function openNotebook(): { notebook: Notebook; damaged: boolean } {
  const saved = localStorage.getItem(KEY);
  if (!saved) return { notebook: new Notebook(), damaged: false };
  try {
    return { notebook: Notebook.load(saved), damaged: false };
  } catch {
    localStorage.setItem(`${KEY}-unreadable-${Date.now()}`, saved);
    return { notebook: new Notebook(), damaged: true };
  }
}

/** False when the browser refuses, for example because its storage is full. */
export function saveNotebook(notebook: Notebook): boolean {
  try {
    localStorage.setItem(KEY, notebook.save());
    return true;
  } catch {
    return false;
  }
}

/** Runs when another tab changes the notebook, so two tabs never overwrite each other's words. */
export function onChangedElsewhere(run: () => void): void {
  addEventListener("storage", (e) => {
    if (e.key === KEY) run();
  });
}
