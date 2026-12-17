/**
 * The choosing behind the voice, read and master dialogs.
 *
 * Run by `npm test`. Node strips the types itself, so there is nothing to
 * build — and nothing here touches React, which is the point of keeping it
 * out of `Picker.tsx`.
 */
import assert from "node:assert/strict";
import process from "node:process";

import {
  buttonText,
  chosen,
  filtered,
  groupsOf,
  inGroup,
  loudness,
  matches,
  moveBy,
  type Choice,
} from "./choices.ts";

let ok = 0;
function check(what: string, run: () => void) {
  try {
    run();
    ok += 1;
    console.log(`  ok   ${what}`);
  } catch (e) {
    console.error(`  FAIL ${what}\n       ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  }
}

const voices: Choice[] = [
  { key: "female", label: "Lead female", group: "Female", variant: "Lead", blurb: "Warm, resonant." },
  { key: "female_young", label: "Young female", group: "Female", variant: "Young (23)" },
  { key: "male", label: "Lead male", group: "Male", variant: "Lead (30s)" },
  { key: "male_young", label: "Young male", group: "Male", variant: "Young (23)" },
];

const reads: Choice[] = [
  { key: "", label: "Undirected", blurb: "Steadier and flatter. The voice does not perform." },
  { key: "promo", label: "High-energy promo", blurb: "Retail-ad energy." },
  { key: "premium", label: "Premium brand", blurb: "Calm, low and deliberate." },
];

console.log("\nthe voice, read and master dialogs\n");

check("groups keep the order the engine sent them in", () => {
  // Not sorted: the engine puts its lead voices first on purpose, and an
  // alphabetical picker would bury them under "Announcer".
  assert.deepEqual(groupsOf(voices), ["Female", "Male"]);
  assert.deepEqual(
    inGroup(voices, "Male").map((v) => v.key),
    ["male", "male_young"],
  );
});

check("choices with no group share one unnamed heading", () => {
  assert.deepEqual(groupsOf(reads), [""]);
  assert.equal(inGroup(reads, "").length, 3);
});

check("the button says the group and the variant, not the bare label", () => {
  // "Female — Lead" is what the person chose; "Lead female" is how the engine
  // happens to name it, and reading it back differently is unsettling.
  assert.equal(buttonText(voices, "female", "Pick one"), "Female — Lead");
  assert.equal(buttonText(voices, "male_young", "Pick one"), "Male — Young (23)");
  // An ungrouped choice has only its label.
  assert.equal(buttonText(reads, "promo", "Pick one"), "High-energy promo");
});

check("a choice the engine no longer has is named, not hidden", () => {
  // A brief saved last month can name a cloned voice that has been deleted,
  // and the engine answers with an empty list while it loads its model. A
  // `<select>` shows a blank in both cases. This says which one is missing.
  assert.equal(buttonText(voices, "cloned_dara", "Pick one"), "cloned_dara");
  assert.equal(buttonText([], "female", "Pick one"), "female");
  assert.equal(buttonText(voices, "", "Pick one"), "Pick one");
  assert.equal(chosen(voices, "cloned_dara"), undefined);
});

check("the empty read is a real choice and keeps its place", () => {
  // `style: ""` means "no performance direction", which is a thing a person
  // picks on purpose. It must not be mistaken for nothing being set.
  assert.equal(buttonText(reads, "", "Pick one"), "Undirected");
  assert.equal(chosen(reads, "")?.label, "Undirected");
});

check("the filter reads the blurb, not just the name", () => {
  // Someone looking for an advert will type "ad", which appears in no label.
  assert.deepEqual(filtered(reads, "retail").map((r) => r.key), ["promo"]);
  assert.deepEqual(filtered(reads, "calm").map((r) => r.key), ["premium"]);
  assert.deepEqual(filtered(voices, "23").map((v) => v.key), ["female_young", "male_young"]);
  // Case and surrounding space do not matter.
  assert.equal(filtered(reads, "  PREMIUM  ").length, 1);
  // An empty filter hides nothing.
  assert.equal(filtered(reads, "   ").length, reads.length);
  assert.equal(matches(reads[0], ""), true);
});

check("the arrows wrap at both ends", () => {
  assert.equal(moveBy(voices, "female", 1), "female_young");
  assert.equal(moveBy(voices, "male_young", 1), "female", "the end did not wrap to the start");
  assert.equal(moveBy(voices, "female", -1), "male_young", "the start did not wrap to the end");
});

check("an arrow press always lands somewhere", () => {
  // The key can be absent two ways: filtered out by what was typed, or gone
  // from the engine. Either way the first press has to move, or the keyboard
  // looks broken.
  assert.equal(moveBy(voices, "cloned_dara", 1), "female");
  assert.equal(moveBy(voices, "cloned_dara", -1), "male_young");
  // And an empty list is left alone rather than crashing on index -1.
  assert.equal(moveBy([], "female", 1), "female");
});

check("a loudness target is only shown when there is one", () => {
  assert.equal(loudness(-16), "-16.0 LUFS");
  assert.equal(loudness(-18.5), "-18.5 LUFS");
  assert.equal(loudness(undefined), undefined);
  assert.equal(loudness(Number.NaN), undefined, "NaN reached the row as text");
});

console.log(`\nall ok (${ok})`);
