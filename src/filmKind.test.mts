/** The two kinds of film: lengths, words and settings. Run it with:  npm test */
import assert from "node:assert/strict";
const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
const { FLAT, TOON, inWords, keptIn, lengthSaid } = await import("./filmKind.ts");
const { sortLog } = await import("./logSteps.ts");

assert.equal(lengthSaid(90), "90 seconds");
assert.equal(lengthSaid(600), "10 minutes");
assert.equal(inWords(0.5), "about 2 minutes");
assert.equal(inWords(61), "about an hour");
assert.equal(inWords(95), "about an hour and 35 minutes");
assert.equal(Math.max(...TOON.lengths), 90);
assert.equal(Math.max(...FLAT.lengths), 600);

// The 2D page starts from the voices of the other, then keeps its own.
kept.set("cartoon.castVoices", '{"a":"1"}');
kept.set("cartoon.script", '"theirs"');
assert.equal(keptIn(FLAT, "castVoices"), '{"a":"1"}');
assert.equal(keptIn(FLAT, "script"), null);
kept.set("cutout.castVoices", '{"a":"2"}');
assert.equal(keptIn(FLAT, "castVoices"), '{"a":"2"}');
assert.equal(keptIn(TOON, "castVoices"), '{"a":"1"}');

assert.match(FLAT.picture("usual"), /usual\/image\?style=cutout$/);
assert.match(TOON.picture("usual"), /usual\/image$/);

const steps = sortLog(
  ["[10:00:00] Speaking 2 lines…", "[10:00:09] Planning the scenes…", "[10:01:00] Making the music and sound effects…", "[10:01:04] Drawing it at 1080x1920…", "[10:01:30] Encoding…"],
  true,
)[0].steps.map((one) => one.key);
assert.deepEqual(steps, ["voice", "plan", "sound", "frames", "finish"]);
console.log("ok filmKind");
const { LESSON } = await import("./filmKind.ts");
assert.equal(LESSON.style, "explain3d");
assert.ok(LESSON.minutes(20) < TOON.minutes(20));
assert.equal(keptIn(LESSON, "script"), null);
const { ROUND } = await import("./filmKind.ts");
assert.equal(ROUND.style, "toon3d");
assert.notEqual(ROUND.page, TOON.page);
assert.deepEqual(ROUND.lengths, TOON.lengths);
assert.match(ROUND.picture("usual"), /usual\/image\?style=toon3d&v=\d+$/);
assert.equal(keptIn(ROUND, "script"), null);
assert.equal(keptIn(ROUND, "castVoices"), '{"a":"1"}');
