// The site's own voice, for devices that have no Chinese one. It uses the same Google key as the free translator, which must also be allowed to use Google's Text-to-Speech.
import type { Database } from "./accounts.ts";
import { answer, hourly, refusal, visitorOf, withinToday } from "./limits.ts";

const LONGEST = 200;
/** Google is free up to 4,000,000 characters a month with these voices. This many a day stays under it even in a month that overlaps 32 of our days. */
const PER_DAY = 100_000;
const GOOGLE = "https://texttospeech.googleapis.com/v1";
/** Only WaveNet voices have that free amount. Naming the voice matters: other kinds are free for less, or not at all. */
const VOICES: Record<string, { languageCode: string; name: string }> = {
  taiwan: { languageCode: "cmn-TW", name: "cmn-TW-Wavenet-A" },
  mainland: { languageCode: "cmn-CN", name: "cmn-CN-Wavenet-A" },
};
const tooMany = hourly(300);

type Env = { GOOGLE_TRANSLATE_KEY?: string; DB?: Database };

/** Whether Google accepts the key for this, remembered for a while. Asking for the list of voices is free. */
let checked = { key: "", works: false, until: 0 };
async function works({ GOOGLE_TRANSLATE_KEY: key, DB }: Env): Promise<boolean> {
  if (!key || !DB) return false;
  if (checked.key === key && checked.until > Date.now()) return checked.works;
  try {
    const response = await fetch(`${GOOGLE}/voices?languageCode=cmn-TW`, { headers: { "x-goog-api-key": key } });
    const names = response.ok ? ((await response.json()) as any).voices?.map((v: any) => v.name) ?? [] : [];
    const works = names.includes(VOICES.taiwan.name);
    checked = { key, works, until: Date.now() + (works ? 3_600_000 : 60_000) };
    return works;
  } catch {
    return false;
  }
}

/** Answers with sound. Problems are named: "limit", "setup", "input" or "google". */
export async function speak(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") return answer(200, { voice: await works(env) });
  if (request.method !== "POST") return answer(405, { problem: "input" });
  // Only this site's own pages may use the key.
  if (request.headers.get("origin") !== new URL(request.url).origin) return answer(403, { problem: "input" });
  if (!env.GOOGLE_TRANSLATE_KEY || !env.DB) return answer(503, { problem: "setup" });

  const { text, accent } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof text !== "string" || !/\p{Script=Han}/u.test(text) || text.length > LONGEST || typeof accent !== "string" || !Object.hasOwn(VOICES, accent)) return answer(400, { problem: "input" });
  if (tooMany(visitorOf(request))) return answer(429, { problem: "limit" });

  try {
    if (!(await withinToday(env.DB, "voice ", [...text].length, PER_DAY))) return answer(429, { problem: "limit" });
    const response = await fetch(`${GOOGLE}/text:synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_TRANSLATE_KEY },
      body: JSON.stringify({ input: { text }, voice: VOICES[accent], audioConfig: { audioEncoding: "MP3", speakingRate: 0.85 } }),
    });
    const body = (await response.json()) as any;
    if (!response.ok) return refusal(response.status, body);
    if (typeof body.audioContent !== "string" || !body.audioContent) return answer(502, { problem: "google" });
    return new Response(Uint8Array.from(atob(body.audioContent), (c) => c.charCodeAt(0)), { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  } catch {
    return answer(502, { problem: "google" });
  }
}
