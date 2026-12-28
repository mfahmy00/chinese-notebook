// Signing in, and keeping this device and the account the same. Everything is locked before it leaves and unlocked after it arrives.
import { Notebook } from "../src/notebook.ts";
import { cleanName, hiddenName, newRecoveryCode, newSecret, type Opener, openerFromPassword, openerFromRecovery, seal, unseal, unwrapSecret, vaultFrom, wrapSecret } from "../src/vault.ts";
import { aiRecord, type AiRecord, takeAiRecord } from "./ai.ts";
import { type Picture, pictureOf, setPicture } from "./pictures.ts";
import { type Prefs, prefs, takePrefs } from "./prefs.ts";

export type Status = "saved" | "saving" | "offline" | "expired" | "full";
type Account = { name: string; version: number; dirty: boolean };
type Content = { notebook: unknown; ai: AiRecord | null; prefs?: Prefs };
type PictureContent = { id: string; at: string; picture: Picture | null };
/** What is known about each photo in the account, by its hidden name. */
type Seen = Record<string, { version: number; id: string; at: string }>;
type Host = { notebook: () => Notebook; received: () => void };

const ACCOUNT = "chinese-notebook-account";
const PICTURES_SEEN = "chinese-notebook-photos-seen";

/** A problem named by the server, turned into words by the page. */
export class AccountProblem extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`api/account${path}`, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  } catch {
    throw new AccountProblem("offline");
  }
  const result = await response.json().catch(() => ({ problem: "server" }));
  if (!response.ok) throw new AccountProblem(result.problem ?? "server");
  return result;
}

// ------------------------------------------------------------------ What this device remembers

const read = <T>(key: string, otherwise: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? otherwise;
  } catch {
    return otherwise;
  }
};
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
export const account = () => read<Account | null>(ACCOUNT, null);

/** The key to the data. The browser keeps it in a form that can be used but not read out or copied. */
async function keyStore<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chinese-notebook-keys", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction("keys", "readwrite").objectStore("keys"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

let vault: CryptoKey | null = null;
async function openVault(): Promise<CryptoKey | null> {
  vault ??= (await keyStore<CryptoKey | undefined>((s) => s.get("vault")).catch(() => undefined)) ?? null;
  return vault;
}

let host: Host;
let offered = { accounts: false, invite: false };
export const accountsOffered = () => offered;
let status: Status = "saved";
export const accountStatus = () => status;
function setStatus(next: Status): void {
  if (status === next) return;
  status = next;
  document.dispatchEvent(new Event("account"));
}

// ------------------------------------------------------------------ Syncing

let changes = 0;
let timer = 0;
let running: Promise<void> | null = null;
let askedAgain = false;
let retry = 0;
const RETRY = 30_000;

/** Call after anything worth keeping changes. Quick changes in a row are sent together. */
export function changed(): void {
  const mine = account();
  if (!mine) return;
  changes++;
  write(ACCOUNT, { ...mine, dirty: true });
  clearTimeout(timer);
  timer = window.setTimeout(() => void sync(), 2000);
}

export function sync(): Promise<void> {
  // A request made while one is under way isn't dropped: that one may be about to fail, or already past the part that matters.
  if (running) {
    askedAgain = true;
    return running;
  }
  running = (async () => {
    do {
      askedAgain = false;
      await pass();
    } while (askedAgain);
  })().finally(() => { running = null; });
  return running;
}

const contentNow = (): Content => ({ notebook: JSON.parse(host.notebook().save()), ai: aiRecord(), prefs: prefs() });

async function pass(): Promise<void> {
  const key = await openVault();
  if (!account() || !key || status === "expired") return;
  setStatus("saving");
  try {
    await syncNotebook(key);
    await syncPictures(key);
    setStatus("saved");
  } catch (error) {
    const problem = error instanceof AccountProblem ? error.message : "";
    // Whatever wasn't sent stays marked, and goes with the next try.
    const next = problem === "session" ? "expired" : problem === "size" ? "full" : "offline";
    setStatus(next);
    clearTimeout(retry);
    if (next === "offline") retry = window.setTimeout(() => void sync(), RETRY);
  }
}

async function syncNotebook(key: CryptoKey): Promise<void> {
  for (let tries = 0; tries < 5; tries++) {
    const mine = account();
    if (!mine) return;
    const remote = await call<{ version: number; data: string | null }>("GET", `/data?have=${mine.version}`);
    let send = mine.dirty;
    if (remote.data) {
      const theirs = await unseal<Content>(key, remote.data, "notebook");
      const copy = Notebook.load(JSON.stringify(theirs.notebook));
      host.notebook().merge(copy);
      takeAiRecord(theirs.ai);
      takePrefs(theirs.prefs);
      host.received();
      send = host.notebook().fingerprint() !== copy.fingerprint() || JSON.stringify([aiRecord(), prefs()]) !== JSON.stringify([theirs.ai, theirs.prefs]);
    }
    const before = changes;
    if (!send) {
      write(ACCOUNT, { ...mine, version: remote.version, dirty: changes !== before });
      return;
    }
    try {
      const { version } = await call<{ version: number }>("PUT", `/data?version=${remote.version}`, await seal(key, contentNow(), "notebook"));
      write(ACCOUNT, { ...mine, version, dirty: changes !== before });
      if (changes === before) return;
    } catch (error) {
      // Another device saved in between. Bring its changes in and try again.
      if (!(error instanceof AccountProblem && error.message === "newer")) throw error;
    }
  }
}

/** Only the person's own photos are kept in the account, and only if they want that. The notebook already says which library photos to fetch. */
async function syncPictures(key: CryptoKey): Promise<void> {
  const notebook = host.notebook();
  const wanted = prefs().ownPhotos;
  const seen = read<Seen>(PICTURES_SEEN, {});
  const note = (name: string, entry?: Seen[string]) => {
    if (entry) seen[name] = entry;
    else delete seen[name];
    write(PICTURES_SEEN, seen);
  };
  const { pictures } = await call<{ pictures: { name: string; version: number }[] }>("GET", "/pictures");
  const there = new Set<string>();
  for (const { name, version } of pictures) {
    let known = seen[name];
    let content: PictureContent | null = null;
    if (known?.version !== version) {
      content = await unseal<PictureContent>(key, (await call<{ data: string }>("GET", `/pictures/${name}`)).data, `picture/${name}`);
      known = { version, id: content.id, at: content.at };
      note(name, known);
    }
    const word = notebook.get(known.id);
    const current = word?.photo?.own && word.photo.at === known.at;
    // Deleted only on certain knowledge that nothing uses it. A photo this device hasn't heard about yet is left alone.
    const useless = notebook.wasRemoved(known.id) || Boolean(word && (word.noPicture || (word.photo && !current && word.photo.at >= known.at))) || (!wanted && Boolean(current));
    if (useless) {
      await call("DELETE", `/pictures/${name}?version=${version}`);
      note(name);
      continue;
    }
    there.add(name);
    if (current && !pictureOf(word!)) {
      content ??= await unseal<PictureContent>(key, (await call<{ data: string }>("GET", `/pictures/${name}`)).data, `picture/${name}`);
      if (content.picture) await setPicture(known.id, { data: content.picture.data, at: known.at });
      host.received();
    }
  }
  if (!wanted) return;
  for (const word of notebook.words()) {
    const picture = word.photo?.own && pictureOf(word);
    if (!picture) continue;
    const { id } = word.card;
    const { at } = word.photo!;
    const name = await hiddenName(key, id);
    if (there.has(name) && seen[name]?.at === at) continue;
    try {
      const { version } = await call<{ version: number }>("PUT", `/pictures/${name}`, await seal(key, { id, at, picture } satisfies PictureContent, `picture/${name}`));
      note(name, { version, id, at });
    } catch (error) {
      if (!(error instanceof AccountProblem && error.message === "size")) throw error;
      // The words are safe either way. The photo simply stays on this device.
      if (!toldFull) document.dispatchEvent(new Event("photos-full"));
      toldFull = true;
      return;
    }
  }
}
let toldFull = false;

// ------------------------------------------------------------------ Signing in and out

/** Decides what happens to what is on this device. Called only once the server has said yes. */
export type Settle = () => Promise<void>;

async function begin(name: string, secret: Uint8Array<ArrayBuffer>, settle: Settle): Promise<void> {
  await settle();
  vault = await vaultFrom(secret);
  await keyStore((s) => s.put(vault, "vault"));
  write(ACCOUNT, { name, version: 0, dirty: true } satisfies Account);
  write(PICTURES_SEEN, {});
  status = "saved";
  document.dispatchEvent(new Event("account"));
  await sync();
}

type Locks = { proof: string; wrapped: string; recoveryProof: string; recoveryWrapped: string };
/** Wraps the secret for a password and a fresh recovery code. */
async function makeLocks(name: string, password: string, secret: Uint8Array<ArrayBuffer>): Promise<{ locks: Locks; code: string }> {
  const code = newRecoveryCode();
  const [byPassword, byCode] = await Promise.all([openerFromPassword(name, password), openerFromRecovery(name, code)]);
  return { code, locks: { proof: byPassword.proof, wrapped: await wrapSecret(secret, byPassword), recoveryProof: byCode.proof, recoveryWrapped: await wrapSecret(secret, byCode) } };
}

/** Returns the recovery code, which is shown once and kept nowhere. */
export async function create(typedName: string, password: string, invite: string, settle: Settle): Promise<string> {
  const name = cleanName(typedName);
  const secret = newSecret();
  const { locks, code } = await makeLocks(name, password, secret);
  await call("POST", "/create", { name, ...locks, invite });
  await begin(name, secret, settle);
  return code;
}

export async function signIn(typedName: string, password: string, settle: Settle): Promise<void> {
  const name = cleanName(typedName);
  const opener = await openerFromPassword(name, password);
  const { wrapped } = await call<{ wrapped: string }>("POST", "/sign-in", { name, proof: opener.proof });
  await begin(name, await unwrapSecret(wrapped, opener), settle);
}

async function renew(name: string, password: string, current: Opener, wrapped: string): Promise<{ secret: Uint8Array<ArrayBuffer>; code: string }> {
  const secret = await unwrapSecret(wrapped, current);
  const { locks, code } = await makeLocks(name, password, secret);
  await call("POST", "/password", { ...locks, current: current.proof });
  return { secret, code };
}

export async function recover(typedName: string, typedCode: string, password: string, settle: Settle): Promise<string> {
  const name = cleanName(typedName);
  const opener = await openerFromRecovery(name, typedCode);
  const { wrapped } = await call<{ wrapped: string }>("POST", "/recover", { name, proof: opener.proof });
  const { secret, code } = await renew(name, password, opener, wrapped);
  await begin(name, secret, settle);
  return code;
}

/** Changes the password, or with the same one only the recovery code. Other devices have to sign in again. */
export async function changePassword(current: string, next: string): Promise<string> {
  const { name } = account()!;
  const opener = await openerFromPassword(name, current);
  const { wrapped } = await call<{ wrapped: string }>("POST", "/sign-in", { name, proof: opener.proof });
  return (await renew(name, next, opener, wrapped)).code;
}

async function forget(): Promise<void> {
  clearTimeout(timer);
  clearTimeout(retry);
  for (const key of [ACCOUNT, PICTURES_SEEN]) localStorage.removeItem(key);
  vault = null;
  await keyStore((s) => s.delete("vault")).catch(() => {});
  status = "saved";
  document.dispatchEvent(new Event("account"));
}

/** True when everything on this device has reached the account. */
export async function allSaved(): Promise<boolean> {
  await sync();
  return status === "saved" && !account()?.dirty;
}
export async function signOut(): Promise<void> {
  await call("POST", "/sign-out").catch(() => {});
  await forget();
}
export async function deleteAccount(password: string): Promise<void> {
  const opener = await openerFromPassword(account()!.name, password);
  await call("POST", "/delete", { current: opener.proof });
  await forget();
}

/** Asks whether this site has accounts, then keeps this device up to date from here on. */
export async function startAccounts(given: Host): Promise<void> {
  host = given;
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void sync(); });
  addEventListener("online", () => void sync());
  try {
    const found = await call<{ accounts?: boolean; invite?: boolean }>("GET", "");
    offered = { accounts: found.accounts === true, invite: found.invite === true };
  } catch {
    // Offline, or a copy of the app hosted without accounts. Someone already signed in still sees their account.
    offered = { accounts: account() !== null, invite: false };
  }
  document.dispatchEvent(new Event("account"));
  await sync();
}
