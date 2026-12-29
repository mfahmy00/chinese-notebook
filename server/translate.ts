// Free translation. This holds the Google key, so visitors can translate without ever seeing it. The key is saved in Cloudflare as a secret named GOOGLE_TRANSLATE_KEY.

import type { Database } from "./accounts.ts";
import { answer, hourly, refusal, visitorOf, withinToday } from "./limits.ts";

const LONGEST = 200;
/**
 * Google is free up to 500,000 characters a month, for everyone together. This many a day stays under it even in a month that
 * overlaps 32 of our days. Going over would cost the site's owner money, so without a database to count in, nothing is translated.
 */
const PER_DAY = 15_000;
const tooMany = hourly(40);

/** Problems are named, not described: "limit", "setup", "input" or "google". The app turns them into words. */
export async function translate(request: Request, env: { GOOGLE_TRANSLATE_KEY?: string; DB?: Database }): Promise<Response> {
  if (request.method === "GET") return answer(200, { google: Boolean(env.GOOGLE_TRANSLATE_KEY && env.DB) });
  if (request.method !== "POST") return answer(405, { problem: "input" });
  // Only this site's own pages may use the key.
  if (request.headers.get("origin") !== new URL(request.url).origin) return answer(403, { problem: "input" });
  if (!env.GOOGLE_TRANSLATE_KEY || !env.DB) return answer(503, { problem: "setup" });

  const { text, to } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof text !== "string" || !text.trim() || text.length > LONGEST || (to !== "zh-TW" && to !== "en")) return answer(400, { problem: "input" });
  if (tooMany(visitorOf(request))) return answer(429, { problem: "limit" });

  try {
    if (!(await withinToday(env.DB, "", [...text.trim()].length, PER_DAY))) return answer(429, { problem: "limit" });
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
    return refusal(response.status, body);
  } catch {
    return answer(502, { problem: "google" });
  }
}
