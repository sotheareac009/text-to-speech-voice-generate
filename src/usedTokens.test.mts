/** Which page a video's tokens belong to. Run it with:  node src/usedTokens.test.mts */
import assert from "node:assert/strict";
import type { CartoonItem, ShortVideo, UnfinishedCartoon } from "./shortsApi.ts";
import { sorted, tokensOf } from "./usedTokens.ts";

const spent = { inTokens: 10, outTokens: 1, turns: 1 };
const v = (id: string, language?: string, set?: string) => ({ id, language, set, title: id, created: 1, spent }) as ShortVideo;
const film = (id: string) => ({ id, title: id, created: 1, spent }) as CartoonItem;
const left = (id: string, cost?: typeof spent) => ({ id, title: id, updated: 1, spent: cost }) as UnfinishedCartoon;
const none = { made: [], unfinished: [] };
const kinds = (list: ShortVideo[]) => sorted(list, none, none).map((one) => one.kind);

assert.deepEqual(kinds([v("aa", "Khmer")]), ["shorts"]);
assert.deepEqual(kinds([v("aa-1", "Khmer", "aa"), v("aa-2", "English", "aa")]), ["shorts", "shorts"]);
// Two languages, from before a set was written down.
assert.deepEqual(kinds([v("aa-1", "Khmer"), v("aa-2", "English")]), ["shorts", "shorts"]);
assert.deepEqual(kinds([v("aa-1"), v("aa-2")]), ["batch", "batch"]);
assert.deepEqual(kinds([v("aa-1", "Khmer"), v("aa-2", "Khmer")]), ["batch", "batch"]);
assert.deepEqual(kinds([v("aa-1", "Khmer")]), ["batch"]);
assert.deepEqual(kinds([v("aa-1-1", "Khmer", "aa-1"), v("aa-1-2", "English", "aa-1")]), ["batch", "batch"]);

// A film still waiting for a language is not counted twice.
const all = sorted([], { made: [film("a")], unfinished: [left("a", spent), left("b", spent), left("c")] }, { made: [film("d")], unfinished: [] });
assert.deepEqual(all.map((one) => [one.id, one.kind, !!one.unfinished]), [["a", "cartoon", false], ["b", "cartoon", true], ["d", "cutout", false]]);
assert.equal(all.reduce((n, one) => n + tokensOf(one.spent), 0), 33);
assert.deepEqual(sorted([], none, none, none, { made: [film("e")], unfinished: [left("f", spent)] }).map((one) => one.kind), ["toon3d", "toon3d"]);
console.log("  ok   tokens go to the page that used them, once");
