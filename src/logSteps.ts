/**
 * An engine log, sorted into the steps of making a video.
 *
 * The engine sends one plain line at a time and never says which step a line
 * belongs to, so it is worked out here from the words. A line nobody planned
 * for stays with the step before it: nothing is ever dropped.
 */

export type LogStepKey =
  | "start"
  | "outline"
  | "script"
  | "retell"
  | "pictures"
  | "voice"
  | "plan"
  | "build"
  | "check"
  | "frames"
  | "motion"
  | "sound"
  | "finish";

/**
 * `background`: started, not finished, and something else is being done
 * meanwhile. A cartoon's sound is written while its frames are drawn.
 */
export type LogStepState = "done" | "now" | "background" | "stopped" | "paused" | "failed";

export interface LogStep {
  key: LogStepKey;
  lines: string[];
  /** Undefined until two stamped lines have been seen. */
  seconds?: number;
  /** Still going: the time of day `seconds` was right at, in seconds. */
  asOf?: number;
  /** Claude tokens the log itself gives for it: a script, a translation. */
  tokens: number;
  state: LogStepState;
}

/** One video of a list, or one language of a video. */
export interface LogPart {
  /** "1 of 2", when it is one of a list. */
  count: string;
  title: string;
  steps: LogStep[];
  state: LogStepState;
  /** The folder it is being drawn in, which is what its tokens are asked for by. */
  work?: string;
  /** How many frames it will have. */
  frames?: number;
}

const STAMP = /^\[(\d\d):(\d\d):(\d\d)\] ?/;
const HEAD = /^── (?:(\d+ of \d+): )?(.*)$/;
const TOOK = /^ {2}Claude took (\d+) tokens in, (\d+) out$/;
const WORK = /^ {2}working in (data\/work\/\S+)$/;
const FRAMES = /^Animating (\d+) frames/;
const TOOL =
  /^(Read|Write|Edit|MultiEdit|Bash|BashOutput|Glob|Grep|LS|Skill|Agent|Monitor|KillShell|ScheduleWakeup|ToolSearch|Task\w*|Todo\w*|Web\w+|mcp__\w+)(?:: (.*))?$/;

/** The engine's own lines, which are the same words every time. */
const SAID: [RegExp, LogStepKey][] = [
  [/^Planning \d/, "outline"],
  [/^Writing a |^ {2}part \d+\/\d+/, "script"],
  [/^Reading the beat sheet|^No beat sheet|^Now the .* voice|^Writing \d+ lines|^Reusing the \d+ lines/, "script"],
  [/^Saying it in |^Translating /, "retell"],
  [/^Generating \d+ images|^Using the \d+ pictures|^ {2}image \d+\//, "pictures"],
  [/^Speaking |^The voiceover is|^Timed \d+ captions|^ {2}scene \d+\/|^\d+ lines of |caption cues/, "voice"],
  [/^Setting up the render engine|^The render engine is already|^Animating \d|^Carrying on: |^Making a .* skill|^Planning the scenes|^The scenes are planned/, "plan"],
  [/^Checking every scene/, "check"],
  [/^Animating scenes|^Stitch/, "motion"],
  [/^Drawing it at /, "frames"],
  [/^Making the music|^Re-making the music|^Made a .* bed|^Laid your music/, "sound"],
  [
    /^Final render|^Thumbnail|^Making the cover|^Covers: |^No cover |^Encoding|^The encode |^The skill finished|^The film is |^Saved to|^Laying the voice|^Done\b/,
    "finish",
  ],
];

/** What Claude says it is about to do, for work its next command does not name. */
function meant(text: string): LogStepKey | undefined {
  if (/full(-size)? (render|frames)|render is running|frames are rendered|minutes left|render to finish/i.test(text))
    return "frames";
  if (/\bsounds?\b|\bmusic\b|\bcues?\b|\beffects\b/i.test(text)) return "sound";
  if (/\bstills?\b|look[- ]check|test frames/i.test(text)) return "check";
  if (/^encoding|on disk\. encoding/i.test(text)) return "finish";
  if (/\bnow the (story|world|cast|page|animation)\b/i.test(text)) return "build";
  return undefined;
}

interface Drawing {
  /** The shot plan is written, or the drawing itself has begun. */
  begun: boolean;
  checked: boolean;
  /** Started by a command of its own and not yet collected. */
  frames: boolean;
}

/** Which step one of Claude's commands belongs to. */
function doing(name: string, what: string, at: Drawing, hint: LogStepKey | undefined): LogStepKey | undefined {
  // Its own copy of the page, drawn when the film is finished.
  if (/cover\.sh|\bcover\/(web|cover\.jpg)/.test(what)) return "finish";
  if (/^(Write|Edit|MultiEdit)$/.test(name)) {
    if (/PLAN\.md$/.test(what)) return "plan";
    if (/\/audio\//.test(what)) return "sound";
    if (/\/web\/|\.html$/.test(what)) return at.checked ? "check" : "build";
    return hint;
  }
  // Until something is written, whatever it opens is reading up: other
  // films' finished pictures and sound are looked at here too.
  if (!at.begun) return "plan";
  if (/finish\.sh|out\/|ffprobe|qa_sheet/.test(what)) return "finish";
  if (name === "Bash" && /render\.mjs frames|work\/logs|ls frames/.test(what)) return "frames";
  if (name === "Bash" && /render\.mjs/.test(what) && !/still/.test(what)) return "frames";
  if (name === "Bash" && /audio\.py|audio\/|sfx/.test(what)) return "sound";
  if (name === "ScheduleWakeup" && at.frames) return "frames";
  if (/still/.test(what)) return at.frames ? "frames" : "check";
  return hint;
}

interface Building {
  count: string;
  title: string;
  steps: Map<LogStepKey, LogStep>;
  now: LogStepKey;
  work?: string;
  frames?: number;
  /** Its last word was that it is finished. */
  over: boolean;
  bad?: "failed" | "paused";
  /** When the frames were started and collected, on the clock. */
  framesFrom?: number;
  framesTo?: number;
}

const stampless = (line: string) => line.replace(STAMP, "");

export function sortLog(all: string[], running: boolean): LogPart[] {
  // A dropped connection has the whole log sent again on top of the first copy.
  const again = STAMP.test(all[0] ?? "") ? all.lastIndexOf(all[0]) : 0;
  const lines = again > 0 ? all.slice(again) : all;

  const open = (count: string, title: string, now: LogStepKey): Building => ({
    count,
    title,
    steps: new Map(),
    now,
    over: false,
  });
  let part = open("", "", "start");
  const parts = [part];
  let drawing: Drawing = { begun: false, checked: false, frames: false };
  /** Inside the skill, where an indented line is Claude's and not the engine's. */
  let skill = false;
  /** Claude's words and what followed them, waiting for the command they announce. */
  let waiting: { line: string; at?: number }[] = [];
  let hint: LogStepKey | undefined;
  /** Frame counts in a row, with nothing from Claude between them. */
  let quiet = 0;
  let day = 0;
  let before = -1;
  /** The step the clock is running on. */
  let timed: { step: LogStep; at?: number } | undefined;

  const put = (key: LogStepKey, line: string, at?: number) => {
    let step = part.steps.get(key);
    if (!step) part.steps.set(key, (step = { key, lines: [], tokens: 0, state: "done" }));
    step.lines.push(line);
    const took = TOOK.exec(stampless(line));
    if (took) step.tokens += +took[1] + +took[2];
    part.now = key;
    if (at === undefined) return;
    if (timed?.at !== undefined) timed.step.seconds = (timed.step.seconds ?? 0) + at - timed.at;
    timed = { step, at };
  };
  const settle = (key: LogStepKey) => {
    for (const one of waiting) put(key, one.line, one.at);
    waiting = [];
    hint = undefined;
  };

  for (const line of lines) {
    const stamp = STAMP.exec(line);
    const said = stamp ? line.slice(stamp[0].length) : line;
    let at: number | undefined;
    if (stamp) {
      const clock = +stamp[1] * 3600 + +stamp[2] * 60 + +stamp[3];
      // Past midnight. Half a day, so two lines a moment out of order are not.
      if (before - clock > 43_200) day += 86_400;
      before = clock;
      at = day + clock;
    }
    if (!said.trim()) continue;

    const head = HEAD.exec(said);
    if (head) {
      settle(part.now);
      const spokenAgain = /: the same film, spoken again/.test(head[2]);
      part = open(head[1] ?? "", head[2].replace(/: the same film, spoken again.*$/, ""), spokenAgain ? "retell" : "script");
      parts.push(part);
      drawing = { begun: false, checked: false, frames: false };
      skill = false;
      timed = undefined;
      continue;
    }

    part.work = WORK.exec(said)?.[1] ?? part.work;
    part.frames = Number(FRAMES.exec(said)?.[1]) || part.frames;
    // Taken up again with frames drawn: the planning is behind it, and what
    // it opens now is for the film and not reading up.
    if (/^Carrying on: \d+ of \d+ frames/.test(said)) drawing.begun = true;
    const own = said.trim();
    const counted = /^ {2}…still rendering frames: \d/.test(said) ? part.steps.get("frames") : undefined;
    if (counted) {
      // The count is the frames' own news, whatever else is being done. After
      // two minutes of nothing but counts, the frames are what is being done.
      quiet += 1;
      if (quiet < 4 && part.now !== "frames") {
        counted.lines.push(line);
      } else {
        settle(part.now);
        put("frames", line, at);
      }
      continue;
    }
    quiet = 0;
    const tool = said.startsWith("  ") ? TOOL.exec(own) : null;
    if (tool) {
      const [, name, what = ""] = tool;
      const key = doing(name, what, drawing, hint) ?? part.now;
      settle(key);
      put(key, line, at);
      skill = true;
      if (key === "build" || /PLAN\.md$/.test(what)) drawing.begun = true;
      if (key === "check") drawing.checked = true;
      if (key === "frames" && !drawing.frames) {
        drawing.frames = true;
        part.framesFrom = at;
      }
      if (key === "finish" && drawing.frames) {
        part.framesTo ??= at;
      }
      part.over = false;
      continue;
    }

    const known = SAID.find(([words]) => words.test(said))?.[1];
    if (known && !(skill && said.startsWith("  "))) {
      settle(part.now);
      if (/^Animating \d|^Making a .* skill/.test(said)) skill = true;
      if (/^The skill finished/.test(said)) {
        skill = false;
        if (drawing.frames) part.framesTo ??= at;
      }
      put(known, line, at);
      part.over = /^Done\b|^The skill finished/.test(said);
      if (part.over) part.bad = part.bad === "failed" ? "failed" : undefined;
      continue;
    }

    if (/^Paused\b|usage limit stopped/i.test(said)) part.bad = "paused";
    else if (/^Failed\b|^ {2}.* did not come out: /.test(said)) part.bad = "failed";

    const waitingStill = own.startsWith("…still ");
    if (skill && said.startsWith("  ") && !waitingStill) {
      waiting.push({ line, at });
      if (drawing.begun) hint = meant(own) ?? hint;
    } else if (waiting.length) {
      waiting.push({ line, at });
    } else {
      put(part.now, line, at);
    }
  }
  settle(hint ?? part.now);

  const last = parts[parts.length - 1];
  const live = running && !last.bad;
  return parts
    .filter((one) => one.steps.size > 0 || (one === last && live))
    .map((one) => {
      const end = one === last;
      const state: LogStepState = one.bad ?? (!end || one.over ? "done" : "stopped");
      // Being written, with nothing said about it yet.
      if (!one.steps.size) one.steps.set(one.now, { key: one.now, lines: [], tokens: 0, state: "now" });
      const frames = one.steps.get("frames");
      if (frames && one.framesFrom !== undefined) {
        const until = one.framesTo ?? (end ? day + before : undefined);
        if (until !== undefined) frames.seconds = until - one.framesFrom;
      }
      const steps = [...one.steps.values()].map((step): LogStep => {
        const asOf = before < 0 ? undefined : before;
        if (step.key === one.now) return end && live ? { ...step, state: "now", asOf } : { ...step, state };
        const drawingStill = step === frames && one.framesFrom !== undefined && one.framesTo === undefined;
        return drawingStill && end && live ? { ...step, state: "background", asOf } : { ...step, state: "done" };
      });
      return { count: one.count, title: one.title, steps, state: end && live ? "now" : state, work: one.work, frames: one.frames };
    });
}

/** One count of the frames drawn, and when it was taken, in ms. */
export interface Count {
  at: number;
  frames: number;
}

/**
 * Seconds until the last frame, at the speed between two counts.
 *
 * Nothing until they are a minute apart: frames land four at a time, and a
 * guess made from the first few swings by the hour.
 */
export function left(first: Count, now: Count, all: number): number | undefined {
  const seconds = (now.at - first.at) / 1000;
  const drawn = now.frames - first.frames;
  return seconds < 60 || drawn < 8 ? undefined : ((all - now.frames) * seconds) / drawn;
}

/**
 * How long a step has been going at `time`, by the clock on the wall.
 *
 * The log's stamps are times of day with no date, so midnight is stepped
 * over, and a clock a moment behind the last line adds nothing.
 */
export function going(step: LogStep, time: Date): number {
  const clock = time.getHours() * 3600 + time.getMinutes() * 60 + time.getSeconds();
  const more = step.asOf === undefined ? 0 : (clock - step.asOf + 86_400) % 86_400;
  return (step.seconds ?? 0) + (more > 43_200 ? 0 : more);
}

/** 45s, 12m 05s, 1h 13m. */
export function took(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

/** The same with its seconds past the hour, for a clock that is seen to move. */
export const ticking = (seconds: number) =>
  seconds < 3600 ? took(seconds) : `${took(seconds)} ${String(Math.floor(seconds % 60)).padStart(2, "0")}s`;
