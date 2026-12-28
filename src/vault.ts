// Locks everything on the person's own device. The server keeps only what comes out of here, and can read none of it.
//
// A random secret encrypts the data. The secret itself is stored twice, wrapped: once with a key made from the password, once with a
// key made from the recovery code. The password never leaves the device. A separate value made from it proves who is signing in.

const ROUNDS = 600_000;
const encode = (text: string) => new TextEncoder().encode(text);

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const cleanName = (name: string) => name.normalize("NFKC").trim().toLowerCase();
export const isName = (name: string) => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(name);

/** Explains what is wrong with a new password, or returns null. Length matters far more than odd symbols. */
export function passwordProblem(password: string, name: string): string | null {
  if (password.length < 10) return "Use at least 10 characters. A few unrelated words work well.";
  if (cleanName(password).includes(cleanName(name))) return "Don't use your name in your password.";
  if (new Set(password).size < 5) return "That's too easy to guess. Try a few unrelated words.";
  return null;
}

const fromBytes = (bytes: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey", "deriveBits"]);
const hkdf = (purpose: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encode(`chinese-notebook/${purpose}`) });
const cipherKey = (base: CryptoKey, purpose: string) => crypto.subtle.deriveKey(hkdf(purpose), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const proofOf = async (base: CryptoKey, purpose: string) => toBase64(new Uint8Array(await crypto.subtle.deriveBits(hkdf(purpose), base, 256)));

async function lock(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>, purpose: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode(purpose) }, key, bytes));
  const all = new Uint8Array(12 + locked.length);
  all.set(iv);
  all.set(locked, 12);
  return toBase64(all);
}
async function unlock(key: CryptoKey, text: string, purpose: string): Promise<Uint8Array<ArrayBuffer>> {
  const all = fromBase64(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(0, 12), additionalData: encode(purpose) }, key, all.subarray(12)));
}

/** What a password or recovery code gives: a proof to show the server, and a key that stays here. */
export type Opener = { proof: string; key: CryptoKey };

export async function openerFromPassword(name: string, password: string): Promise<Opener> {
  const typed = await crypto.subtle.importKey("raw", encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", iterations: ROUNDS, salt: encode(`chinese-notebook/${cleanName(name)}`) }, typed, 256);
  const base = await fromBytes(new Uint8Array(bits));
  return { proof: await proofOf(base, "password-proof"), key: await cipherKey(base, "password-wrap") };
}

// No 0, 1, I or O, which are easily confused on paper.
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** 24 letters, 120 random bits: far too many to guess, so it needs no slow hashing. */
export const newRecoveryCode = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => LETTERS[b % 32]).join("").match(/.{4}/g)!.join("-");

export async function openerFromRecovery(name: string, code: string): Promise<Opener> {
  const letters = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const base = await fromBytes(encode(`${cleanName(name)}/${letters}`));
  return { proof: await proofOf(base, "recovery-proof"), key: await cipherKey(base, "recovery-wrap") };
}

export const newSecret = () => crypto.getRandomValues(new Uint8Array(32));
export const wrapSecret = (secret: Uint8Array<ArrayBuffer>, opener: Opener) => lock(opener.key, secret, "secret");
export const unwrapSecret = (wrapped: string, opener: Opener) => unlock(opener.key, wrapped, "secret");

/** The data's own key. It can be kept on the device but, once made, not read out again. */
export const vaultFrom = (secret: Uint8Array<ArrayBuffer>) => fromBytes(secret);

async function squeeze(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** The label ties a locked item to its place, so the server can't swap one for another unnoticed. */
export async function seal(vault: CryptoKey, value: unknown, label: string): Promise<string> {
  return lock(await cipherKey(vault, "data"), await squeeze(encode(JSON.stringify(value)), new CompressionStream("gzip")), label);
}
export async function unseal<T>(vault: CryptoKey, text: string, label: string): Promise<T> {
  const bytes = await squeeze(await unlock(await cipherKey(vault, "data"), text, label), new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** A picture's name on the server. It says nothing about which word it belongs to. */
export async function hiddenName(vault: CryptoKey, id: string): Promise<string> {
  const key = await crypto.subtle.deriveKey(hkdf("names"), vault, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
  const mark = new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(id)));
  return Array.from(mark.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}
