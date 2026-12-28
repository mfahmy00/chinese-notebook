// Choices about pictures. They follow the person to their other devices.
const KEY = "chinese-notebook-prefs";

export type Prefs = {
  /** Show pictures at all. */
  pictures: boolean;
  /** Keep a copy of the person's own photos in their account. Library photos never need one. */
  ownPhotos: boolean;
  at: string;
};

export function prefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return { pictures: saved?.pictures !== false, ownPhotos: saved?.ownPhotos !== false, at: typeof saved?.at === "string" ? saved.at : "" };
  } catch {
    return { pictures: true, ownPhotos: true, at: "" };
  }
}
export const setPrefs = (change: Partial<Prefs>) => localStorage.setItem(KEY, JSON.stringify({ ...prefs(), ...change, at: new Date().toISOString() }));
/** Takes the choices from the account if they were made later than the ones here. */
export function takePrefs(theirs: Prefs | undefined): void {
  if (theirs && theirs.at > prefs().at) localStorage.setItem(KEY, JSON.stringify(theirs));
}
export const forgetPrefs = () => localStorage.removeItem(KEY);
