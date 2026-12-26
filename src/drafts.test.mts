/** The scripts of a batch: what each language owns, and what they share. */
import assert from "node:assert/strict";
import { addScene, dropScene, madeBatch, moveScene, newDraft, patchScene, prepared, readDrafts, withShot, withTake } from "./drafts.ts";
import type { Script, ShortVideo } from "./shortsApi.ts";

const say = (...texts: string[]): Script => ({
  title: "T", caption: "", hashtags: [], musicMood: "calm", scenes: texts.map((text) => ({ text, imagePrompt: `picture ${text}`, chunks: [text] })),
});
const texts = (one: Script) => one.scenes.map((s) => s.text).join("");
const shot = (index: number) => ({ index, name: `${index}.jpg`, prompt: "", seed: 0 });
let draft = newDraft("Khmer", say("a", "b", "c"));
draft = { ...draft, byLang: { ...draft.byLang, English: say("x", "y", "z") } };
draft = withTake(withShot(withShot(draft, shot(0)), shot(2)), "English", { index: 2, name: "z.wav", seconds: 1 });

const worded = patchScene(draft, "English", 1, { text: "Y", chunks: [] });
assert.equal(texts(worded.byLang.English) + texts(worded.byLang.Khmer), "xYzabc");
const drawn = patchScene(draft, "English", 1, { imagePrompt: "new" });
assert.deepEqual(Object.values(drawn.byLang).map((one) => one.scenes[1].imagePrompt), ["new", "new"]);

const moved = moveScene(draft, 2, -1);
assert.equal(texts(moved.byLang.Khmer) + texts(moved.byLang.English), "acbxzy");
assert.deepEqual([moved.shots.map((s) => s.index), moved.takes.English[0].index], [[0, 1], 1]);
assert.equal(moveScene(draft, 0, -1), draft);

const less = dropScene(draft, 0);
assert.equal(texts(less.byLang.Khmer) + texts(less.byLang.English), "bcyz");
assert.deepEqual([less.shots, less.takes.English[0].index], [[{ ...shot(2), index: 1 }], 1]);
assert.equal(dropScene(newDraft("Khmer", say("a")), 0).byLang.Khmer.scenes.length, 1);
assert.deepEqual(Object.values(addScene(draft).byLang).map((one) => one.scenes.length), [4, 4]);

assert.deepEqual(prepared(draft)?.shots, ["0.jpg", "", "2.jpg"]);
assert.deepEqual(prepared(newDraft("Khmer", say("a")))?.shots, []);
assert.equal(prepared(undefined), null);

assert.deepEqual(readDrafts(JSON.stringify({ one: draft })), { one: draft });
assert.deepEqual([readDrafts(null), readDrafts("{"), readDrafts('{"a":{}}'), readDrafts('{"a":null}')], [{}, {}, {}, {}]);
const video = (id: string, script: Script, over: object = {}) => ({ id, title: script.title, project: `p${id}`, shots: [shot(0)], takes: [], request: { idea: "forest", script }, ...over }) as unknown as ShortVideo;
const back = madeBatch([video("r-1-1", say("ក"), { language: "Khmer" }), video("r-1-2", say("x"), { language: "English" }), video("r-2-1", say("ខ"), { language: "Khmer" }), video("r-2-2", say("y", "z"), { language: "English" })]);
assert.deepEqual([back.ideas, back.languages], [["forest", "forest (2)"], ["Khmer", "English"]]);
assert.deepEqual(back.drafts.forest.voices, { Khmer: "pr-1-1", English: "pr-1-2" });
assert.deepEqual(Object.keys(back.drafts["forest (2)"].byLang), ["Khmer"], "one with other scenes is left out");
const old = madeBatch([video("r-1", say("ក"), { request: { script: say("ក") } }), { id: "r-2", title: "No script" } as ShortVideo]);
assert.deepEqual([old.ideas, old.languages, Object.keys(old.drafts)], [["T", "No script"], ["Khmer"], ["T"]]);
console.log("a batch's scripts: all good");
