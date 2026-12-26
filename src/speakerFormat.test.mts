import assert from "node:assert/strict";
import { plainExample, speakersOf, taggedExample } from "./speakerFormat.ts";

const lead = "Pu Mao (ពូម៉ៅ)";
assert.deepEqual(speakersOf(lead, true), ["ពូម៉ៅ", "ក្មួយ", "មេភូមិ", "អ្នកស្រុក"]);
assert.deepEqual(speakersOf(lead, false), ["Pu Mao", "Nephew", "Village chief", "Villager"]);
// Only the people a voice was picked for speak in the Main character formula.
assert.deepEqual(speakersOf(lead, true, undefined, ["chief"]), ["មេភូមិ"]);

for (const khmer of [true, false]) {
  const two = speakersOf(lead, khmer);
  assert.ok(two.slice(0, 2).every((name) => plainExample(two, khmer).includes(name) && taggedExample(two, khmer).includes(`[${name}`)));
  // One speaker is an example with one, not with an "undefined".
  assert.ok(!/undefined/.test(plainExample(["A"], khmer) + taggedExample(["A"], khmer)));
}
