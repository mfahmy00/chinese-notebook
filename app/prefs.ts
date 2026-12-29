// Choices about pictures and AI answers. They follow the person to their other devices.
const KEY = "chinese-notebook-prefs";

export type Prefs = {
  /** Show pictures at all. */
  pictures: boolean;
  /** Keep a copy of the person's own photos in their account. Library photos never need one. */
  ownPhotos: boolean;
  /** Feedback the person asked the AI to remember. */
  wishes: string[];
  /** Level the word of the day comes from. 0 is the usual mix. */
  daily: number;
  at: string;
};
const MOST_WISHES = 20;

export function prefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return { pictures: saved?.pictures !== false, ownPhotos: saved?.ownPhotos !== false, wishes: Array.isArray(saved?.wishes) ? saved.wishes.filter((w: unknown) => typeof w === "string").slice(-MOST_WISHES) : [], daily: [1, 2, 3, 4, 5, 6, 7].includes(saved?.daily) ? saved.daily : 0, at: typeof saved?.at === "string" ? saved.at : "" };
  } catch {
    return { pictures: true, ownPhotos: true, wishes: [], daily: 0, at: "" };
  }
}
export const setPrefs = (change: Partial<Prefs>) => localStorage.setItem(KEY, JSON.stringify({ ...prefs(), ...change, at: new Date().toISOString() }));
/** The newest are kept when there are too many. */
export const addWish = (wish: string) => setPrefs({ wishes: [...prefs().wishes.filter((w) => w !== wish), wish].slice(-MOST_WISHES) });
/** Takes the choices from the account if they were made later than the ones here. */
export function takePrefs(theirs: Prefs | undefined): void {
  if (theirs && theirs.at > prefs().at) localStorage.setItem(KEY, JSON.stringify(theirs));
}
export const forgetPrefs = () => localStorage.removeItem(KEY);
