/** The live log, sorted into steps. Run by `npm test`. */
import assert from "node:assert/strict";
import process from "node:process";

import { going, left, sortLog, ticking, took, type LogPart } from "./logSteps.ts";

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
const steps = (part: LogPart) => part.steps.map((s) => `${s.key}:${s.state}`).join(" ");
const W = "/w/data/work/cartoon/a-1";

/** A real cartoon list, cut down. */
const FILM = [
  "[12:27:25] 2 cartoons, one idea each, in order.",
  "[12:27:25] ",
  "[12:27:25] ── 1 of 2: No window in the kitchen",
  '[12:27:25]   "Title" — using the script you read, not a new one',
  "[12:27:25] Speaking 2 lines…",
  "[12:28:01]   1. 4.44s  one",
  "[12:33:04] The voiceover is 98.97s.",
  "[12:33:04]   260 caption cues, one word at a time — burned in as the film is encoded.",
  "[12:33:04] Setting up the render engine…",
  "[12:33:04] Animating 2969 frames to the voice — this is the long part.",
  "[12:33:09]   Skill",
  "[12:33:18]   Now read the kit's current world/story/cast files.",
  `[12:33:19]   Read: ${W}/web/story.ts`,
  "[12:33:46]   Read: /w/data/work/cartoon/b-1/out/qa_sheet.jpg",
  "[12:36:55]   Writing the shot plan first.",
  `[12:37:26]   Write: ${W}/work/PLAN.md`,
  "[12:38:36]   Now the story timeline: shots, cameras, lens.",
  "[12:39:09]   …still planning the shots — 5m 30s",
  `[12:39:40]   Write: ${W}/web/story.ts`,
  "[12:47:22]   The bundle builds. Rendering the look-check stills.",
  '[12:47:25]   Bash: python3 -c " P0=[0,143]',
  `[12:48:11]   Read: ${W}/stills/sheet_a.jpg`,
  `[12:49:00]   Edit: ${W}/web/cast.ts`,
  "[12:52:07]   The look check is done. Starting the full render: 2969 frames.",
  "[12:52:08]   Bash: mkdir -p work/logs && nohup node tools/render.mjs frames 0-742",
  "[12:53:13]   The render will take about an hour. Meanwhile I'll write the sound cues.",
  '[12:53:14]   Bash: grep -n "^def " audio/sfx_gen.py',
];
const WAITED = [
  '[12:57:53]   Bash: while pgrep -f "tools/render.mjs frames" >/dev/null; do sleep 30; done',
  `[12:58:03]   Read: ${W}/stills/sheet_full.jpg`,
  "[14:15:35]   All 2969 frames are on disk. Encoding the film.",
  "[14:15:36]   Bash: bash tools/finish.sh",
];
const ENDED = ["[14:20:00] The skill finished after 107m", "[14:20:05] Done: a.mp4", "[14:20:05]   it cost $4"];

check("a film goes through its steps in order, and no line is lost", () => {
  const got = sortLog([...FILM, ...WAITED, ...ENDED], false);
  assert.equal(got.length, 2);
  assert.equal(got[1].count, "1 of 2");
  assert.equal(got[1].title, "No window in the kitchen");
  assert.equal(
    steps(got[1]),
    "script:done voice:done plan:done build:done check:done frames:done sound:done finish:done",
  );
  const kept = got.flatMap((p) => p.steps.flatMap((s) => s.lines)).length;
  assert.equal(kept, FILM.length + WAITED.length + ENDED.length - 2); // the blank and the heading
});
check("frames drawn while the sound is written are not called done", () => {
  const [, film] = sortLog(FILM, true);
  assert.match(steps(film), /frames:background sound:now$/);
});
check("frames are timed on the clock, not by who spoke", () => {
  const [, film] = sortLog([...FILM, ...WAITED], true);
  const frames = film.steps.find((s) => s.key === "frames")!;
  assert.equal(frames.state, "done");
  assert.equal(took(frames.seconds!), "1h 23m");
});
check("another film's pictures, opened while planning, are planning", () => {
  const [, film] = sortLog(FILM, true);
  assert.ok(film.steps.find((s) => s.key === "plan")!.lines.some((l) => l.includes("qa_sheet")));
});
check("words go with the command they announce", () => {
  const [, film] = sortLog(FILM, true);
  assert.match(film.steps.find((s) => s.key === "build")!.lines[0], /Now the story timeline/);
});
check("the next film opens on its script before a word is said", () => {
  const got = sortLog([...FILM, ...WAITED, ...ENDED, "[14:20:06] ── 2 of 2: Next"], true);
  assert.equal(got[1].state, "done");
  assert.equal(steps(got[2]), "script:now");
});
check("a second language is a part of its own", () => {
  const got = sortLog(
    [...FILM, ...WAITED, ...ENDED, "[14:20:06] ── English: the same film, spoken again (1 of 1)",
      "[14:20:07] Translating 24 lines into English…", "[14:20:20] Speaking 24 lines…"], true);
  assert.equal(got[2].title, "English");
  assert.equal(steps(got[2]), "retell:done voice:now");
});
check("a short", () => {
  const short = [
    "[10:00:00] Generating 2 images…", "[10:00:20]   image 2/2 (local)", "[10:00:21] Speaking 2 scenes with x…",
    "[10:00:30]   scene 2/2: 4.0s of speech", "[10:00:31] Timed 9 captions across 8.0s", "[10:00:32] Animating scenes…",
    "[10:00:50] Stitched 2 scenes into 8.0s", "[10:00:51] Made a calm bed, 14 dB under", "[10:00:52] Final render…",
  ];
  assert.equal(steps(sortLog(short, true)[0]), "pictures:done voice:done motion:done sound:done finish:now");
  assert.equal(sortLog([...short, "[10:01:00] Done in 60s: a.mp4"], false)[0].state, "done");
  assert.equal(sortLog(short, false)[0].state, "stopped");
});
check("a video of a list that failed says so, and the next carries on", () => {
  const got = sortLog(["[10:00:00] ── 1 of 2: a", "[10:00:01] Generating 2 images…",
    "[10:00:02]   1 of 2 did not come out: no", "[10:00:03] ── 2 of 2: b", "[10:00:04] Generating 2 images…"], true);
  assert.deepEqual(got.map((p) => p.state), ["failed", "now"]);
});
check("paused is not failed", () => {
  const got = sortLog([...FILM, "[13:00:00] ", "[13:00:00] Paused. 40 drawn frames are saved."], false);
  assert.equal(got[1].state, "paused");
});
check("the log says what a script took, and where the film is drawn", () => {
  const got = sortLog(["[10:00:00] ── 1 of 1: a", "[10:00:00] Writing a 60s script — about 90 words.",
    "[10:00:09]   Claude took 1000 tokens in, 200 out", "[10:00:20]   Claude took 10 tokens in, 2 out",
    "[10:00:21] Animating 9 frames to the voice", "[10:00:21]   working in data/work/cartoon/a-1"], true);
  assert.equal(got[0].steps[0].tokens, 1212);
  assert.equal(got[0].steps[1].tokens, 0);
  assert.equal(got[0].work, "data/work/cartoon/a-1");
  assert.equal(got[0].frames, 9);
});
check("a film taken up again part drawn goes straight to its frames", () => {
  const got = sortLog(["[15:30:00] ── 2 of 2: a", "[15:30:01] Carrying on: 270 of 2433 frames are already drawn and will not be drawn again.",
    "[15:30:01] Animating 2433 frames to the voice — this is the long part.", "[15:30:01]   working in data/work/cartoon/a-2",
    "[15:30:20]   Bash: ls frames | wc -l", "[15:30:30]   Bash: nohup node tools/render.mjs frames 0-608 > logs/a.log &"], true);
  assert.equal(steps(got[0]), "plan:done frames:now");
  assert.equal(got[0].frames, 2433);
});
check("a step still going is timed to now, and a finished one is not", () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 0, 1, h, m, s);
  const [, film] = sortLog(FILM, true);
  const [frames, sound] = film.steps.slice(-2);
  assert.equal(going(sound, at(12, 53, 24)), going(sound, at(12, 53, 14)) + 10);
  assert.equal(going(frames, at(12, 53, 24)), 76); // since 12:52:08
  assert.equal(going(sound, at(12, 53, 13)), going(sound, at(12, 53, 14)));
  assert.ok(film.steps.slice(0, -2).every((s) => s.asOf === undefined));
  const [late] = sortLog(["[23:59:50] Speaking 2 lines…"], true);
  assert.equal(going(late.steps[0], at(0, 0, 5)), 15);
  assert.equal(ticking(4985), "1h 23m 05s");
});
check("frame counts go under the frames, which take over once Claude is only waiting", () => {
  const count = (n: number) => `[12:5${3 + n}:44]   …still rendering frames: ${n}0 of 2969 done, 9 left — 1m 00s`;
  const [, busy] = sortLog([...FILM, count(1), count(2)], true);
  assert.match(steps(busy), /frames:background sound:now$/);
  assert.equal(busy.steps.at(-2)!.lines.filter((l) => l.includes("…still")).length, 2);
  const [, idle] = sortLog([...FILM, count(1), count(2), count(3), count(4)], true);
  assert.match(steps(idle), /frames:now sound:done$/);
  assert.equal(idle.steps.at(-2)!.lines.filter((l) => l.includes("…still")).length, 4);
});
check("time left is only guessed from a minute's worth of frames", () => {
  const from = { at: 0, frames: 100 };
  assert.equal(left(from, { at: 30_000, frames: 115 }, 400), undefined);
  assert.equal(left(from, { at: 120_000, frames: 100 }, 400), undefined);
  assert.equal(left(from, { at: 120_000, frames: 160 }, 400), 480);
});
check("a log sent twice after a dropped line is shown once", () => {
  assert.deepEqual(sortLog([...FILM, ...FILM], true), sortLog(FILM, true));
});
check("past midnight", () => {
  const got = sortLog(["[23:59:50] Speaking 2 lines…", "[00:00:10] The voiceover is 9s."], true);
  assert.equal(got[0].steps[0].seconds, 20);
});
console.log(`${ok} passed`);
