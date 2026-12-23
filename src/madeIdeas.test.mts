import assert from "node:assert/strict";
import { alike, noteChange, plainIdea, withMade } from "./madeIdeas.ts";

assert.equal(plainIdea(" 1. The  Frogs\nwent quiet "), "the frogs went quiet", "read as the engine reads it");
const was = "The frogs went quiet, and Pu Mao knew it would rain.";
const sent = "The frogs went quiet, and Dara knew it would rain hard.";
assert.ok(alike(was, sent) && !alike(was, "A man sold the Eiffel Tower for scrap. Twice."));
assert.ok(alike("ពូម៉ៅដឹងថាភ្លៀងនឹងធ្លាក់", "ពូម៉ៅដឹងថាភ្លៀងនឹងធ្លាក់ខ្លាំង") && !alike("ពូម៉ៅដឹងថាភ្លៀង", "ស្រីលក្ខណ៍ទិញឆ័ត្រ"));
const changed = noteChange({}, sent, was);
assert.deepEqual(withMade([], [sent], changed), [plainIdea(sent), plainIdea(was)], "the idea it came from is made too");
assert.deepEqual(noteChange({}, "Something else entirely", was), {}, "a new idea typed over it is not that one");
assert.deepEqual(noteChange({}, was, was), {});
assert.deepEqual(withMade(["old"], [], {}), ["old"], "it stays after its film is deleted");
console.log("  ok   ideas that are films already are known");
