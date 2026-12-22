/**
 * Cartoons.
 *
 * An idea in a box, and a finished animated short at the other end: flat
 * bean-head characters in a painted 3D world with ink outlines, a gliding
 * camera and depth of field, cut to a voice this machine speaks.
 *
 * The order is the thing. Everywhere else a video is drawn and then narrated,
 * and the narration is squeezed or stretched to fit the shots. Here the voice
 * is recorded first, every line measured, and the picture built to those
 * measurements — so nothing is ever sped up to fit, and each reaction lands
 * on its word. It is also why this page shows the script before it speaks it:
 * the script is the timing, so it is the last cheap moment to change anything.
 *
 * The animation itself is written by the cartoon-audio-short skill, working
 * in the render kit at shorts-studio/kit/cartoon. That takes a long time —
 * several seconds a frame on this machine, so an hour or more of rendering
 * for twenty-five seconds of film, on top of the time it spends building the
 * world. The form says so, because somebody who does not know that will think
 * it has hung.
 *
 * Because drawing is what costs, more than one language does not cost more
 * drawing. The first language is drawn; the rest are spoken again and cut
 * from the same frames, each line's shot stretched to that line's new length
 * so the picture still lands on the words. That takes minutes, not another
 * afternoon, and the trade is that a shot plays a little faster or slower
 * than it was drawn to. See shorts-studio/server/cartoonLanguages.ts.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Block } from "./Block";
import { CastDialog } from "./CastDialog";
import { CastFull, FullIcon } from "./CastFull";
import { Publish } from "./Publish";
import { SaveFolder } from "./SaveFolder";
import { Sheet } from "./Sheet";
import { VoiceRow, useVoiceSettings } from "./VoiceDialog";
import { cartoonForYoutube, sameList } from "./youtube";
import {
  cartoonPath,
  cartoonUrl,
  castImage,
  deleteCartoon,
  deleteCast,
  discardCartoon,
  discardCartoonBatch,
  eventsUrl,
  getAllowance,
  getCartoons,
  getCast,
  getUnfinishedCartoons,
  renameCast,
  pauseJob,
  resumeCartoon,
  resumeCartoonBatch,
  setAutoResume,
  startCartoon,
  startCartoonBatch,
  previewCharacter,
  writeCartoonScript,
  type CartoonItem,
  type CastEntry,
  type MusicLevel,
  type Spent,
  type SpentStep,
  type UnfinishedBatch,
  type UnfinishedCartoon,
} from "./shortsApi";

/** The same list the other pages offer, in the same order. Khmer first: it is
 *  what this studio is for, and it is what a blank choice means. */
const LANGUAGES = ["Khmer", "English", "Thai", "Vietnamese", "French", "Chinese"];

/**
 * The channel's standing character, when the box is left empty.
 *
 * What he looks like belongs to the engine and does not change with the name:
 * a channel is recognised by a silhouette rather than by a caption. A look of
 * the person's own is `appearance`, and the engine keeps that one the same
 * from film to film too.
 */
const DEFAULT_CHARACTER = "Pu Mao (ពូម៉ៅ)";

/** Words a second, spoken — the same figure the engine sizes a script by. */
const WORDS_PER_SECOND = 3.7;

/** The lengths worth offering. Under fifteen there is no room for a twist. */
const LENGTHS = [15, 20, 25, 30, 45, 60, 75, 90];

/*
 * How long this will actually take, measured rather than guessed.
 *
 * Across six finished films on this machine the frames came out at between
 * 36 and 54 a minute, and everything that is not a frame — the plan, the
 * world, the still checks, the sound, the encode — came to roughly half an
 * hour whatever the length. Those two numbers are what make a ninety-second
 * film a different proposition from a twenty-second one, and the page said
 * "an hour or more" to both until the longer lengths existed.
 */
const FRAMES_A_MINUTE = 45;
const OVERHEAD_MINUTES = 25;
/** Films land a little longer than they were asked for: 1.08x to 1.13x so far. */
const OVERSHOOT = 1.1;

/** What one film of this length costs, in minutes, frames and overhead both. */
const minutesFor = (seconds: number) =>
  (seconds * OVERSHOOT * 30) / FRAMES_A_MINUTE + OVERHEAD_MINUTES;

function inWords(minutes: number): string {
  const rounded = Math.round(minutes / 5) * 5;
  if (rounded < 60) return `about ${rounded} minutes`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  const name = hours === 1 ? "an hour" : `${hours} hours`;
  return rest ? `about ${name} and ${rest} minutes` : `about ${name}`;
}

const howLong = (seconds: number) => inWords(minutesFor(seconds));

/**
 * What a whole list costs.
 *
 * Not `howLong(seconds * count)`, which was the first thing this said and was
 * wrong by hours: the half-hour of planning a world, checking stills, making
 * the sound and encoding is paid once *per film*, not once for the list. Five
 * twenty-five-second films are not one film of two minutes five.
 */
const howLongAll = (seconds: number, count: number) => inWords(count * minutesFor(seconds));

/**
 * How loud the music and effects sit under the narration.
 *
 * Normal is a standard narration bed and is where this should be left. The
 * kit shipped at something far louder, read off a reference channel whose
 * narrator cuts through anything, and on a real film it buried the voice.
 * Whatever is chosen, the music steps back further while anyone is speaking.
 */
const MUSIC: { key: MusicLevel; label: string; note: string }[] = [
  { key: "off", label: "Off", note: "Effects only — no music at all." },
  { key: "quiet", label: "Quiet", note: "Barely there. For a film that is all explanation." },
  { key: "normal", label: "Normal", note: "A bed well under the voice. Where this should be left." },
  { key: "loud", label: "Loud", note: "Forward. Only for a film with little talking in it." },
];

/**
 * Where the spoken words sit, or that there are none.
 *
 * One row of three rather than a switch and a position: a cartoon is drawn
 * around its captions — the world is composed to leave that strip clear
 * before a frame is rendered — so this is one decision made once, not a
 * toggle and a tweak. It is also why it cannot be changed on a finished film.
 */
const CAPTION_PLACES: { key: "off" | "bottom" | "middle"; label: string; note: string }[] = [
  { key: "off", label: "Off", note: "No words on the picture." },
  {
    key: "bottom",
    label: "Bottom",
    note: "Along the bottom, just above TikTok's own caption and buttons.",
  },
  {
    key: "middle",
    label: "Middle",
    note: "Across the centre of the picture. The film is composed around them, with faces kept out of that strip.",
  },
];

const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Khmer writes no spaces between words.
 *
 * So counting whitespace in a Khmer script measures nothing: three real
 * sentences came back as "5 words · about 1s spoken" beside a 25s film. The
 * spaces that are there separate phrases, not words, and there is no honest
 * word count to be had without a dictionary.
 */
const inKhmer = (text: string) => /[\u1780-\u17ff]/.test(text);

/**
 * Sentences, which are what this page actually wants to say.
 *
 * One sentence becomes one shot, so it is the useful number either way — and
 * unlike a word count it means the same thing in every language this studio
 * speaks. The Khmer full stop (។) ends a sentence just as a full stop does.
 */
const countSentences = (text: string) =>
  text
    .split(/[\u17d4.!?\n]+/)
    .map((one) => one.trim())
    .filter(Boolean).length;

/**
 * How long a script will take to say, or nothing when that cannot be known.
 *
 * Deliberately returns nothing rather than a number for Khmer: the voice
 * measures every line as it speaks it, so a guess here buys nothing, and a
 * wrong guess beside "25 seconds" reads as the engine being confused about
 * the film it is making.
 */
function sizeOf(text: string, asked: number): string {
  const shots = countSentences(text);
  const shotsSaid = `${shots} sentence${shots === 1 ? "" : "s"}, one shot each`;
  if (inKhmer(text)) return `${shotsSaid} — the voice decides the exact length as it speaks it`;
  const words = countWords(text);
  const runs = words / WORDS_PER_SECOND;
  const drift = asked > 0 ? (runs - asked) / asked : 0;
  return (
    `${words} words · about ${runs.toFixed(0)}s spoken · ${shotsSaid}` +
    (Math.abs(drift) > 0.15 ? ` — ${drift > 0 ? "longer" : "shorter"} than the ${asked}s you asked for` : "")
  );
}

/** This page's own settings, kept apart from every other page's. */
function useKept<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(`cartoon.${key}`);
      return saved === null ? fallback : (JSON.parse(saved) as T);
    } catch {
      return fallback;
    }
  });
  return [
    value,
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(`cartoon.${key}`, JSON.stringify(next));
      } catch {
        /* a private window: the setting just will not last */
      }
    },
  ];
}

/**
 * What the languages list starts as, for somebody who already had one chosen.
 *
 * The single "Spoken in" box became a list. Reading the old setting as the
 * first entry means a choice made before this existed survives, instead of
 * quietly reverting to Khmer for somebody who had chosen English.
 */
function firstLanguages(): string[] {
  try {
    const before = localStorage.getItem("cartoon.language");
    if (before !== null) {
      const one = JSON.parse(before) as string;
      if (typeof one === "string" && one.trim()) return [one];
    }
  } catch {
    /* storage off: the default below is fine */
  }
  return [LANGUAGES[0]];
}

/** Tokens as somebody says them: 3.4M, 812k, 420. */
const inTokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n));

/**
 * What a film cost, in one line.
 *
 * The same wording the engine logs, so the log, the result panel and the
 * library cannot drift into describing one number three ways. The percentage
 * is measured rather than converted — see the engine's allowance.ts — which
 * is why it can be missing, and why a film that ran across a reset says so
 * instead of naming a share it cannot stand behind.
 */
function costSaid(spent: Spent | undefined): string {
  if (!spent) return "";
  const tokens = `${inTokens(spent.inTokens + spent.outTokens)} tokens`;
  if (spent.spannedReset) return `${tokens}, spread over more than one 5-hour session`;
  if (spent.percent === undefined) return tokens;
  const share = spent.percent >= 10 ? Math.round(spent.percent) : Number(spent.percent.toFixed(1));
  return `${tokens}, ${share}% of a 5-hour session`;
}

/** How many films like this one fit in a single window. */
const fitInAWindow = (spent: Spent | undefined) =>
  spent?.percent && spent.percent > 0 && !spent.spannedReset ? Math.floor(100 / spent.percent) : 0;

/**
 * The same cost, to be read at a glance: a ring filled to the share of one
 * five-hour session, coloured by how heavy that is.
 *
 * A film that ran past a reset has no share to fill a ring with, so it gets a
 * ring in two halves and the words — never a made-up number.
 */
function CostGauge({ spent }: { spent: Spent }) {
  const tokens = `${inTokens(spent.inTokens + spent.outTokens)} tokens`;
  const share = spent.spannedReset ? undefined : spent.percent;
  const level = share === undefined ? "none" : share < 34 ? "light" : share < 67 ? "medium" : "heavy";
  const said =
    share === undefined ? "" : share < 1 ? "Under 1%" : `${Math.round(share)}%`;
  const title =
    share !== undefined
      ? `While this was being made, ${said} of one 5-hour Claude session was used. ` +
        "Anything else using Claude at the same time is counted in that too."
      : spent.spannedReset
        ? "The 5-hour limit reset while this was being made, so it used part of more than one session."
        : "How much of a session this used could not be measured.";
  return (
    <span className={`cost ${level}`} title={title}>
      {(share !== undefined || spent.spannedReset) && (
        <svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
          <circle className="cost-track" cx="18" cy="18" r="14.5" pathLength={100} />
          <circle
            className="cost-fill"
            cx="18"
            cy="18"
            r="14.5"
            pathLength={100}
            strokeDasharray={
              share === undefined ? "38 12" : `${Math.max(3, Math.min(100, share))} 100`
            }
          />
        </svg>
      )}
      <span className="cost-text">
        {share !== undefined ? (
          <strong>
            {said} <i>of a session</i>
          </strong>
        ) : spent.spannedReset ? (
          <strong>Across 2+ sessions</strong>
        ) : null}
        <span>{tokens}</span>
      </span>
    </span>
  );
}

/** What each step is called, and what is in it. */
const STEP_SAID: Record<SpentStep["key"], [name: string, what: string]> = {
  plan: ["Planning", "Reading the script and tools, planning the shots"],
  build: ["Drawing characters and scenes", "Writing the world, the cast and their movement"],
  check: ["Checking test pictures", "Looking at sample frames for mistakes"],
  frames: ["Rendering the frames", "Starting the render and waiting on it"],
  sound: ["Music and sound effects", "Writing and mixing the sound under the voice"],
  finish: ["Putting the film together", "Encoding and the last check"],
  other: ["Earlier attempts", "Counted, but the record of which step is gone"],
};

/**
 * Where a film's tokens went, one line a step.
 *
 * The voice is listed at nought because it is the step people expect to find
 * here: it is made on this computer and takes no Claude at all.
 */
function CostDetail({ spent, id }: { spent: Spent; id: string }) {
  const total = spent.inTokens + spent.outTokens;
  const rows = [
    { key: "voice", name: "Voice", what: "Spoken on this computer, no Claude tokens", tokens: 0, turns: 0 },
    ...(spent.steps ?? []).map((s) => ({
      key: s.key as string,
      name: STEP_SAID[s.key]?.[0] ?? s.key,
      what: STEP_SAID[s.key]?.[1] ?? "",
      tokens: s.inTokens + s.outTokens,
      turns: s.turns,
    })),
  ];
  const most = Math.max(1, ...rows.map((r) => r.tokens));
  return (
    <div className="cost-detail" id={id}>
      <ul>
        {rows.map((r) => {
          const share = total ? (r.tokens / total) * 100 : 0;
          return (
            <li key={r.key}>
              <span className="cost-step">
                <strong>{r.name}</strong>
                <span>{r.what}</span>
              </span>
              <span className="cost-bar" aria-hidden="true">
                <i style={{ width: `${(r.tokens / most) * 100}%` }} />
              </span>
              <span className="cost-num" title={`${r.tokens.toLocaleString()} tokens over ${r.turns} replies`}>
                <strong>{inTokens(r.tokens)}</strong>
                <span>{share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p>
        {spent.reread
          ? `${inTokens(spent.reread)} of the ${inTokens(total)} is Claude re-reading its own work, which it does before every reply. It wrote ${inTokens(spent.outTokens)} new tokens. `
          : ""}
        Writing the script and translating are not counted here.
      </p>
    </div>
  );
}

/** A time, with the day on it only when it is not today. */
function when(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} at ${time}`;
}

/** A size a person can judge. A part-drawn film is gigabytes of frames. */
const inGb = (bytes: number) => {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  // Rounding a small folder to "0 MB" reads as a bug rather than as a number.
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
};

/**
 * The most ideas one list may hold.
 *
 * Ten ninety-second films is about twenty hours of drawing across several
 * allowance windows. The engine enforces the same number; this is so the Add
 * button can stop before it, with a reason, rather than letting somebody
 * build a list the engine will quietly cut.
 */
const MOST_IDEAS = 10;

/**
 * One film in the making: its idea, and its script once there is one.
 *
 * One array of these rather than a list of ideas beside a list of scripts,
 * because the two have to stay paired through adding a row, deleting the
 * third one, and reordering nothing. Two arrays kept in step by index is the
 * kind of thing that works until somebody removes a row.
 */
interface Draft {
  idea: string;
  title: string;
  script: string;
}

const emptyDraft = (): Draft => ({ idea: "", title: "", script: "" });

/** The rows that are actually films: a blank box is a box, not an idea. */
const realDrafts = (drafts: Draft[]) => drafts.filter((one) => one.idea.trim());

/**
 * What a list started as, for somebody who had typed ideas into the old box.
 *
 * The first version of this was one textarea, one idea a line. Reading that
 * back as rows means ideas typed before this existed are still there rather
 * than silently thrown away by a new setting name.
 */
function firstDrafts(): Draft[] {
  try {
    const before = localStorage.getItem("cartoon.ideas");
    if (before !== null) {
      const text = JSON.parse(before) as string;
      const rows = String(text ?? "")
        .split("\n")
        .map((line) => line.replace(/^\s*(?:[-*\u2022\u2013]|\d+[.)])\s+/, "").trim())
        .filter(Boolean)
        .map((idea) => ({ ...emptyDraft(), idea }));
      if (rows.length) return rows;
    }
  } catch {
    /* storage off: an empty row is the right start anyway */
  }
  return [emptyDraft()];
}

/**
 * How long until a moment, in the words somebody would use for a wait.
 *
 * Beside the clock time rather than instead of it: "02:40" answers "can I go
 * to bed", and "in 4h 12m" answers "is this worth waiting up for". They are
 * different questions and a stopped film raises both.
 */
function untilWhen(ms: number, from: number): string {
  const minutes = Math.round((ms - from) / 60_000);
  if (minutes <= 1) return "any moment now";
  if (minutes < 60) return `in ${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `in ${hours}h ${rest}m` : `in ${hours} hour${hours > 1 ? "s" : ""}`;
}

/** The languages of an unfinished film that are still to make. */
const stillToMake = (item: UnfinishedCartoon) =>
  item.extras.filter((name) => !item.done.includes(name));

/**
 * What survived, in one line.
 *
 * The point of the line is to answer the only question worth asking about an
 * unfinished film: is carrying it on worth it, or is it cheaper to start
 * again? So it says what is already drawn rather than what went wrong.
 */
function survived(item: UnfinishedCartoon): string {
  const bits: string[] = [];
  if (item.stage === "animation") {
    bits.push(
      item.drawn
        ? `${item.drawn.toLocaleString()} of ${item.frames.toLocaleString()} frames drawn`
        : "spoken and timed — the drawing had not reached a frame",
    );
  } else {
    const left = stillToMake(item);
    bits.push(left.length ? `drawn and saved · ${left.join(", ")} left to speak` : "drawn and saved");
  }
  bits.push(`${inGb(item.bytes)} kept`);
  // "Stopped" over a film the person put down themselves reads like a fault
  // report for something they did on purpose.
  bits.push(`${item.stopped?.why === "paused" ? "paused" : "stopped"} ${when(item.updated)}`);
  return bits.join(" · ");
}

export default function Cartoon() {
  const { voice, read, energy, master, pace } = useVoiceSettings();

  const [idea, setIdea] = useKept("idea", "");
  /** One film from one idea, or a list of ideas and a film for each. */
  const [several, setSeveral] = useKept("several", false);
  const [drafts, setDrafts] = useKept<Draft[]>("drafts", firstDrafts());
  /** Which script is being read, when there is more than one. */
  const [tab, setTab] = useState(0);
  /** Which of them is being written, so a long wait says where it is. */
  const [writeAt, setWriteAt] = useState(0);
  const [character, setCharacter] = useKept("character", "");
  const [appearance, setAppearance] = useKept("appearance", "");
  /** The drawing picked from the list. Empty means whoever the words give. */
  const [cast, setCast] = useKept("cast", "");
  /** Everybody drawn so far. Null until the engine has said. */
  const [people, setPeople] = useState<CastEntry[] | null>(null);
  /** Whether the list of them is open. */
  const [casting, setCasting] = useState(false);
  const closeCast = useCallback(() => setCasting(false), []);
  /** Whether the previewed character fills the window. */
  const [big, setBig] = useState(false);
  const closeBig = useCallback(() => setBig(false), []);
  /** Whether a character is being drawn. */
  const [drawing, setDrawing] = useState(false);
  const [seenError, setSeenError] = useState("");
  const [seconds, setSeconds] = useKept("seconds", 25);
  const [langs, setLangs] = useKept<string[]>("langs", firstLanguages());
  const [music, setMusic] = useKept<MusicLevel>("music", "normal");
  const [captions, setCaptions] = useKept("captions", true);
  const [captionsAt, setCaptionsAt] = useKept<"bottom" | "middle">("captionsAt", "bottom");
  const [saveTo, setSaveTo] = useKept("saveTo", "");
  const [title, setTitle] = useKept("title", "");
  const [script, setScript] = useKept("script", "");

  const [writing, setWriting] = useState(false);
  const [running, setRunning] = useState(false);
  const [job, setJob] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [made, setMade] = useState<CartoonItem | null>(null);
  const [items, setItems] = useState<CartoonItem[]>([]);
  /** Set when the last run was put down on purpose, rather than going wrong. */
  const [restingNote, setRestingNote] = useState("");

  /** Films that were cut off part way and can be carried on. */
  const [open, setOpen] = useState<UnfinishedCartoon[]>([]);
  /** Lists of ideas part way through, which outlive any one run. */
  const [lists, setLists] = useState<UnfinishedBatch[]>([]);
  /** Whether the engine carries stopped films on by itself. */
  const [auto, setAuto] = useState(false);
  /** How much of the five-hour allowance was gone, when anything last looked. */
  const [allowance, setAllowance] = useState<{
    used: number | null;
    resets: number | null;
    at: number | null;
  }>({ used: null, resets: null, at: null });

  /** Which language of a finished cartoon is in the player. */
  const [shown, setShown] = useState("");
  /** Whose token detail is open in the list; one at a time. */
  const [costOpen, setCostOpen] = useState("");

  const [began, setBegan] = useState(0);
  const [now, setNow] = useState(0);
  const logRef = useRef<HTMLPreElement>(null);

  const refresh = useCallback(() => {
    getCartoons()
      .then((got) => setItems(got.items))
      .catch((e: Error) => setError(e.message));
    // Asked for every time the library is: a run that just ended badly has
    // left one of these behind, and it is the first thing worth seeing.
    // Read every time the library is: a job that just ended moved it, and it
    // is the number that decides whether to start another hour of drawing.
    getAllowance().then(setAllowance).catch(() => {});
    // A film that finished may have added the character it designed.
    getCast().then(setPeople).catch(() => {});
    getUnfinishedCartoons()
      .then((got) => {
        setOpen(got.items);
        setLists(got.batches);
        setAuto(got.auto);
      })
      .catch(() => {
        setOpen([]);
        setLists([]);
      });
  }, []);
  useEffect(refresh, [refresh]);

  // A clock, so a job that takes forty minutes visibly takes forty minutes.
  useEffect(() => {
    if (!running && !writing) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [running, writing]);
  const spent = Math.max(0, Math.round((now - began) / 1000));
  const clock = `${Math.floor(spent / 60)}:${String(spent % 60).padStart(2, "0")}`;

  /*
   * While something is waiting on the allowance, keep looking.
   *
   * Two things change without anybody touching this page: the wait gets
   * shorter, and at the end of it the engine picks the film up by itself. A
   * page that showed a stale "carries on at 02:40" at ten past three, with no
   * sign that it had, would be worse than saying nothing. Two directory
   * listings every half minute is nothing against an hour of drawing.
   */
  useEffect(() => {
    if (!open.length && !lists.length) return;
    const tick = setInterval(() => {
      setNow(Date.now());
      refresh();
    }, 30_000);
    return () => clearInterval(tick);
  }, [open.length, lists.length, refresh]);

  // Follow the log to the bottom, the way a terminal does.
  useEffect(() => {
    const box = logRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lines]);

  /**
   * The language the script is written and the film drawn in: the first one
   * ticked. The rest are spoken over its frames afterwards, so which one is
   * first decides which one gets a picture cut to it exactly.
   */
  const spokenIn = langs[0] ?? LANGUAGES[0];
  /** Off, or the place the words go: one choice across three chips. */
  const chosenPlace = captions ? captionsAt : "off";
  const captionPlace = captions ? `captions ${captionsAt}` : "no captions";

  /** Change one row, leaving the rest exactly as they were. */
  function editDraft(at: number, over: Partial<Draft>) {
    setDrafts(drafts.map((one, i) => (i === at ? { ...one, ...over } : one)));
  }

  /** A new empty row straight after this one, and the focus with it. */
  function addDraft(after: number) {
    if (drafts.length >= MOST_IDEAS) return;
    const next = [...drafts];
    next.splice(after + 1, 0, emptyDraft());
    setDrafts(next);
  }

  /**
   * Take a row off the list, and keep the open script tab pointing at the
   * same script rather than at whatever slid into that position.
   */
  function removeDraft(at: number) {
    if (drafts.length === 1) return;
    setDrafts(drafts.filter((_, i) => i !== at));
    setTab((open) => (at < open ? open - 1 : Math.min(open, drafts.length - 2)));
  }

  /** Tick a language on or off. The last one on stays on. */
  function toggleLanguage(one: string) {
    const on = langs.includes(one);
    if (on && langs.length === 1) return;
    setLangs(on ? langs.filter((other) => other !== one) : [...langs, one]);
  }

  /** A finished cartoon and its other languages, and the one being played. */
  const versions = made ? [made, ...(made.also ?? [])] : [];
  const playing = versions.find((one) => one.id === shown) ?? made;

  /** The list the open cartoon was made in, and whether to publish all of it. */
  const [wholeList, setWholeList] = useState(false);
  const list = made ? sameList(items.find((one) => one.id === made.id) ?? made, items) : [];
  const toPublish = (wholeList && list.length > 1 ? list : made ? [made] : [])
    .flatMap((one) => [one, ...(one.also ?? [])])
    .map((one) => cartoonForYoutube(one, DEFAULT_CHARACTER));

  /**
   * What the most recent film actually cost, for sizing the next one.
   *
   * Measured from this machine's own films rather than from a rule of thumb,
   * because the thing that decides the share is the film: ninety seconds
   * against twenty-five, a crowded world against an empty one. The newest one
   * with a figure on it is the closest thing to a forecast there is.
   */
  const lastCost = items.find((one) => one.spent?.percent !== undefined && !one.spent.spannedReset)
    ?.spent;
  /** How many more films like that one the rest of the window would hold. */
  const roomLeft =
    allowance.used !== null && lastCost?.percent
      ? Math.floor(((1 - allowance.used) * 100) / lastCost.percent)
      : null;

  /** How many things are part way through, films and lists together. */
  const waitingCount = open.length + lists.length;
  const stoppedOnLimit =
    open.some((item) => item.stopped?.why === "limit") ||
    lists.some((list) => list.stopped?.why === "limit");
  /** Whether any of them is resting because somebody pressed Pause. */
  const putDown =
    open.some((item) => item.stopped?.why === "paused") ||
    lists.some((list) => list.stopped?.why === "paused");

  /** The rows that are films, as the engine will read them. */
  const ideaList = realDrafts(drafts);
  /** How many of them have a script read and ready. */
  const written = ideaList.filter((one) => one.script.trim()).length;
  /** The row whose script is open in the tabs below. */
  const openDraft = drafts[tab] ?? drafts[0];


  async function show(file: string) {
    try {
      const { path } = await cartoonPath(file);
      if (isTauri()) await revealItemInDir(path);
      else window.open(cartoonUrl(file), "_blank");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const wordsNow = useRef(appearance);
  wordsNow.current = appearance;
  const tidy = (words: string) => words.replace(/[`\s]+/g, " ").trim().toLowerCase();

  /**
   * Which tile is lit: the one picked, or else the one the words would give,
   * which is the latest drawn from them.
   */
  const chosen =
    people?.find((one) => one.id === cast)?.id ??
    (tidy(appearance) ? people?.find((one) => tidy(one.appearance) === tidy(appearance))?.id : "usual");
  /**
   * Whether there is anybody new to draw. Words that match a drawing already
   * have one, and no words is the usual man; a name alone does not change him.
   */
  const undrawn = !chosen;
  const inUse = people?.find((one) => one.id === chosen);
  const called = character.trim() || DEFAULT_CHARACTER;
  /** Put somebody from the list into the form. Null is the usual look. */
  function pick(one: CastEntry | null) {
    // A name that came with somebody else goes when they do; a name that was
    // typed for a drawing without one stays.
    const borrowed = (people ?? []).some((other) => other.name && other.name === character.trim());
    const name = one?.name || (borrowed ? "" : character);
    setCharacter(name);
    setAppearance(one?.appearance ?? "");
    setCast(one?.id ?? "");
    setSeenError("");
  }

  async function drop(one: CastEntry) {
    setSeenError("");
    try {
      await deleteCast(one.id);
      if (chosen === one.id) pick(null);
      setPeople(await getCast());
    } catch (e) {
      setSeenError((e as Error).message);
    }
  }

  /** Whether it was saved, so the box stays open on what was typed if not. */
  async function rename(one: CastEntry, name: string): Promise<boolean> {
    setSeenError("");
    try {
      const saved = await renameCast(one.id, name);
      setPeople((people ?? []).map((other) => (other.id === one.id ? saved : other)));
      // The one in use takes the new name into the form, unless another was typed there.
      if (chosen === one.id && (!character.trim() || character.trim() === one.name)) setCharacter(saved.name);
      return true;
    } catch (e) {
      setSeenError((e as Error).message);
      return false;
    }
  }

  async function look(again = false) {
    const asked = appearance;
    setSeenError("");
    setDrawing(true);
    try {
      const got = await previewCharacter({
        character: character.trim() || undefined,
        appearance: appearance.trim() || undefined,
        cast: cast || undefined,
        again,
      });
      // The list first, so the new one is in it by the time it is lit.
      await getCast()
        .then(setPeople)
        .catch(() => {
          const { id, name, appearance: words } = got;
          if (id)
            setPeople([
              { id, name, appearance: words, created: Date.now() },
              ...(people ?? []).filter((one) => one.id !== id),
            ]);
        });
      // The words may have been changed while it was being drawn.
      if (wordsNow.current === asked) setCast(got.id ?? "");
    } catch (e) {
      setSeenError((e as Error).message);
    } finally {
      setDrawing(false);
    }
  }

  async function write() {
    if (!idea.trim()) return;
    setError("");
    setWriting(true);
    setBegan(Date.now());
    setNow(Date.now());
    try {
      const got = await writeCartoonScript({
        idea: idea.trim(),
        seconds,
        language: spokenIn,
        character: character.trim() || undefined,
        appearance: appearance.trim() || undefined,
        cast: cast || undefined,
      });
      setTitle(got.title);
      setScript(got.script);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWriting(false);
    }
  }

  /**
   * Write a script for every idea in the list, one after another.
   *
   * Sequential on purpose: each one is a turn of the model, and the engine
   * runs one at a time anyway. Each lands on the page as it arrives rather
   * than all of them at the end, so a list of ten shows progress instead of
   * five minutes of nothing.
   */
  async function writeAll() {
    const rows = drafts.map((draft, at) => ({ draft, at })).filter(({ draft }) => draft.idea.trim());
    if (!rows.length) return;
    setError("");
    setWriting(true);
    setBegan(Date.now());
    setNow(Date.now());
    const next = [...drafts];
    try {
      for (const [nth, { draft, at }] of rows.entries()) {
        setWriteAt(nth + 1);
        const got = await writeCartoonScript({
          idea: draft.idea.trim(),
          seconds,
          language: spokenIn,
          character: character.trim() || undefined,
          appearance: appearance.trim() || undefined,
          cast: cast || undefined,
        });
        next[at] = { ...next[at], title: got.title, script: got.script };
        setDrafts([...next]);
      }
      setTab(rows[0].at);
    } catch (e) {
      // Whatever was written before this one is kept: they are separate
      // films, and losing nine scripts to the tenth would be absurd.
      setError(`${(e as Error).message} The scripts written before it are kept.`);
    } finally {
      setWriting(false);
      setWriteAt(0);
    }
  }

  /**
   * Follow a job to the end, however it was started.
   *
   * One copy, because a resumed film is the same job watched the same way —
   * and because the thing both have to do when it goes wrong is reload the
   * unfinished list, so the way back appears under the error rather than
   * after the next reload.
   */
  function watch(jobId: string) {
    setJob(jobId);
    const source = new EventSource(eventsUrl(jobId));
    source.addEventListener("log", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { line: string; progress: number };
      setLines((prev) => [...prev.slice(-400), data.line]);
      setProgress(data.progress);
    });
    source.addEventListener("done", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as CartoonItem | { films?: CartoonItem[] };
      /*
       * A list answers with every film it made; one cartoon answers with
       * itself. The first goes in the player either way, and the library
       * below is where the rest of a list is looked at — ten videos do not
       * belong in a result panel built to play one.
       */
      const list = "films" in data ? (data.films ?? []) : null;
      const item = list ? list[0] : (data as CartoonItem);
      if (item) setMade(item);
      setWholeList((list?.length ?? 0) > 1);
      // Not for a list: these are the form's own boxes, and a list has no
      // script step to fill them from.
      if (item && !list) {
        if (item.script) setScript(item.script);
        if (item.title) setTitle(item.title);
      }
      setRunning(false);
      setJob("");
      source.close();
      refresh();
    });
    /*
     * Put down on purpose.
     *
     * Its own event rather than an error, because an hour of drawing safely
     * on disk reported in red is the sort of lie that makes somebody start
     * again from scratch. The list below reloads, so the way back appears in
     * the same moment the work stops.
     */
    source.addEventListener("paused", (e) => {
      const detail = (e as MessageEvent).data;
      let why = "Paused. Nothing is lost — press Resume whenever you like.";
      try {
        why = String((JSON.parse(detail) as { error?: string }).error ?? why);
      } catch {
        /* the default sentence says the important half anyway */
      }
      setRestingNote(why);
      setRunning(false);
      setJob("");
      source.close();
      refresh();
    });

    source.addEventListener("error", (e) => {
      const detail = (e as MessageEvent).data;
      let said = "The engine stopped answering.";
      try {
        said = detail ? String((JSON.parse(detail) as { error?: string }).error ?? detail) : said;
      } catch {
        said = String(detail || said);
      }
      setError(said);
      setRunning(false);
      setJob("");
      source.close();
      refresh();
    });
  }

  /** Begin again where it stopped. Nothing from the form is sent; see the API. */
  function carryOn(item: UnfinishedCartoon) {
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());
    resumeCartoon(item.id)
      .then(({ jobId }) => watch(jobId))
      .catch((e: Error) => {
        setError(e.message);
        setRunning(false);
      });
  }

  /** Begin a stopped list again where it stopped. */
  function carryOnList(list: UnfinishedBatch) {
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());
    resumeCartoonBatch(list.id)
      .then(({ jobId }) => watch(jobId))
      .catch((e: Error) => {
        setError(e.message);
        setRunning(false);
      });
  }

  /** Throw the rest of a list away. Films that finished stay finished. */
  async function throwAwayList(list: UnfinishedBatch) {
    try {
      await discardCartoonBatch(list.id);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** Turn carrying-on-by-itself on or off. The engine keeps the setting. */
  async function switchAuto(on: boolean) {
    setAuto(on);
    try {
      const got = await setAutoResume(on);
      setAuto(got.on);
    } catch (e) {
      setError((e as Error).message);
      refresh();
    }
  }

  /** Throw an unfinished one away, the drawing with it. */
  async function throwAway(item: UnfinishedCartoon) {
    try {
      await discardCartoon(item.id);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function make() {
    if (several ? !ideaList.length : !idea.trim() && !script.trim()) return;
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());

    const shared = {
      seconds,
      // What the script is written in and the film drawn to, and then every
      // language wanted — the first of which is that same one.
      language: spokenIn,
      languages: langs,
      character: character.trim() || undefined,
      appearance: appearance.trim() || undefined,
      cast: cast || undefined,
      music,
      captions,
      captionsAt,
      // A copy of each language in a folder of its own, named by that
      // language's own title. Checked by the engine before it starts.
      saveTo: saveTo.trim() || undefined,
      voice: { key: voice, style: read, energy, pace, mastering: master },
    };

    /*
     * One film, or a list of them.
     *
     * A list is the same request with the ideas in place of the idea, and
     * without the script: there is one script per film and they are written
     * as the list goes, which is the one step a list gives up. It is its own
     * route because of what it has to survive — see cartoonBatch.ts.
     */
    const begun = several
      ? startCartoonBatch({
          ...shared,
          // Each row as its own film. A script only travels if there is one:
          // an empty box means "write your own when your turn comes", not
          // "make a film out of nothing".
          ideas: ideaList.map((draft) => ({
            idea: draft.idea.trim(),
            script: draft.script.trim() || undefined,
            title: draft.title.trim() || undefined,
          })),
        })
      : startCartoon({
          ...shared,
          idea: idea.trim(),
          script: script.trim() || undefined,
          title: title.trim() || undefined,
        });

    begun
      .then(({ jobId }) => watch(jobId))
      .catch((e: Error) => {
        setError(e.message);
        setRunning(false);
      });
  }

  async function forget(item: CartoonItem) {
    try {
      await deleteCartoon(item.id);
      if (made?.id === item.id) setMade(null);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      {/*
        * Films that were cut off, before anything else on the page.
        *
        * First because of what stops one: the usage limit, forty minutes into
        * an hour of drawing. Somebody who comes back when the limit is back
        * should not have to find this — and a page that opened on an empty
        * idea box, with the half-drawn film filed below the library, is a
        * page that quietly invites them to pay for that hour twice.
        */}
      {waitingCount > 0 && (
        <Block
          title={
            waitingCount === 1 ? "One cartoon is unfinished" : `${waitingCount} cartoons are unfinished`
          }
          note="Cut off part way through. The script, the voice, the timings and every frame already drawn are still here — carrying one on pays only for what is left."
        >
          <div className="takes">
            {open.map((item) => (
              <div key={item.id} className="take">
                <div className="take-main" style={{ cursor: "default" }}>
                  <span className="take-text">{item.title}</span>
                  <span className="take-meta">{survived(item)}</span>
                  {/*
                    * When the engine will do it without being asked.
                    *
                    * On its own line and in two forms, because a stopped film
                    * raises two questions: the clock time answers "can I go to
                    * bed", and the wait answers "is this worth waiting up for".
                    */}
                  {item.running ? (
                    <span className="take-meta">carrying on now — the engine picked it up itself</span>
                  ) : (
                    item.resumeAt !== undefined &&
                    item.resumeAt > 0 && (
                      <span className="take-meta">
                        {item.resumeAt > (now || Date.now())
                          ? `carries on by itself ${when(item.resumeAt)} — ${untilWhen(item.resumeAt, now || Date.now())}`
                          : "its turn has come — carrying on within the minute"}
                      </span>
                    )
                  )}
                </div>
                <button
                  className="btn primary tiny"
                  onClick={() => carryOn(item)}
                  disabled={running || writing || item.running}
                  title={
                    item.stage === "animation"
                      ? "Carry on drawing from the frames that are already there"
                      : "Speak the languages that are still missing"
                  }
                >
                  Resume
                </button>
                <button
                  className="btn ghost tiny"
                  onClick={() => throwAway(item)}
                  disabled={running || writing || item.running}
                  title={`Throw away the drawing as well — ${inGb(item.bytes)}`}
                >
                  Discard
                </button>
              </div>
            ))}

            {/* A list of ideas is the same kind of thing: something part way
                through that nothing has to be typed into again. */}
            {lists.map((list) => (
              <div key={list.id} className="take">
                <div className="take-main" style={{ cursor: "default" }}>
                  <span className="take-text">
                    {list.ideas.length} cartoons — {list.left} still to make
                  </span>
                  <span className="take-meta">
                    {list.made} made and saved · {list.left} waiting ·{" "}
                    {list.stopped?.why === "paused" ? "paused" : "stopped"} {when(list.updated)}
                  </span>
                  {list.running ? (
                    <span className="take-meta">carrying on now — the engine picked it up itself</span>
                  ) : (
                    list.resumeAt !== undefined &&
                    list.resumeAt > 0 && (
                      <span className="take-meta">
                        {list.resumeAt > (now || Date.now())
                          ? `carries on by itself ${when(list.resumeAt)} — ${untilWhen(list.resumeAt, now || Date.now())}`
                          : "its turn has come — carrying on within the minute"}
                      </span>
                    )
                  )}
                </div>
                <button
                  className="btn primary tiny"
                  onClick={() => carryOnList(list)}
                  disabled={running || writing || list.running}
                  title="Make the rest of the list, carrying on any film that was part way through"
                >
                  Resume
                </button>
                <button
                  className="btn ghost tiny"
                  onClick={() => throwAwayList(list)}
                  disabled={running || writing || list.running}
                  title="Give up on the rest of the list. The films that finished stay in the library."
                >
                  Discard
                </button>
              </div>
            ))}
          </div>

          {/*
            * The switch for the whole thing.
            *
            * Here rather than in a settings sheet because this is where
            * somebody learns that the engine can do it at all — and the
            * engine keeps the setting, not the browser, because what it
            * governs happens while this window is shut.
            */}
          <label className="switch" style={{ marginTop: 10 }}>
            <input type="checkbox" checked={auto} onChange={(e) => void switchAuto(e.target.checked)} />
            <span>
              {auto
                ? "Carry on by itself when the usage limit comes back"
                : "Off — nothing carries on until you press Resume"}
            </span>
          </label>
          <p className="hint muted">
            {auto
              ? "The engine checks every minute and starts where it stopped, as long as this Mac is awake and the engine is running. Anything that stopped for another reason waits for you."
              : "Stopped films wait for you instead. Nothing is lost either way — the frames and the voice stay on disk until you resume or discard them."}
          </p>
          {putDown && (
            <p className="hint muted">
              One of these you paused yourself. It waits for you and nothing else: the clock above never
              touches a film somebody put down, however much allowance comes back. Press Resume when you
              want it, and it carries on from the frame it reached.
            </p>
          )}
          {stoppedOnLimit && (
            <p className="hint muted">
              The usage limit stopped it, not anything wrong with the film. Resuming carries on inside the
              same conversation, so it still knows the world it was building, and every frame already
              drawn is skipped rather than drawn again.
            </p>
          )}
        </Block>
      )}

      <Block
        title={several ? "1. What are the cartoons about?" : "1. What is the cartoon about?"}
        note="One story with a surprise in it. A thing that happened, a thing that went wrong, a thing nobody believed."
        fold
      >
        {/*
          * One film, or a list of them.
          *
          * The same form either way, because every choice below — the
          * character, the length, the languages, the captions, the voice — is
          * the same for one film or for ten. Only the shape of the idea box
          * changes, and the script step below becomes a script step per film.
          */}
        <div className="chips" style={{ marginBottom: 10 }}>
          <button
            className={several ? "chip" : "chip active"}
            disabled={running}
            onClick={() => setSeveral(false)}
          >
            One cartoon
          </button>
          <button
            className={several ? "chip active" : "chip"}
            disabled={running}
            title="One idea a line, and a film for each — left running for as long as it takes"
            onClick={() => setSeveral(true)}
          >
            Several at once
          </button>
        </div>

        {several ? (
          <>
            {/*
              * A box per film, not a list in one box.
              *
              * They are separate things — each one becomes its own film, with
              * its own script, its own hour of drawing and its own place in
              * the queue — so each gets its own line to be typed, read and
              * thrown away in. A newline in a shared textarea does not say
              * that, and does not give you anywhere to put the script.
              */}
            {drafts.map((draft, i) => (
              <div key={i} className="saved-row" style={{ marginTop: i ? 8 : 0 }}>
                <span className="take-meta" style={{ width: 18, textAlign: "right", flex: "0 0 auto" }}>
                  {i + 1}
                </span>
                <input
                  type="text"
                  value={draft.idea}
                  disabled={running || writing}
                  placeholder={
                    i === 0
                      ? "Pu Mao knew it would rain because the frogs went quiet"
                      : "Another story with a surprise in it"
                  }
                  onChange={(e) => editDraft(i, { idea: e.target.value })}
                  onKeyDown={(e) => {
                    // Enter at the end of the last box adds the next one, the
                    // way a list anywhere else behaves.
                    if (e.key === "Enter" && drafts.length < MOST_IDEAS) {
                      e.preventDefault();
                      addDraft(i);
                    }
                  }}
                />
                {draft.script.trim() && (
                  <span className="take-meta" title={draft.title || "A script is written for this one"}>
                    script ready
                  </span>
                )}
                <button
                  className="btn ghost tiny"
                  disabled={running || writing || drafts.length === 1}
                  title={drafts.length === 1 ? "A list needs at least one idea" : "Take this one off the list"}
                  onClick={() => removeDraft(i)}
                >
                  Remove
                </button>
              </div>
            ))}

            <div className="sample-row" style={{ marginTop: 10 }}>
              <button
                className="btn ghost tiny"
                disabled={running || writing || drafts.length >= MOST_IDEAS}
                title={
                  drafts.length >= MOST_IDEAS
                    ? `${MOST_IDEAS} is the most one list holds — past that it is most of a week`
                    : "One more film"
                }
                onClick={() => addDraft(drafts.length - 1)}
              >
                + Add another idea
              </button>
              {ideaList.length > 0 && (
                <span className="hint muted" style={{ margin: 0 }}>
                  <strong>
                    {ideaList.length} cartoon{ideaList.length > 1 ? "s" : ""}
                  </strong>
                  {langs.length > 1 && ` in ${langs.length} languages — ${ideaList.length * langs.length} videos`}{" "}
                  · {howLongAll(seconds, ideaList.length)} of rendering in all
                </span>
              )}
            </div>
          </>
        ) : (
          <textarea
            className="script"
            style={{ minHeight: 70 }}
            placeholder="A man sold the Eiffel Tower for scrap. Twice."
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
          />
        )}
        <div className="vd-row">
          {/*
            * Who it happens to. First of the three, because it has to be
            * decided before the script is written: the script names them in
            * its first sentence and is built around people doubting them.
            */}
          <Sheet
            label="Character"
            value={called}
            detail={
              drawing
                ? "Drawing…"
                : undrawn
                  ? "New, not drawn yet"
                  : chosen === "usual"
                    ? "The usual look"
                    : inUse?.appearance || "From your characters"
            }
            picture={people && chosen && !drawing ? castImage(chosen) : undefined}
            note="Who the cartoon is about. Choose before you write the script, because the script uses the name."
            hold={casting || big}
          >
            <div className="cast-set">
              <label className="field">
                <span>Main character</span>
                <input
                  type="text"
                  value={character}
                  onChange={(e) => setCharacter(e.target.value)}
                  placeholder={DEFAULT_CHARACTER}
                />
              </label>
              <p className="hint muted">
                Put both spellings, like <code>{DEFAULT_CHARACTER}</code>, and each language uses its own. Empty
                means {DEFAULT_CHARACTER}.
              </p>
              <label className="field">
                <span>Appearance</span>
                <textarea
                  className="look"
                  rows={Math.min(9, Math.max(2, Math.ceil(appearance.length / 90)))}
                  maxLength={4000}
                  value={appearance}
                  onChange={(e) => {
                    setAppearance(e.target.value);
                    // Different words are a different character, not the picked one.
                    setCast("");
                  }}
                  placeholder="A girl of ten with two black plaits, a yellow dress and red sandals"
                />
              </label>
              <p className="hint muted">
                {appearance.length >= 4000
                  ? "That is the most it can read, 4,000 letters. Anything after that was left out."
                  : appearance.trim()
                  ? "Drawn from your words the first time, then kept: the same words give the same character in every cartoon. Change the words for a new design."
                  : "Say the age, hair, clothes and colours. Empty means the usual look: a palm-leaf hat, a red krama round his neck and a blue buttoned shirt."}
              </p>
              {/*
                * One frame, before an hour of them. It is the film's own drawing
                * rather than a likeness: the engine keeps the design it shows here
                * and the film is told to use it.
                */}
              <div className="cast">
                <button className="btn ghost" onClick={() => look()} disabled={drawing || !undrawn}>
                  {drawing ? "Drawing the character…" : "Preview character"}
                </button>
                {people && (
                  <button
                    className="btn ghost"
                    aria-haspopup="dialog"
                    disabled={drawing}
                    onClick={() => {
                      setSeenError("");
                      setCasting(true);
                    }}
                  >
                    Show characters <span className="count">{people.length + 1}</span>
                  </button>
                )}
                {!drawing && chosen === "usual" && (
                  <span className="hint muted">Fill in Appearance to draw a new character.</span>
                )}
                {!drawing && undrawn && (
                  <span className="hint muted">Press Preview character to see this one.</span>
                )}
                {seenError && !casting && <div className="alert">{seenError}</div>}
                {/*
                  * Never the last picture while the next is on its way: faded, it was
                  * taken for the new character drawn in black and white.
                  */}
                {drawing && (
                  <div className="cast-card" aria-busy="true">
                    <div className="cast-wait" />
                    <div className="cast-side" role="status">
                      <strong>{called}</strong>
                      <p className="hint muted">Drawing the character. A new one takes about a minute.</p>
                    </div>
                  </div>
                )}
                {!drawing && chosen && people && (
                  <div className="cast-card">
                    <button type="button" className="cast-look" title="See full screen" onClick={() => setBig(true)}>
                      <img src={castImage(chosen)} alt={`${called}, drawn as in the cartoon. See full screen`} />
                      <span>
                        <FullIcon />
                      </span>
                    </button>
                    <div className="cast-side">
                      <strong>{called}</strong>
                      <p className="hint muted">
                        {chosen === "usual"
                          ? "The usual look. Every cartoon uses it when Appearance is empty."
                          : inUse?.appearance
                            ? "Your next cartoon will use this character."
                            : "Your next cartoon will use this character. Its description was not saved, so Appearance is empty."}
                      </p>
                      {inUse?.appearance && (
                        <button
                          className="btn ghost tiny"
                          onClick={() => look(true)}
                          title="Design another from the same words. This one stays in your list."
                        >
                          Draw a different one
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Sheet>
          <Sheet
            label="Length"
            value={`${seconds} seconds`}
            detail={
              langs.length > 1
                ? `${langs.join(", ")} — ${langs.length} videos · music ${music} · ${captionPlace}`
                : `${spokenIn} · about ${Math.round(seconds * WORDS_PER_SECOND)} words · music ${music} · ${captionPlace}`
            }
            note="How long the finished film runs, what it is spoken in, and how loud the music sits under it. The voice decides the length exactly; this is what the script is written to."
          >
            <div className="set-grid">
              <span className="set-label">Length</span>
              <div className="set-ctl">
                <div className="chips">
                  {LENGTHS.map((n) => (
                    <button
                      key={n}
                      className={seconds === n ? "chip active" : "chip"}
                      onClick={() => setSeconds(n)}
                    >
                      {n}s
                    </button>
                  ))}
                </div>
              </div>
              <span className="set-label">Spoken in</span>
              <div className="set-ctl">
                {/*
                  * Tick as many as you want: one video comes out per
                  * language. Chips rather than a multi-select list, because
                  * every option is visible and one tap changes one of them.
                  */}
                <div className="chips">
                  {LANGUAGES.map((l) => {
                    const on = langs.includes(l);
                    return (
                      <button
                        key={l}
                        className={on ? "chip active" : "chip"}
                        disabled={running}
                        title={
                          on && langs.length === 1 ? "A cartoon has to be spoken in something" : undefined
                        }
                        onClick={() => toggleLanguage(l)}
                      >
                        {l}
                      </button>
                    );
                  })}
                </div>
              </div>
              <span className="set-label">Captions</span>
              <div className="set-ctl">
                <div className="chips">
                  {CAPTION_PLACES.map((one) => (
                    <button
                      key={one.key}
                      className={chosenPlace === one.key ? "chip active" : "chip"}
                      disabled={running}
                      title={one.note}
                      onClick={() => {
                        setCaptions(one.key !== "off");
                        if (one.key !== "off") setCaptionsAt(one.key);
                      }}
                    >
                      {one.label}
                    </button>
                  ))}
                </div>
              </div>
              <span className="set-label">Music</span>
              <div className="set-ctl">
                <div className="chips">
                  {MUSIC.map((one) => (
                    <button
                      key={one.key}
                      className={music === one.key ? "chip active" : "chip"}
                      disabled={running}
                      title={one.note}
                      onClick={() => setMusic(one.key)}
                    >
                      {one.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="set-note">
              <strong>Captions</strong> are the pop-and-highlight style: two to four words at a time, the
              one being spoken lit up yellow.{" "}
              {CAPTION_PLACES.find((one) => one.key === chosenPlace)?.note} The cartoon is drawn with
              that strip kept clear, so the words never cover a face or a sign, and each language gets
              its own, timed to the voice that speaks it. It is decided here because the world is
              composed around it — it cannot be moved on a film that is already drawn.
            </p>
            <p className="set-note">
              {MUSIC.find((one) => one.key === music)?.note} The music steps back further still while
              anyone is speaking, and comes back in the gaps — so the narration is never competed with.
            </p>
            {langs.length > 1 && (
              <p className="set-note">
                <strong>{langs.length} videos.</strong> The cartoon is drawn once, in {spokenIn}, and the
                others are spoken again over the same frames — minutes each, not another hour. Every line
                keeps its own shot, so nothing drifts; a shot whose line is much longer or shorter in
                another language plays a little slower or faster than it was drawn.
              </p>
            )}
            <p className="set-note">
              Twenty to thirty seconds is where this format works: long enough for a setup and a twist,
              short enough that nobody scrolls away. Past sixty the story needs more beats rather than
              slower ones, and the script is written that way — but every second is drawn, so{" "}
              {seconds}s is {howLong(seconds)} of rendering. Ninety is the most it will animate in one
              go.
            </p>
          </Sheet>
          <VoiceRow />
        </div>
        {/* Over the character's settings, and outside them so each closes by itself. */}
        {casting && people && (
          <CastDialog
            people={people}
            chosen={chosen}
            usual={DEFAULT_CHARACTER}
            error={seenError}
            onPick={(one) => {
              pick(one);
              setCasting(false);
            }}
            onDelete={drop}
            onRename={rename}
            onClose={closeCast}
          />
        )}
        {big && chosen && <CastFull image={castImage(chosen)} name={called} onClose={closeBig} />}
      </Block>

      <Block
        title={several ? "2. The scripts" : "2. The script"}
        note="Written to the shape these shorts use: hook, setting, escalation, pivot, twist. Read it before it is spoken — the script is the timing."
        fold
      >
        {several ? (
          <>
            {/*
              * Every script, before a second of drawing is paid for.
              *
              * This is the one thing a list used to give up, and it was the
              * wrong thing to give up. The script is the timing — each line
              * is spoken, measured, and the shots cut to those measurements —
              * so it is the last cheap moment to change anything about a
              * film. On a list of ten that moment is worth ten times as much,
              * because the alternative is finding out at four in the morning.
              */}
            <div className="sample-row">
              <button
                className="btn ghost"
                onClick={() => void writeAll()}
                disabled={writing || running || !ideaList.length}
              >
                {writing
                  ? `Writing ${writeAt} of ${ideaList.length}… ${clock}`
                  : written
                    ? "Write them all again"
                    : `Write ${ideaList.length || ""} script${ideaList.length === 1 ? "" : "s"}`.replace(
                        / {2}/,
                        " ",
                      )}
              </button>
              {written > 0 && !writing && (
                <span className="hint muted" style={{ margin: 0 }}>
                  {written} of {ideaList.length} written — read them, change what you like, then make them
                </span>
              )}
            </div>

            {written > 0 ? (
              <>
                {/*
                  * A tab per film, named by the film.
                  *
                  * The title is what the script came back called, so the tabs
                  * read as a line-up of films rather than "Script 1, Script
                  * 2" — which is the difference between choosing one to look
                  * at and counting along to find it.
                  */}
                <div className="lang-tabs">
                  {drafts.map((draft, i) =>
                    draft.idea.trim() ? (
                      <button
                        key={i}
                        className={i === tab ? "lang-tab on" : "lang-tab"}
                        onClick={() => setTab(i)}
                        title={draft.idea}
                      >
                        {draft.title.trim() || draft.idea.trim().slice(0, 28) || `Idea ${i + 1}`}
                        {!draft.script.trim() && <i>not written</i>}
                      </button>
                    ) : null,
                  )}
                </div>

                <label className="field">
                  <span>Title — this one's own, and what your saved folder is named</span>
                  <input
                    type="text"
                    value={openDraft?.title ?? ""}
                    disabled={writing || running}
                    placeholder="The Soldier Who Never Left"
                    onChange={(e) => editDraft(tab, { title: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Narration — one sentence becomes one shot</span>
                  <textarea
                    className="script"
                    style={{ minHeight: 190 }}
                    value={openDraft?.script ?? ""}
                    disabled={writing || running}
                    placeholder="Not written yet — press the button above, or type it here."
                    onChange={(e) => editDraft(tab, { script: e.target.value })}
                  />
                </label>
                <p className="hint muted">
                  {openDraft?.script.trim() ? (
                    <>
                      {sizeOf(openDraft.script, seconds)}. Edit freely — but a sentence that cannot be
                      shown is a shot with nothing in it.
                    </>
                  ) : (
                    <>This one has no script yet; it will write its own when its turn comes.</>
                  )}
                </p>
              </>
            ) : (
              <p className="hint muted">
                Optional. Leave it and each film writes its own script when its turn comes — which is
                fine, and means nothing to read for the hours it takes. Write them here instead if you
                want to see all {ideaList.length || "the"} stories, and fix the dull one, before any
                drawing is paid for.
              </p>
            )}
          </>
        ) : (
          <>
        <div className="sample-row">
          <button className={script ? "btn ghost" : "btn primary"} onClick={write} disabled={writing || running || !idea.trim()}>
            {writing ? `Writing… ${clock}` : script ? "Write it again" : "Write the script"}
          </button>
          {script.trim() && (
            <span className="hint muted" style={{ margin: 0 }}>
              {sizeOf(script, seconds)}
            </span>
          )}
        </div>

        {script && (
          <>
            <label className="field">
              <span>Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="The Soldier Who Never Left"
              />
            </label>
            <label className="field">
              <span>Narration — one sentence becomes one shot</span>
              <textarea
                className="script"
                style={{ minHeight: 190 }}
                value={script}
                onChange={(e) => setScript(e.target.value)}
              />
            </label>
            <p className="hint muted">
              Edit freely — but a sentence that cannot be shown is a shot with nothing in it.
            </p>
          </>
        )}
          </>
        )}
      </Block>

      <Block
        title={several ? "3. Make them" : "3. Make it"}
        note="It speaks the script a line at a time, measures every line, then builds a world and animates it to those measurements."
      >
        <div className="sample-row">
          <button
            className="btn primary"
            onClick={make}
            disabled={
              running || writing || (several ? !ideaList.length : !idea.trim() && !script.trim())
            }
          >
            {running
              ? `Working… ${clock}`
              : several
                ? ideaList.length
                  ? `Make ${ideaList.length} cartoon${ideaList.length === 1 ? "" : "s"}`
                  : "Make them"
                : langs.length > 1
                  ? `Make ${langs.length} cartoons`
                  : "Make the cartoon"}
          </button>
          {/*
            * Pause, not stop.
            *
            * There is no "stop and throw away" worth a button here: the
            * frames, the voice and the timings stay on disk whatever stops a
            * cartoon, and `RESUME=1` skips every frame already drawn — so
            * stopping *is* pausing, and calling it Stop only made people
            * think they had lost the hour. Throwing the work away is a
            * separate, deliberate act: Discard, on the card below.
            */}
          {running && job && (
            <button
              className="btn ghost"
              title="Put it down for now — everything drawn so far is kept, and Resume carries on from here"
              onClick={() => {
                void pauseJob(job);
                setRunning(false);
              }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                aria-hidden="true"
                style={{ marginRight: 6, verticalAlign: "-1px" }}
              >
                <rect x="6" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
                <rect x="14" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
              </svg>
              Pause
            </button>
          )}
          {(running || progress > 0) && (
            <div className="progress">
              <i style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>
        {/*
          * How much allowance is left, where the decision to spend it is made.
          *
          * The last reading the engine has, from a job or from the bar in the
          * sidebar, and it says when that was. Before there is one it says
          * nothing rather than nought.
          */}
        {allowance.used !== null && (
          <p className="hint muted">
            <strong>{Math.round(allowance.used * 100)}% of the five-hour window</strong> was used when
            it was last read{allowance.at ? `, ${when(allowance.at)}` : ""}
            {allowance.resets && allowance.resets > (now || Date.now())
              ? ` — it comes back ${when(allowance.resets)}`
              : ""}
            .{" "}
            {lastCost && (
              <>
                The last cartoon took {costSaid(lastCost)}
                {roomLeft !== null &&
                  (roomLeft >= 1
                    ? `, so there is room for about ${roomLeft} more like it before this window runs out`
                    : `, which is more than is left in this window — expect it to stop part way and carry on when the allowance is back`)}
                .
              </>
            )}
          </p>
        )}
        <p className="hint muted">
          Every frame is drawn on the processor, a little over a second each, so {seconds}s is around{" "}
          {Math.round((seconds * OVERSHOOT * 30) / 10) * 10} frames and {howLong(seconds)} — most of it
          rendering, the rest planning the shots, building the world and checking its own stills. Leave
          it running; it says what it is doing as it goes, and if it is cut off part way you can carry it
          on from where it stopped. Pause does the same on purpose — it stops at the frame it has
          reached and keeps everything, and nothing starts again until you press Resume.
          {langs.length > 1 && (
            <>
              {" "}
              The {langs.length - 1} other language{langs.length > 2 ? "s" : ""} come after it and take
              minutes, because they re-use the frames.
            </>
          )}
        </p>
        {several && ideaList.length > 1 && (
          <p className="hint muted">
            <strong>{howLongAll(seconds, ideaList.length)} for the list</strong>, one film after another —
            more than a usage window holds, so it will almost certainly be stopped part way. That is
            expected and nothing is lost by it: each film that finished is saved, the one being drawn
            keeps its frames, and the ideas not yet started stay a list.{" "}
            {auto
              ? "It carries on by itself when the allowance comes back, however many windows that takes."
              : "Press Resume on it when the allowance is back — or switch on carrying-on-by-itself above."}
          </p>
        )}

        {/* A rule rather than a heading: SaveFolder names itself. Each
            language is a video of its own in here, under its own title — the
            Khmer one under the Khmer title, the English one under the English
            one — because the library's own names are made for the machine. */}
        <div className="set-divide">
          <SaveFolder value={saveTo} onChange={setSaveTo} disabled={running} />
        </div>

        {!several && !script.trim() && idea.trim() && (
          <p className="hint muted">No script yet — it will write one first.</p>
        )}

        {lines.length > 0 && (
          <pre className="setup-log" ref={logRef}>
            {lines.join("\n")}
          </pre>
        )}

        {restingNote && !running && (
          <p className="hint" style={{ fontWeight: 500 }}>
            {restingNote}
          </p>
        )}

        {error && <div className="alert" style={{ marginTop: 12 }}>{error}</div>}

        {playing && !running && (
          <>
            {/*
              * One tab per language of the same film. The first is marked:
              * it is the one the picture was cut to exactly, and the others
              * are that picture re-cut, which is worth knowing once.
              */}
            {versions.length > 1 && (
              <div className="lang-tabs">
                {versions.map((one) => (
                  <button
                    key={one.id}
                    className={one.id === playing.id ? "lang-tab on" : "lang-tab"}
                    onClick={() => setShown(one.id)}
                  >
                    {one.language ?? "?"}
                    {one.id === made?.id && <i>drawn to this voice</i>}
                  </button>
                ))}
              </div>
            )}
            <div className="short-result">
              <video key={playing.id} src={cartoonUrl(playing.file)} controls playsInline />
              <div className="short-side">
                <strong>{playing.title}</strong>
                <span className="hint muted" style={{ margin: 0 }}>
                  {playing.language ? `${playing.language} · ` : ""}
                  {playing.seconds.toFixed(1)}s · {(playing.bytes / 1e6).toFixed(1)} MB
                </span>
                {/*
                  * What it cost, beside what it is.
                  *
                  * The share of a window is the number that decides whether
                  * to make another one today, so it belongs next to the film
                  * rather than buried in a log that scrolls away.
                  */}
                {made?.spent && (
                  <span
                    className="hint muted"
                    style={{ margin: 0 }}
                    title={
                      made.spent.spannedReset
                        ? "It was drawing when the five-hour window reset, so no single window holds all of it."
                        : `${made.spent.inTokens.toLocaleString()} in · ${made.spent.outTokens.toLocaleString()} out · ${made.spent.turns} turns. Anything else running on this machine at the time is inside the percentage.`
                    }
                  >
                    Cost: {costSaid(made.spent)}
                    {fitInAWindow(made.spent) >= 2 && ` — about ${fitInAWindow(made.spent)} of these in one`}
                  </span>
                )}
                {playing.saved && (
                  <span className="hint muted" style={{ margin: 0 }} title={playing.saved}>
                    Your copy: {playing.saved.split("/").slice(-2).join("/")}
                  </span>
                )}
                <button className="btn ghost tiny" onClick={() => show(playing.file)}>
                  {isTauri() ? "Show the MP4 in Finder" : "Open the MP4"}
                </button>
                {playing.voice && (
                  <button className="btn ghost tiny" onClick={() => show(playing.voice!)}>
                    {isTauri() ? "Show the voiceover" : "Open the voiceover"}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </Block>

      {/* Under the film it is about, as on the Shorts page; the choice is for
          one made in a list, which is published as a run like a batch. */}
      {!running && list.length > 1 && (
        <div className="segmented small publish-which" role="group" aria-label="What to publish">
          <button className={wholeList ? "seg" : "seg active"} onClick={() => setWholeList(false)}>
            Publish this cartoon
          </button>
          <button className={wholeList ? "seg active" : "seg"} onClick={() => setWholeList(true)}>
            All {list.length} from this list
          </button>
        </div>
      )}
      <Publish videos={running ? [] : toPublish} />

      {items.length > 0 && (
        <Block title="Cartoons" note="Everything made here, newest first.">
          <div className="takes">
            {items.map((item) => (
              <div
                key={item.id}
                className={`take${made?.id === item.id ? " active" : ""}${costOpen === item.id ? " opened" : ""}`}
              >
                <button
                  className={item.spent ? "take-main costed" : "take-main"}
                  onClick={() => {
                    setMade(item);
                    setShown("");
                    setWholeList(false);
                  }}
                >
                  <span className="take-text">{item.title}</span>
                  <span className="take-meta">
                    {new Date(item.created).toLocaleString()} · {item.seconds.toFixed(0)}s ·{" "}
                    {(item.bytes / 1e6).toFixed(1)} MB
                    {/* A film made in several languages is one thing the person
                        made, so it is one row that says which languages. */}
                    {item.also?.length
                      ? ` · ${[item.language, ...item.also.map((o) => o.language)].filter(Boolean).join(", ")}`
                      : item.language
                        ? ` · ${item.language}`
                        : ""}
                  </span>
                  {/* What it cost, for comparing one film against another: a
                      90s film against a 25s one, a busy world against a plain
                      one. Down one edge, so the rings compare at a glance. */}
                  {item.spent && <CostGauge spent={item.spent} />}
                </button>
                {!!item.spent?.steps?.length && (
                  <button
                    type="button"
                    className="cost-toggle"
                    aria-expanded={costOpen === item.id}
                    aria-controls={`cost-${item.id}`}
                    aria-label={`Where the tokens went: ${item.title}`}
                    title={costOpen === item.id ? "Hide where the tokens went" : "See where the tokens went"}
                    onClick={() => setCostOpen(costOpen === item.id ? "" : item.id)}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                      <path
                        d="M5 8l7 8 7-8"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                )}
                <button
                  className="btn ghost tiny"
                  onClick={() => forget(item)}
                  title="Throw this one away"
                >
                  Delete
                </button>
                {costOpen === item.id && item.spent?.steps && (
                  <CostDetail spent={item.spent} id={`cost-${item.id}`} />
                )}
              </div>
            ))}
          </div>
        </Block>
      )}
    </>
  );
}
