import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../server/worker.ts";
import { hiddenName, isName, newRecoveryCode, newSecret, openerFromPassword, openerFromRecovery, passwordProblem, seal, unseal, unwrapSecret, vaultFrom, wrapSecret } from "../src/vault.ts";
import { testDatabase } from "./d1.ts";

const SITE = "https://notebook.example";
const PASSWORD = "correct horse battery";

/** One browser talking to one server: it keeps its cookie, as a browser would. */
function browser(env: Record<string, unknown>, address = "1.1.1.1") {
  let cookie = "";
  return {
    get cookie() { return cookie; },
    async send(method: string, path: string, body?: unknown, origin = SITE) {
      const response = await worker.fetch(new Request(`${SITE}/api/account${path}`, {
        method, headers: { origin, "cf-connecting-ip": address, ...(cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }), env as any);
      const set = response.headers.get("set-cookie");
      if (set) cookie = set.includes("Max-Age=0") ? "" : set.split(";")[0];
      return { status: response.status, set, body: (await response.json()) as any };
    },
  };
}
const server = (extra = {}) => ({ DB: testDatabase(), ASSETS: { fetch: async () => new Response("page") }, ...extra });

async function newAccount(name = "mei", password = PASSWORD) {
  const secret = newSecret();
  const code = newRecoveryCode();
  const [byPassword, byCode] = await Promise.all([openerFromPassword(name, password), openerFromRecovery(name, code)]);
  return { secret, code, byPassword, byCode, form: { name, proof: byPassword.proof, wrapped: await wrapSecret(secret, byPassword), recoveryProof: byCode.proof, recoveryWrapped: await wrapSecret(secret, byCode) } };
}

test("data locked on one device opens on another with only the name and password", async () => {
  const env = server();
  const mei = await newAccount();
  const phone = browser(env);
  assert.equal((await phone.send("POST", "/create", mei.form)).status, 200);
  const vault = await vaultFrom(mei.secret);
  assert.deepEqual((await phone.send("PUT", "/data?version=0", await seal(vault, { words: ["銀行"], key: "sk-ant-mine" }, "notebook"))).body, { version: 1 });

  const laptop = browser(env, "2.2.2.2");
  const again = await openerFromPassword(" MEI ", PASSWORD);
  const { body } = await laptop.send("POST", "/sign-in", { name: "mei", proof: again.proof });
  const opened = await vaultFrom(await unwrapSecret(body.wrapped, again));
  assert.deepEqual(await unseal(opened, (await laptop.send("GET", "/data")).body.data, "notebook"), { words: ["銀行"], key: "sk-ant-mine" });
});

test("nothing readable is stored: no password, words, AI key, or usable proof", async () => {
  const env = server();
  const mei = await newAccount();
  const phone = browser(env);
  await phone.send("POST", "/create", mei.form);
  const vault = await vaultFrom(mei.secret);
  await phone.send("PUT", "/data?version=0", await seal(vault, { words: ["銀行"], key: "sk-ant-mine" }, "notebook"));
  await phone.send("PUT", `/pictures/${await hiddenName(vault, "銀行|银行|yin2 hang2")}`, await seal(vault, { data: "photo" }, "picture"));
  const everything = JSON.stringify(["people", "sessions", "pictures", "tries"].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t}`).all()));
  for (const secret of [PASSWORD, "銀行", "yin2", "sk-ant", mei.code, mei.form.proof, mei.form.recoveryProof, phone.cookie.split("=")[1], "1.1.1.1"]) assert.equal(everything.includes(secret), false, secret);
});

test("the wrong password, name or key opens nothing, and all look the same", async () => {
  const env = server();
  const mei = await newAccount();
  await browser(env).send("POST", "/create", mei.form);
  const wrong = await openerFromPassword("mei", "wrong horse battery");
  const answers = await Promise.all([["mei", wrong.proof], ["nobody", wrong.proof]].map(([name, proof]) => browser(env).send("POST", "/sign-in", { name, proof })));
  for (const a of answers) assert.deepEqual([a.status, a.body, a.set], [401, { problem: "wrong" }, null]);
  await assert.rejects(unwrapSecret(mei.form.wrapped, wrong));
  await assert.rejects(unseal(await vaultFrom(newSecret()), await seal(await vaultFrom(mei.secret), 1, "notebook"), "notebook"));
  await assert.rejects(unseal(await vaultFrom(mei.secret), await seal(await vaultFrom(mei.secret), 1, "picture"), "notebook"));
});

test("the recovery code gets back in, and a new password keeps the data", async () => {
  const env = server();
  const mei = await newAccount();
  const phone = browser(env);
  await phone.send("POST", "/create", mei.form);
  await phone.send("PUT", "/data?version=0", await seal(await vaultFrom(mei.secret), "my words", "notebook"));

  const laptop = browser(env);
  const byCode = await openerFromRecovery("mei", mei.code.toLowerCase().replaceAll("-", " "));
  const { body } = await laptop.send("POST", "/recover", { name: "mei", proof: byCode.proof });
  const secret = await unwrapSecret(body.wrapped, byCode);
  const renewed = await newAccount("mei", "a brand new password");
  const { name: _, ...form } = renewed.form;
  const changed = { ...form, wrapped: await wrapSecret(secret, renewed.byPassword), recoveryWrapped: await wrapSecret(secret, renewed.byCode) };
  assert.equal((await laptop.send("POST", "/password", { ...changed, current: byCode.proof })).status, 200);
  assert.equal((await phone.send("GET", "/data")).status, 401);

  assert.equal((await browser(env).send("POST", "/sign-in", { name: "mei", proof: mei.form.proof })).status, 401);
  assert.equal((await browser(env).send("POST", "/recover", { name: "mei", proof: mei.form.recoveryProof })).status, 401);
  assert.equal((await browser(env).send("POST", "/sign-in", { name: "mei", proof: renewed.form.proof })).status, 200);
  assert.equal(await unseal(await vaultFrom(secret), (await laptop.send("GET", "/data")).body.data, "notebook"), "my words");
});

test("people can't see or change each other's data", async () => {
  const env = server();
  const [mei, bo] = [browser(env), browser(env)];
  await mei.send("POST", "/create", (await newAccount("mei")).form);
  await bo.send("POST", "/create", (await newAccount("bo.chen")).form);
  await mei.send("PUT", "/data?version=0", "QUFB");
  const picture = `/pictures/${"a".repeat(32)}`;
  await mei.send("PUT", picture, "QUFB");
  assert.deepEqual((await bo.send("GET", "/data")).body, { version: 0, data: null });
  assert.equal((await bo.send("GET", picture)).status, 404);
  assert.deepEqual((await bo.send("GET", "/pictures")).body, { pictures: [] });
  for (const [method, path] of [["GET", "/data"], ["PUT", "/data?version=0"], ["GET", "/pictures"], ["GET", picture], ["POST", "/password"], ["POST", "/delete"]]) assert.equal((await browser(env).send(method, path, method === "GET" ? undefined : "{}")).status, 401, path);
});

test("two devices can't overwrite each other", async () => {
  const env = server();
  const phone = browser(env);
  await phone.send("POST", "/create", (await newAccount()).form);
  assert.equal((await phone.send("PUT", "/data?version=0", "QUFB")).status, 200);
  assert.deepEqual((await phone.send("PUT", "/data?version=0", "QkJC")).body, { problem: "newer" });
  assert.deepEqual((await phone.send("GET", "/data?have=1")).body, { version: 1, data: null });
  assert.deepEqual((await phone.send("GET", "/data?have=0")).body, { version: 1, data: "QUFB" });
});

test("guessing is stopped after ten tries, but the owner elsewhere still gets in", async () => {
  const env = server();
  const mei = await newAccount();
  await browser(env).send("POST", "/create", mei.form);
  const thief = browser(env, "6.6.6.6");
  const bad = { name: "mei", proof: (await newAccount()).form.recoveryProof };
  for (let i = 0; i < 10; i++) assert.equal((await thief.send("POST", "/sign-in", bad)).status, 401);
  assert.equal((await thief.send("POST", "/sign-in", bad)).status, 429);
  assert.equal((await thief.send("POST", "/sign-in", { name: "mei", proof: mei.form.proof })).status, 429);
  assert.equal((await browser(env, "2.2.2.2").send("POST", "/sign-in", { name: "mei", proof: mei.form.proof })).status, 200);
});

test("signing out and deleting really do", async () => {
  const env = server();
  const mei = await newAccount();
  const phone = browser(env);
  await phone.send("POST", "/create", mei.form);
  await phone.send("PUT", "/data?version=0", "QUFB");
  const old = phone.cookie;
  await phone.send("POST", "/sign-out");
  const thief = await worker.fetch(new Request(`${SITE}/api/account/data`, { headers: { cookie: old } }), env as any);
  assert.equal(thief.status, 401);
  await phone.send("POST", "/sign-in", { name: "mei", proof: mei.form.proof });
  assert.equal((await phone.send("POST", "/delete", { current: (await newAccount()).form.recoveryProof })).status, 401);
  assert.equal((await phone.send("POST", "/delete", { current: mei.form.proof })).status, 200);
  for (const table of ["people", "sessions", "pictures"]) assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n, 0);
});

test("a stored photo is deleted only if it's still the one that was looked at, and there is a limit", async () => {
  const env = server();
  const phone = browser(env);
  await phone.send("POST", "/create", (await newAccount()).form);
  const name = (n: number) => `/pictures/${n.toString(16).padStart(32, "0")}`;
  await phone.send("PUT", name(0), "QUFB");
  await phone.send("PUT", name(0), "QkJC");
  await phone.send("DELETE", `${name(0)}?version=1`);
  assert.equal((await phone.send("GET", name(0))).status, 200);
  await phone.send("DELETE", `${name(0)}?version=2`);
  assert.equal((await phone.send("GET", name(0))).status, 404);
  for (let i = 0; i < 100; i++) assert.equal((await phone.send("PUT", name(i), "QUFB")).status, 200);
  assert.equal((await phone.send("PUT", name(100), "QUFB")).status, 413);
  assert.equal((await phone.send("PUT", name(5), "QkJC")).status, 200);
});

test("the cookie can't be read by scripts or sent from other sites, and other sites are refused", async () => {
  const env = server();
  const phone = browser(env);
  const { set } = await phone.send("POST", "/create", (await newAccount()).form);
  for (const rule of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(set!.includes(rule), rule);
  assert.equal((await phone.send("PUT", "/data?version=0", "QUFB", "https://elsewhere.example")).status, 403);
});

test("names are unique, and an invite code can keep strangers out", async () => {
  const env = server();
  const mei = await newAccount();
  await browser(env).send("POST", "/create", mei.form);
  assert.deepEqual((await browser(env).send("POST", "/create", (await newAccount()).form)).body, { problem: "taken" });
  const closed = server({ INVITE_CODE: "friends only" });
  assert.deepEqual((await browser(closed).send("GET", "")).body, { accounts: true, invite: true, name: null });
  assert.deepEqual((await browser(closed).send("POST", "/create", mei.form)).body, { problem: "invite" });
  assert.equal((await browser(closed).send("POST", "/create", { ...mei.form, invite: " friends only " })).status, 200);
});

test("odd or oversized input is refused, and a site without a database has no accounts", async () => {
  const env = server();
  const mei = await newAccount();
  for (const form of [{}, { ...mei.form, name: "Mei!" }, { ...mei.form, proof: "short" }, { ...mei.form, wrapped: "<script>" }, "nonsense", "null"]) assert.equal((await browser(env).send("POST", "/create", form)).status, 400);
  const phone = browser(env);
  await phone.send("POST", "/create", mei.form);
  assert.equal((await phone.send("PUT", "/data?version=0", "A".repeat(1_900_001))).status, 413);
  assert.equal((await phone.send("PUT", "/data?version=0", "not locked!")).status, 400);
  assert.equal((await phone.send("PUT", `/pictures/${"a".repeat(32)}`, "A".repeat(400_001))).status, 413);
  const none = { ASSETS: env.ASSETS };
  assert.deepEqual((await browser(none).send("GET", "")).body, { accounts: false });
  assert.equal((await browser(none).send("POST", "/create", mei.form)).status, 503);
});

test("names and passwords are judged sensibly", () => {
  assert.deepEqual(["mei", "bo.chen", "a_1"].map(isName), [true, true, true]);
  assert.deepEqual(["me", "-mei", "mei chen", "美美美", "a".repeat(31)].map(isName), [false, false, false, false, false]);
  assert.equal(passwordProblem("correct horse battery", "mei"), null);
  for (const bad of ["short", "aaaaaaaaaaaaaa", "mei-is-my-name"]) assert.ok(passwordProblem(bad, "mei"), bad);
  assert.match(newRecoveryCode(), /^([2-9A-HJ-NP-Z]{4}-){5}[2-9A-HJ-NP-Z]{4}$/);
});

test("the owner can see when each account was last used, and removing one takes everything of theirs", async () => {
  const env = server();
  const [mei, bo] = [browser(env), browser(env)];
  await mei.send("POST", "/create", (await newAccount("mei")).form);
  await bo.send("POST", "/create", (await newAccount("bo.chen")).form);
  await mei.send("PUT", `/pictures/${"a".repeat(32)}`, "QUFB");
  env.DB.raw.exec(`UPDATE people SET seen = seen - ${3 * 86_400_000}`);
  await bo.send("GET", "/data");
  // The two commands given in the README.
  const list = env.DB.raw.prepare("SELECT name, date(seen / 1000, 'unixepoch') AS last_used FROM people ORDER BY seen").all();
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(list.map((p) => [p.name, p.last_used]), [["mei", day(3)], ["bo.chen", day(0)]]);
  env.DB.raw.exec("DELETE FROM people WHERE name = 'mei'");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM pictures").get()!.n, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get()!.n, 1);
  assert.equal((await mei.send("GET", "/data")).status, 401);
  assert.equal((await bo.send("GET", "/data")).status, 200);
});

test("accounts from before last use was noted keep working, and count from now", async () => {
  const env = server();
  env.DB.raw.exec("CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, proof TEXT NOT NULL, wrapped TEXT NOT NULL, recovery_proof TEXT NOT NULL, recovery_wrapped TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, data TEXT, created INTEGER NOT NULL)");
  env.DB.raw.exec("INSERT INTO people (name, proof, wrapped, recovery_proof, recovery_wrapped, data, created) VALUES ('early', 'x', 'x', 'x', 'x', 'words', 1)");
  assert.equal((await browser(env).send("POST", "/create", (await newAccount()).form)).status, 200);
  const early = env.DB.raw.prepare("SELECT data, seen FROM people WHERE name = 'early'").get()!;
  assert.equal(early.data, "words");
  assert.ok(Number(early.seen) > Date.now() - 60_000);
});
