/**
 * A list of ideas, a video each.
 *
 * The Shorts tab is three deliberate steps — write the script, draw the
 * pictures, look at them, then render — because a picture that disappoints is
 * cheap to fix before the voice has been spoken and expensive afterwards.
 * That is right for a video you care about and wrong for ten of them: filling
 * a week's posting schedule should not mean thirty approvals.
 *
 * So this is a tab of its own rather than a mode of that one: the ideas go
 * in, and finished videos come out, as many as there were ideas. Their
 * scripts can be written and gone through first, a tab each (BatchScripts),
 * or left to be written on the way.
 *
 * Its settings are its own. The option lists are shared, in renderLook.ts,
 * so the two tabs cannot offer different transitions; what each is set to is
 * kept per tab. The one exception is the voice, which is one setting for the
 * whole app — see voiceSettings.ts.
 */

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { LANGUAGES, offered } from "./languages.ts";
import { CostDetail, CostGauge, CostToggle, SHORT_FREE } from "./Cost";
import { Pager } from "./Pager";
import { PAGE_TILES, usePaged } from "./usePaged";
import { Publish } from "./Publish";
import { Social } from "./Social";
import { Block } from "./Block";
import { ShortsEngineOff } from "./ShortsEngine";
import { BatchScripts, useDrafts } from "./BatchScripts";
import { BatchHistory } from "./BatchHistory";
import { madeBatch, newDraft, prepared, withShot, type Drafts } from "./drafts.ts";
import { Sheet } from "./Sheet";
import { VoiceRow, useVoiceSettings } from "./VoiceDialog";
import * as voiceStore from "./voiceSettings.ts";
import {
  CAPTION_STYLES,
  HIGHLIGHTS,
  IMAGE_STYLES,
  TRANSITIONS,
  TRANSITION_SPEEDS,
} from "./renderLook.ts";
import { SaveFolder } from "./SaveFolder";
import { keptPlace, type CaptionPlace } from "./captionPlace";
import {
  cancelJob,
  pickLanguages,
  filePath,
  findShortIdeas,
  type Idea,
  getShortsConfig,
  MOST_IDEAS,
  resumeRun,
  startBatch,
  uploadFile,
  videoUrl,
  type BatchResult,
  type BatchStep,
  type LanguageStep,
  type SceneShot,
  type UnfinishedRun,
  type ShortsConfig,
  type ShortVideo,
} from "./shortsApi";
import { StepLog } from "./StepLog";
import { IdeaFinder, type Use } from "./IdeaFinder";
import { useMadeIdeas } from "./useMadeIdeas.ts";
import { follow } from "./jobs.ts";
import { PauseButton, Unfinished, useUnfinished } from "./Unfinished";

const LENGTHS = [30, 45, 60, 90, 120, 180];
const TONES = [
  "Curious and punchy",
  "Calm and documentary",
  "Warm and friendly",
  "Dramatic and cinematic",
  "Funny and light",
];
/** How a length reads to a person: seconds up to a minute, then minutes. */
function lengthLabel(s: number): string {
  if (s < 60) return `~${s} seconds`;
  const m = s / 60;
  return m % 1 === 0 ? `~${m} minute${m > 1 ? "s" : ""}` : `~${m.toFixed(1)} minutes`;
}

/** Scenes for a length — the same rule the engine uses. */
function plannedScenes(seconds: number): number {
  if (seconds <= 75) return Math.max(5, Math.min(14, Math.round(seconds / 4.5)));
  return Math.max(14, Math.min(44, Math.round(seconds / 7)));
}

/** Roughly how long this Mac needs for one video, in minutes. */
function effortMinutes(seconds: number, khmer: boolean): number {
  const drawing = (plannedScenes(seconds) * 40) / 60;
  const speaking = seconds / (khmer ? 60 : 75);
  return Math.round((drawing + speaking + 0.4 + seconds / 180) * 10) / 10;
}

/** Minutes, said as hours once there are enough of them to matter. */
function spell(minutes: number): string {
  if (minutes < 90) return `${Math.round(minutes)} minutes`;
  const hours = minutes / 60;
  return `${hours.toFixed(hours < 10 ? 1 : 0)} hours`;
}

/**
 * A setting that survives the app closing, kept for this tab alone.
 *
 * These used to be the Shorts tab's own keys, so the two tabs shared a look:
 * change the caption colour for a batch and the next short changed with it.
 * Only the voice is shared now — it is one setting for the whole app, in
 * voiceSettings.ts — and everything else a batch is made with is its own.
 *
 * A setup made before the two were separated is copied across once, by
 * splitFromShorts below, so the split costs nothing that was already set.
 */
/**
 * What the languages list starts as, for somebody who already had one chosen.
 *
 * The single Language box became a list of them, so a choice made before
 * this existed becomes the first entry rather than reverting to the default.
 */
function firstLanguages(older: string): string[] {
  try {
    const before = localStorage.getItem(`shorts.${older}`);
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
 * What the two tabs used to share, as this tab's key and the old shared one.
 *
 * Copied across once, at startup, and never read again — a *fallback* to the
 * shared key would not do: until this tab had written a key of its own it
 * would still be following the Shorts tab, which is the thing being undone.
 */
const WAS_SHARED: [string, string][] = [
  ["ideaList", "shorts.batchIdeaList"],
  ["seconds", "shorts.batchSeconds"],
  ["tone", "shorts.batchTone"],
  ...[
    "langs",
    "imageStyle",
    "transition",
    "transSeconds",
    "capOn",
    "capStyle",
    "capPosition",
    "capUpper",
    "capHighlight",
    "capText",
    "musicOn",
    "musicLevel",
    "saveTo",
    "musicFile",
  ].map((key): [string, string] => [key, `shorts.${key}`]),
];

/** Take a copy of the shared setup, once, so nothing is lost in the split. */
function splitFromShorts(): void {
  try {
    if (localStorage.getItem("batch.split") !== null) return;
    for (const [mine, shared] of WAS_SHARED) {
      const had = localStorage.getItem(shared);
      if (had !== null && localStorage.getItem(`batch.${mine}`) === null) {
        localStorage.setItem(`batch.${mine}`, had);
      }
    }
    localStorage.setItem("batch.split", "done");
  } catch {
    /* storage off: the defaults below are fine */
  }
}

splitFromShorts();

function useKept<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(`batch.${key}`);
      return stored === null ? fallback : (JSON.parse(stored) as T);
    } catch {
      return fallback;
    }
  });
  const keep = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(`batch.${key}`, JSON.stringify(next));
    } catch {
      /* a private window, or storage turned off: the setting just won't last */
    }
  };
  return [value, keep];
}

/**
 * The ideas, as typed: one per line.
 *
 * A pasted list keeps its bullets and numbers, and "1. " is not part of
 * anybody's video idea, so they come off. Blank lines are how people space a
 * list out, so they are not ideas either.
 */
export function ideasIn(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

/**
 * Whatever was typed into the single box this tab used to have, as one idea
 * per line, so an afternoon's thinking is not lost to a change of interface.
 * Read once, when the module loads.
 */
const FROM_THE_OLD_BOX: string[] = (() => {
  try {
    const old = localStorage.getItem("shorts.batchIdeas");
    const list = old ? ideasIn(JSON.parse(old) as string) : [];
    return list.length ? list : [""];
  } catch {
    return [""];
  }
})();

/** A row's own state: the engine's, plus the one it has before the engine starts. */
type RowState = BatchStep["state"] | "queued";

const STATE_LABEL: Record<RowState, string> = {
  queued: "Waiting its turn",
  writing: "Writing the script…",
  rendering: "Rendering…",
  done: "Done",
  failed: "Did not come out",
};

export default function Batch() {
  const [config, setConfig] = useState<ShortsConfig | null>(null);
  const [offline, setOffline] = useState("");
  const [error, setError] = useState("");

  // One idea per row, in the order they will be made. An empty row is a row
  // waiting to be typed into, not an idea, so there is always at least one.
  const [ideas, setIdeas] = useKept<string[]>("ideaList", FROM_THE_OLD_BOX);
  const [seconds, setSeconds] = useKept("seconds", 45);
  const [tone, setTone] = useKept("tone", TONES[0]);
  /*
   * Every language each idea is made in.
   *
   * Shared with the Shorts tab, like the rest of the settings below: someone
   * who posts in two languages posts in two languages whichever tab the
   * video came from. Pick two and every idea makes two videos, each with its
   * own script, voice, captions, title and hashtags — written once per idea
   * and said again for the rest, over one set of pictures. See retell.ts.
   */
  const [keptLangs, setLangs] = useKept<string[]>("langs", firstLanguages("batchLanguage"));
  const langs = offered(keptLangs);

  // The app's one voice setting, not this page's. See voiceSettings.ts.
  const { voice, read, energy, master, pace, speed } = useVoiceSettings();
  const [imageStyle, setImageStyle] = useKept("imageStyle", IMAGE_STYLES[0].key);
  const [transition, setTransition] = useKept("transition", "dissolve");
  const [transSeconds, setTransSeconds] = useKept("transSeconds", 0.4);
  const [capOn, setCapOn] = useKept("capOn", true);
  const [capStyle, setCapStyle] = useKept<"pop" | "minimal" | "boxed">("capStyle", "pop");
  // "bottom", and a saved "middle" read as "bottom" for the style that
  // ignored the setting until now. See captionPlace.ts.
  const [capPosition, setCapPosition] = useKept<CaptionPlace>("capPosition", keptPlace("batch"));
  const [capUpper, setCapUpper] = useKept("capUpper", false);
  const [capHighlight, setCapHighlight] = useKept("capHighlight", "#FCE401");
  const [capText, setCapText] = useKept("capText", "#FFFFFF");
  const [musicOn, setMusicOn] = useKept("musicOn", true);
  const [musicVolume, setMusicVolume] = useKept("musicLevel", 0.2);
  const [saveTo, setSaveTo] = useKept("saveTo", "");
  /*
   * The bed every video in the run is laid over.
   *
   * This used to be read-only here and taken from whatever the Shorts tab
   * had, because the two tabs shared their settings. They no longer do, so
   * it is picked here as well — and it has to be picked somewhere: the
   * generated bed it falls back to measured −61 dB in a finished video, not
   * quiet but absent.
   */
  const [musicFile, setMusicFile] = useKept<{ name: string; path: string } | null>(
    "musicFile",
    null,
  );
  const musicRef = useRef<HTMLInputElement>(null);

  const [running, setRunning] = useState(false);
  const [jobId, setJobId] = useState("");
  const unfinished = useUnfinished("batch", running);
  const [lines, setLines] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [rows, setRows] = useState<BatchStep[]>([]);
  /** How many rows, from the top, the engine was given. The ones under them wait for another time. */
  const [given, setGiven] = useState(0);
  const madeIdeas = useMadeIdeas();
  /** The scripts, by idea. */
  const store = useDrafts();
  const [busy, setBusy] = useState(false);
  /** The idea being made now: what the engine says of pictures and languages is about it. */
  const [making, setMaking] = useState("");
  const [videos, setVideos] = useState<ShortVideo[]>([]);
  const videoPage = usePaged(videos, PAGE_TILES);
  /** The batch from the history that is on the page, and how many videos were made since the page opened. */
  const [opened, setOpened] = useState<{ id: string; ideas: string[]; drafts: Drafts } | null>(null);
  const [madeCount, setMadeCount] = useState(0);
  /** Whose token detail is open; one at a time. */
  const [costOpen, setCostOpen] = useState("");
  const [failed, setFailed] = useState<BatchResult["failed"]>([]);
  const logRef = useRef<HTMLPreElement>(null);

  // The rows that are actually ideas. The queue is built from these, so the
  // row numbers on the page and the engine's own numbering are the same.
  const ready = ideas.map((idea) => idea.trim()).filter(Boolean).slice(0, MOST_IDEAS);
  const full = ideas.length >= MOST_IDEAS;
  /** What the counts on the page are about: the ones being made, or the whole list before it starts. */
  const count = running && given ? given : ready.length;
  /*
   * Every language a run will make, and the one each script is written in —
   * the engine's own rule, repeated so the page counts the same videos the
   * engine will make.
   */
  const wanted = pickLanguages(langs, langs[0] ?? LANGUAGES[0]);
  const language = wanted[0];
  const manyLangs = wanted.length > 1;
  const khmer = language === "Khmer";

  /** Tick a language on, or off — never all of them off. */
  function toggleLanguage(one: string) {
    const on = langs.includes(one);
    if (on && langs.length === 1) return;
    setLangs(on ? langs.filter((x) => x !== one) : [...langs, one]);
  }
  /*
   * Minutes per idea, not per video.
   *
   * An extra language does not double it: the pictures are drawn once for
   * the idea and shared, and only the narration happens again. A quarter of
   * the first video's time is the honest figure for each one after it.
   */
  const each = effortMinutes(seconds, khmer) * (1 + (wanted.length - 1) * 0.25);

  const look = useCallback(() => {
    getShortsConfig()
      .then((got) => {
        setConfig(got);
        setOffline("");
      })
      .catch((e: unknown) =>
        setOffline(e instanceof Error ? e.message : "The shorts engine is not answering."),
      );
  }, []);
  useEffect(look, [look]);

  // A log that follows itself. Its stream is left open when the page is left:
  // the page is only hidden, and is still listening when it is come back to.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  /** Put the cursor in a row the moment it appears. */
  const rowRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  useEffect(() => {
    if (focusAt === null) return;
    rowRefs.current[focusAt]?.focus();
    setFocusAt(null);
  }, [focusAt]);

  function addIdea(at = ideas.length) {
    if (ideas.length >= MOST_IDEAS) return;
    const next = [...ideas];
    next.splice(at, 0, "");
    setIdeas(next);
    setFocusAt(at);
  }

  /** One row becomes several — a pasted list turning into its rows. */
  function spreadIdeas(index: number, parts: string[]) {
    const next = [...ideas];
    next.splice(index, 1, ...(parts.length ? parts : [""]));
    const kept = next.slice(0, MOST_IDEAS);
    setIdeas(kept);
    setFocusAt(Math.min(index + parts.length - 1, kept.length - 1));
  }

  function editIdea(index: number, value: string) {
    if (value.includes("\n")) return spreadIdeas(index, ideasIn(value));
    const next = [...ideas];
    next[index] = value;
    setIdeas(next);
  }

  function removeIdea(index: number) {
    const next = ideas.filter((_, i) => i !== index);
    setIdeas(next.length ? next : [""]);
  }

  const blocked = !config?.ffmpeg.ok || !config?.voice.ok || !config?.claude.ok;

  // What each tile says it is set to, in the words the controls use.
  const lookLabel = IMAGE_STYLES.find((one) => one.key === imageStyle)?.label ?? "Custom";
  const transitionLabel = TRANSITIONS.find((one) => one.key === transition)?.label ?? transition;
  const captionLabel = CAPTION_STYLES.find((one) => one.key === capStyle)?.label ?? capStyle;

  /** The rows with something still to make: what is typed, and not the ones that came out. */
  const waiting = ready.filter((idea) => !rows.some((row) => row?.state === "done" && row.idea === idea));

  /** The chosen ones onto the list, or made straight away with the rest of the list left under them. */
  function takeIdeas(chosen: Idea[], how: Use) {
    const picked = chosen.map((one) => one.idea).slice(0, MOST_IDEAS - waiting.length);
    if (!picked.length) return;
    if (how === "make") return void onStart(picked, waiting);
    // What came out leaves, so that starting the list does not make it again.
    setRows([]);
    setIdeas([...waiting, ...picked]);
    setFocusAt(waiting.length);
  }

  async function onStart(making = ready, later: string[] = []) {
    if (!making.length || running || busy) return;
    setError("");
    const drafts = making.map((idea) => prepared(store.now()[idea]));
    if (drafts.some(Boolean)) {
      try {
        if (!(await getShortsConfig()).batchScripts)
          throw new Error("The shorts engine is an older version, and would write these scripts again. Restart it, then make the videos.");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    store.keepOnly([...making, ...later]);
    setLines([]);
    setProgress(0);
    // The empty rows go now, so what is on the page is the queue: row three
    // is the engine's third video, whatever was typed and deleted above it.
    setIdeas([...making, ...later]);
    setGiven(making.length);
    setOpened(null);
    madeIdeas.sent(making);
    setRows([]);
    setVideos([]);
    setFailed([]);
    setRunning(true);
    try {
      const { jobId: id } = await startBatch({
        ideas: making,
        // The scripts and pictures gone through on the page, used as they are.
        prepared: drafts,
        seconds,
        tone,
        language,
        // Every language each idea should come out in. One is the batch
        // this tab always ran; several make one video per language per
        // idea, over one set of pictures. See languages.ts.
        languages: wanted,
        voice: { key: voice, style: read, energy, pace, mastering: master, speed },
        visuals: { style: imageStyle },
        transition: { name: transition, seconds: transSeconds },
        captions: {
          on: capOn,
          style: capStyle,
          position: capPosition,
          uppercase: capUpper,
          colours: { highlight: capHighlight, text: capText },
        },
        music: { on: musicOn, volume: musicVolume, file: musicFile?.path },
        // A folder of your own, one folder per video. The engine checks it
        // before it starts, so a mistyped path costs nothing rather than a
        // whole list of renders.
        saveTo,
      });
      listen(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRunning(false);
    }
  }

  /** A batch from the history, back on the page as it was made, with the settings it was made with. */
  function onOpenBatch(id: string, all: ShortVideo[]) {
    const { ideas: asked, languages, drafts } = madeBatch(all);
    setError("");
    setOpened({ id, ideas: asked, drafts });
    setIdeas(asked);
    if (languages.length) setLangs(languages);
    store.replace(drafts);
    setGiven(asked.length);
    setRows([]);
    setFailed([]);
    setLines([]);
    setProgress(0);
    setVideos(all);
    const was = all[0]?.request;
    if (was?.voice) {
      // The app's one voice, as opening a short does: lines already spoken are only used again in the same voice.
      voiceStore.set({
        voice: was.voice.key,
        read: was.voice.style ?? voiceStore.DEFAULTS.read,
        energy: was.voice.energy ?? voiceStore.DEFAULTS.energy,
        master: was.voice.mastering ?? voiceStore.DEFAULTS.master,
        pace: was.voice.pace ?? voiceStore.DEFAULTS.pace,
        speed: was.voice.speed ?? voiceStore.DEFAULTS.speed,
      });
    }
    if (was?.visuals?.style !== undefined) setImageStyle(was.visuals.style);
    if (was?.transition) {
      setTransition(was.transition.name);
      if (was.transition.seconds) setTransSeconds(was.transition.seconds);
    }
    if (was?.captions) {
      setCapOn(was.captions.on);
      setCapStyle(was.captions.style as "pop" | "minimal" | "boxed");
      setCapPosition(was.captions.position as CaptionPlace);
      setCapUpper(was.captions.uppercase);
    }
    if (was?.music) {
      setMusicOn(was.music.on);
      setMusicVolume(was.music.volume);
    }
    window.setTimeout(() => document.querySelector(".batch-scripts")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }

  /** Carry on with a list that was put down. Its ideas become the queue again. */
  async function onResume(waiting: UnfinishedRun) {
    setError("");
    setLines([]);
    setProgress(0);
    setRunning(true);
    try {
      const { jobId: id, run } = await resumeRun(waiting.id);
      const asked = run.request.ideas ?? [];
      setIdeas(asked);
      setGiven(asked.length);
      setLangs(pickLanguages(run.request.languages ?? [], run.request.language ?? language));
      setRows([]);
      setFailed([]);
      setVideos(run.items.flatMap((item) => Object.values(item.made)));
      // What it had written and drawn, back under its idea.
      for (const [n, item] of run.items.entries()) {
        const spokenIn = item.spokenIn ?? run.request.language ?? language;
        const first = item.scripts[spokenIn] ?? item.script;
        if (!first) continue;
        store.change(item.idea ?? asked[n], (was) => ({
          ...(was ?? newDraft(spokenIn, first)),
          spokenIn,
          byLang: { ...item.scripts, [spokenIn]: first },
          shots: item.shots.flatMap((name, index) => (name ? [{ index, name, prompt: first.scenes[index]?.imagePrompt ?? "", seed: 0 }] : [])),
          voices: item.projects,
        }));
      }
      listen(id);
      // It is going on now, so it is no longer waiting.
      void unfinished.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRunning(false);
      void unfinished.refresh();
    }
  }

  function listen(id: string) {
    setJobId(id);
    let on = "";
    const source = follow(id, "batch", "Your batch");
    // The engine replays a job's whole log to anything that connects, so
    // every connection — including a reconnection — starts the log again
    // rather than appending a second copy of it.
    source.addEventListener("open", () => setLines([]));
    source.addEventListener("log", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { line: string; progress: number };
      setLines((prev) => [...prev, data.line]);
      setProgress(data.progress);
    });
    // The render sends a step for every picture it draws as well; only the
    // batch's own steps say which idea is where, so the rest are ignored.
    source.addEventListener("step", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        batch?: BatchStep;
        language?: LanguageStep;
        video?: ShortVideo;
        project?: string;
      } & Partial<SceneShot>;
      const { video } = data;
      if (on && data.language?.script) {
        const { name, script } = data.language;
        store.change(on, (was) => was && { ...was, byLang: { ...was.byLang, [name]: script } });
      }
      if (on && typeof data.index === "number" && data.name && data.source !== "gradient")
        store.change(on, (was) => was && withShot(was, data as SceneShot));
      if (on && data.project) store.change(on, (was) => was && { ...was, project: was.project ?? data.project });
      // Its spoken lines, so that one can be heard and said again.
      if (on && video?.language && video.project) {
        const { language: name, project, takes } = video;
        store.change(on, (was) => was && { ...was, voices: { ...was.voices, [name]: project }, takes: { ...was.takes, [name]: takes ?? [] } });
      }
      if (!data.batch) return;
      const step = data.batch;
      on = step.idea;
      setMaking(step.state === "done" || step.state === "failed" ? "" : on);
      if (step.script) {
        const { language: name, script } = step.script;
        store.change(on, (was) => was ?? newDraft(name, script));
      }
      setRows((prev) => {
        const next = [...prev];
        next[step.index] = step;
        return next;
      });
      if (data.video) {
        const made = data.video;
        setVideos((prev) => (prev.some((v) => v.file === made.file) ? prev : [...prev, made]));
        setMadeCount((n) => n + 1);
        madeIdeas.refresh();
      }
    });
    source.addEventListener("done", (e) => {
      const result = JSON.parse((e as MessageEvent).data) as BatchResult;
      setVideos(result.videos ?? []);
      setFailed(result.failed ?? []);
      setProgress(1);
      setRunning(false);
      source.close();
    });
    source.addEventListener("error", (e) => {
      const raw = (e as MessageEvent).data;
      if (!raw) {
        // No payload means the connection dropped, not the batch. A batch of
        // ten is hours of rendering and a stream that long will blip;
        // treating that as a failure would report a stop that never
        // happened and abandon a job still running. EventSource reconnects
        // by itself, the log is replayed, and the rows pick up again at the
        // next idea the engine starts.
        return;
      }
      setError((JSON.parse(raw) as { error: string }).error);
      setRunning(false);
      source.close();
    });
    source.addEventListener("paused", () => {
      setRunning(false);
      source.close();
    });
  }

  async function save(file: string) {
    try {
      if (isTauri()) await revealItemInDir(await filePath(file));
      else {
        const link = document.createElement("a");
        link.href = videoUrl(file);
        link.download = file;
        link.click();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      {offline && (
        <ShortsEngineOff onAgain={look} />
      )}

      {error && (
        <Block title="That did not work">
          <p className="hint">{error}</p>
        </Block>
      )}

      <Unfinished
        items={unfinished.items}
        busy={running || blocked}
        replaces={(run) =>
          ready.length && ready.join("\n") !== run.ideas?.join("\n") ? "the ideas on the page" : ""
        }
        onResume={(run) => void onResume(run)}
        onChange={() => void unfinished.refresh()}
        onError={setError}
      />

      <Block
        fold
        title="Video ideas"
        note={
          running
            ? "The queue. Each idea is written and rendered in turn — the one in progress is highlighted."
            : "One idea, one video. Add as many as you like; they are written and rendered one at a time, in the order they are in here."
        }
        aside={
          count ? (
            <span className="count">
              {count} idea{count > 1 ? "s" : ""}
            </span>
          ) : undefined
        }
      >
        <IdeaFinder
          page="batch" noScripts several room={MOST_IDEAS - waiting.length}
          formula={`${lengthLabel(seconds)}, ${tone.toLowerCase()}`}
          isMade={madeIdeas.isMade} one="video" many="videos" written={false}
          disabled={running || blocked}
          onFind={(ask) => findShortIdeas({ ...ask, not: [...madeIdeas.had(), ...ask.not, ...ready], seconds, tone, language })}
          onUse={takeIdeas}
        />
        <p className="idea-own">Your list of ideas</p>
        <ol className="idea-list">
          {ideas.map((idea, i) => {
            const row = rows[i];
            // Its state outlives the batch: a finished list still shows which
            // ones came out and which did not, so there is something to act
            // on rather than a log to re-read.
            const state: RowState | null = row?.state ?? (running && i < given ? "queued" : null);
            return (
              <li key={i} className={`idea-row ${state ?? ""}`}>
                <span className="idea-n">{i + 1}</span>
                <span className="idea-main">
                  <input
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    type="text"
                    value={idea}
                    disabled={running || busy}
                    placeholder={i === 0 ? "Three things tourists get wrong about Khmer coffee" : "Another idea…"}
                    onChange={(e) => editIdea(i, e.target.value)}
                    onPaste={(e) => {
                      // A single-line input drops the newlines out of pasted
                      // text before `change` ever sees it, so a pasted list
                      // has to be caught here or it arrives as one long idea.
                      const pasted = e.clipboardData.getData("text");
                      if (!pasted.includes("\n")) return;
                      const parts = ideasIn(pasted);
                      if (parts.length < 2) return;
                      e.preventDefault();
                      // Into an empty row the list replaces it; into a row
                      // with words in it the list follows them.
                      spreadIdeas(i, idea.trim() ? [idea, ...parts] : parts);
                    }}
                    onKeyDown={(e) => {
                      // Enter opens the next row, the way a list behaves.
                      if (e.key === "Enter" && idea.trim()) {
                        e.preventDefault();
                        addIdea(i + 1);
                      }
                      // Backspace in an empty row removes it, as long as it
                      // is not the only one left.
                      if (e.key === "Backspace" && !idea && ideas.length > 1) {
                        e.preventDefault();
                        removeIdea(i);
                        setFocusAt(Math.max(0, i - 1));
                      }
                    }}
                  />
                  {state && (
                    <em className="idea-note">
                      {state === "failed" && row?.why
                        ? row.why
                        : [
                            STATE_LABEL[state],
                            state === "rendering" && row?.scenes ? `${row.scenes} scenes` : "",
                            // How many files this idea turned into, when it
                            // was made in several languages.
                            state === "done" && (row?.made ?? 0) > 1
                              ? `${row!.made} languages`
                              : "",
                            row?.title,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                    </em>
                  )}
                </span>
                {/* Not while it is running: removing row three mid-batch
                    would renumber the queue under the engine's feet. */}
                <button
                  className="idea-x"
                  title="Remove this idea"
                  aria-label="Remove this idea"
                  disabled={running || busy}
                  onClick={() => removeIdea(i)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>

        {!running && (
          <div className="setup-row">
            <button className="btn ghost" onClick={() => addIdea()} disabled={full}>
              + Add an idea
            </button>
            {full && <span className="hint muted" style={{ margin: 0 }}>That is the {MOST_IDEAS} a batch takes.</span>}
          </div>
        )}

        <p className="hint muted">
          {count === 0 ? (
            <>
              Type an idea above, or paste a whole list into one row — it splits itself into a
              row each, bullets and numbers removed. Up to {MOST_IDEAS}.
            </>
          ) : (
            <>
              {manyLangs ? (
                <>
                  {count} idea{count > 1 ? "s" : ""} in {wanted.length} languages —{" "}
                  <strong>
                    {count * wanted.length} video
                    {count * wanted.length > 1 ? "s" : ""}
                  </strong>{" "}
                  ({wanted.join(", ")}) at {lengthLabel(seconds)} each.
                </>
              ) : (
                <>
                  {count} video{count > 1 ? "s" : ""} at {lengthLabel(seconds)} each
                </>
              )}{" "}
              — about {plannedScenes(seconds)} pictures per idea
              {manyLangs ? ", drawn once and shared by its languages" : ""}, so roughly{" "}
              <strong>{spell(each * count)}</strong> of rendering on this Mac. Each one
              lands in the Shorts library as it finishes, so you can start posting before the
              last one is done.
            </>
          )}
        </p>
      </Block>

      <Block
        fold
        title="How they are made"
        note="Every video in the batch is made with these — the same voice, read, pictures, captions and music the Shorts tab is set to, so a batch sounds like the shorts made beside it."
      >
        <div className="shorts-row" style={{ marginTop: 0 }}>
          <label className="field" style={{ marginTop: 0 }}>
            <span>Length</span>
            <span className="select-wrap">
              <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                {LENGTHS.map((s) => (
                  <option key={s} value={s}>
                    {lengthLabel(s)}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field grow" style={{ marginTop: 0 }}>
            <span>Tone</span>
            <span className="select-wrap">
              <select value={tone} onChange={(e) => setTone(e.target.value)}>
                {TONES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </span>
          </label>
        </div>

        {/*
          * The languages every idea is made in. One control: tick two and
          * each idea makes two videos, each with its own script and voice.
          */}
        <div className="field also-in">
          <span>Languages</span>
          <div className="chips">
            {LANGUAGES.map((one) => {
              const on = langs.includes(one);
              return (
                <button
                  key={one}
                  className={on ? "chip active" : "chip"}
                  disabled={running}
                  title={on && langs.length === 1 ? "A video has to be in some language" : undefined}
                  onClick={() => toggleLanguage(one)}
                >
                  {one}
                </button>
              );
            })}
          </div>
        </div>

        {/*
          * One tile a group, each opening its own dialog — the same four the
          * Shorts tab shows, because a batch is made with the same settings.
          */}
        <div className="vd-row">
          <VoiceRow />

          <Sheet
            label="Visuals"
            value={lookLabel}
            detail={transition === "cut" ? "Hard cuts" : `${transitionLabel} · ${transSeconds}s`}
            note="What the pictures look like, and what happens between one scene and the next. The same for every video in the batch."
          >
            <div className="set-grid">
              <span className="set-label">Look</span>
              <div className="chips">
                {IMAGE_STYLES.map((one) => (
                  <button
                    key={one.key}
                    className={one.key === imageStyle ? "chip active" : "chip"}
                    onClick={() => setImageStyle(one.key)}
                  >
                    {one.label}
                  </button>
                ))}
              </div>

              <span className="set-label">Between scenes</span>
              <div className="set-ctl">
                <span className="select-wrap">
                  <select value={transition} onChange={(e) => setTransition(e.target.value)}>
                    {TRANSITIONS.map((one) => (
                      <option key={one.key} value={one.key}>
                        {one.label}
                      </option>
                    ))}
                  </select>
                </span>
                <span className="select-wrap">
                  <select
                    value={transSeconds}
                    disabled={transition === "cut"}
                    onChange={(e) => setTransSeconds(Number(e.target.value))}
                  >
                    {TRANSITION_SPEEDS.map((one) => (
                      <option key={one.seconds} value={one.seconds}>
                        {one.label} — {one.seconds}s
                      </option>
                    ))}
                  </select>
                </span>
              </div>
            </div>
          </Sheet>

          <Sheet
            label="Captions"
            value={capOn ? captionLabel : "Off"}
            detail={
              capOn
                ? `${capPosition === "middle" ? "Middle" : "Bottom"}${capUpper ? " · CAPS" : ""}`
                : "Nothing burnt on"
            }
            off={!capOn}
            note="The spoken words burnt onto the picture, one at a time as they are said."
          >
            <div className="set-grid">
              <span className="set-label">Burn in</span>
              <div className="set-ctl">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={capOn}
                    disabled={running}
                    onChange={(e) => setCapOn(e.target.checked)}
                  />
                  <span>{capOn ? "On" : "Off — the pictures are rendered clean"}</span>
                </label>
              </div>

              {capOn && (
                <>
                  <span className="set-label">Style</span>
                  <div className="set-ctl">
                    <div className="segmented small">
                      {CAPTION_STYLES.map((one) => (
                        <button
                          key={one.key}
                          className={one.key === capStyle ? "seg active" : "seg"}
                          onClick={() => setCapStyle(one.key)}
                        >
                          {one.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <span className="set-label">Position</span>
                  <div className="set-ctl">
                    <div className="segmented small">
                      {(["middle", "bottom"] as const).map((one) => (
                        <button
                          key={one}
                          className={one === capPosition ? "seg active" : "seg"}
                          onClick={() => setCapPosition(one)}
                        >
                          {one === "middle" ? "Middle" : "Bottom"}
                        </button>
                      ))}
                    </div>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={capUpper}
                        onChange={(e) => setCapUpper(e.target.checked)}
                      />
                      <span>UPPERCASE (Latin only)</span>
                    </label>
                  </div>

                  <span className="set-label">Spoken word</span>
                  <div className="set-ctl">
                    <label className="swatch">
                      <input
                        type="color"
                        value={capHighlight}
                        onChange={(e) => setCapHighlight(e.target.value)}
                      />
                    </label>
                    <div className="chips">
                      {HIGHLIGHTS.map((colour) => (
                        <button
                          key={colour.hex}
                          className={
                            colour.hex === capHighlight.toUpperCase() ? "chip active" : "chip"
                          }
                          title={colour.label}
                          onClick={() => setCapHighlight(colour.hex)}
                        >
                          <span className="dab" style={{ background: colour.hex }} />
                          {colour.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <span className="set-label">Other words</span>
                  <div className="set-ctl">
                    <label className="swatch">
                      <input
                        type="color"
                        value={capText}
                        onChange={(e) => setCapText(e.target.value)}
                      />
                      <span className="muted">Behind the word being said</span>
                    </label>
                  </div>
                </>
              )}
            </div>
          </Sheet>

          <Sheet
            label="Music"
            value={musicOn ? (musicFile ? "Your file" : "Generated bed") : "Off"}
            detail={
              musicOn
                ? musicVolume > 0
                  ? `${Math.round(musicVolume * 100)}% · ${Math.round(-20 * Math.log10(musicVolume))} dB under`
                  : "Silent"
                : "The voice alone"
            }
            off={!musicOn}
            note="A bed under every video in the run: a file of your own, or one generated from each script's mood."
          >
            <div className="set-grid">
              <span className="set-label">Music</span>
              <div className="set-ctl">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={musicOn}
                    disabled={running}
                    onChange={(e) => setMusicOn(e.target.checked)}
                  />
                  <span>{musicOn ? "On" : "Off — the voice alone"}</span>
                </label>
              </div>

              {musicOn && (
                <>
                  <span className="set-label">Track</span>
                  <div className="set-ctl">
                    <button
                      className="btn ghost tiny"
                      onClick={() => musicRef.current?.click()}
                      disabled={running}
                    >
                      Choose a file…
                    </button>
                    <span className={musicFile ? "sample-name ok" : "sample-name"}>
                      {musicFile ? `✓ ${musicFile.name}` : "None — a bed is generated here"}
                    </span>
                    {musicFile && (
                      <button className="btn ghost tiny" onClick={() => setMusicFile(null)}>
                        Remove
                      </button>
                    )}
                  </div>

                  <span className="set-label">Volume</span>
                  <div className="set-ctl">
                    <input
                      className="grow"
                      type="range"
                      min={0}
                      max={0.5}
                      step={0.01}
                      value={musicVolume}
                      disabled={running}
                      onChange={(e) => setMusicVolume(Number(e.target.value))}
                    />
                    <span className="set-read">
                      {musicVolume > 0 ? (
                        <>
                          <strong>{Math.round(musicVolume * 100)}%</strong> ·{" "}
                          {Math.round(-20 * Math.log10(musicVolume))} dB under
                        </>
                      ) : (
                        "Silent"
                      )}
                    </span>
                  </div>
                </>
              )}
            </div>
          </Sheet>
        </div>

        {/* Outside the dialog, because one torn down on Done would lose the
            pick it was in the middle of. */}
        <input
          ref={musicRef}
          type="file"
          accept="audio/*"
          hidden
          onChange={async (e) => {
            const chosen = e.target.files?.[0];
            if (!chosen) return;
            try {
              setMusicFile({ name: chosen.name, path: await uploadFile(chosen) });
              setMusicOn(true);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        />

        <SaveFolder value={saveTo} onChange={setSaveTo} disabled={running} />
      </Block>

      <BatchScripts
        ideas={ready}
        store={store}
        languages={wanted}
        seconds={seconds}
        tone={tone}
        imageStyle={imageStyle}
        voice={{ key: voice, style: read, energy, pace, mastering: master, speed }}
        running={running}
        making={running ? making : ""}
        blocked={blocked || !!offline}
        onBusy={setBusy}
      />

      <Block
        fold
        title="Make them"
        note="One video at a time, in order. An idea that fails is reported and the rest carry on. Use the rest of the app meanwhile: this carries on, and an alert says when it is done."
      >
        <div className="setup-row" style={{ marginTop: 0 }}>
          <button
            className="btn primary"
            onClick={() => void onStart()}
            disabled={!ready.length || running || busy || blocked || !!offline}
          >
            {running
              ? "Making them…"
              : `${ready.every((idea) => store.drafts[idea]) ? "Make" : "Write & make"} ${ready.length * wanted.length || ""} video${
                  ready.length * wanted.length === 1 ? "" : "s"
                }`}
          </button>
          {running && jobId && unfinished.able && <PauseButton job={jobId} onError={setError} />}
          {running && jobId && (
            <button
              className="stop"
              title="Stop the batch"
              aria-label="Stop the batch"
              onClick={async () => {
                await cancelJob(jobId);
                setRunning(false);
                setLines((prev) => [...prev, "Stopped. The videos already finished are kept."]);
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
              </svg>
            </button>
          )}
          {(running || progress > 0) && (
            <div className="progress">
              <i style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>

        {lines.length > 0 && (
          <StepLog lines={lines} running={running} boxRef={logRef} />
        )}

        {failed.length > 0 && (
          <p className="hint">
            {failed.length} idea{failed.length > 1 ? "s" : ""} did not come out. They are listed
            in the queue with the reason — paste one into the Shorts tab to see it fail slowly,
            or just try the batch again.
          </p>
        )}
      </Block>

      {videos.length > 0 && (
        <Block
          fold
          title="The videos"
          note="Each one is in the Shorts library too, with its script, pictures and spoken lines beside it."
          aside={<span className="count">{videos.length} made</span>}
        >
          <div className="batch-videos">
            {videoPage.shown.map((video) => (
              <Fragment key={video.file}>
              <div className="batch-video">
                <video src={videoUrl(video.file)} controls playsInline preload="metadata" />
                {/* Which language, when a run made the same idea in several
                    — two files of one idea are otherwise indistinguishable
                    until you play them. */}
                {manyLangs && video.language && (
                  <span className="lang-tag">{video.language}</span>
                )}
                <strong>{video.title}</strong>
                <span className="hint muted" style={{ margin: 0 }}>
                  {video.seconds.toFixed(0)}s · {(video.bytes / 1e6).toFixed(1)} MB
                </span>
                {video.saved && (
                  <span className="hint muted" style={{ margin: 0 }} title={video.saved}>
                    Saved in: {video.saved.split("/").slice(-2).join("/")}
                  </span>
                )}
                {video.spent && (
                  <span className="batch-cost">
                    <CostGauge spent={video.spent} />
                    <CostToggle
                      spent={video.spent}
                      id={video.id}
                      title={video.title}
                      open={costOpen === video.id}
                      onToggle={() => setCostOpen(costOpen === video.id ? "" : video.id)}
                    />
                  </span>
                )}
                <button className="btn ghost tiny" onClick={() => save(video.file)}>
                  {isTauri() ? "Show in Finder" : "Download MP4"}
                </button>
              </div>
              {/* Under its row rather than in the tile, which is too narrow
                  for it, and named because it is no longer beside it. */}
              {costOpen === video.id && video.spent?.steps && (
                <div className="batch-cost-detail">
                  <strong>{video.title}</strong>
                  <CostDetail
                    spent={video.spent}
                    id={video.id}
                    free={SHORT_FREE}
                    apart="Research and drafts that were not used are not counted here."
                  />
                </div>
              )}
              </Fragment>
            ))}
          </div>
          <Pager {...videoPage.turn} of="videos" />
        </Block>
      )}

      {/*
        * The whole run, ready to go up. Each one keeps its own title and
        * description — the batch is the thing that saves the time, so they
        * are read down the page once and sent with one button.
        */}
      <Publish videos={videos} />
      <Social videos={videos} />

      <BatchHistory
        made={madeCount + (offline || !config ? 0 : 1)}
        busy={running || busy}
        open={opened?.id ?? ""}
        replaces={
          // One opened and left as it was is in the history still.
          ready.length && !(opened && opened.ideas === ideas && opened.drafts === store.drafts) ? `the ${ready.length === 1 ? "idea" : `${ready.length} ideas`} on the page` : ""}
        onOpen={onOpenBatch}
        onShow={(file) => void save(file)}
        onError={setError}
      />
    </>
  );
}
