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

import CoverPictures from "./CoverPictures";
import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { castPlayers, castVoices, leadOf, nameFor, ownNarrator, partsOf, pickedSlot, pickedVoices, type RoleVoices, ROLES, sharing, slotFor, voicesToSend, withoutNames } from "./castVoices.ts";
import { LANGUAGES, offered } from "./languages.ts";
import { Block } from "./Block";
import { CastList } from "./CastList";
import { FormulaDialog, type Written } from "./FormulaDialog";
import { useWriting, WritingButtons } from "./PauseWriting";
import { IdeaFinder, type IdeasWanted, type Use } from "./IdeaFinder";
import { noteChange, plainIdea, withMade, type Changed } from "./madeIdeas.ts";
import { EditIcon } from "./CastFull";
import { PlaysDialog } from "./PlaysDialog";
import { CreateCastDialog } from "./CreateCastDialog";
import { CastFull } from "./CastFull";
import { CostDetail, CostGauge, CostToggle, inTokens, VOICE_FREE } from "./Cost";
import { ScriptFormat } from "./ScriptFormat";
import { speakersOf } from "./speakerFormat.ts";
import { ScriptTypes } from "./ScriptTypes";
import { NO_PROMO, PromoBox, promoToSend, type KeptPromo } from "./PromoBox";
import { Pager } from "./Pager";
import { PAGE_ROWS, useEnginePages } from "./usePaged";
import { Publish } from "./Publish";
import { SaveFolder } from "./SaveFolder";
import { Sheet } from "./Sheet";
import { VoiceRow, useVoiceChoices, useVoiceSettings } from "./VoiceDialog";
import { Social } from "./Social";
import { stillOf } from "./panelBits";
import { MadeTogether } from "./MadeTogether";
import { byList, cartoonForYoutube, sameList } from "./youtube";
import {
  cartoonPath,
  cartoonUrl,
  searchCast,
  searchVoices,
  deleteCartoon,
  deleteCast,
  discardCartoon,
  discardCartoonBatch,
  getAllowance,
  getCartoons,
  getCast,
  getUnfinishedCartoons,
  renameCast,
  pauseJob,
  resumeCartoon,
  resumeCartoonBatch,
  setAutoResume,
  type Formula,
  type OwnFormula,
  deleteFormula,
  getFormulas,
  saveFormula,
  suggestFormula,
  findIdeas,
  getIdeasMade,
  type Idea,
  checkPromo,
  checkScriptTypes,
  type ScriptType,
  startCartoon,
  startCartoonBatch,
  previewCharacter,
  makeCartoonCover,
  makeCartoonWide,
  revoiceCartoon,
  type Revoice,
  Stopped,
  writeCartoonScript,
  type CartoonItem,
  type CastEntry,
  type LessonLook,
  type MusicLevel,
  type Shape,
  type Spent,
  type UnfinishedBatch,
  type UnfinishedCartoon,
} from "./shortsApi";
import { Dropdown } from "./Dropdown";
import { RevoiceDialog } from "./RevoiceDialog";
import { StepLog } from "./StepLog";
import { begin, follow } from "./jobs.ts";
import toonLook from "./assets/looks/toon.jpg";
import insideLook from "./assets/looks/inside.jpg";
import { inWords, keptIn, KindContext, lengthSaid, OVERSHOOT, TOON, useKind, type FilmKind } from "./filmKind.ts";

/** The same list the other pages offer, in the same order. Khmer first: it is
 *  what this studio is for, and it is what a blank choice means. */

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

/** Whose way the story is told. */
interface Told {
  key: Formula;
  label: string;
  short: string;
  note: string;
  /** The formula itself, for one somebody wrote. */
  own?: OwnFormula;
}
const FORMULAS: Told[] = [
  {
    key: "character",
    label: "Main character",
    short: "Doubted, then proved right",
    note: "The main character stays calm while other people doubt or laugh, and turns out to be right.",
  },
  {
    key: "skill",
    label: "Raw skill",
    short: "New people in every story",
    note: "Each story gets its own people, so there is no Character to choose.",
  },
  {
    key: "test",
    label: "Test",
    short: "Everybody talks",
    note: "Like Main character, but the people talk in the story, each in their own voice.",
  },
];

/** One somebody wrote, to stand in the same list. */
const toldBy = (own: OwnFormula): Told => ({
  key: "own",
  label: own.name,
  short: own.people.map((one) => nameFor(one.name)).join(", ") || "Your own formula",
  note: own.people.length
    ? `Your own. With ${own.people.map((one) => nameFor(one.name)).join(", ")}.`
    : "Your own. Only the main character and the narrator talk.",
  own,
});

/** The two ways a 3D explainer looks. It has one way of being told, so this is what there is to choose. */
const LOOKS: { key: LessonLook; label: string; note: string; picture: string }[] = [
  { key: "toon", label: "Bright cartoon", note: "Black outlines, blue sky. An everyday problem, and how it is fixed.", picture: toonLook },
  { key: "inside", label: "Look inside", note: "Dark and shiny. Goes inside a thing, from big to small.", picture: insideLook },
];

const formulaNamed = (key: string | undefined, own?: OwnFormula | null): Told =>
  key === "own" && own ? toldBy(own) : (FORMULAS.find((one) => one.key === key) ?? FORMULAS[0]);

/** Whether people talk in it, each with a voice to choose. */
const talks = (one: Told) => one.key === "test" || one.key === "own";

/** The picture's shape, or both of them. */
const SHAPES: { key: string; label: string; shapes: Shape[]; note: string }[] = [
  { key: "tall", label: "9:16", shapes: ["tall"], note: "Upright, for TikTok, Shorts and Reels." },
  { key: "wide", label: "16:9", shapes: ["wide"], note: "Wide, for normal YouTube videos, Facebook and TV." },
  {
    key: "both",
    label: "Both",
    shapes: ["tall", "wide"],
    note: "Made in 9:16, then the same film drawn again in 16:9. The second one uses no Claude tokens and takes minutes.",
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
function sizeOf(script: string, asked: number): string {
  const text = withoutNames(script);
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
  const kind = useKind();
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = keptIn(kind, key);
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
        localStorage.setItem(`${kind.page}.${key}`, JSON.stringify(next));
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
function firstLanguages(kind: FilmKind): string[] {
  try {
    const before = keptIn(kind, "language");
    if (before !== null) {
      const one = JSON.parse(before) as string;
      if (typeof one === "string" && one.trim()) return [one];
    }
  } catch {
    /* storage off: the default below is fine */
  }
  return [LANGUAGES[0]];
}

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
  /** How the script was told when it was written. */
  formula?: Formula;
  /** That formula as it was then, when somebody wrote it. */
  own?: OwnFormula;
  /** What the script calls the page's main character. */
  lead?: string;
  /** What type of script it was written as. */
  types?: ScriptType[];
  /** The idea from AI it started as. */
  from?: string;
  /** Wanted again, though there is a film of it. */
  again?: boolean;
}

/** "Make again" is for one time: used, it is an idea that is made already. */
const onceMore = ({ again: _used, ...one }: Draft): Draft => one;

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
function firstDrafts(kind: FilmKind): Draft[] {
  try {
    const before = keptIn(kind, "ideas");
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

const WIDEN =
  "The same film, drawn again wide. The script, voice, music and sounds stay as they are, and it uses no Claude tokens.";

const COVER = "A picture with a few large words on it, sized for TikTok and for Facebook Reels. Claude writes the words, which takes a few tokens.";

const REVOICE = "Only the voice is made again. The pictures stay, and it uses no Claude tokens.";

/** What a version's tab says: its language, and its shape when there are two. */
function nameOf(one: CartoonItem, all: CartoonItem[]): string {
  const shapes = new Set(all.map((other) => other.shape ?? "tall"));
  return [one.language ?? "?", shapes.size > 1 && (one.shape === "wide" ? "16:9" : "9:16")].filter(Boolean).join(" · ");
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
  if (item.voiced === false) {
    bits.push("the lines already spoken are kept, the rest are still to say");
  } else if (item.stage === "animation") {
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

/**
 * What is in the window for a new character: `found` is what was seen in the
 * picture, and `typed` the words that were there before it was looked at.
 */
const NOBODY_YET = { name: "", words: "", picture: "", found: "", typed: "" };

/** The Cartoon page, and the 2D animation page: the same steps, drawn another way. */
export default function Cartoon({ kind = TOON }: { kind?: FilmKind }) {
  return (
    <KindContext.Provider value={kind}>
      <Films />
    </KindContext.Provider>
  );
}

function Films() {
  const kind = useKind();
  const flat = kind.style === "cutout";
  const lesson = kind.style === "explain3d";
  const round = kind.style === "toon3d";
  const [look, setLook] = useKept<LessonLook>("look", "toon");
  const looks = LOOKS.find((one) => one.key === look) ?? LOOKS[0];
  /** How a script was told, from what was kept about it. An explainer is only ever told one way. */
  const formulaFor = (key: string | undefined, own?: OwnFormula | null): Told =>
    lesson ? { key: "skill", label: looks.label, short: looks.note, note: looks.note } : formulaNamed(key, own);
  const { style, picture: castImage } = kind;
  const howLong = (length: number) => inWords(kind.minutes(length));
  // Not one film of the whole length: what is not a frame is paid once per film.
  const howLongAll = (length: number, count: number) => inWords(count * kind.minutes(length));
  const { voice, read, energy, master, pace } = useVoiceSettings();

  const [idea, setIdea] = useKept("idea", "");
  /** Whether the script format is open over the formulas, so that Escape closes only it. */
  const [readingFormat, setReadingFormat] = useState(false);
  /** One film from one idea, or a list of ideas and a film for each. */
  const [several, setSeveral] = useKept("several", false);
  const [drafts, setDrafts] = useKept<Draft[]>("drafts", firstDrafts(kind));
  /** Which script is being read, when there is more than one. */
  const [tab, setTab] = useState(0);
  /** Which of them is being written, so a long wait says where it is. */
  const [writeAt, setWriteAt] = useState(0);
  const [writeOf, setWriteOf] = useState(0);
  const [character, setCharacter] = useKept("character", "");
  const [appearance, setAppearance] = useKept("appearance", "");
  /** The drawing picked from the list. Empty means whoever the words give. */
  const [cast, setCast] = useKept("cast", "");
  /** Everybody drawn so far. Null until the engine has said. */
  const [people, setPeople] = useState<CastEntry[] | null>(null);
  /** Whether the list of them is unfolded in the dialog. */
  const [listOpen, setListOpen] = useKept("castListOpen", true);
  /** Whether a new one is being described, over the character's settings. */
  const [creating, setCreating] = useState(false);
  const closeCreate = useCallback(() => setCreating(false), []);
  /** The character clicked in the list, waiting to be told who they play. */
  const [casting, setCasting] = useState<{ one: CastEntry | null } | null>(null);
  const closeCasting = useCallback(() => setCasting(null), []);
  /** What is typed for the new one. Not the film's character until it is drawn. */
  const [fresh, setFresh] = useState(NOBODY_YET);
  /** The one that was drawn from it, to show in the same dialog. */
  const [madeCast, setMadeCast] = useState("");
  /** Whether the previewed character fills the window. */
  const [big, setBig] = useState(false);
  const closeBig = useCallback(() => setBig(false), []);
  /** Whether a character is being drawn. */
  const [drawing, setDrawing] = useState(false);
  const [seenError, setSeenError] = useState("");
  const [seconds, setSeconds] = useKept("seconds", flat || lesson ? 30 : 25);
  const [keptLangs, setLangs] = useKept<string[]>("langs", firstLanguages(kind));
  const langs = offered(keptLangs);
  const [music, setMusic] = useKept<MusicLevel>("music", "normal");
  const [captions, setCaptions] = useKept("captions", true);
  const [captionsAt, setCaptionsAt] = useKept<"bottom" | "middle">("captionsAt", "bottom");
  const [shape, setShape] = useKept("shape", "tall");
  const [formula, setFormula] = useKept<string>("formula", "character");
  /** How the script on the page was told, which is how its film has to be drawn. */
  const [scriptTold, setScriptTold] = useKept<string>("scriptTold", "character");
  const [scriptOwn, setScriptOwn] = useKept<OwnFormula | null>("scriptOwn", null);
  /** The ones somebody wrote. Kept here too, so the chosen one is known before the engine answers. */
  const [owns, setOwns] = useKept<OwnFormula[]>("ownFormulas", []);
  /** Why they cannot be used just now. */
  const [ownsError, setOwnsError] = useState("");
  /** The formula being written, or changed. */
  const [forming, setForming] = useState<{ was?: OwnFormula } | null>(null);
  const closeForming = useCallback(() => setForming(null), []);
  /** Names typed for the main character: by formula for one with its own, and `page` for the rest. */
  const [leadNames, setLeadNames] = useKept<Record<string, string>>("leadNames", {});
  /** A formula with the name typed under Character. The saved one is not changed. */
  const named = (own: OwnFormula): OwnFormula =>
    own.mainName && leadNames[own.id]?.trim() ? { ...own, mainName: leadNames[own.id].trim() } : own;
  const found = owns.find((one) => one.id === formula);
  const mine = found && named(found);
  const told = mine && !lesson ? toldBy(mine) : formulaFor(formula);
  const [saveTo, setSaveTo] = useKept("saveTo", "");
  const [title, setTitle] = useKept("title", "");
  const [script, setScript] = useKept("script", "");
  /** A product or a service told about inside the story. Only the Test formula has it. */
  const [promo, setPromo] = useKept<KeptPromo>("promo", NO_PROMO);
  /** What type of script to write, and what the one on the page was written as. */
  const [types, setTypes] = useKept<ScriptType[]>("scriptTypes", []);
  const [scriptTypes, setScriptTypes] = useKept<ScriptType[]>("scriptWroteAs", []);
  /** What that script calls the page's main character. */
  const [scriptLead, setScriptLead] = useKept("scriptLead", "");
  /** The idea from AI that is in the box, to mark it once it is a film. */
  const [ideaFrom, setIdeaFrom] = useKept("ideaFrom", "");
  const [madeIdeas, setMadeIdeas] = useKept<string[]>("madeIdeas", []);
  const [changedIdeas, setChangedIdeas] = useKept<Changed>("changedIdeas", {});
  /** As they are now, for an answer that comes later. */
  const ideasNow = useRef({ madeIdeas, changedIdeas });
  ideasNow.current = { madeIdeas, changedIdeas };
  const madeSet = new Set(madeIdeas);
  const isMade = (one: string) => madeSet.has(plainIdea(one));
  const readMade = useCallback(() => {
    getIdeasMade(style)
      .then((films) => {
        const { madeIdeas: known, changedIdeas: changed } = ideasNow.current;
        const next = withMade(known, films, changed);
        if (next.join("\n") !== known.join("\n")) setMadeIdeas(next);
      })
      .catch(() => {});
  }, [style]);

  const [writing, setWriting] = useState(false);
  const pen = useWriting((ms) => setBegan((was) => was + ms));
  const [running, setRunning] = useState(false);
  const [job, setJob] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [made, setMade] = useState<CartoonItem | null>(null);
  /** One page of the films made here; the engine holds the rest. */
  const filmPage = useEnginePages(
    (page) => getCartoons(page, PAGE_ROWS, made?.id, style),
    (e) => setError(e.message),
  );
  const items = filmPage.got?.items ?? [];
  const refreshFilms = filmPage.refresh;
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
    void refreshFilms();
    readMade();
    // Asked for every time the library is: a run that just ended badly has
    // left one of these behind, and it is the first thing worth seeing.
    // Read every time the library is: a job that just ended moved it, and it
    // is the number that decides whether to start another hour of drawing.
    getAllowance().then(setAllowance).catch(() => {});
    // A film that finished may have added the character it designed.
    getCast(style).then(setPeople).catch(() => {});
    getFormulas()
      .then((got) => {
        setOwns(got);
        setOwnsError("");
      })
      .catch((e: Error) => setOwnsError(e.message));
    getUnfinishedCartoons(style)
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
  // A character can be added without this page: read again on coming back to
  // the window, and each time the list is opened.
  const readPeople = useCallback(() => {
    getCast(style).then(setPeople).catch(() => {});
  }, [style]);
  useEffect(() => {
    window.addEventListener("focus", readPeople);
    return () => window.removeEventListener("focus", readPeople);
  }, [readPeople]);
  // Opening a film asks which others came from its list, wherever they are.
  const openId = made?.id;
  useEffect(() => {
    if (openId) void refreshFilms();
  }, [openId, refreshFilms]);

  // A clock, so a job that takes forty minutes visibly takes forty minutes.
  useEffect(() => {
    if (!running && (!writing || pen.paused)) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [running, writing, pen.paused]);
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
  const picture = SHAPES.find((one) => one.key === shape) ?? SHAPES[0];
  /** How many videos come out of one idea. */
  const videosEach = langs.length * picture.shapes.length;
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

  /** The finished one whose voice is being changed, while the dialog is open. */
  const [revoicing, setRevoicing] = useState<CartoonItem | null>(null);
  /** A finished cartoon and its other languages, and the one being played. */
  const versions = made ? [made, ...(made.also ?? [])] : [];
  const playing = versions.find((one) => one.id === shown) ?? made;

  /** The list the open cartoon was made in, and whether to publish all of it. */
  const [wholeList, setWholeList] = useState(false);
  const listMates = filmPage.got?.sameList ?? [];
  const list = made ? sameList(listMates.find((one) => one.id === made.id) ?? made, listMates) : [];
  /** Open a finished one: with its whole list, as when it was just made. */
  function openFilm(item: CartoonItem) {
    setMade(item);
    setShown("");
    // Within one list, what was chosen there stays.
    if (!list.some((one) => one.id === item.id)) setWholeList(true);
  }
  function openAll(films: CartoonItem[]) {
    if (!list.some((one) => one.id === films[0].id)) openFilm(films[0]);
    setWholeList(true);
    // The player is a long way above the library.
    window.setTimeout(() => document.querySelector(".batch-films")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }
  const toPublish = (wholeList && list.length > 1 ? list : made ? [made] : [])
    .flatMap((film) =>
      [film, ...(film.also ?? [])].map((one) => ({
        ...cartoonForYoutube(one, lesson ? "" : DEFAULT_CHARACTER, flat ? "2D Animation" : lesson ? "3D Explainer" : round ? "3D Cartoon" : undefined),
        film: film.id,
      })),
    );

  /**
   * What the most recent film actually cost, for sizing the next one.
   *
   * Measured from this machine's own films rather than from a rule of thumb,
   * because the thing that decides the share is the film: ninety seconds
   * against twenty-five, a crowded world against an empty one. The newest one
   * with a figure on it is the closest thing to a forecast there is.
   */
  const lastCost = filmPage.got?.lastSpent;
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

  /** A row that is a film already, and not wanted again. */
  const finished = (one: Draft) => !one.again && isMade(one.idea);
  /** The rows that are films, as the engine will read them. */
  const ideaList = realDrafts(drafts).filter((one) => !finished(one));
  const finishedCount = realDrafts(drafts).length - ideaList.length;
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

  const tidy = (words: string) => words.replace(/[`\s]+/g, " ").trim().toLowerCase();

  /**
   * Which tile is lit: the one picked, or else the one the words would give,
   * which is the latest drawn from them.
   */
  const lookedLike = (words: string) => people?.find((one) => tidy(one.appearance) === tidy(words))?.id;
  /** In the Main character formula no name is typed: it is the chosen character's. The others in it only have a voice to choose. */
  const fixed = told.key === "character";
  const pageChosen =
    people?.find((one) => one.id === cast)?.id ?? (tidy(appearance) ? lookedLike(appearance) : "usual");
  /** Who plays the others, for the ones somebody was picked for. */
  const [keptPlayers, setKeptPlayers] = useKept<Record<string, string>>("castPlayers", {});
  const players = castPlayers(keptPlayers, people, told.own);
  /** A formula with a main character of its own does not use the page's. */
  const ownLead = !!told.own?.mainName;
  /** Who plays the main character in a formula: picked for it, or drawn from its words by an earlier film. */
  const leadIn = (own: OwnFormula | undefined) =>
    own?.mainName
      ? castPlayers(keptPlayers, people, own).main || (own.mainLook ? lookedLike(own.mainLook) : undefined)
      : pageChosen;
  const chosen = leadIn(told.own);
  /**
   * Whether there is anybody new to draw. Words that match a drawing already
   * have one, and no words is the usual man; a name alone does not change him.
   */
  const undrawn = !chosen;
  const inUse = people?.find((one) => one.id === chosen);
  /** The page's own main character, and the one this formula is about. */
  const pageOwn = character.trim() || DEFAULT_CHARACTER;
  const leadNamed = leadNames.page?.trim() || character.trim();
  const pageLead = fixed ? character.trim() : leadNamed;
  const pageCalled = pageLead || DEFAULT_CHARACTER;
  const called = leadOf(told.own, pageCalled);
  /** Where the typed name is kept, and who they are without it. Their voice stays under that. */
  const leadSlot = ownLead && told.own ? told.own.id : "page";
  const calledBefore = leadOf(found, pageOwn);
  const nameLead = (name: string) => setLeadNames({ ...leadNames, [leadSlot]: name });
  /** Whose voice each person has, in the formula where they talk. */
  const [keptVoices, setKeptVoices] = useKept<Record<string, string>>("castVoices", {});
  const allVoices = useVoiceChoices().voice;
  const theirs = castVoices(keptVoices, allVoices, calledBefore, told.own);
  /** The narrator of the formula where people talk: its own, or the app's voice. */
  const narratorSlot = told.own?.id ?? (told.key === "character" ? "character" : "test");
  /** Who has a voice of their own in the Main character formula. */
  const picked = pickedVoices(keptVoices, allVoices);
  const narrator = ownNarrator(keptVoices, allVoices, narratorSlot);
  /** Everybody's voice and drawing in a formula, for the engine. */
  const voicesIn = (own?: OwnFormula | null) => {
    const teller = ownNarrator(keptVoices, allVoices, own?.id ?? "test");
    return {
      ...voicesToSend(
        castVoices(keptVoices, allVoices, pageOwn, own ?? undefined),
        allVoices,
        castPlayers(keptPlayers, people, own ?? undefined),
        own ?? undefined,
      ),
      ...(teller && { narrator: { key: teller } }),
    };
  };
  /** The formula a script or a film is asked for with. */
  const asked = (one: Told) => ({
    ...(lesson ? { look, formula: "skill" as const } : { ...toldWith(one), ...leadFor(one), promo: promoToSend(promo) }),
    ...(types.length ? { scriptTypes: types } : {}),
  });
  /** Who it is about. By its formula, which for a script written before may not be the chosen one. */
  const leadFor = (one: Told) => ({
    character: (one.key === "character" ? character.trim() : leadNamed) || undefined,
    appearance: appearance.trim() || undefined,
    cast: cast || undefined,
  });
  const toldWith = (one: Told): { formula: Formula; own?: OwnFormula; voices: RoleVoices } => {
    const teller = one.key === "character" ? ownNarrator(keptVoices, allVoices, "character") : "";
    if (one.key !== "character" || (!teller && !Object.keys(picked).length))
      return { formula: one.key, own: one.own, voices: voicesIn(one.own) };
    const sent = voicesToSend(picked, allVoices);
    return {
      formula: "voiced",
      voices: {
        ...Object.fromEntries(Object.keys(picked).map((who) => [who, sent[who]])),
        ...(teller && { narrator: { key: teller } }),
      } as RoleVoices,
    };
  };
  /** What a promotion adds to a film. */
  const extra = lesson ? 0 : (promoToSend(promo)?.seconds ?? 0);
  /** The film the button would make now. A list has one length for all of them. */
  const filmSeconds = seconds + extra;
  /** An engine from before own formulas would quietly use another one, at the cost of a film. */
  const ready = async (all: Told[], writes: boolean) => {
    if (extra) await checkPromo();
    if (writes && types.length) await checkScriptTypes(types);
    if (!all.some((one) => one.own)) return;
    setOwns(await getFormulas());
  };
  /** The chosen formula as it is saved now: the page may hold an older copy. */
  const latest = async (): Promise<Told> => {
    if (!told.own) return told;
    const got = await getFormulas();
    setOwns(got);
    const saved = got.find((one) => one.id === told.own?.id);
    return saved ? toldBy(named(saved)) : told;
  };
  const voiceOptions = allVoices.map((one) => ({ key: one.key, label: one.label, note: one.group, hear: one.key }));
  /** The same, for the ones the engine finds. */
  const findVoices = async (text: string) =>
    (await searchVoices(text)).map((one) => ({ key: one.key, label: one.label, note: one.group, hear: one.key }));
  /** Everybody who can be picked to play somebody. */
  const pickable = (list: CastEntry[], usual: boolean) => [
    ...(usual
      ? [{ key: "usual", label: DEFAULT_CHARACTER, note: "The usual look", picture: castImage("usual") }]
      : []),
    ...list.map((one) => ({
      key: one.id,
      label: one.name || "No name yet",
      note: when(one.created),
      picture: castImage(one.id),
    })),
  ];
  const drawnPeople = pickable(people ?? [], true);
  /** The same, for the ones the engine finds. */
  const findPeople = async (text: string) => {
    const got = await searchCast(text, style);
    return pickable(got.items, got.usual);
  };
  /** What a drawing is called, by its id. */
  const drawnName = (id: string) => drawnPeople.find((one) => one.key === id)?.label ?? "No name yet";
  /** Everybody in the story, and who plays each now. */
  const everybody = partsOf(told.own);
  const parts = everybody.map(({ key, label, what }) => {
    const main = key === "main";
    const player = main ? (chosen ?? "") : players[key];
    return {
      key,
      label: main ? "Main character" : label,
      what: main ? "Who the story is about" : what,
      player,
      playedBy: player ? drawnName(player) : main ? `${nameFor(called)}, not drawn yet` : "Made for the story",
    };
  });
  /** The same the other way round: who each drawing plays. */
  const plays = parts.reduce<Record<string, string[]>>((by, { player, label }) => {
    if (player) (by[player] ??= []).push(label);
    return by;
  }, {});
  /** The people who are the same drawing, which nobody watching could tell apart. */
  const alike = Object.values(
    everybody.reduce<Record<string, string[]>>((by, { key, label }) => {
      const id = key === "main" ? chosen : players[key];
      if (id) (by[id] ??= []).push(key === "main" ? nameFor(called) : label);
      return by;
    }, {}),
  ).filter((names) => names.length > 1);
  const shared = sharing(theirs, narrator || voice, nameFor(called), told.own);
  const voiceName = (key: string) => allVoices.find((one) => one.key === key)?.label ?? key;
  /** Have a drawing play somebody in this formula. Empty is made for the story. */
  const latestPlayers = useRef(keptPlayers);
  latestPlayers.current = keptPlayers; // a drawing lands a minute after it was asked for
  const setPlayer = (role: string, id: string) =>
    setKeptPlayers({ ...latestPlayers.current, [slotFor(role, called, told.own)]: id });

  /** Put somebody from the list into the form. Null is the usual look. */
  function pick(one: CastEntry | null) {
    setCharacter(one?.name ?? "");
    setAppearance(one?.appearance ?? "");
    setCast(one?.id ?? "");
    setSeenError("");
  }

  async function drop(one: CastEntry) {
    setSeenError("");
    try {
      await deleteCast(one.id);
      if (pageChosen === one.id) pick(null);
      setPeople(await getCast(style));
    } catch (e) {
      setSeenError((e as Error).message);
    }
  }

  /** The voices to open a formula with, by person. */
  const voicesOf = (own: OwnFormula) => ({
    ...castVoices(keptVoices, allVoices, pageOwn, own),
    narrator: ownNarrator(keptVoices, allVoices, own.id),
  });

  /** Keep a formula, with everybody's voice, and use it if it is new. */
  async function keepFormula({ formula: one, voices, idea: from }: Written) {
    const saved = await saveFormula(one);
    const { narrator: teller, ...rest } = voices;
    setKeptVoices({
      ...keptVoices,
      [`narrator:${saved.id}`]: teller,
      ...Object.fromEntries(Object.entries(rest).map(([who, key]) => [slotFor(who, called, saved), key])),
    });
    // Somebody removed takes who played them along, so a later person does not inherit it.
    const was = one.id ? forming?.was : undefined;
    const still = new Set(was?.people.filter((p) => saved.people.some((q) => q.key === p.key)).map((p) => slotFor(p.key, "", saved)));
    // The main character is the same one while either their name or their look is.
    if (was?.mainName && (was.mainName === saved.mainName || (was.mainLook && was.mainLook === saved.mainLook)))
      still.add(slotFor("main", "", saved));
    setKeptPlayers(
      Object.fromEntries(Object.entries(keptPlayers).filter(([slot]) => !slot.startsWith(`${saved.id}:`) || still.has(slot))),
    );
    // A new name in the formula itself wins over one typed under Character before.
    if (was && was.mainName !== saved.mainName) setLeadNames({ ...leadNames, [saved.id]: "" });
    setOwns(one.id ? owns.map((other) => (other.id === saved.id ? saved : other)) : [...owns, saved]);
    if (!one.id && !running && !writing) {
      setFormula(saved.id);
      // The idea it came from is the first one to try it on.
      if (from && !several && !idea.trim()) setIdea(from);
    }
    setForming(null);
  }

  /** The formula in the list that is about to be deleted, and why it could not be. */
  const [dropping, setDropping] = useState<{ id: string; busy?: boolean; why?: string } | null>(null);
  // Escape answers the question, and only then closes the list.
  useEffect(() => {
    if (!dropping) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (!dropping.busy) setDropping(null);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [dropping]);
  async function dropListed(id: string) {
    setDropping({ id, busy: true });
    try {
      await dropFormula(id);
      setDropping(null);
    } catch (e) {
      setDropping({ id, why: (e as Error).message });
    }
  }

  async function dropFormula(id = forming?.was?.id) {
    if (!id) return;
    await deleteFormula(id);
    setOwns(owns.filter((one) => one.id !== id));
    if (formula === id) setFormula("character");
    setForming(null);
  }

  /** Whether it was saved, so the box stays open on what was typed if not. */
  async function rename(one: CastEntry, name: string): Promise<boolean> {
    setSeenError("");
    try {
      const saved = await renameCast(one.id, name);
      setPeople((people ?? []).map((other) => (other.id === one.id ? saved : other)));
      // The one in use takes the new name into the form, unless another was typed there.
      if (pageChosen === one.id && (!character.trim() || character.trim() === one.name)) setCharacter(saved.name);
      return true;
    } catch (e) {
      setSeenError((e as Error).message);
      return false;
    }
  }

  /** Open the dialog for a new one, on whatever is still unfinished in it. */
  function describe() {
    setSeenError("");
    if (!drawing) {
      if (undrawn) 
        setFresh({
          ...(madeCast ? NOBODY_YET : fresh),
          ...(ownLead ? { name: called, words: told.own?.mainLook ?? "" } : { name: pageLead, words: appearance }),
        });
      else if (madeCast) setFresh(NOBODY_YET);
      setMadeCast("");
    }
    setCreating(true);
  }

  /** A picture to draw them from, or none. Words that came from the last picture go with it. */
  function drawFrom(one: string) {
    setSeenError("");
    if (!one) return setFresh({ ...fresh, picture: "" });
    setMadeCast("");
    setFresh({ ...fresh, picture: one, words: fresh.found && fresh.words === fresh.found ? fresh.typed : fresh.words, found: "" });
  }

  /** Draw somebody new and use them. Words drawn before get another design. */
  async function draw() {
    const { name, words, picture: from } = fresh;
    // From a picture alone there are no words for a script until it has been looked at.
    const early = !ownLead && !!words.trim();
    const before = { character, appearance, cast };
    setSeenError("");
    setMadeCast("");
    setDrawing(true);
    // Theirs from now, so a script written while they are drawn is about them.
    // A formula's own main character keeps their name, and only gets the drawing.
    if (early) {
      setCharacter(name.trim());
      setLeadNames({ ...leadNames, page: "" });
      setAppearance(words);
      setCast("");
    }
    try {
      const got = await previewCharacter({
        style,
        character: name.trim() || undefined,
        appearance: words.trim(),
        again: true,
        pictures: from ? [from] : undefined,
      });
      // What was seen in the picture, to read and to change.
      if (from)
        setFresh({ ...fresh, words: got.appearance, found: got.appearance, typed: words === fresh.found ? fresh.typed : words });
      // The list first, so the new one is in it by the time it is lit.
      await getCast(style)
        .then(setPeople)
        .catch(() => {
          const { id } = got;
          if (id)
            setPeople([
              { id, name: name.trim(), appearance: got.appearance, created: Date.now() },
              ...(people ?? []).filter((one) => one.id !== id),
            ]);
        });
      if (!ownLead) {
        if (from) {
          setCharacter(name.trim());
          setLeadNames({ ...leadNames, page: "" });
          setAppearance(got.appearance);
        }
        setCast(got.id ?? "");
      }
      else if (got.id) {
        setPlayer("main", got.id);
        if (name.trim() && name.trim() !== called) nameLead(name.trim());
      }
      setMadeCast(got.id ?? "");
    } catch (e) {
      if (early) {
        setCharacter(before.character);
        setAppearance(before.appearance);
        setCast(before.cast);
      }
      setSeenError((e as Error).message);
    } finally {
      setDrawing(false);
    }
  }

  /** Whether one storyteller reads it all: what the formula says now, whenever the script was written. */
  const toldByOne = (was: Told) => !!(was.own && was.own.id === told.own?.id ? told.own.narrated : was.own?.narrated);
  const talkNote = (was: Told) =>
    !lesson && toldByOne(was) ? <p className="hint muted">One storyteller reads all of this aloud, exactly as it is written.</p> : null;

  /** The icon that opens how to write who is speaking, where people have voices of their own. */
  const formatFor = (was: Told, lead = pageCalled) => {
    const only = was.key === "character" ? Object.keys(picked) : undefined;
    if (lesson || toldByOne(was) || !(talks(was) || only?.length)) return null;
    const khmer = spokenIn === "Khmer";
    return <ScriptFormat names={speakersOf(leadOf(was.own, lead), khmer, was.own, only)} khmer={khmer} tagsOnly={was.key === "test"} />;
  };

  /** The same icon on a formula's own row, there for every formula whose people can have their own voices. */
  const formatOnRow = (one: Told) => {
    if (lesson || one.key === "skill" || one.own?.narrated) return null;
    const some = Object.keys(picked);
    const nobody = one.key === "character" && !some.length;
    const khmer = spokenIn === "Khmer";
    return (
      <ScriptFormat
        className="take-drop told-format" onOpen={setReadingFormat} khmer={khmer} tagsOnly={one.key === "test"}
        names={speakersOf(leadOf(one.own, pageCalled), khmer, one.own, one.key === "character" && !nobody ? some : undefined)}
        first={nobody ? "open Character and pick a voice for each person who should speak. Until then, only the narrator speaks." : undefined}
      />
    );
  };

  /** Said when the formula was changed after a script was written. */
  const toldNote = (was: Told, text: string | undefined, lead?: string) => {
    const other = was.key !== told.key || was.own?.id !== told.own?.id;
    const changed = !other && JSON.stringify({ ...was.own, narrated: 0 }) !== JSON.stringify({ ...told.own, narrated: 0 });
    const renamed = !other && told.key !== "skill" && !ownLead && !!lead && lead !== pageCalled;
    return text?.trim() && (other || changed || renamed) ? (
      <p className="hint">
        {renamed ? (
          <>This script calls the main character <strong>{lead}</strong>. Write it again to use {pageCalled}.</>
        ) : changed ? (
          <>You changed <strong>{told.label}</strong> after this script was written. Write it again to use the changes.</>
        ) : (
          <>
            This script was written with <strong>{was.label}</strong> and will be drawn that way.
            Write it again to use {told.label}.
          </>
        )}
      </p>
    ) : null;
  };

  /** Under the script with every formula. An explainer has no story to put it in. */
  const promoBox = (text: string) =>
    !lesson ? (
      <PromoBox
        value={promo}
        onChange={setPromo}
        script={text}
        several={several}
        seconds={seconds}
        disabled={writing || running}
      />
    ) : null;

  /** Ideas for whichever formula is chosen, asked for as its script would be. */
  async function find(ask: IdeasWanted) {
    if (types.length) await checkScriptTypes(types);
    return findIdeas({
      ...ask,
      // Typed by hand counts as had, and so does a film that was deleted since.
      not: [...madeIdeas, ...ask.not, ...[idea, ...drafts.map((one) => one.idea)].map((one) => one.trim()).filter(Boolean)],
      style,
      seconds,
      language: spokenIn,
      ...asked(await latest()),
    });
  }

  /** The chosen ones into the idea box, or into the list, in its empty rows first. */
  function takeIdeas(chosen: Idea[], how: Use) {
    if (several || chosen.length > 1) {
      // The ones that are films already leave, which makes room.
      const next = drafts.filter((one) => !one.idea.trim() || !finished(one));
      const rows: Draft[] = [];
      for (const one of chosen) {
        const row: Draft = { ...emptyDraft(), idea: one.idea, from: one.idea, ...(isMade(one.idea) && { again: true }) };
        const empty = next.findIndex((draft) => !draft.idea.trim() && !draft.script.trim());
        if (empty >= 0) next[empty] = row;
        else if (next.length < MOST_IDEAS) next.push(row);
        else continue;
        rows.push(row);
      }
      setSeveral(true);
      setDrafts(how === "make" ? next.map(onceMore) : next);
      if (!rows.length) return;
      setTab(next.indexOf(rows[0]));
      if (how === "write") void writeAll(next, (one) => rows.includes(one));
      if (how === "make") make(rows);
      if (how !== "put")
        requestAnimationFrame(() =>
          (how === "make" ? makeStep : scriptStep).current?.scrollIntoView({ block: "center", behavior: "smooth" }),
        );
      return;
    }
    if (!chosen[0]) return;
    const go = how !== "put";
    setIdea(chosen[0].idea);
    setIdeaFrom(chosen[0].idea);
    if (go) void write(chosen[0].idea);
    requestAnimationFrame(() => {
      if (go) scriptStep.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      else ideaBox.current?.focus();
    });
  }
  const ideaBox = useRef<HTMLTextAreaElement>(null);
  const scriptStep = useRef<HTMLDivElement>(null);
  const makeStep = useRef<HTMLDivElement>(null);

  async function write(from = idea) {
    if (!from.trim()) return;
    setError("");
    setWriting(true);
    setBegan(Date.now());
    setNow(Date.now());
    const work = begin(kind.page, "The script", true);
    const hold = pen.start(work);
    try {
      const told = await latest();
      if (extra) await checkPromo();
      if (types.length) await checkScriptTypes(types);
      const got = await writeCartoonScript({
        style,
        idea: from.trim(),
        seconds,
        language: spokenIn,
        ...asked(told),
      }, hold);
      setTitle(got.title);
      setScript(got.script);
      setScriptTold(told.key);
      setScriptOwn(told.own ?? null);
      setScriptLead(pageCalled);
      setScriptTypes(types);
      work.done(got.title);
    } catch (e) {
      if (e instanceof Stopped) return work.drop();
      setError((e as Error).message);
      work.failed((e as Error).message);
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
  async function writeAll(list = drafts, wanted = (one: Draft) => !finished(one)) {
    const rows = list.map((draft, at) => ({ draft, at })).filter(({ draft }) => draft.idea.trim() && wanted(draft));
    if (!rows.length) return;
    setError("");
    setWriting(true);
    setBegan(Date.now());
    setNow(Date.now());
    setWriteOf(rows.length);
    const next = [...list];
    const work = begin(kind.page, rows.length > 1 ? "The list of scripts" : "The script", true);
    const hold = pen.start(work);
    try {
      const told = await latest();
      if (extra) await checkPromo();
      if (types.length) await checkScriptTypes(types);
      for (const [nth, { draft, at }] of rows.entries()) {
        setWriteAt(nth + 1);
        const got = await writeCartoonScript({
          style,
          idea: draft.idea.trim(),
          seconds,
          language: spokenIn,
          ...asked(told),
        }, hold);
        next[at] = { ...next[at], title: got.title, script: got.script, formula: told.key, own: told.own, lead: pageCalled, types };
        setDrafts([...next]);
      }
      setTab(rows[0].at);
      work.done(`${rows.length} written.`);
    } catch (e) {
      if (e instanceof Stopped) return work.drop();
      work.failed((e as Error).message);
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
  function watch(jobId: string, again?: "wide" | "voice" | "cover") {
    setJob(jobId);
    const source = follow(jobId, kind.page, `Your ${kind.one}`);
    source.addEventListener("log", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { line: string; progress: number };
      setLines((prev) => [...prev.slice(-4000), data.line]);
      setProgress(data.progress);
    });
    // One of a list is saved: its idea is marked now, not when the last one is.
    source.addEventListener("step", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { batch?: { state?: string } };
      if (data.batch?.state === "done") readMade();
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
      // What was asked for is the new one, so that is the one to show.
      if (again === "wide") setShown(item?.also?.find((one) => one.shape === "wide")?.id ?? "");
      setWholeList((list?.length ?? 0) > 1);
      // Not for a list: these are the form's own boxes, and a list has no
      // script step to fill them from.
      if (item && !list && !again) {
        if (item.script) {
          setScript(item.script);
          setScriptTold(formulaFor(item.formula, item.own).key);
          setScriptOwn(item.own ?? null);
          setScriptLead(item.request?.character ?? "");
        }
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

  /** Draw a finished film again in 16:9. The form is left as it is. */
  function widen(item: CartoonItem) {
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());
    makeCartoonWide(item.id)
      .then(({ jobId }) => watch(jobId, "wide"))
      .catch((e: Error) => {
        setError(e.message);
        setRunning(false);
      });
  }

  /** Make the pictures a finished film is posted with. The form is left as it is. */
  function makeCover(item: CartoonItem) {
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());
    makeCartoonCover(item.id)
      .then(({ jobId }) => watch(jobId, "cover"))
      .catch((e: Error) => {
        setError(e.message);
        setRunning(false);
      });
  }

  /** Speak a finished film again. The form is left as it is. */
  function speakAgain(item: CartoonItem, ask: Revoice) {
    setRevoicing(null);
    setError("");
    setRestingNote("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());
    revoiceCartoon(item.id, ask)
      .then(({ jobId }) => watch(jobId, "voice"))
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

  /** The films on the page, or only these from the list. */
  function make(only?: Draft[]) {
    const rows = only ?? (several ? ideaList : null);
    if (rows ? !rows.length : !idea.trim() && !script.trim()) return;
    if (rows && !only) setDrafts(drafts.map(onceMore));
    // An idea that was changed on the way is still the one it started as.
    setChangedIdeas(
      (rows ?? [{ idea, from: ideaFrom }]).reduce((all, one) => noteChange(all, one.idea, one.from), changedIdeas),
    );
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
      style,
      seconds,
      // What the script is written in and the film drawn to, and then every
      // language wanted — the first of which is that same one.
      language: spokenIn,
      languages: langs,
      ...asked(told),
      music,
      captions,
      captionsAt,
      shapes: picture.shapes,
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
    const alone = script.trim() ? formulaFor(scriptTold, scriptOwn) : told;
    const each = rows
      ? rows.map((draft) => (draft.script.trim() ? formulaFor(draft.formula, draft.own) : told))
      : [alone];
    const start = () => rows
      ? startCartoonBatch({
          ...shared,
          // Each row as its own film. A script only travels if there is one:
          // an empty box means "write your own when your turn comes", not
          // "make a film out of nothing".
          ideas: rows.map((draft, n) => ({
            idea: draft.idea.trim(),
            script: draft.script.trim() || undefined,
            title: draft.title.trim() || undefined,
            // A script is drawn the way it was told, whatever is chosen now.
            ...(draft.script.trim() ? { ...asked(each[n]), character: draft.lead } : {}),
          })),
        })
      : startCartoon({
          ...shared,
          idea: idea.trim(),
          ...asked(alone),
          // The script has a name in it, which its film has to know them by.
          ...(script.trim() && scriptLead && { character: scriptLead }),
          script: script.trim() || undefined,
          title: title.trim() || undefined,
        });

    // The film writes its own, and gives it back to the page when it is done.
    if (!rows && !script.trim()) setScriptTypes(types);
    ready(each, rows ? rows.some((one) => !one.script.trim()) : !script.trim())
      .then(start)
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

  /** One finished film in the library. */
  const filmRow = (item: CartoonItem) => (
      <div
        key={item.id}
        className={`take${made?.id === item.id ? " active" : ""}${costOpen === item.id ? " opened" : ""}`}
      >
        <button
          className={item.spent ? "take-main costed" : "take-main"}
          onClick={() => openFilm(item)}
        >
          <span className="take-text">{item.title}</span>
          <span className="take-meta">
            {new Date(item.created).toLocaleString()} · {item.seconds.toFixed(0)}s ·{" "}
            {(item.bytes / 1e6).toFixed(1)} MB
            {/* A film made in several languages is one thing the person
                made, so it is one row that says which languages. */}
            {[...new Set([item, ...(item.also ?? [])].map((one) => one.language).filter(Boolean))]
              .map((one, i) => (i ? `, ${one}` : ` · ${one}`))
              .join("")}
            {item.shape === "wide"
              ? " · 16:9"
              : item.also?.some((one) => one.shape === "wide")
                ? " · 9:16 and 16:9"
                : ""}
          </span>
          {/* What it cost, for comparing one film against another: a
              90s film against a 25s one, a busy world against a plain
              one. Down one edge, so the rings compare at a glance. */}
          {item.spent && <CostGauge spent={item.spent} />}
        </button>
        <CostToggle
          spent={item.spent}
          id={item.id}
          title={item.title}
          open={costOpen === item.id}
          onToggle={() => setCostOpen(costOpen === item.id ? "" : item.id)}
        />
        {item.canRevoice && (
          <button className="btn ghost tiny" disabled={running} onClick={() => setRevoicing(item)} title={REVOICE}>
            Change voice
          </button>
        )}
        {item.canWide && (
          <button className="btn ghost tiny" disabled={running} onClick={() => widen(item)} title={WIDEN}>
            Make 16:9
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
          <CostDetail
            spent={item.spent}
            id={item.id}
            free={VOICE_FREE}
            apart="Writing the script and translating are not counted here."
          />
        )}
      </div>
  );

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
            waitingCount === 1 ? `One ${kind.one} is unfinished` : `${waitingCount} ${kind.many} are unfinished`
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
                      ? item.voiced === false
                        ? "Carry on from the lines already spoken"
                        : "Carry on drawing from the frames that are already there"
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
                    {list.ideas.length} {kind.many} — {list.left} still to make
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
        title={several ? `1. What are the ${kind.many} about?` : `1. What is the ${kind.one} about?`}
        note={
          lesson
            ? "One thing to make clear. How something works, why something goes wrong, or how it is fixed."
            : "One story with a surprise in it. A thing that happened, a thing that went wrong, a thing nobody believed."
        }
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
            One {kind.one}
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

        {lesson && (
          <div className="look-picks" role="radiogroup" aria-label="Look">
            {LOOKS.map((one) => (
              <button
                key={one.key} type="button" role="radio" aria-checked={one.key === look} disabled={running || writing}
                className={one.key === look ? "look-pick chosen" : "look-pick"} onClick={() => setLook(one.key)}
              >
                <img src={one.picture} alt="" />
                <span>
                  <strong>{one.label}</strong>
                  <small>{one.note}</small>
                </span>
                {one.key === look && <em className="pick-tick">✓</em>}
              </button>
            ))}
          </div>
        )}

        <IdeaFinder
          formula={told.label}
          several={several}
          room={MOST_IDEAS - drafts.filter((one) => (one.idea.trim() ? !finished(one) : one.script.trim())).length}
          isMade={isMade}
          one={kind.one}
          many={kind.many}
          written={!several && !!script.trim()}
          disabled={running || writing}
          onFind={find}
          onUse={takeIdeas}
        />
        <p className="idea-own">{several ? "Your list of ideas" : "Your idea"}</p>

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
                    lesson
                      ? i === 0
                        ? "Why a remork lifts the motorbike when it is loaded at the back"
                        : "Another thing to explain"
                      : i === 0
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
                {draft.idea.trim() && finished(draft) && (
                  <>
                    <em className="idea-made" title="It is left out when you make the list">✓ Already made</em>
                    <button
                      className="btn ghost tiny" disabled={running || writing}
                      title="Make another film of this idea" onClick={() => editDraft(i, { again: true })}
                    >
                      Make again
                    </button>
                  </>
                )}
                {draft.script.trim() && !finished(draft) && (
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
                    {ideaList.length} {ideaList.length > 1 ? kind.many : kind.one}
                  </strong>
                  {videosEach > 1 &&
                    `${langs.length > 1 ? ` in ${langs.length} languages` : ""}${picture.key === "both" ? " in 9:16 and 16:9" : ""} — ${ideaList.length * videosEach} videos`}{" "}
                  · {howLongAll(seconds, ideaList.length)} of rendering in all
                </span>
              )}
            </div>
          </>
        ) : (
          <textarea
            className="script"
            style={{ minHeight: 70 }}
            ref={ideaBox}
            aria-label="Your idea"
            placeholder={
              lesson
                ? look === "inside"
                  ? "Type your own idea, or choose one above. For example: What happens inside a motorbike engine."
                  : "Type your own idea, or choose one above. For example: Why a remork lifts the motorbike when it is loaded at the back."
                : "Type your own idea, or choose one above. For example: A man sold the Eiffel Tower for scrap. Twice."
            }
            value={idea}
            onChange={(e) => {
              setIdea(e.target.value);
              // Emptied: what is typed next is another idea.
              if (!e.target.value.trim()) setIdeaFrom("");
            }}
          />
        )}
        {!several && idea.trim() && isMade(idea) && (
          <p className="hint muted">
            <em className="idea-made">✓ Already made</em> There is a {kind.one} of this idea. You can still make it again.
          </p>
        )}
        <div className="vd-row">
          {!lesson && <Sheet
            label="Story formula"
            value={told.label}
            detail={told.short}
            note="How the script is written. Choose one, or create your own, before you write it."
            hold={!!forming || !!dropping || readingFormat}
          >
            {/* All on show: a few choices need no list, and a list would not fit in a dialog this short. */}
            <div className="told-list" role="radiogroup" aria-label="Story formula">
              {[...FORMULAS, ...owns.map(toldBy)].map((one) => {
                const id = one.own?.id ?? one.key;
                const on = id === (told.own?.id ?? told.key);
                return (
                  <div key={id} className={one.own ? "told-row editable" : "told-row"}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? "pick-row chosen" : "pick-row"}
                    disabled={running || writing}
                    onClick={() => setFormula(id)}
                  >
                    <span className="pick-row-main">
                      <strong>{one.label}</strong>
                      <small>{one.note}</small>
                    </span>
                    {on && <em className="pick-tick">✓</em>}
                  </button>
                  {formatOnRow(one)}
                  {one.own && (
                    <button
                      type="button"
                      className="take-drop told-edit"
                      title="Edit this formula"
                      aria-label={`Edit ${one.label}`}
                      onClick={() => setForming({ was: one.own })}
                    >
                      <EditIcon />
                    </button>
                  )}
                  {one.own && (
                    <button
                      type="button"
                      className="take-drop told-drop"
                      title={on && (running || writing) ? "In use now" : "Delete this formula"}
                      aria-label={`Delete ${one.label}`}
                      disabled={on && (running || writing)}
                      onClick={() => setDropping({ id })}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" />
                      </svg>
                    </button>
                  )}
                  {dropping?.id === id && (
                    <div
                      className="told-sure" role="group" aria-label={`Delete ${one.label}?`}
                    >
                      <span role={dropping.why ? "alert" : undefined}>
                        <strong>{dropping.why ? "Not deleted" : `Delete “${one.label}”?`}</strong>
                        <small>{dropping.why || "This cannot be undone. Scripts and films already made with it stay."}</small>
                      </span>
                      <button type="button" className="btn ghost tiny" autoFocus disabled={dropping.busy} onClick={() => setDropping(null)}>
                        {dropping.why ? "OK" : "Keep"}
                      </button>
                      {!dropping.why && (
                        <button type="button" className="btn danger tiny" disabled={dropping.busy} onClick={() => void dropListed(id)}>
                          {dropping.busy ? "Deleting…" : "Delete"}
                        </button>
                      )}
                    </div>
                  )}
                  </div>
                );
              })}
            </div>
            <div className="told-new">
              <button type="button" className="btn ghost" aria-haspopup="dialog" disabled={!!ownsError} onClick={() => setForming({})}>
                + Create formula
              </button>
              <span className="hint muted">{ownsError || "Your own story, your own people, a voice for each."}</span>
            </div>
            <p className="set-note">
              Main character, Raw skill and Test tell the story in the same five steps: hook, setting, escalation,
              pivot and twist. Yours follows the steps you write.
            </p>
          </Sheet>}
          {/*
            * Who it happens to. Before the length, because it has to be
            * decided before the script is written: the script names them in
            * its first sentence and is built around people doubting them.
            */}
          {told.key !== "skill" && (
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
            note={
              fixed
                ? "Choose the main character and the voices before you write the script. The name comes from the character you choose."
                : `Who the ${kind.one} is about. Choose before you write the script, because the script uses the name.`
            }
            hold={creating || big || !!casting}
          >
            <div className="cast-all">
              {!fixed && <div className="cast-named">
                <label className="field">
                  <span>Main character's name</span>
                  <input
                    type="text" maxLength={40} value={leadNames[leadSlot] ?? ""} disabled={running || writing}
                    placeholder={calledBefore} onChange={(e) => nameLead(e.target.value)}
                  />
                </label>
                <p className="hint muted">
                  The name used in new ideas and scripts. The drawing, the voice and the saved character stay the same.
                  Leave it empty to use {calledBefore}.
                </p>
              </div>}
              <section className="cast-voices" aria-label="Who plays whom, and with which voice">
                <strong>
                  Who plays whom, and with which voice <span className="cast-told">Formula: {told.label}</span>
                </strong>
                {talks(told) && <div className="cast-map">
                  {everybody.map((role) => {
                    const main = role.key === "main";
                    const who = main ? nameFor(called) : role.label;
                    const player = main ? (chosen ?? "") : players[role.key];
                    // Nobody picked: somebody new, or a main character not drawn yet.
                    const nobody = main && ownLead
                      ? { key: "", label: "Made for the story", note: told.own?.mainLook || "Somebody new, drawn to suit it" }
                      : main
                      ? { key: "", label: nameFor(called), note: "Not drawn yet" }
                      : { key: "", label: "Made for the story", note: "Somebody new, drawn to suit it" };
                    return (
                      <div key={role.key}>
                        <div className="cast-who">
                          {player ? <img src={castImage(player)} alt="" /> : <i aria-hidden="true">?</i>}
                          <span>
                            {who}
                            {role.what && <small className="cast-what">{role.what}</small>}
                            {role.part && <small className="cast-what">{role.part}</small>}
                          </span>
                        </div>
                        <small className="cast-label">Character</small>
                        <Dropdown
                          label={`Character for ${who}`}
                          options={main && chosen && !players.main ? drawnPeople : [nobody, ...drawnPeople]}
                          value={[player]}
                          disabled={running || drawing || !people}
                          search={findPeople}
                          onPick={(key) => {
                            if (!main || ownLead) setPlayer(role.key, key);
                            else if (key) pick(people?.find((one) => one.id === key) ?? null);
                          }}
                        />
                        <small className="cast-label">Voice</small>
                        <Dropdown
                          label={`Voice for ${who}`}
                          options={voiceOptions}
                          value={[theirs[role.key]]}
                          disabled={running}
                          search={findVoices}
                          onPick={(key) => setKeptVoices({ ...keptVoices, [slotFor(role.key, calledBefore, told.own)]: key })}
                        />
                      </div>
                    );
                  })}
                </div>}
                {told.key === "character" && <div className="cast-map">
                  {everybody.map((role) => {
                    const main = role.key === "main";
                    const who = main ? nameFor(called) : role.label;
                    return (
                      <div key={role.key}>
                        <div className="cast-who">
                          {main && chosen ? <img src={castImage(chosen)} alt="" /> : <i aria-hidden="true">?</i>}
                          <span>
                            {who}
                            <small className="cast-what">{role.what}</small>
                          </span>
                        </div>
                        <small className="cast-label">Character</small>
                        {main ? (
                          <Dropdown
                            label={`Character for ${who}`}
                            options={chosen ? drawnPeople : [{ key: "", label: who, note: "Not drawn yet" }, ...drawnPeople]}
                            value={[chosen ?? ""]}
                            disabled={running || drawing || !people}
                            search={findPeople}
                            onPick={(key) => key && pick(people?.find((one) => one.id === key) ?? null)}
                          />
                        ) : (
                          <span className="cast-fixed">Made for the story</span>
                        )}
                        <small className="cast-label">Voice</small>
                        <Dropdown
                          label={`Voice for ${who}`}
                          options={[
                            { key: "", label: "Same as the narrator", note: "The narrator says their words", hear: narrator || voice },
                            ...voiceOptions,
                          ]}
                          value={[picked[role.key] ?? ""]}
                          disabled={running}
                          search={findVoices}
                          onPick={(key) => setKeptVoices({ ...keptVoices, [pickedSlot(role.key)]: key })}
                        />
                      </div>
                    );
                  })}
                </div>}
                {(talks(told) || told.key === "character") && (
                  <div className="cast-teller">
                    <span>
                      Narrator
                      <small>Tells the story</small>
                    </span>
                    <Dropdown
                      label="Voice for the narrator"
                      options={[
                        { key: "", label: `${voiceName(voice)} (Voice setting)`, note: "Changes when the Voice setting changes", hear: voice },
                        ...voiceOptions,
                      ]}
                      value={[narrator]}
                      disabled={running}
                      search={findVoices}
                      onPick={(key) => setKeptVoices({ ...keptVoices, [`narrator:${narratorSlot}`]: key })}
                    />
                    <p className="hint muted">Only for this formula. Your main Voice setting stays the same.</p>
                  </div>
                )}
                <p className="hint muted">
                  {told.key === "character" && (Object.keys(picked).length
                    ? "Whoever you pick a voice for speaks in the story. The narrator reads the rest. Pick voices before you write the script. Other formulas do not change."
                    : `Only the narrator speaks now. Pick a voice for ${nameFor(called)}, ${ROLES.slice(1).map((one) => one.label).join(", ")} and they speak in the story, only in this formula.`)}
                  {told.own?.narrated && "One storyteller tells this formula, so only the narrator's voice is heard."}
                  {talks(told) && !told.own?.narrated && shared.map((names) => (
                    <b key={names.join()}> {names.join(" and ")} have the same voice.</b>
                  ))}
                  {talks(told) && alike.map((names) => (
                    <b key={`alike-${names.join()}`}> {names.join(" and ")} look the same.</b>
                  ))}
                </p>
              </section>
              <div className="cast">
                <button className="btn ghost" aria-haspopup="dialog" onClick={describe}>
                  {drawing ? "Drawing the character…" : "Create character"}
                </button>
                {drawing ? (
                  <span className="hint muted">It takes about a minute. Your next {kind.one} will use {called}.</span>
                ) : people && undrawn ? (
                  <span className="hint muted">
                    {called} is not drawn yet. Press Create character to see how they look.
                  </span>
                ) : listOpen && (
                  <span className="hint muted">
                    {talks(told)
                      ? "Or click one below to choose who they play."
                      : `Or click one below to use it in your next ${kind.one}.`}
                  </span>
                )}
                {seenError && !creating && <div className="alert">{seenError}</div>}
              </div>
              {people && (
                <button
                  type="button"
                  className="cast-fold"
                  aria-expanded={listOpen}
                  onClick={() => setListOpen(!listOpen)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 6.2l4 4 4-4" />
                  </svg>
                  <strong>Your characters</strong>
                  <span className="count">{people.length + 1}</span>
                  {!listOpen && <small>Using {called}</small>}
                </button>
              )}
              {people && listOpen && (
                <CastList
                  people={people}
                  onOpen={readPeople}
                  chosen={chosen}
                  plays={talks(told) ? plays : undefined}
                  usual={DEFAULT_CHARACTER}
                  busy={drawing}
                  onPick={talks(told) ? (one) => setCasting({ one }) : pick}
                  onDelete={drop}
                  onRename={rename}
                />
              )}
            </div>
          </Sheet>
          )}
          <Sheet
            label="Length"
            value={lengthSaid(seconds)}
            detail={
              langs.length > 1
                ? `${picture.label} · ${langs.join(", ")} — ${videosEach} videos · music ${music} · ${captionPlace}`
                : `${picture.label} · ${spokenIn} · about ${Math.round(seconds * WORDS_PER_SECOND)} words · music ${music} · ${captionPlace}`
            }
            note="How long the finished film runs, what it is spoken in, and how loud the music sits under it. The voice decides the length exactly; this is what the script is written to."
          >
            <div className="set-stack">
              <span className="set-label">Length</span>
              <Dropdown
                label="Length"
                options={kind.lengths.map((n) => ({ key: String(n), label: lengthSaid(n) }))}
                value={[String(seconds)]}
                onPick={(key) => setSeconds(Number(key))}
              />
              <span className="set-label">Shape</span>
              <Dropdown label="Shape" options={SHAPES} value={[picture.key]} disabled={running} onPick={setShape} />
              {/* Tick as many as you want: one video comes out per language. */}
              <span className="set-label">Spoken in — choose one or more</span>
              <Dropdown
                label="Spoken in"
                many
                options={LANGUAGES.map((l) => ({ key: l, label: l }))}
                value={langs}
                disabled={running}
                onPick={toggleLanguage}
              />
              <span className="set-label">Captions</span>
              <Dropdown
                label="Captions"
                options={CAPTION_PLACES}
                value={[chosenPlace]}
                disabled={running}
                onPick={(key) => {
                  setCaptions(key !== "off");
                  if (key !== "off") setCaptionsAt(key as "bottom" | "middle");
                }}
              />
              <span className="set-label">Music</span>
              <Dropdown
                label="Music"
                options={MUSIC}
                value={[music]}
                disabled={running}
                onPick={(key) => setMusic(key as MusicLevel)}
              />
            </div>
            <p className="set-note">
              <strong>Shape:</strong> {picture.note} A finished 9:16 {kind.one} can also be made in 16:9 later,
              from the list at the bottom of the page.
            </p>
            <p className="set-note">
              <strong>Captions</strong> are the pop-and-highlight style: two to four words at a time, the
              one being spoken lit up yellow.{" "}
              {CAPTION_PLACES.find((one) => one.key === chosenPlace)?.note} The {kind.one} is drawn with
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
                <strong>{langs.length} languages.</strong>{" "}
                {flat ? (
                  <>
                    The film is planned once, in {spokenIn}, and drawn again for each of the others, to its own
                    voice and with the words in the picture translated. That adds a few minutes each.
                  </>
                ) : round ? (
                  <>
                    The film is built once, in {spokenIn}, and drawn again for each of the others, so that the lips
                    fit the new voice and the words in the picture are translated. That adds a few minutes each.
                  </>
                ) : (
                  <>
                    The {kind.one} is drawn once, in {spokenIn}, and the
                    others are spoken again over the same frames — minutes each, not another hour. Every line
                    keeps its own shot, so nothing drifts; a shot whose line is much longer or shorter in
                    another language plays a little slower or faster than it was drawn.
                  </>
                )}
              </p>
            )}
            <p className="set-note">
              {flat ? (
                <>
                  Up to 90 seconds suits TikTok, Shorts and Reels. The longer ones, up to 10 minutes, suit a normal
                  YouTube video in 16:9. {lengthSaid(seconds)} takes {howLong(seconds)} to make.
                </>
              ) : lesson ? (
                <>
                  Twenty to forty-five seconds suits one clear explanation. A longer one gets more steps, not slower ones.{" "}
                  {lengthSaid(seconds)} takes {howLong(seconds)} to make.
                </>
              ) : round ? (
                <>
                  Twenty to forty-five seconds suits one funny story with a twist. A longer one gets more beats, not slower
                  ones. {lengthSaid(seconds)} takes {howLong(seconds)} to make.
                </>
              ) : (
                <>
              Twenty to thirty seconds is where this format works: long enough for a setup and a twist,
              short enough that nobody scrolls away. Past sixty the story needs more beats rather than
              slower ones, and the script is written that way — but every second is drawn, so{" "}
              {seconds}s is {howLong(seconds)} of rendering. Ninety is the most it will animate in one
              go.
                </>
              )}
            </p>
          </Sheet>
          <VoiceRow />
        </div>
        {forming && (
          <FormulaDialog
            was={forming.was}
            voices={forming.was ? voicesOf(forming.was) : {}}
            called={nameFor(leadNamed || DEFAULT_CHARACTER)}
            pictures={Object.fromEntries(
              Object.entries({ ...(forming.was ? castPlayers(keptPlayers, people, forming.was) : {}), main: leadIn(forming.was) ?? "" })
                .filter(([, id]) => id)
                .map(([who, id]) => [who, castImage(id)]),
            )}
            narrator={voiceName(voice)}
            options={voiceOptions}
            search={findVoices}
            onSuggest={(from, moods, seen, lead, hold) =>
              suggestFormula({ idea: from, moods, pictures: seen.length ? seen : undefined, character: lead?.name, appearance: lead?.look || undefined }, hold)
            }
            onSave={keepFormula}
            onDelete={() => dropFormula()}
            onClose={closeForming}
          />
        )}
        {/* Over the character's settings, and outside them so each closes by itself. */}
        {creating && (
          <CreateCastDialog
            name={fresh.name}
            words={fresh.words}
            onName={(name) => setFresh({ ...fresh, name })}
            onWords={(words) => setFresh({ ...fresh, words })}
            picture={fresh.picture}
            onPicture={drawFrom}
            usual={DEFAULT_CHARACTER}
            drawing={drawing}
            made={people?.find((one) => one.id === madeCast)}
            error={seenError}
            onCreate={draw}
            onAgain={draw}
            onRename={() => {
              const one = people?.find((other) => other.id === madeCast);
              if (one) void rename(one, fresh.name.trim());
            }}
            onFull={() => setBig(true)}
            hold={big}
            onClose={closeCreate}
          />
        )}
        {casting && (
          <PlaysDialog
            id={casting.one?.id ?? "usual"}
            name={casting.one ? casting.one.name || "this character" : DEFAULT_CHARACTER}
            parts={parts}
            onPick={(role) => {
              if (role === "main" && !ownLead) pick(casting.one);
              else setPlayer(role, casting.one?.id ?? "usual");
              closeCasting();
            }}
            onClose={closeCasting}
          />
        )}
        {big && chosen && <CastFull image={castImage(chosen)} name={called} onClose={closeBig} />}
      </Block>

      <Block
        title={several ? "2. The scripts" : "2. The script"}
        note={
          lesson
            ? "A question or a problem, then what happens and why, one step at a time. Read it before it is spoken, and check that it is true."
            : "Written to the shape these shorts use: hook, setting, escalation, pivot, twist. Read it before it is spoken — the script is the timing."
        }
        fold
      >
        <ScriptTypes
          value={types}
          onChange={setTypes}
          wrote={several ? (openDraft?.script.trim() ? openDraft.types ?? [] : undefined) : script.trim() ? scriptTypes : undefined}
          disabled={writing || running}
        />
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
            <div className="sample-row" ref={scriptStep}>
              <button
                className="btn ghost"
                onClick={() => void writeAll()}
                disabled={writing || running || !ideaList.length}
              >
                {writing
                  ? `${pen.paused ? "Paused at" : "Writing"} ${writeAt} of ${writeOf}${pen.paused ? "," : "…"} ${clock}`
                  : written
                    ? "Write them all again"
                    : `Write ${ideaList.length || ""} script${ideaList.length === 1 ? "" : "s"}`.replace(
                        / {2}/,
                        " ",
                      )}
              </button>
              {writing && (
                <WritingButtons writing={pen}>
                  {writeAt > 1 ? `The ${writeAt - 1 > 1 ? `${writeAt - 1} scripts` : "script"} already written ${writeAt > 2 ? "are" : "is"} kept.` : ""}
                </WritingButtons>
              )}
              {written > 0 && !writing && (
                <span className="hint muted" style={{ margin: 0 }}>
                  {written} of {ideaList.length} written — read them, change what you like, then make them
                </span>
              )}
              {openDraft?.script.trim() ? formatFor(formulaFor(openDraft.formula, openDraft.own), openDraft.lead || undefined) : formatFor(told)}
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
                    placeholder={lesson ? "Why does a remork tip up?" : "The Soldier Who Never Left"}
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
                    onChange={(e) =>
                      editDraft(tab, {
                        script: e.target.value,
                        // Typed from nothing: told whichever way is chosen now.
                        ...(openDraft?.script.trim() ? {} : { formula: told.key, own: told.own }),
                      })
                    }
                  />
                </label>
                <p className="hint muted">
                  {openDraft?.script.trim() ? (
                    <>
                      {sizeOf(openDraft.script, seconds + extra)}. Edit freely — but a sentence that cannot be
                      shown is a shot with nothing in it.
                    </>
                  ) : (
                    <>This one has no script yet; it will write its own when its turn comes.</>
                  )}
                </p>
                {talkNote(openDraft?.script.trim() ? formulaFor(openDraft.formula, openDraft.own) : told)}
                {toldNote(formulaFor(openDraft?.formula, openDraft?.own), openDraft?.script, openDraft?.lead)}
              </>
            ) : (
              <p className="hint muted">
                Optional. Leave it and each film writes its own script when its turn comes — which is
                fine, and means nothing to read while it works. Write them here instead if you
                want to see all {ideaList.length || "the"} {lesson ? "scripts" : "stories"}, and fix the dull one, before any
                drawing is paid for.
              </p>
            )}
            {promoBox(openDraft?.script ?? "")}
          </>
        ) : (
          <>
        <div className="sample-row" ref={scriptStep}>
          <button className={script ? "btn ghost" : "btn primary"} onClick={() => write()} disabled={writing || running || !idea.trim()}>
            {writing ? `${pen.paused ? "Paused," : "Writing…"} ${clock}` : script ? "Write it again" : "Write the script"}
          </button>
          {writing && <WritingButtons writing={pen} />}
          {script.trim() && (
            <span className="hint muted" style={{ margin: 0 }}>
              {sizeOf(script, seconds + extra)}
            </span>
          )}
          {script.trim() ? formatFor(formulaFor(scriptTold, scriptOwn), scriptLead || undefined) : formatFor(told)}
        </div>

        {script && (
          <>
            <label className="field">
              <span>Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={lesson ? "Why does a remork tip up?" : "The Soldier Who Never Left"}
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
            {talkNote(formulaFor(scriptTold, scriptOwn))}
            {toldNote(formulaFor(scriptTold, scriptOwn), script, scriptLead)}
          </>
        )}
        {promoBox(script)}
          </>
        )}
      </Block>

      <Block
        title={several ? "3. Make them" : "3. Make it"}
        note={
          flat
            ? "It speaks the script a line at a time, plans a scene for each part, then draws the film to the voice."
            : "It speaks the script a line at a time, measures every line, then builds it in 3D and animates it to those measurements."
        }
      >
        <div className="sample-row" ref={makeStep}>
          <button
            className="btn primary"
            onClick={() => make()}
            disabled={
              running || writing || (several ? !ideaList.length : !idea.trim() && !script.trim())
            }
          >
            {running
              ? `Working… ${clock}`
              : several
                ? ideaList.length
                  ? flat && ideaList.length > 1
                    ? `Make ${ideaList.length} videos`
                    : `Make ${ideaList.length} ${ideaList.length === 1 ? kind.one : kind.many}`
                  : "Make them"
                : videosEach > 1
                  ? flat ? `Make ${videosEach} videos` : `Make ${videosEach} ${kind.many}`
                  : `Make the ${kind.one}`}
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
                The last {kind.one} took {costSaid(lastCost)}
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
          {flat ? (
            <>
              {lengthSaid(filmSeconds)} takes {howLong(filmSeconds)}. Most of that is speaking the lines and planning the
              scenes; drawing is quick and uses no Claude tokens. You can leave this page while it works. If it is
              paused or cut off, it carries on from where it stopped.
            </>
          ) : lesson || round ? (
            <>
              {lengthSaid(filmSeconds)} takes {howLong(filmSeconds)}. Most of that is Claude planning it, building {round ? "the places" : "the parts"} and checking
              its own pictures; drawing the video takes a minute or two. You can leave this page while it works. If it is paused
              or cut off, press Resume and it carries on from where it stopped.
            </>
          ) : (
            <>
          Every frame is drawn on the processor, a little over a second each, so {filmSeconds}s is around{" "}
          {Math.round((filmSeconds * OVERSHOOT * 30) / 10) * 10} frames and {howLong(filmSeconds)} — most of it
          rendering, the rest planning the shots, building the world and checking its own stills. Leave
          it running; it says what it is doing as it goes, and if it is cut off part way you can carry it
          on from where it stopped. Pause does the same on purpose — it stops at the frame it has
          reached and keeps everything, and nothing starts again until you press Resume.
            </>
          )}
          {langs.length > 1 && (
            <>
              {" "}
              {langs.length > 2 ? `The ${langs.length - 1} other languages come after it and take` : "The other language comes after it and takes"}{" "}
              {flat || round ? "a few minutes each." : "minutes, because they re-use the frames."}
            </>
          )}
          {picture.key === "both" && <> The 16:9 version comes last. It takes minutes and uses no tokens.</>}
        </p>
        {several && finishedCount > 0 && (
          <p className="hint muted">
            {finishedCount} of your ideas {finishedCount === 1 ? "is" : "are"} already made and will be left out.
          </p>
        )}
        {several && ideaList.length > 1 && (
          <p className="hint muted">
            <strong>{howLongAll(filmSeconds, ideaList.length)} for the list</strong>, one film after another
            {flat || lesson || round ? ". A long list can use up the usage window and stop part way. That is" : " — more than a usage window holds, so it will almost certainly be stopped part way. That is"}{" "}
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
          <StepLog lines={lines} running={running} boxRef={logRef} />
        )}

        {restingNote && !running && (
          <p className="hint" style={{ fontWeight: 500 }}>
            {restingNote}
          </p>
        )}

        {error && <div className="alert" style={{ marginTop: 12 }}>{error}</div>}

        {playing && !running && (
          <>
            {list.length > 1 && (
              <div className="batch-films" role="group" aria-label={`${list.length} ${kind.many} made together`}>
                {list.map((film) => (
                  <button
                    key={film.id}
                    className={film.id === made?.id ? "batch-film on" : "batch-film"}
                    aria-pressed={film.id === made?.id}
                    title={film.title}
                    onClick={() => openFilm(film)}
                  >
                    <video src={stillOf(film.file, "cartoons")} muted playsInline preload="metadata" />
                    <span>{film.title}</span>
                  </button>
                ))}
              </div>
            )}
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
                    {nameOf(one, versions)}
                    {one.id === made?.id && !flat && <i>drawn to this voice</i>}
                  </button>
                ))}
              </div>
            )}
            <div className={playing.shape === "wide" ? "short-result wide" : "short-result"}>
              <video key={`${playing.id}-${playing.created}`} src={cartoonUrl(playing.file, playing.created)} controls playsInline />
              <div className="short-side">
                <strong>{playing.title}</strong>
                <span className="hint muted" style={{ margin: 0 }}>
                  {playing.language ? `${playing.language} · ` : ""}
                  {playing.shape === "wide" ? "16:9 · " : "9:16 · "}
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
                    Saved in: {playing.saved.split("/").slice(-2).join("/")}
                  </span>
                )}
                <CoverPictures covers={playing.covers} urlOf={cartoonUrl} onOpen={show} />
                {made && (
                  <button className="btn ghost tiny" disabled={running} onClick={() => makeCover(made)} title={COVER}>
                    {playing.covers ? "Make the cover again" : "Make a cover"}
                  </button>
                )}
                <button className="btn ghost tiny" onClick={() => show(playing.file)}>
                  {isTauri() ? "Show the MP4 in Finder" : "Open the MP4"}
                </button>
                {playing.voice && (
                  <button className="btn ghost tiny" onClick={() => show(playing.voice!)}>
                    {isTauri() ? "Show the voiceover" : "Open the voiceover"}
                  </button>
                )}
                {made?.canRevoice && (
                  <button className="btn ghost tiny" onClick={() => setRevoicing(made)} title={REVOICE}>
                    Change the voice
                  </button>
                )}
                {made?.canWide && (
                  <button className="btn ghost tiny" onClick={() => widen(made)} title={WIDEN}>
                    Make it in 16:9
                  </button>
                )}
                {made?.canWide === false && (
                  <span className="hint muted" style={{ margin: 0 }}>
                    This one cannot be made in 16:9: the files it was drawn from are gone.
                  </span>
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
            Publish this {kind.one}
          </button>
          <button className={wholeList ? "seg active" : "seg"} onClick={() => setWholeList(true)}>
            All {list.length} from this list
          </button>
        </div>
      )}
      <Publish videos={running ? [] : toPublish} />
      <Social videos={running ? [] : toPublish} />

      {items.length > 0 && (
        <Block title={kind.Many} note="Everything made here, newest first.">
          <div className="takes film-takes">
            {byList(items).map((films) =>
              films.length < 2 ? (
                filmRow(films[0])
              ) : (
                <MadeTogether
                  key={films[0].id.split("-")[0]}
                  titles={films.map((film) => film.title)}
                  on={list.some((one) => one.id === films[0].id)}
                  disabled={running}
                  onOpenAll={() => openAll(films)}
                >
                  {films.map(filmRow)}
                </MadeTogether>
              ),
            )}
          </div>
          <Pager {...filmPage.turn} of={kind.many} />
        </Block>
      )}
      {revoicing && (
        <RevoiceDialog
          film={revoicing} options={voiceOptions} search={findVoices} nameOf={voiceName}
          onStart={(ask) => speakAgain(revoicing, ask)} onClose={() => setRevoicing(null)}
        />
      )}
    </>
  );
}
