import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { Characters, soundLink } from "../src/characters.ts";
import { loadDictionary } from "../src/load.ts";

const dictionary = loadDictionary();
const characters = new Characters(readFileSync(new URL("../data/characters.tsv", import.meta.url), "utf8"), dictionary);
const strokes = new Map(gunzipSync(readFileSync(new URL("../data/strokes.txt.gz", import.meta.url))).toString().split("\n").map((l) => JSON.parse(l)).map((o) => [o.character as string, o]));
const inLevels = [...new Set(dictionary.decks().flat().flatMap((id) => [...dictionary.byId(id)!.traditional].filter((c) => /\p{Script=Han}/u.test(c))))];

test("a character is taken apart into the part for its meaning and the part for its sound", () => {
  const { parts, taiwan, strokes, words, kind } = characters.about("媽")!;
  assert.deepEqual(parts, [{ char: "女", name: "woman", pinyin: "nǚ", role: "meaning" }, { char: "馬", name: "horse", pinyin: "mǎ", role: "sound", link: "same" }]);
  assert.deepEqual([kind, taiwan, strokes, words[0].traditional], ["sound", true, 13, "媽媽"]);
});

test("how close a sound part still is, is judged by ear, using the reading that fits", () => {
  const link = (char: string, part: string) => soundLink(dictionary, char, part);
  assert.deepEqual([link("媽", "馬"), link("房", "方"), link("江", "工"), link("油", "由"), link("銀", "艮")], ["same", "same", "close", "same", "none"]);
  // 重 is read chóng or zhòng. Shown is the one that 種 has.
  assert.equal(characters.about("種")!.parts.find((p) => p.role === "sound")!.pinyin, "zhòng");
});

test("wrong explanations in the collection aren't repeated", () => {
  // It says that 辶, walking, gives 這 its sound.
  const { parts, kind } = characters.about("這")!;
  assert.equal(kind, "");
  assert.ok(parts.every((p) => !p.role));
  for (const char of inLevels) for (const part of characters.about(char)!.parts) if (part.role === "sound" && part.link === "none") assert.ok(!"辶宀氵扌亻艹皿".includes(part.char), char + part.char);
});

test("a part knows what it is a form of, and which characters it helps with", () => {
  const hand = characters.about("扌")!;
  assert.deepEqual([hand.base, hand.name], ["手", "hand"]);
  assert.ok(hand.gives.meaning.length > 100 && hand.gives.meaning.some((r) => r.char === "打"));
  const { sound } = characters.about("青")!.gives;
  assert.ok(["請", "情", "清", "睛"].every((c) => sound.some((r) => r.char === c)));
  assert.equal(characters.about("a"), null);
});

test("the list of parts starts with the most useful, all with a name", () => {
  const { meaning, sound } = characters.building();
  assert.deepEqual(meaning.slice(0, 5).map((b) => b.name), ["hand", "water", "mouth", "heart, feelings", "tree, wood"]);
  assert.ok(meaning.every((b) => b.name && b.count >= 5));
  assert.ok(sound.length > 200 && sound.every((b) => b.pinyin));
});

test("nearly every character of the levels has strokes that fit its description, and all the first ones in Taiwan's order", () => {
  const without = inLevels.filter((c) => !strokes.has(c));
  assert.ok(without.length <= 10, without.join(""));
  for (const c of inLevels) {
    const found = strokes.get(c);
    if (!found) continue;
    const { parts, strokes: count } = characters.about(c)!;
    assert.equal(found.strokes.length, count, c);
    assert.equal(found.medians.length, count, c);
    assert.ok(found.owners.every((o: number) => o < parts.length), c);
  }
  const first = new Set(dictionary.decks().slice(0, 2).flat().flatMap((id) => [...dictionary.byId(id)!.traditional].filter((c) => /\p{Script=Han}/u.test(c))));
  assert.deepEqual([...first].filter((c) => !characters.about(c)!.taiwan), []);
  // 辶 has four strokes in Taiwan, and three on the mainland.
  assert.equal(strokes.get("這").strokes.length, 11);
  assert.deepEqual(new Set(strokes.get("媽").owners), new Set([0, 1]));
});

test("the licenses travel with the data", () => {
  for (const file of ["data/strokes-LICENSE.txt", "public/characters-license.txt"]) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
});
