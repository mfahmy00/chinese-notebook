// What people look up most, without knowing who. A word comes as its number in the dictionary. A sentence comes only as a fingerprint,
// and its text is asked for once enough different people have looked it up, so what one person writes is never seen or stored here.
import { type Database, prepare } from "./accounts.ts";
import { answer, hourly, visitorOf } from "./limits.ts";

/** How many times something must have been counted before anyone sees it. */
const WORD_FROM = 2;
const SENTENCE_FROM = 3;
const SHOWN = 50;
const DAYS = 7;
/** Free D1 allows 100,000 changes a day, and accounts need some of them. */
const PER_DAY = 15_000;
const LONGEST_SENTENCE = 40;
const tooMany = hourly(120);
const DAY = 86_400_000;

type Env = { DB?: Database };
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
const hash = async (text: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** "銀行|银行|yin2 hang2". Every app checks it against its own dictionary before showing it, so nothing made up gets through. */
const isWord = (value: unknown): value is string => typeof value === "string" && value.length <= 120 && /^[^|<>]{1,30}\|[^|<>]{1,30}\|[A-Za-z0-9:,· ]{1,60}$/.test(value) && /^\p{Script=Han}/u.test(value);
const isFingerprint = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
/** Only plain writing: no digits, addresses or links, which could belong to someone. */
const isSentence = (value: unknown): value is string => typeof value === "string" && value.length <= LONGEST_SENTENCE && /\p{Script=Han}/u.test(value) && !/[\p{N}A-Za-z@/\\<>]/u.test(value);
const isMeaning = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 160 && !/[\d@/\\<>]/.test(value);

/**
 * Whether this visitor hasn't counted this yet today. Kept as a hash with a random ingredient that is thrown away the next day, after
 * which not even this site could tell whose it was.
 */
async function isFirstToday(db: Database, visitor: string, key: string, now: number): Promise<boolean> {
  const day = dayOf(now);
  await db.prepare("INSERT OR IGNORE INTO popular_salt (day, salt) VALUES (?1, ?2)").bind(day, hex(crypto.getRandomValues(new Uint8Array(16)).buffer)).run();
  const { salt } = (await db.prepare("SELECT salt FROM popular_salt WHERE day = ?1").bind(day).first<{ salt: string }>())!;
  const seen = await hash(`${salt}|${visitor}|${key}`);
  return (await db.prepare("INSERT OR IGNORE INTO popular_seen (seen, day) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM popular_seen WHERE day = ?2) < ?3").bind(seen, day, PER_DAY).run()).meta.changes > 0;
}

async function count(db: Database, kind: "word" | "sentence", key: string, now: number): Promise<number> {
  const add = "INSERT INTO popular (kind, key, day, count) VALUES (?1, ?2, ?3, 1) ON CONFLICT (kind, key, day) DO UPDATE SET count = count + 1";
  // One line for the day, and one without a day for all time.
  await db.batch([db.prepare(add).bind(kind, key, dayOf(now)), db.prepare(add).bind(kind, key, "")]);
  return (await db.prepare("SELECT count FROM popular WHERE kind = ?1 AND key = ?2 AND day = ''").bind(kind, key).first<{ count: number }>())!.count;
}

export type Ranked = { words: [id: string, count: number][]; sentences: { chinese: string; english: string; count: number }[] };
async function ranking(db: Database, since: string | null): Promise<Ranked> {
  const when = since === null ? "p.day = ''" : "p.day >= ?2";
  const ask = <T>(sql: string, from: number) => (since === null ? db.prepare(sql).bind(from) : db.prepare(sql).bind(from, since)).all<T>();
  const [words, sentences] = await Promise.all([
    ask<{ key: string; n: number }>(`SELECT p.key, SUM(p.count) AS n FROM popular p WHERE p.kind = 'word' AND ${when} GROUP BY p.key HAVING n >= ?1 ORDER BY n DESC, p.key LIMIT ${SHOWN}`, WORD_FROM),
    // Known by enough people altogether, which is why its text is here, so this week even one more counts.
    ask<{ chinese: string; english: string; n: number }>(`SELECT t.chinese, t.english, SUM(p.count) AS n FROM popular p JOIN popular_text t ON t.key = p.key WHERE p.kind = 'sentence' AND ${when} GROUP BY p.key HAVING n >= ?1 ORDER BY n DESC, t.chinese LIMIT ${SHOWN}`, 1),
  ]);
  return { words: words.results.map(({ key, n }) => [key, n]), sentences: sentences.results.map(({ chinese, english, n }) => ({ chinese, english, count: n })) };
}

/** The lists are the same for everyone, so they are worked out at most once every few minutes. */
const FRESH = 5 * 60_000;
const lists = new WeakMap<Database, { until: number; body: { week: Ranked; ever: Ranked } }>();

/** GET: the lists. POST {word} or {sentence: fingerprint}: counts it. When it answers {text: true}, POST again with chinese and english. */
export async function popular(request: Request, env: Env): Promise<Response> {
  const db = env.DB;
  if (!db) return answer(503, { problem: "setup" });
  const now = Date.now();
  try {
    if (request.method === "GET") {
      let made = lists.get(db);
      if (!made || made.until < now) {
        await prepare(db);
        const [week, ever] = await Promise.all([ranking(db, dayOf(now - (DAYS - 1) * DAY)), ranking(db, null)]);
        made = { until: now + FRESH, body: { week, ever } };
        lists.set(db, made);
      }
      return answer(200, made.body);
    }
    if (request.method !== "POST") return answer(405, { problem: "input" });
    if (request.headers.get("origin") !== new URL(request.url).origin) return answer(403, { problem: "input" });
    const visitor = visitorOf(request);
    if (tooMany(visitor)) return answer(429, { problem: "limit" });
    const { word, sentence, chinese, english } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    await prepare(db);

    if (isWord(word)) {
      if (await isFirstToday(db, visitor, word, now)) await count(db, "word", word, now);
      return answer(200, {});
    }
    if (!isFingerprint(sentence)) return answer(400, { problem: "input" });
    if (chinese !== undefined) {
      if (!isSentence(chinese) || !isMeaning(english) || (await hash(chinese)) !== sentence) return answer(400, { problem: "input" });
      // Taken only when it was asked for, so nobody can put words on the page alone.
      await db.prepare("INSERT OR IGNORE INTO popular_text (key, chinese, english) SELECT ?1, ?2, ?3 WHERE (SELECT count FROM popular WHERE kind = 'sentence' AND key = ?1 AND day = '') >= ?4").bind(sentence, chinese, english.trim(), SENTENCE_FROM).run();
      return answer(200, {});
    }
    if (!(await isFirstToday(db, visitor, sentence, now))) return answer(200, {});
    const times = await count(db, "sentence", sentence, now);
    const known = times >= SENTENCE_FROM && (await db.prepare("SELECT 1 AS found FROM popular_text WHERE key = ?1").bind(sentence).first());
    return answer(200, times >= SENTENCE_FROM && !known ? { text: true } : {});
  } catch {
    return answer(500, { problem: "server" });
  }
}

/** Throws away what is no longer needed, above all anything that could tell one visitor from another. */
export async function tidyPopular(env: Env, now = Date.now()): Promise<void> {
  if (!env.DB) return;
  await prepare(env.DB);
  const today = dayOf(now);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM popular_salt WHERE day < ?1").bind(today),
    env.DB.prepare("DELETE FROM popular_seen WHERE day < ?1").bind(today),
    env.DB.prepare("DELETE FROM popular WHERE day != '' AND day < ?1").bind(dayOf(now - 14 * DAY)),
  ]);
}
