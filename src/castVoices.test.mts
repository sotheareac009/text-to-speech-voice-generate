import assert from "node:assert/strict";
import { castPlayers, castVoices, leadOf, ownNarrator, partsOf, pickedSlot, pickedVoices, sharing, slotFor, voicesToSend, withoutNames } from "./castVoices.ts";

const voices = [
  { key: "female", label: "Lead female", group: "Female" },
  { key: "male_elder", label: "Elder", group: "Male" },
  { key: "male_young", label: "Young", group: "Male" },
  { key: "male_authority", label: "Authority", group: "Male" },
  { key: "male", label: "Lead male", group: "Male" },
  { key: "mine", label: "Mine", group: "My voices" },
];
const got = castVoices({ nephew: "mine", chief: "deleted" }, voices, "Mao");
assert.deepEqual(got, { main: "male_elder", nephew: "mine", chief: "male_authority", villager: "male" });
assert.equal(castVoices({ nephew: "mine" }, [], "Mao").nephew, "mine", "a list that has not arrived forgets nothing");
console.log("  ok   everybody has a voice, and a deleted one goes back to the usual");

assert.deepEqual(voicesToSend({ ...got, villager: "female" }, voices), {
  main: { key: "male_elder", sex: "man" },
  nephew: { key: "mine" },
  chief: { key: "male_authority", sex: "man" },
  villager: { key: "female", sex: "woman" },
});
const two = { [slotFor("main", "Dara")]: "mine" };
assert.equal(castVoices(two, voices, "Dara").main, "mine");
assert.equal(castVoices(two, voices, "Mao").main, "male_elder", "one character's voice is not another's");
assert.deepEqual(sharing(got, "female", "Mao"), []);
assert.deepEqual(sharing({ ...got, main: "female" }, "female", "Mao"), [["Narrator", "Mao"]]);
assert.equal(withoutNames("\u1780\u17d4\n[\u1780\u17d2\u1798\u17bd\u1799] a!"), "\u1780\u17d4\na!");
console.log("  ok   the person drawn matches the voice, and no name in brackets is published");

const own = { "narrator:test": "mine", "narrator:other": "deleted" };
assert.equal(ownNarrator(own, voices, "test"), "mine");
assert.equal(ownNarrator(own, voices, "character"), "", "only the formula it was chosen in");
assert.equal(ownNarrator(own, voices, "other"), "", "a deleted voice follows the setting again");
console.log("  ok   a formula's narrator is its own");

const players = castPlayers({ nephew: "usual", chief: "a1", villager: "gone" }, [{ id: "a1" }]);
assert.deepEqual(players, { nephew: "usual", chief: "a1", villager: "" });
assert.equal(castPlayers({ chief: "a1" }, null).chief, "a1", "a list that has not arrived forgets nobody");
const sent = voicesToSend(got, voices, players);
assert.deepEqual(sent.chief, { key: "male_authority", sex: "man", cast: "a1" });
assert.ok(!("cast" in sent.villager) && !("cast" in sent.main));
console.log("  ok   anybody drawn can play anybody, and a deleted one plays nobody");

const mine = { id: "own-1", name: "Fight", story: "s", main: "Honest", created: 1, people: [{ key: "p1", name: "Auntie (\u1798\u17b8\u1784)", about: "Loud" }, { key: "p3", name: "Sok", about: "" }] };
assert.deepEqual(partsOf(mine).map((one) => one.label), ["Main character", "\u1798\u17b8\u1784", "Sok"]);
const led = { ...mine, mainName: "Dara" };
assert.deepEqual(castPlayers({ [slotFor("main", "", led)]: "usual" }, [], led), { main: "usual", p1: "", p3: "" });
assert.ok(!("main" in castPlayers({}, [], mine)), "without its own, the main character is the page's");
assert.deepEqual([leadOf(led, "Mao"), leadOf(mine, "Mao"), leadOf(undefined, "Mao")], ["Dara", "Mao", "Mao"]);
const hers = castVoices({ [slotFor("p1", "Mao", mine)]: "mine", nephew: "female", "main:Mao": "female" }, voices, "Mao", mine);
assert.deepEqual(Object.keys(hers), ["main", "p1", "p3"]);
assert.ok(hers.p1 === "mine" && hers.main === "male_elder", "one formula's voices are not another's");
assert.deepEqual(castPlayers({ "own-1:p3": "usual", chief: "a1" }, [{ id: "a1" }], mine), { p1: "", p3: "usual" });
assert.equal(voicesToSend(hers, voices, { p3: "usual" }, mine).p3?.cast, "usual");
console.log("  ok   somebody's own formula has its own people and voices");

const some = { [pickedSlot("nephew")]: "mine", [pickedSlot("chief")]: "deleted", villager: "female", "narrator:character": "female" };
assert.deepEqual(pickedVoices(some, voices), { nephew: "mine" }, "only what was picked in this formula, and is still there");
assert.equal(castVoices(some, voices, "Mao").nephew, "male_young", "and the Test formula does not hear of it");
assert.equal(ownNarrator(some, voices, "test"), "");
console.log("  ok   voices picked for Main character stay in Main character");
