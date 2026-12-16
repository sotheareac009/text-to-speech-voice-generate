/**
 * Which files in the library are the same short.
 *
 * A short made in two languages is two .mp4s, and opening one has to bring
 * back both — otherwise half of it (a script, its spoken lines, its video)
 * is on disk and out of reach. The grouping is only as good as its guard
 * against the opposite mistake: a batch of ten ideas is ten *different*
 * shorts that are numbered exactly the same way, and folding those together
 * would be far worse than not folding anything.
 *
 * Run it with:  node src/shortsApi.test.mts
 */
import assert from "node:assert/strict";
import { sameShort, type ShortVideo } from "./shortsApi.ts";

const v = (id: string, language?: string, set?: string): ShortVideo =>
  ({ id, language, set, file: `${id}.mp4`, srt: "", title: id, seconds: 1, bytes: 1, created: 1 });

let failed = 0;
function check(what: string, run: () => void) {
  try {
    run();
    console.log(`  ok   ${what}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${what}\n       ${(e as Error).message.split("\n")[0]}`);
  }
}
const ids = (list: ShortVideo[]) => list.map((one) => one.id);

console.log("which files are the same short");

check("a set names its own sisters and nothing else", () => {
  const lib = [v("j-1", "Khmer", "j"), v("j-2", "English", "j"), v("k-1", "Khmer", "k")];
  assert.deepEqual(ids(sameShort(lib[1], lib)), ["j-1", "j-2"]);
});

check("a single-language short is only itself", () => {
  const lib = [v("job", "Khmer")];
  assert.deepEqual(ids(sameShort(lib[0], lib)), ["job"]);
});

check("the shorts made before `set` existed are recovered by their languages", () => {
  const lib = [v("j-1", "Khmer"), v("j-2", "English")];
  assert.deepEqual(ids(sameShort(lib[1], lib)), ["j-1", "j-2"]);
});

check("a batch of ideas in one language is NOT one short", () => {
  // The mistake that would matter: ten ideas folded into one.
  const lib = [v("j-1", "Khmer"), v("j-2", "Khmer"), v("j-3", "Khmer")];
  assert.deepEqual(ids(sameShort(lib[0], lib)), ["j-1"]);
});

check("a batch idea in two languages is one short", () => {
  const lib = [
    v("j-1-1", "Khmer"),
    v("j-1-2", "English"),
    v("j-2-1", "Khmer"),
    v("j-2-2", "English"),
  ];
  assert.deepEqual(ids(sameShort(lib[3], lib)), ["j-2-1", "j-2-2"]);
});

check("a video from before languages were recorded is left alone", () => {
  const lib = [v("j-1"), v("j-2")];
  assert.deepEqual(ids(sameShort(lib[0], lib)), ["j-1"]);
});

check("one named language beside an unnamed one is not guessed at", () => {
  const lib = [v("j-1", "Khmer"), v("j-2")];
  assert.deepEqual(ids(sameShort(lib[0], lib)), ["j-1"]);
});

check("a set whose sisters are gone still opens", () => {
  const lib = [v("j-1", "Khmer", "j")];
  assert.deepEqual(ids(sameShort(v("j-2", "English", "gone"), lib)), ["j-2"]);
});

console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
