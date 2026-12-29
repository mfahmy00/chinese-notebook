// A word in a long list: only what the list shows and searches, so thousands of them stay light.
import type { Card } from "./dictionary.ts";
import { pinyinKey } from "./sounds.ts";

export type Row = Pick<Card, "id" | "traditional" | "simplified" | "pinyin" | "bopomofo"> & { english: string };
export const rowOf = ({ id, traditional, simplified, pinyin, bopomofo, english }: Card): Row => ({ id, traditional, simplified, pinyin, bopomofo, english: english.slice(0, 4).join("; ") });

/** Finds words in a list by either script, pinyin with or without tones, bopomofo, or the start of an English word. The order stays. */
export function findRows(rows: Row[], query: string): Row[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return rows;
  const han = typed.replace(/\s/g, "");
  if (/\p{Script=Han}/u.test(han)) return rows.filter((r) => r.traditional.includes(han) || r.simplified.includes(han));
  if (/\p{Script=Bopomofo}/u.test(han)) return rows.filter((r) => r.bopomofo.replace(/\s/g, "").startsWith(han));
  const mine = pinyinKey(typed);
  const isEnglish = new RegExp(`(^|[^a-z])${typed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  return rows.filter((r) => {
    if (isEnglish.test(r.english.toLowerCase())) return true;
    if (!mine.letters) return false;
    const theirs = pinyinKey(r.pinyin);
    return theirs.letters.startsWith(mine.letters) && theirs.tones.startsWith(mine.tones);
  });
}
