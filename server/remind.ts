// Study reminders. Every five minutes this looks for devices whose time has come, and asks Apple, Google, Mozilla or Microsoft to
// wake them. The message is empty: what it says is worked out on the device, so no one here or there learns what anyone studies.
import { type Database, prepare } from "./accounts.ts";
import { answer, hourly, visitorOf } from "./limits.ts";

/** Browsers hand out addresses at these places only. Anything else could be used to make this site contact strangers. */
const PLACES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
/** Cloudflare's free plan lets one run contact 50 addresses. Whoever is left waits for the next run. */
const PER_RUN = 40;
const MOST_DEVICES = 5000;
const MOST_TIMES = 6;
/** A reminder held up for longer than this, by a fault somewhere, is dropped instead of arriving at an odd hour. */
const TOO_LATE = 2 * 3_600_000;
const tooMany = hourly(60);
const tooManyTests = hourly(10);

type Env = { DB?: Database };
type Keys = { public: string; private: string; site: string };
type Device = { endpoint: string; time: string; zone: string; next: number; studied: number; always: number };

const base64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const text = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** The site's own key pair, made the first time it is needed. It proves to the push services that a reminder comes from here. */
async function keysFor(db: Database, site: string): Promise<Keys> {
  await prepare(db);
  const read = () => db.prepare("SELECT public, private, site FROM push_keys WHERE id = 1").first<Keys>();
  const found = await read();
  if (found) return found;
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const open = base64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const secret = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  // Two visitors may get here at once. The first pair stays, since devices are tied to it.
  await db.prepare("INSERT OR IGNORE INTO push_keys (id, public, private, site) VALUES (1, ?1, ?2, ?3)").bind(open, secret, site).run();
  return (await read())!;
}

/** Signs one pass for each push service, good for an hour. */
function passes(keys: Keys): (origin: string) => Promise<string> {
  const made = new Map<string, Promise<string>>();
  const make = async (origin: string) => {
    const key = await crypto.subtle.importKey("jwk", JSON.parse(keys.private), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const claim = `${text({ typ: "JWT", alg: "ES256" })}.${text({ aud: origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: keys.site })}`;
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(claim));
    return `vapid t=${claim}.${base64url(signature)}, k=${keys.public}`;
  };
  return (origin) => {
    if (!made.has(origin)) made.set(origin, make(origin));
    return made.get(origin)!;
  };
}

/** Wakes one device. "gone" means that it no longer takes reminders, for example because the app was removed. */
async function wake(endpoint: string, pass: (origin: string) => Promise<string>): Promise<{ result: "sent" | "gone" | "failed"; code: number; reason?: string }> {
  try {
    const response = await fetch(endpoint, { method: "POST", headers: { authorization: await pass(new URL(endpoint).origin), ttl: "7200", urgency: "high" }, signal: AbortSignal.timeout(8000) });
    // Apple says why in one word, such as BadJwtToken. Others send longer texts, which aren't passed on.
    const reason = response.ok ? undefined : (await response.text().catch(() => "")).match(/"reason"\s*:\s*"(\w{1,40})"/)?.[1];
    if (!response.ok) console.log(`Reminder refused by ${new URL(endpoint).hostname}: ${response.status} ${reason ?? ""}`);
    return { result: response.ok ? "sent" : response.status === 404 || response.status === 410 ? "gone" : "failed", code: response.status, ...(reason ? { reason } : {}) };
  } catch {
    return { result: "failed", code: 0 };
  }
}

const parts = (zone: string, at: number) => {
  const found = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at);
  const of = (type: string) => Number(found.find((p) => p.type === type)!.value);
  return { year: of("year"), month: of("month"), day: of("day"), hour: of("hour"), minute: of("minute"), second: of("second") };
};
const dateIn = (zone: string, at: number) => { const p = parts(zone, at); return `${p.year}-${p.month}-${p.day}`; };

/** The next moment a clock in that place shows this time, also across a change to or from summer time. */
export function nextAt(time: string, zone: string, after: number): number {
  const [hour, minute] = time.split(":").map(Number);
  const today = parts(zone, after);
  for (let days = 0; ; days++) {
    const wanted = Date.UTC(today.year, today.month - 1, today.day + days, hour, minute);
    let at = wanted;
    for (let i = 0; i < 2; i++) {
      const shown = parts(zone, at);
      at += wanted - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
    }
    if (at > after) return at;
  }
}

/** The first of several clock times to come. Ones that pass together, between two runs, make one reminder. */
export const nextOf = (times: string, zone: string, after: number) => Math.min(...times.split(",").map((time) => nextAt(time, zone, after)));

/** Sends what is due. A device that was studied on today is left in peace, unless it asked to be reminded anyway. */
export async function sendReminders(env: Env, now = Date.now()): Promise<void> {
  const db = env.DB;
  if (!db) return;
  await prepare(db);
  const { results } = await db.prepare("SELECT endpoint, time, zone, next, studied, always FROM reminders WHERE next <= ?1 ORDER BY next LIMIT ?2").bind(now, PER_RUN).all<Device>();
  if (!results.length) return;
  const keys = await db.prepare("SELECT public, private, site FROM push_keys WHERE id = 1").first<Keys>();
  if (!keys) return;
  // Moved on to tomorrow before anything is sent, so a fault halfway can't send the same reminder over and over.
  await db.batch(results.map((d) => db.prepare("UPDATE reminders SET next = ?1 WHERE endpoint = ?2").bind(nextOf(d.time, d.zone, now), d.endpoint)));
  const pass = passes(keys);
  await Promise.all(results.map(async ({ endpoint, zone, next, studied, always }) => {
    if (now - next > TOO_LATE || (!always && dateIn(zone, studied) === dateIn(zone, now))) return;
    if ((await wake(endpoint, pass)).result === "gone") await forget(db, endpoint);
  }));
}
const forget = (db: Database, endpoint: string) => db.prepare("DELETE FROM reminders WHERE endpoint = ?1").bind(endpoint).run();

const isEndpoint = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const { protocol, hostname, port, username } = new URL(value);
    return protocol === "https:" && !port && !username && PLACES.some((place) => place.test(hostname));
  } catch {
    return false;
  }
};
/** Puts the times in order and drops repeats. Null when any of them isn't a time. */
function tidyTimes(value: unknown): string | null {
  if (!Array.isArray(value) || !value.length || value.length > MOST_TIMES) return null;
  return value.every((t) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ? [...new Set(value as string[])].sort().join(",") : null;
}
const isZone = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 60) return false;
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: value }));
  } catch {
    return false;
  }
};

/** GET: the key devices sign up with. PUT: turn on or change. DELETE: turn off. POST "/studied" and "/test". Problems are named, as elsewhere. */
export async function reminders(request: Request, env: Env, path: string): Promise<Response> {
  const db = env.DB;
  if (!db) return answer(503, { problem: "setup" });
  const site = new URL(request.url).origin;
  try {
    if (request.method === "GET" && !path) return answer(200, { key: (await keysFor(db, site)).public });
    if (request.headers.get("origin") !== site) return answer(403, { problem: "input" });
    if (tooMany(visitorOf(request))) return answer(429, { problem: "limit" });
    const { endpoint, time, times = [time], zone, always } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (!isEndpoint(endpoint)) return answer(400, { problem: "input" });
    await prepare(db);
    const now = Date.now();

    if (request.method === "PUT" && !path) {
      const all = tidyTimes(times);
      if (!all || !isZone(zone)) return answer(400, { problem: "input" });
      const { changes } = (await db.prepare("INSERT INTO reminders (endpoint, time, zone, next, studied, always) SELECT ?1, ?2, ?3, ?4, 0, ?6 WHERE (SELECT COUNT(*) FROM reminders) < ?5 OR EXISTS (SELECT 1 FROM reminders WHERE endpoint = ?1) ON CONFLICT (endpoint) DO UPDATE SET time = ?2, zone = ?3, next = ?4, always = ?6")
        .bind(endpoint, all, zone, nextOf(all, zone, now), MOST_DEVICES, always === true ? 1 : 0).run()).meta;
      return changes ? answer(200, {}) : answer(429, { problem: "limit" });
    }
    if (request.method === "DELETE" && !path) {
      await forget(db, endpoint);
      return answer(200, {});
    }
    if (request.method === "POST" && path === "/studied") {
      const { changes } = (await db.prepare("UPDATE reminders SET studied = ?1 WHERE endpoint = ?2").bind(now, endpoint).run()).meta;
      // The app then signs the device up again.
      return changes ? answer(200, {}) : answer(410, { problem: "gone" });
    }
    if (request.method === "POST" && path === "/test") {
      // Only devices that signed up, so this can't be used to pester anyone else.
      if (!(await db.prepare("SELECT 1 AS found FROM reminders WHERE endpoint = ?1").bind(endpoint).first())) return answer(410, { problem: "gone" });
      if (tooManyTests(visitorOf(request))) return answer(429, { problem: "limit" });
      const { result, code, reason } = await wake(endpoint, passes(await keysFor(db, site)));
      if (result === "gone") await forget(db, endpoint);
      return result === "sent" ? answer(200, {}) : result === "gone" ? answer(410, { problem: "gone" }) : answer(502, { problem: "push", code, reason });
    }
    return answer(405, { problem: "input" });
  } catch {
    return answer(500, { problem: "server" });
  }
}
