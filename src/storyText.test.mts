import assert from "node:assert/strict";
import { moved, stepsOf, storyOf } from "./storyText.ts";

assert.deepEqual(stepsOf("1. Hook\n2) Twist\nand more"), ["Hook", "Twist\nand more"]);
assert.deepEqual(stepsOf("Hook\n\n 3 fish \nTwist"), ["Hook", "3 fish", "Twist"]);
assert.deepEqual(stepsOf(""), []);
assert.equal(storyOf(["Hook", " ", "Twist\n\nmore"]), "1. Hook\n2. Twist\nmore");
for (const story of ["1. a\n2. b\nc\n3. d", "1. \u1780\u17d4"]) assert.equal(storyOf(stepsOf(story)), story);
assert.deepEqual(moved(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
assert.deepEqual(moved(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
console.log("  ok   a story's steps come apart, move, and go back together");
