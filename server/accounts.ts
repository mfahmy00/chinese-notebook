// Accounts. The server knows a name, when it was used, and scrambled data it can't read. It never receives a password.

export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<unknown>;
}
export type AccountsEnv = { DB?: Database; INVITE_CODE?: string };

const DAY = 86_400_000;
const SESSION_DAYS = 90;
const COOKIE = "__Host-session";
const LARGEST_NOTEBOOK = 1_900_000;

const TABLES = [
  "CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, proof TEXT NOT NULL, wrapped TEXT NOT NULL, recovery_proof TEXT NOT NULL, recovery_wrapped TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, data TEXT, created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, person INTEGER NOT NULL, until INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS sessions_person ON sessions (person)",
  // No longer added to. It stays so that photos stored before are removed along with their account.
  "CREATE TABLE IF NOT EXISTS pictures (person INTEGER NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (person, name))",
  // Removing a person takes everything of theirs along, including when the site's owner does it by hand in the database.
  "CREATE TRIGGER IF NOT EXISTS people_gone AFTER DELETE ON people BEGIN DELETE FROM pictures WHERE person = OLD.id; DELETE FROM sessions WHERE person = OLD.id; END",
  // How many characters were sent to Google each day, to translate and to speak ("voice" and the day), so the free amount is never passed.
  "CREATE TABLE IF NOT EXISTS translated (day TEXT PRIMARY KEY, characters INTEGER NOT NULL)",
  // Devices to remind, by the address their browser gave them. Nothing ties them to an account. "time" holds one or more clock times,
  // such as "08:00,19:00", and "next" and "studied" are in milliseconds.
  "CREATE TABLE IF NOT EXISTS reminders (endpoint TEXT PRIMARY KEY, time TEXT NOT NULL, zone TEXT NOT NULL, next INTEGER NOT NULL, studied INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS reminders_next ON reminders (next)",
  "CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public TEXT NOT NULL, private TEXT NOT NULL, site TEXT NOT NULL)",
  // What is looked up most. No line says by whom. "seen" can't be traced once the day's salt is gone.
  "CREATE TABLE IF NOT EXISTS popular (kind TEXT NOT NULL, key TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (kind, key, day))",
  "CREATE INDEX IF NOT EXISTS popular_day ON popular (kind, day)",
  "CREATE TABLE IF NOT EXISTS popular_text (key TEXT PRIMARY KEY, chinese TEXT NOT NULL, english TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS popular_seen (seen TEXT PRIMARY KEY, day TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS popular_seen_day ON popular_seen (day)",
  "CREATE TABLE IF NOT EXISTS popular_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS tries (who TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL)",
];
async function makeTables(db: Database): Promise<void> {
  await db.batch(TABLES.map((sql) => db.prepare(sql)));
  // Lets the site's owner see which accounts are still in use. The first version didn't note it, so older accounts start from now.
  await db.prepare("ALTER TABLE people ADD COLUMN seen INTEGER NOT NULL DEFAULT 0").run().catch(() => { /* It is already there. */ });
  // Devices that signed up when there was only one reminder a day stay quiet once something was studied, as they did then.
  await db.prepare("ALTER TABLE reminders ADD COLUMN always INTEGER NOT NULL DEFAULT 0").run().catch(() => { /* It is already there. */ });
  await db.prepare("UPDATE people SET seen = ?1 WHERE seen = 0").bind(Date.now()).run();
}
const prepared = new WeakMap<Database, Promise<unknown>>();
/** Creates the tables the first time, so setting up means only connecting an empty database. */
export function prepare(db: Database): Promise<unknown> {
  let ready = prepared.get(db);
  if (!ready) {
    ready = makeTables(db);
    prepared.set(db, ready);
    ready.catch(() => prepared.delete(db));
  }
  return ready;
}

/** Problems are named, not described. The app turns them into words. */
class Refusal extends Error {
  status: number;
  problem: string;
  constructor(status: number, problem: string) {
    super(problem);
    this.status = status;
    this.problem = problem;
  }
}
const reply = (status: number, body: unknown, cookie?: string) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...(cookie ? { "set-cookie": cookie } : {}) } });

const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes as ArrayBuffer), (b) => b.toString(16).padStart(2, "0")).join("");
/** Proofs and tokens are long and random already, so one quick hash is enough to make a stolen database useless for signing in. */
const hash = async (text: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

const isProof = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9+/]{43}=$/.test(value);
const isWrapped = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9+/]{80}$/.test(value);
const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{2,29}$/.test(value);
const need = (ok: boolean) => { if (!ok) throw new Refusal(400, "input"); };

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  need(text.length < 5000);
  try {
    const body = JSON.parse(text);
    need(body && typeof body === "object");
    return body;
  } catch {
    throw new Refusal(400, "input");
  }
}
async function readLocked(request: Request, largest: number): Promise<string> {
  if (Number(request.headers.get("content-length")) > largest) throw new Refusal(413, "size");
  const text = await request.text();
  if (text.length > largest) throw new Refusal(413, "size");
  need(/^[A-Za-z0-9+/]+={0,2}$/.test(text));
  return text;
}

/** Counts tries in the database, since each server copy has its own memory. */
async function tries(db: Database, who: string, most: number, minutes: number): Promise<void> {
  const now = Date.now();
  const row = await db.prepare("INSERT INTO tries (who, count, until) VALUES (?1, 1, ?2) ON CONFLICT (who) DO UPDATE SET count = CASE WHEN until < ?3 THEN 1 ELSE count + 1 END, until = CASE WHEN until < ?3 THEN ?2 ELSE until END RETURNING count")
    .bind(who, now + minutes * 60_000, now).first<{ count: number }>();
  if (row!.count > most) throw new Refusal(429, "tries");
}
/** Guessing is slowed for each address, and more loosely for each name, so a stranger can't easily lock someone out. */
async function slowGuessing(db: Database, request: Request, name: string): Promise<string> {
  const mine = `in|${name}|${await hash(request.headers.get("cf-connecting-ip") ?? "")}`;
  await tries(db, mine, 10, 15);
  await tries(db, `in|${name}`, 100, 15);
  return mine;
}

async function startSession(db: Database, person: number): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await db.batch([
    db.prepare("UPDATE people SET seen = ?1 WHERE id = ?2").bind(now, person),
    db.prepare("INSERT INTO sessions (token, person, until) VALUES (?1, ?2, ?3)").bind(await hash(token), person, now + SESSION_DAYS * DAY),
    db.prepare("DELETE FROM sessions WHERE until < ?1").bind(now),
    db.prepare("DELETE FROM tries WHERE until < ?1").bind(now),
  ]);
  return `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86_400}; HttpOnly; Secure; SameSite=Strict`;
}
const endSession = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
const tokenOf = (request: Request) => request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-session=([0-9a-f]{64})(?:;|$)/)?.[1];

type Person = { id: number; name: string; proof: string; wrapped: string; recovery_proof: string; recovery_wrapped: string; seen?: number };
async function whoIs(db: Database, request: Request): Promise<Person | null> {
  const token = tokenOf(request);
  if (!token) return null;
  const now = Date.now();
  const person = await db.prepare("SELECT p.id, p.name, p.proof, p.wrapped, p.recovery_proof, p.recovery_wrapped, p.seen FROM sessions s JOIN people p ON p.id = s.person WHERE s.token = ?1 AND s.until > ?2").bind(await hash(token), now).first<Person>();
  // Once a day is enough to know an account is in use.
  if (person && now - person.seen! > DAY) await db.prepare("UPDATE people SET seen = ?1 WHERE id = ?2").bind(now, person.id).run();
  return person;
}
const byName = (db: Database, name: string) => db.prepare("SELECT id, name, proof, wrapped, recovery_proof, recovery_wrapped FROM people WHERE name = ?1").bind(name).first<Person>();

async function handle(request: Request, env: AccountsEnv, path: string): Promise<Response> {
  const db = env.DB;
  if (!db) return path === "" && request.method === "GET" ? reply(200, { accounts: false }) : reply(503, { problem: "setup" });
  await prepare(db);
  const url = new URL(request.url);
  const action = `${request.method} ${path}`;
  // Browsers add this to every request that changes something. Another website can't fake it.
  if (request.method !== "GET" && request.headers.get("origin") !== url.origin) throw new Refusal(403, "input");

  if (action === "GET ") {
    const person = await whoIs(db, request);
    return reply(200, { accounts: true, invite: Boolean(env.INVITE_CODE), name: person?.name ?? null });
  }

  if (action === "POST /create") {
    const { name, proof, wrapped, recoveryProof, recoveryWrapped, invite } = await readJson(request);
    need(isName(name) && isProof(proof) && isWrapped(wrapped) && isProof(recoveryProof) && isWrapped(recoveryWrapped));
    await tries(db, `new|${await hash(request.headers.get("cf-connecting-ip") ?? "")}`, 10, 60);
    if (env.INVITE_CODE && (await hash(String(invite ?? "").trim())) !== (await hash(env.INVITE_CODE.trim()))) throw new Refusal(403, "invite");
    const made = await db.prepare("INSERT INTO people (name, proof, wrapped, recovery_proof, recovery_wrapped, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (name) DO NOTHING RETURNING id")
      .bind(name, await hash(proof as string), wrapped, await hash(recoveryProof as string), recoveryWrapped, Date.now()).first<{ id: number }>();
    if (!made) throw new Refusal(409, "taken");
    return reply(200, {}, await startSession(db, made.id));
  }

  if (action === "POST /sign-in" || action === "POST /recover") {
    const recovering = path === "/recover";
    const { name, proof } = await readJson(request);
    need(isName(name) && isProof(proof));
    const counter = await slowGuessing(db, request, name as string);
    const person = await byName(db, name as string);
    const given = await hash(proof as string);
    // The same answer whether the name or the password is wrong, so nobody can find out who has an account here.
    if (!person || given !== (recovering ? person.recovery_proof : person.proof)) throw new Refusal(401, "wrong");
    await db.prepare("DELETE FROM tries WHERE who = ?1").bind(counter).run();
    return reply(200, { wrapped: recovering ? person.recovery_wrapped : person.wrapped }, await startSession(db, person.id));
  }

  if (action === "POST /sign-out") {
    const token = tokenOf(request);
    if (token) await db.prepare("DELETE FROM sessions WHERE token = ?1").bind(await hash(token)).run();
    return reply(200, {}, endSession);
  }

  const person = await whoIs(db, request);
  if (!person) throw new Refusal(401, "session");

  // Being signed in isn't enough for these: a borrowed phone shouldn't be able to take over or erase an account.
  if (action === "POST /password" || action === "POST /delete") {
    const body = await readJson(request);
    need(isProof(body.current));
    const counter = await slowGuessing(db, request, person.name);
    const current = await hash(body.current as string);
    if (current !== person.proof && current !== person.recovery_proof) throw new Refusal(401, "wrong");
    await db.prepare("DELETE FROM tries WHERE who = ?1").bind(counter).run();
    if (path === "/delete") {
      await db.prepare("DELETE FROM people WHERE id = ?1").bind(person.id).run();
      return reply(200, {}, endSession);
    }
    const { proof, wrapped, recoveryProof, recoveryWrapped } = body;
    need(isProof(proof) && isWrapped(wrapped) && isProof(recoveryProof) && isWrapped(recoveryWrapped));
    await db.batch([
      db.prepare("UPDATE people SET proof = ?1, wrapped = ?2, recovery_proof = ?3, recovery_wrapped = ?4 WHERE id = ?5").bind(await hash(proof as string), wrapped, await hash(recoveryProof as string), recoveryWrapped, person.id),
      // Every other device has to sign in again.
      db.prepare("DELETE FROM sessions WHERE person = ?1").bind(person.id),
    ]);
    return reply(200, {}, await startSession(db, person.id));
  }

  if (action === "GET /data") {
    const row = await db.prepare("SELECT version, CASE WHEN version > ?2 THEN data END AS data FROM people WHERE id = ?1").bind(person.id, Number(url.searchParams.get("have")) || 0).first<{ version: number; data: string | null }>();
    return reply(200, row);
  }
  if (action === "PUT /data") {
    const base = Number(url.searchParams.get("version"));
    need(Number.isInteger(base) && base >= 0);
    const data = await readLocked(request, LARGEST_NOTEBOOK);
    // Saved only on top of the version it was made from. Otherwise another device got there first, and the app merges and tries again.
    const { meta } = await db.prepare("UPDATE people SET data = ?1, version = version + 1 WHERE id = ?2 AND version = ?3").bind(data, person.id, base).run();
    if (!meta.changes) throw new Refusal(409, "newer");
    return reply(200, { version: base + 1 });
  }

  throw new Refusal(404, "input");
}

export async function accounts(request: Request, env: AccountsEnv, path: string): Promise<Response> {
  try {
    return await handle(request, env, path);
  } catch (error) {
    if (error instanceof Refusal) return reply(error.status, { problem: error.problem }, error.problem === "session" ? endSession : undefined);
    console.error(error);
    return reply(500, { problem: "server" });
  }
}
