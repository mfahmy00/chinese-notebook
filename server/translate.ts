// Free translation. This holds the Google key, so visitors can translate without ever seeing it. The key is saved in Cloudflare as a secret named GOOGLE_TRANSLATE_KEY.

import { type Database, prepare } from "./accounts.ts";

const LONGEST = 200;
/**
 * Google is free up to 500,000 characters a month, for everyone together. This many a day stays under it even in a month that
 * overlaps 32 of our days. Going over would cost the site's owner money, so without a database to count in, nothing is translated.
 */
const PER_DAY = 15_000;
const PER_HOUR = 40;
const HOUR = 3_600_000;

/** Requests per visitor this hour, kept only in memory. It slows down one greedy visitor; PER_DAY is the real limit. */
const visits = new Map<string, { count: number; until: number }>();

function tooMany(visitor: string, now: number): boolean {
  const visit = visits.get(visitor);
  if (!visit || visit.until < now) {
    if (visits.size > 5000) visits.clear();
    visits.set(visitor, { count: 1, until: now + HOUR });
    return false;
  }
  return ++visit.count > PER_HOUR;
}

/** Counts before asking, not after, so many requests at once can't slip past. False when today's share is used up. */
async function withinToday(db: Database, characters: number): Promise<boolean> {
  await prepare(db);
  const day = new Date().toISOString().slice(0, 10);
  const row = await db.prepare("INSERT INTO translated (day, characters) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET characters = characters + ?2 WHERE characters + ?2 <= ?3 RETURNING characters").bind(day, characters, PER_DAY).first();
  return row !== null;
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Problems are named, not described: "limit", "setup", "input" or "google". The app turns them into words. */
export async function translate(request: Request, env: { GOOGLE_TRANSLATE_KEY?: string; DB?: Database }): Promise<Response> {
  if (request.method === "GET") return answer(200, { google: Boolean(env.GOOGLE_TRANSLATE_KEY && env.DB) });
  if (request.method !== "POST") return answer(405, { problem: "input" });
  // Only this site's own pages may use the key.
  if (request.headers.get("origin") !== new URL(request.url).origin) return answer(403, { problem: "input" });
  if (!env.GOOGLE_TRANSLATE_KEY || !env.DB) return answer(503, { problem: "setup" });

  const { text, to } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof text !== "string" || !text.trim() || text.length > LONGEST || (to !== "zh-TW" && to !== "en")) return answer(400, { problem: "input" });
  if (tooMany(request.headers.get("cf-connecting-ip") ?? "unknown", Date.now())) return answer(429, { problem: "limit" });

  try {
    if (!(await withinToday(env.DB, [...text.trim()].length))) return answer(429, { problem: "limit" });
    const response = await fetch("https://translation.googleapis.com/language/translate/v2", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_TRANSLATE_KEY },
      body: JSON.stringify({ q: text.trim(), target: to, source: to === "en" ? "zh-TW" : "en", format: "text" }),
    });
    const body = (await response.json()) as any;
    if (response.ok) {
      const translated = body.data?.translations?.[0]?.translatedText;
      return translated ? answer(200, { text: translated }) : answer(502, { problem: "google" });
    }
    const reasons = JSON.stringify([body.error?.status, body.error?.errors?.map((e: any) => e.reason)]);
    if (response.status === 429 || /RESOURCE_EXHAUSTED|LimitExceeded|quotaExceeded/i.test(reasons)) return answer(429, { problem: "limit" });
    return answer(503, { problem: response.status < 500 ? "setup" : "google" });
  } catch {
    return answer(502, { problem: "google" });
  }
}
