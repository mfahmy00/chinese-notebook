import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadDictionary } from "../src/load.ts";

const dictionary = loadDictionary();
const rows = readFileSync(new URL("../data/examples.tsv", import.meta.url), "utf8").trim().split("\n").map((line) => line.split("\t"));
const same = (s: string) => s.replaceAll("台", "臺").replaceAll("裏", "裡").replaceAll("妳", "你");

test("every example contains its word, has a translation, and says where it came from", () => {
  for (const row of rows) {
    const [id, chinese, english, source] = row;
    assert.equal(row.length, 4);
    assert.ok(dictionary.byId(id), id);
    assert.ok(same(chinese).includes(same(id.split("|")[0])), `${id}: ${chinese}`);
    assert.ok(english && /^\d+$/.test(source), id);
  }
});

const written = readFileSync(new URL("../data/examples-written.tsv", import.meta.url), "utf8").trim().split("\n").map((line) => line.split("\t"));

test("every sentence written by AI contains its word and uses only traditional characters", () => {
  for (const [id, chinese, english, ...rest] of written) {
    assert.ok(dictionary.byId(id) && english && !rest.length, id);
    assert.ok(chinese.includes(id.split("|")[0]), `${id}: ${chinese}`);
    for (const c of chinese.match(/\p{Script=Han}/gu)!) assert.ok(dictionary.readings(c).some((r) => r.traditional === c), `${c} in ${chinese}`);
  }
});

test("every card has two sentences in levels 1 to 4, and at least one in level 5", () => {
  const count = new Map<string, number>();
  for (const [id] of [...rows, ...written]) count.set(id, (count.get(id) ?? 0) + 1);
  const short = dictionary.decks().slice(0, 5).flatMap((deck, i) => deck.filter((id) => (count.get(id) ?? 0) < (i < 4 ? 2 : 1)));
  assert.deepEqual(short, []);
});

test("a character with several readings only has examples for its usual one", () => {
  const read = new Set(rows.map(([id]) => id));
  const has = (word: string, pinyin: string) => read.has(dictionary.readings(word).find((c) => c.pinyin === pinyin)!.id);
  assert.deepEqual([has("長", "cháng"), has("長", "zhǎng"), has("還", "hái"), has("還", "huán"), has("好", "hǎo"), has("好", "hào")], [true, false, true, false, true, false]);
});
