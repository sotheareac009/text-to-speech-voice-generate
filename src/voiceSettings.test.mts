/**
 * The one voice setting the whole app shares.
 *
 * Run by `npm test`. Nothing here touches React, which is why the store lives
 * apart from the dialog that writes it.
 */
import assert from "node:assert/strict";
import process from "node:process";

import { DEFAULTS, read, tuningOf, type VoiceSettings } from "./voiceSettings.ts";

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

console.log("\nthe shared voice setting\n");

check("nothing stored yet gives the defaults", () => {
  assert.deepEqual(read(null), DEFAULTS);
  assert.deepEqual(read(""), DEFAULTS);
  // A copy, not the defaults themselves: writing to what was read must not
  // quietly redefine what "default" means for the next reader.
  const first = read(null);
  first.voice = "male";
  assert.equal(read(null).voice, DEFAULTS.voice);
});

check("an undirected read survives being saved", () => {
  // `read: ""` is a real choice — no performance direction — and the obvious
  // `got.read || DEFAULTS.read` would have thrown it away on every reload.
  const saved: VoiceSettings = { ...DEFAULTS, read: "" };
  assert.equal(read(JSON.stringify(saved)).read, "");
  assert.equal(read('{"read":""}').read, "");
});

check("a setting added later does not reset the ones already chosen", () => {
  // What an older version wrote: no `speed`, no `master`.
  const older = read('{"voice":"cloned_dara","read":"premium","pace":"slow"}');
  assert.equal(older.voice, "cloned_dara", "a chosen voice was lost");
  assert.equal(older.read, "premium");
  assert.equal(older.master, DEFAULTS.master, "the missing one did not fall back");
  assert.equal(older.speed, DEFAULTS.speed);
});

check("a damaged entry costs one field, not all of them", () => {
  const got = read('{"voice":"male","read":42,"speed":"fast"}');
  assert.equal(got.voice, "male", "a good field was discarded with a bad one");
  assert.equal(got.read, DEFAULTS.read);
  assert.equal(got.speed, DEFAULTS.speed, "a string reached the speed slider");
  // And something that is not JSON at all, or not an object.
  assert.deepEqual(read("not json"), DEFAULTS);
  assert.deepEqual(read("[1,2,3]"), DEFAULTS);
  assert.deepEqual(read("null"), DEFAULTS);
  assert.deepEqual(read('"female"'), DEFAULTS);
});

check("the speed is held inside what the slider can reach", () => {
  // The slider is 0.75 to 1.5. A number outside that came from somewhere
  // other than the slider, and passing it on means ffmpeg is asked for a
  // tempo the UI cannot then display or undo.
  assert.equal(read('{"speed":4}').speed, 1.5);
  assert.equal(read('{"speed":0.1}').speed, 0.75);
  assert.equal(read('{"speed":1.25}').speed, 1.25);
  assert.equal(read('{"speed":null}').speed, DEFAULTS.speed);
});

check("the engine's tuning is built from the shared settings", () => {
  const settings: VoiceSettings = {
    voice: "male",
    read: "promo",
    energy: 4,
    master: "punchy",
    pace: "fast",
    speed: 1.1,
  };
  assert.deepEqual(tuningOf(settings), {
    style: "promo",
    energy: 4,
    pace: "fast",
    mastering: "punchy",
  });
  // The speed is not part of a tuning: it happens after the engine speaks.
  assert.equal("speed" in tuningOf(settings), false);
});

check("the energy comes back whole or not at all", () => {
  // The slider is 1 to 5 in whole steps; anything else on disk is somebody
  // else's idea of an energy and the default is a better answer than it.
  assert.equal(read('{"energy":9}').energy, 5);
  assert.equal(read('{"energy":0}').energy, 1);
  assert.equal(read('{"energy":3.6}').energy, 4);
  assert.equal(read('{"energy":"loud"}').energy, DEFAULTS.energy);
});

console.log(`\nall ok (${ok})`);
