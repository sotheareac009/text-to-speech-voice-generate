import assert from "node:assert/strict";
import { allHad, MOST_KEPT, noted, videoStillThere, type Asked } from "./ideaHistory.ts";

const one = (id: string, over: Partial<Asked> = {}): Asked => ({ id, at: 0, wanted: id, moods: [], from: "F", ideas: [], ...over });
const two = noted(noted([], one("a")), one("b"));
assert.deepEqual(two.map((x) => x.id), ["b", "a"], "newest first");
const more = noted(two, one("a", { ideas: [{ title: "t", idea: "i" }] }));
assert.deepEqual(more.map((x) => [x.id, x.ideas.length]), [["b", 0], ["a", 1]], "more ideas stay with what was asked");
let all: Asked[] = [];
for (let n = 0; n <= MOST_KEPT; n++) all = noted(all, one(`${n}`));
assert.ok(all.length === MOST_KEPT && all[0].id === `${MOST_KEPT}` && all.at(-1)?.id === "1", "the oldest goes");
const seen = one("v", { video: { id: "x", name: "a.mp4" } });
assert.ok(videoStillThere(seen, 1000) && !videoStillThere(seen, 24 * 3_600_000) && !videoStillThere(one("n"), 1000));
const x = { title: "X", idea: "x" }, y = { title: "Y", idea: "y" };
assert.deepEqual(allHad([one("new", { ideas: [y, x] }), one("old", { ideas: [x] })], [y]), ["X: x", "Y: y"], "each once, oldest first");
console.log("  ok   what was asked for is remembered");
