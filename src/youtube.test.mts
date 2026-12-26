/**
 * What a cartoon is published as, and which ones belong together.
 *
 * Run it with:  node src/youtube.test.mts
 */
import assert from "node:assert/strict";
import { byFilm, byList, cartoonForYoutube, draftFor, sameList } from "./youtube.ts";
import type { CartoonItem } from "./shortsApi.ts";

const film = (id: string, more: Partial<CartoonItem> = {}): CartoonItem =>
  ({ id, title: id, file: `${id}.mp4`, seconds: 80, bytes: 1, created: 1, script: "", ...more });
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
const usual = "Pu Mao (ពូម៉ៅ)";

check("the description is the opening of the story, not its ending", () => {
  const { description } = draftFor(
    cartoonForYoutube(film("a", { language: "English", script: "He never lifts the lid. Why? The end is a secret." }), usual),
  );
  assert.equal(description, "He never lifts the lid. Why?\n\n#PuMao #English #Cartoon #Animation #Shorts");
});
check("each language gets its own spelling of the name", () => {
  const { description } = draftFor(
    cartoonForYoutube(film("a", { language: "Khmer", script: "ពូម៉ៅ ញញឹម។ គាត់ដើរ។ ចប់។" }), usual),
  );
  assert.equal(description, "ពូម៉ៅ ញញឹម។ គាត់ដើរ។\n\n#ពូម៉ៅ #Khmer #Cartoon #Animation #Shorts");
});
check("a named character is the one tagged", () => {
  const made = cartoonForYoutube(film("a", { language: "Khmer", request: { character: "ធនញ្ជ័យ" } }), usual);
  assert.match(draftFor(made).description, /^#ធនញ្ជ័យ /);
});
check("a title too long for YouTube is cut to fit", () => {
  assert.equal(draftFor(cartoonForYoutube(film("a", { title: "x".repeat(140) }), usual)).title.length, 100);
});
check("a list is put back in the order it was asked for", () => {
  const id = "a012151faddd4893";
  const all = [film(`${id}-10`), film(`${id}-2`), film("103808ff1fcf4425"), film(`${id}-1`)];
  assert.deepEqual(sameList(all[1], all).map((one) => one.id), [`${id}-1`, `${id}-2`, `${id}-10`]);
  assert.deepEqual(sameList(all[2], all), [all[2]]);
});
check("the languages of one film are put together, and a film alone stays alone", () => {
  const one = (file: string, more = {}) => ({ file, title: file, seconds: 1, bytes: 1, ...more });
  const got = byFilm([one("a", { film: "1" }), one("b", { film: "2" }), one("c", { film: "1" }), one("d", { set: "s" }), one("e"), one("f", { set: "s" })]);
  assert.deepEqual(got.map((film) => film.map((video) => video.file)), [["a", "c"], ["b"], ["d", "f"], ["e"]]);
});
check("the library shows the films of one list together, where the newest one is", () => {
  const id = "a012151faddd4893";
  const all = [film("103808ff1fcf4425"), film(`${id}-3`), film("203808ff1fcf4425"), film(`${id}-1`), film("303808ff1fcf4425-1")];
  assert.deepEqual(byList(all).map((some) => some.map((one) => one.id)), [
    ["103808ff1fcf4425"], [`${id}-1`, `${id}-3`], ["203808ff1fcf4425"], ["303808ff1fcf4425-1"],
  ]);
});

process.exit(failed ? 1 : 0);
