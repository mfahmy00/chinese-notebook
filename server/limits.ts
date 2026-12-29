// Keeps what Google does for this site inside its free amounts. Going over would cost the site's owner money.
import { type Database, prepare } from "./accounts.ts";

const HOUR = 3_600_000;

/** Counts one visitor's requests this hour, only in memory. It slows down a greedy visitor; the daily count is the real limit. */
export function hourly(most: number): (visitor: string) => boolean {
  const visits = new Map<string, { count: number; until: number }>();
  return (visitor) => {
    const now = Date.now();
    const visit = visits.get(visitor);
    if (!visit || visit.until < now) {
      if (visits.size > 5000) visits.clear();
      visits.set(visitor, { count: 1, until: now + HOUR });
      return false;
    }
    return ++visit.count > most;
  };
}

/** Counts before asking, not after, so many requests at once can't slip past. False when today's share is used up. */
export async function withinToday(db: Database, kind: "" | "voice ", characters: number, most: number): Promise<boolean> {
  await prepare(db);
  const day = kind + new Date().toISOString().slice(0, 10);
  const row = await db.prepare("INSERT INTO translated (day, characters) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET characters = characters + ?2 WHERE characters + ?2 <= ?3 RETURNING characters").bind(day, characters, most).first();
  return row !== null;
}

export const visitorOf = (request: Request) => request.headers.get("cf-connecting-ip") ?? "unknown";
export const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** What went wrong at Google, by name. The app turns it into words. */
export function refusal(status: number, body: any): Response {
  const reasons = JSON.stringify([body?.error?.status, body?.error?.errors?.map((e: any) => e.reason)]);
  if (status === 429 || /RESOURCE_EXHAUSTED|LimitExceeded|quotaExceeded/i.test(reasons)) return answer(429, { problem: "limit" });
  return answer(503, { problem: status < 500 ? "setup" : "google" });
}
