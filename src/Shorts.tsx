/**
 * Faceless shorts, inside this app.
 *
 * The work is done by the Shorts Studio engine next door: Claude writes the
 * script, this app's own voice engine speaks it, Pollinations draws the
 * scenes, and ffmpeg puts them together — all on this machine. This file is
 * only the interface to it.
 *
 * That engine is started separately (`npm run dev` in ../shorts-studio),
 * because it needs Node, the Claude CLI and an ffmpeg built with libass, none
 * of which Throughline installs. When it is not running this page says so and
 * says what to type, rather than showing dead controls.
 */

import CoverPictures from "./CoverPictures";
import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { LANGUAGES, offered } from "./languages.ts";
import { CostDetail, CostGauge, CostToggle, SHORT_FREE } from "./Cost";
import { Pager } from "./Pager";
import { PAGE_ROWS, useEnginePages } from "./usePaged";
import { Block } from "./Block";
import { Sheet } from "./Sheet";
import {
  CAPTION_STYLES,
  HIGHLIGHTS,
  IMAGE_STYLES,
  TRANSITIONS,
  TRANSITION_SPEEDS,
} from "./renderLook.ts";
import { Publish } from "./Publish";
import { Social } from "./Social";
import { SaveFolder } from "./SaveFolder";
import { keptPlace, type CaptionPlace } from "./captionPlace";
import { Preview } from "./Preview";
import { VoiceRow, useVoiceSettings } from "./VoiceDialog";
import * as voiceStore from "./voiceSettings.ts";
import {
  deleteShort,
  filePath,
  estimateSeconds,
  findShortIdeas,
  type Idea,
  getShorts,
  getShortsPage,
  getShortsConfig,
  sayAgain,
  startRender,
  getRuns,
  resumeRun,
  type UnfinishedRun,
  startSceneImage,
  startSceneImages,
  startSceneVoice,
  cancelJob,
  pickLanguages,
  uploadFile,
  type LanguageSet,
  type LanguageStep,
  type SceneTake,
  sceneUrl,
  type SceneShot,
  videoUrl,
  writeScript,
  type Scene,
  type Script,
  type ShortsConfig,
  type ShortVideo,
  Stopped,
  type Hold,
} from "./shortsApi";
import { StepLog } from "./StepLog";
import { IdeaFinder, type Use } from "./IdeaFinder";
import { useMadeIdeas } from "./useMadeIdeas.ts";
import { begin, follow, type Work } from "./jobs.ts";
import { useWriting, WritingButtons } from "./PauseWriting";
import { PauseButton, Unfinished, useUnfinished } from "./Unfinished";

const LENGTHS = [30, 45, 60, 90, 120, 180, 240, 300];

/** How a length reads to a person: seconds up to a minute, then minutes. */
function lengthLabel(s: number): string {
  if (s < 60) return `~${s} seconds`;
  const m = s / 60;
  return m % 1 === 0 ? `~${m} minute${m > 1 ? "s" : ""}` : `~${m.toFixed(1)} minutes`;
}

/**
 * Scenes for a length — the same rule the engine uses, so the estimate shown
 * here is the work that will actually happen rather than a guess.
 */
function plannedScenes(seconds: number): number {
  if (seconds <= 75) return Math.max(5, Math.min(14, Math.round(seconds / 4.5)));
  return Math.max(14, Math.min(44, Math.round(seconds / 7)));
}

/**
 * Roughly how long this Mac needs, in minutes.
 *
 * Shown before the render rather than discovered during it: a picture is
 * about forty seconds on this machine — measured, not assumed — so a long
 * video is mostly spent drawing, and that is worth knowing before pressing
 * the button rather than twenty minutes in.
 */
function renderMinutes(scenes: number, seconds: number, khmer: boolean): number {
  const drawing = (scenes * 40) / 60;
  const speaking = seconds / (khmer ? 60 : 75);
  return Math.round((drawing + speaking + 0.4 + seconds / 180) * 10) / 10;
}

function effortMinutes(seconds: number, khmer: boolean): number {
  const drawing = (plannedScenes(seconds) * 40) / 60;
  const speaking = seconds / (khmer ? 60 : 75);
  return Math.round((drawing + speaking + 0.4 + seconds / 180) * 10) / 10;
}
const TONES = [
  "Curious and punchy",
  "Calm and documentary",
  "Warm and friendly",
  "Dramatic and cinematic",
  "Funny and light",
];
const MOODS = ["upbeat", "calm", "dramatic", "mysterious", "inspiring"] as const;

/**
 * A setting that survives the app closing.
 *
 * Choosing a voice, a read, a caption colour and a music level before every
 * video is work nobody should repeat — these are preferences, not decisions
 * about one particular short. Written per key so a value added later does not
 * disturb the ones already stored, and wrapped because storage throws rather
 * than returning nothing when it is unavailable.
 */
function useKept<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(`shorts.${key}`);
      return stored === null ? fallback : (JSON.parse(stored) as T);
    } catch {
      return fallback;
    }
  });
  const keep = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(`shorts.${key}`, JSON.stringify(next));
    } catch {
      /* a private window, or storage turned off: the setting just won't last */
    }
  };
  return [value, keep];
}

/**
 * What the languages list starts as, for somebody who already had one chosen.
 *
 * The single Language box became a list of them. Reading the old setting as
 * the first entry means a choice made before this existed is still the same
 * choice afterwards, instead of silently reverting to the default.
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

/** The settings a finished video was made with, in one line. */
function madeWith(video: ShortVideo): string {
  const r = video.request;
  if (!r) return "";
  const bits: string[] = [];
  if (r.voice?.key) bits.push(r.voice.key);
  if (r.voice?.style) bits.push(r.voice.style);
  else if (r.voice) bits.push("undirected");
  if (r.voice?.pace && r.voice.pace !== "natural") bits.push(`${r.voice.pace} pace`);
  if (r.voice?.speed && Math.abs(r.voice.speed - 1) > 0.01) bits.push(`${r.voice.speed}×`);
  if (r.visuals?.style) bits.push(r.visuals.style);
  if (r.transition) {
    const look = TRANSITIONS.find((t) => t.key === r.transition?.name);
    if (look) bits.push(look.key === "cut" ? "hard cuts" : look.label.toLowerCase());
  }
  if (r.captions) bits.push(r.captions.on ? `${r.captions.style} captions` : "no captions");
  if (r.music) bits.push(r.music.on ? `music ${Math.round(r.music.volume * 100)}%` : "no music");
  return bits.join(" · ");
}

/** The stop button: an icon, next to whatever is running. */
function Stop({ onClick, what }: { onClick: () => void; what: string }) {
  return (
    <button className="stop" onClick={onClick} title={`Stop ${what}`} aria-label={`Stop ${what}`}>
      <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
      </svg>
    </button>
  );
}

export default function Shorts() {
  const [config, setConfig] = useState<ShortsConfig | null>(null);
  const [offline, setOffline] = useState("");
  const [error, setError] = useState("");

  const [idea, setIdea] = useState("");
  /** The idea the script on the page was written from, which the box may not say any more. */
  const [writtenFrom, setWrittenFrom] = useState("");
  const madeIdeas = useMadeIdeas();
  const ideaBox = useRef<HTMLTextAreaElement>(null);
  const [seconds, setSeconds] = useKept("seconds", 45);
  const [tone, setTone] = useKept("tone", TONES[0]);
  /*
   * Every language this short is made in.
   *
   * One control, not two: pick Khmer and English and two videos come out, a
   * Khmer one and an English one, each with its own script, voice, captions,
   * title and hashtags.
   *
   * Underneath, the first one picked is the one Claude writes from the idea
   * and the rest are that same script said again — same scenes, same
   * pictures. That is an implementation detail and deliberately not a
   * control: writing each one from scratch would mean a second set of
   * pictures to draw, about forty seconds of GPU each, for two videos that
   * are no longer the same video.
   */
  const [keptLangs, setLangs] = useKept<string[]>("langs", firstLanguages("language"));
  const langs = offered(keptLangs);
  /*
   * What the script on the page is actually written in.
   *
   * Not the same as the first ticked language, and the difference matters:
   * write a Khmer script, then untick Khmer and tick only English, and the
   * run should retell the Khmer script into English rather than render the
   * Khmer words under an English label. Set when a script is written and
   * when one is loaded back, so it always describes the words on screen.
   */
  const [scriptLang, setScriptLang] = useState("");
  /*
   * One script per language, keyed by language name.
   *
   * Not one script and a promise to translate it later. Every language is
   * written before anything is rendered, so each can be read and fixed
   * first — a retelling nobody can see is a retelling nobody can correct,
   * and correcting it after the render means rendering twice.
   */
  const [byLang, setByLang] = useState<Record<string, Script>>({});
  /** Which language's script is on screen. */
  const [showing, setShowing] = useState("");
  const [writing, setWriting] = useState(false);
  /** Which language is being said again right now, while writing. */
  const [saying, setSaying] = useState("");
  const pen = useWriting();
  /** Languages added to a script already there, which are written apart from it. */
  const addPen = useWriting();
  const adding = useRef<{ hold: Hold; going: number } | null>(null);

  /*
   * The voice, the read, the master, the pace and the speed are the app's,
   * not this page's. They were five `useKept` entries here, five more on
   * Batch and three on Explainer, so the same question had three answers
   * depending on which tab you were looking at. See voiceSettings.ts.
   */
  const { voice, read, energy, master, pace, speed } = useVoiceSettings();
  const [imageStyle, setImageStyle] = useKept("imageStyle", IMAGE_STYLES[0].key);
  const [transition, setTransition] = useKept("transition", "dissolve");
  const [transSeconds, setTransSeconds] = useKept("transSeconds", 0.4);
  const [capOn, setCapOn] = useKept("capOn", true);
  const [capStyle, setCapStyle] = useKept<"pop" | "minimal" | "boxed">("capStyle", "pop");
  // "bottom", and a saved "middle" read as "bottom" for the style that
  // ignored the setting until now. See captionPlace.ts.
  const [capPosition, setCapPosition] = useKept<CaptionPlace>("capPosition", keptPlace("shorts"));
  const [capUpper, setCapUpper] = useKept("capUpper", false);
  // Measured off the reference video; see POP in the engine's captions module.
  const [capHighlight, setCapHighlight] = useKept("capHighlight", "#FCE401");
  const [capText, setCapText] = useKept("capText", "#FFFFFF");
  const [musicOn, setMusicOn] = useKept("musicOn", true);
  const [musicVolume, setMusicVolume] = useKept("musicLevel", 0.2);
  // The same key the Batch tab uses: one folder, set once, whichever tab
  // the videos are made from.
  const [saveTo, setSaveTo] = useKept("saveTo", "");
  /*
   * A track of your own.
   *
   * The generated bed is sine pads behind a low-pass, and in a finished video
   * it measured -61 dB — not quiet, absent. Real music is what people mean by
   * background music. Kept as a path on the engine, with its name for the
   * label, and remembered so the same track is used for the next video too.
   */
  const [musicFile, setMusicFile] = useKept<{ name: string; path: string } | null>("musicFile", null);
  const musicRef = useRef<HTMLInputElement>(null);

  const [rendering, setRendering] = useState(false);

  /*
   * The pictures, made before the video and kept.
   *
   * Making a video is three steps now rather than one button: write the
   * script, draw its pictures, then render. The middle step exists because a
   * picture that disappoints used to be discovered in a finished video —
   * half an hour of drawing and speaking — and fixing one frame meant doing
   * all of it again.
   */
  const [project, setProject] = useState("");
  const [shots, setShots] = useState<SceneShot[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [redrawing, setRedrawing] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ src: string; caption: string } | null>(null);
  /*
   * Lines already spoken, kept per scene.
   *
   * Optional throughout: a scene with no take is simply spoken during the
   * render, as it always was. The point is to be able to *hear* a line —
   * a name said wrong, a read that is too flat — before committing to the
   * whole video.
   */
  /*
   * Lines already spoken, with the language each was spoken in.
   *
   * The language matters now that a short has a script per language: a take
   * of the English line under the Khmer words would be a lie about what has
   * been heard. The engine matches a take on its text, so it was never at
   * risk of using the wrong one — only the page was at risk of showing it.
   */
  const [takes, setTakes] = useState<(SceneTake & { lang?: string })[]>([]);
  const [speaking, setSpeaking] = useState<number | null>(null);
  /*
   * Drawing has its own log and its own bar.
   *
   * Sharing the render's put "Generating 10 images…" under a Render heading
   * that had not started, and wiped it when the render did. Two pieces of
   * work, two places to watch them.
   */
  const [imgLines, setImgLines] = useState<string[]>([]);
  const [imgProgress, setImgProgress] = useState(0);
  /*
   * What is running right now, so it can be stopped.
   *
   * Each of the three slow things keeps its own job id: drawing a set of
   * pictures, speaking one line, and making the video. A stop button that
   * stops the wrong one is worse than none.
   */
  const [imgJob, setImgJob] = useState("");
  const [voiceJob, setVoiceJob] = useState("");
  const [renderJob, setRenderJob] = useState("");
  const unfinished = useUnfinished("short", rendering);
  /*
   * Speak it all again, even though the lines have not changed.
   *
   * Takes are normally reused, which is what makes a second render cheap. But
   * a take is one roll of the model: a line can simply come out wrong, or in
   * a voice that sits oddly against the others, and the words being identical
   * is exactly why it would otherwise be kept forever. This is the way to ask
   * for a fresh reading without having to change the words to get one.
   */
  const [freshVoice, setFreshVoice] = useState(false);
  const [progress, setProgress] = useState(0);
  const [lines, setLines] = useState<string[]>([]);
  /*
   * The finished videos, one per language, newest run only.
   *
   * A list rather than one video because a run can now make several. With
   * one language it holds one, which is the page it always was.
   */
  const [made, setMade] = useState<ShortVideo[]>([]);
  /** Where each language has got to while a run is going. */
  const [langSteps, setLangSteps] = useState<LanguageStep[]>([]);
  /*
   * The languages this run was started with.
   *
   * Taken once, when the button is pressed, rather than read off the
   * controls as it goes: the Language box stays live during a render, and a
   * list that re-labelled itself halfway through would name the wrong
   * language beside a finished video.
   */
  const [runLangs, setRunLangs] = useState<string[]>([]);
  /** One page of the library; the engine holds the rest. */
  const libraryPage = useEnginePages((page) => getShortsPage(page, PAGE_ROWS));
  const library = libraryPage.got?.items ?? [];
  const refreshLibrary = libraryPage.refresh;
  /** Whose token detail is open in the library; one at a time. */
  const [costOpen, setCostOpen] = useState("");
  const logRef = useRef<HTMLPreElement>(null);
  const imgLogRef = useRef<HTMLPreElement>(null);

  const check = useCallback(async () => {
    try {
      setConfig(await getShortsConfig());
      setOffline("");
      refreshLibrary();
    } catch {
      setConfig(null);
      setOffline("not running");
    }
  }, [refreshLibrary]);

  useEffect(() => {
    check();
  }, [check]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);
  useEffect(() => {
    if (imgLogRef.current) imgLogRef.current.scrollTop = imgLogRef.current.scrollHeight;
  }, [imgLines]);

  // ── The engine is not there ────────────────────────────────────────────
  if (offline) {
    return (
      <Block
        title="The shorts engine isn't running"
        note="Shorts are made by a second engine that lives beside this app. It needs Node, the Claude Code CLI and an ffmpeg with libass, so Throughline does not install or start it — you do, once, in a terminal."
      >
        <pre className="setup-log" style={{ marginTop: 0 }}>
          cd ~/Desktop/Reach/shorts-studio{"\n"}npm run dev
        </pre>
        <p className="hint muted">
          Leave that terminal open while you work. This page finds it by itself once it is up —
          it listens on port 8787.
        </p>
        <div className="setup-row">
          <button className="btn primary" onClick={check}>
            Look again
          </button>
        </div>
      </Block>
    );
  }

  const blocked = !!config && (!config.ffmpeg.ok || !config.voice.ok || !config.claude.ok);

  /*
   * Every language this run will make, and the one the script is written in.
   *
   * Run through the engine's own rule so the page counts the same videos the
   * engine will make, and so a list that somehow holds a language twice does
   * not render it twice.
   */
  // The language to write a new script in: the first one ticked.
  const writeIn = langs[0] ?? LANGUAGES[0];
  // What the script in hand is in — falling back to the one a new script
  // would be written in, for before there is a script at all.
  const spokenIn = scriptLang || writeIn;
  const wanted = pickLanguages(langs, spokenIn);
  const manyLangs = wanted.length > 1;
  /** The languages that have a script, in the order the page shows them. */
  const written = wanted.filter((one) => byLang[one]);
  /*
   * The language actually on screen.
   *
   * Not simply what was last clicked: a language can stop being wanted
   * while its tab is open — untick Khmer after writing a Khmer script and
   * only the English is being made. Showing the Khmer words then would be
   * showing a script that is not going to be rendered.
   */
  const shown = written.includes(showing) ? showing : (written[0] ?? "");
  /** The script on screen. */
  const script: Script | null = byLang[shown] ?? null;

  const runtime = script ? estimateSeconds(script) : 0;
  // Pictures belong to the script they were drawn for. A rewritten script has
  // different scenes, so showing the old pictures beside it would be a lie.
  // What each tile says it is set to, in the words the controls use.
  const lookLabel = IMAGE_STYLES.find((one) => one.key === imageStyle)?.label ?? "Custom";
  const transitionLabel = TRANSITIONS.find((one) => one.key === transition)?.label ?? transition;
  const captionLabel = CAPTION_STYLES.find((one) => one.key === capStyle)?.label ?? capStyle;

  const ready = !!script && shots.length === script.scenes.length;
  const shotFor = new Map(shots.map((shot) => [shot.index, shot]));
  // Only the takes spoken for the language on screen. One from another
  // language is still kept — switching back to that tab shows it again.
  const takeFor = new Map(
    takes.filter((take) => !take.lang || take.lang === shown).map((take) => [take.index, take]),
  );
  const khmerScript = /[ក-៿]/.test(writeIn) || /khmer/i.test(writeIn);

  /**
   * Tick a language on, or off — never all of them off.
   *
   * Ticking one on while a script is already written says that script again
   * in the new language straight away, rather than leaving a tab missing
   * until the render. Ticking one off drops its script, so it cannot come
   * back stale when the language is ticked on again later.
   */
  function toggleLanguage(one: string) {
    const on = langs.includes(one);
    if (on && langs.length === 1) return;
    const next = on ? langs.filter((x) => x !== one) : [...langs, one];
    setLangs(next);
    if (on) {
      setByLang((was) => {
        const { [one]: gone, ...rest } = was;
        return rest;
      });
      if (shown === one) setShowing(next.find((x) => byLang[x]) ?? "");
      return;
    }
    const source = byLang[spokenIn];
    if (!source || one === spokenIn) return;
    void (async () => {
      setSaying(one);
      const mine = (adding.current ??= { hold: addPen.start(), going: 0 });
      mine.going++;
      try {
        const said = await sayAgain(source, spokenIn, one, mine.hold);
        setByLang((was) => ({ ...was, [one]: said }));
      } catch (e) {
        if (e instanceof Stopped) return;
        setError(
          `The ${one} version could not be written: ` +
            `${e instanceof Error ? e.message : String(e)}. ` +
            `The render will try it again on its own.`,
        );
      } finally {
        if (!--mine.going) {
          adding.current = null;
          setSaying("");
        }
      }
    })();
  }

  /** Change the script on screen, leaving the other languages alone. */
  function setScript(next: Script) {
    setByLang((was) => ({ ...was, [shown]: next }));
  }

  /**
   * Change every language's script the same way.
   *
   * For anything structural — a scene added, removed or moved. The languages
   * share one set of pictures, matched by scene number, so the moment their
   * scene lists differ a picture lands under the wrong words in one of them.
   */
  function setEvery(change: (one: Script) => Script) {
    setByLang((was) =>
      Object.fromEntries(Object.entries(was).map(([name, one]) => [name, change(one)])),
    );
  }

  function patchScene(index: number, patch: Partial<Scene>) {
    if (!script) return;
    const { imagePrompt, ...words } = patch;
    // What is said is this language's own; what is drawn is shared by all of
    // them, so editing a picture prompt in the English changes the Khmer too
    // — they are the same picture.
    if (Object.keys(words).length) {
      setScript({
        ...script,
        scenes: script.scenes.map((s, i) => (i === index ? { ...s, ...words } : s)),
      });
    }
    if (imagePrompt !== undefined) {
      setEvery((one) => ({
        ...one,
        scenes: one.scenes.map((s, i) => (i === index ? { ...s, imagePrompt } : s)),
      }));
    }
  }

  function moveScene(index: number, by: number) {
    if (!script) return;
    const target = index + by;
    if (target < 0 || target >= script.scenes.length) return;
    setEvery((one) => {
      const scenes = [...one.scenes];
      [scenes[index], scenes[target]] = [scenes[target], scenes[index]];
      return { ...one, scenes };
    });
    // The picture and the spoken line belong to the scene, not to the slot,
    // so they move with it. Without this, reordering two scenes would swap
    // their words and leave their pictures behind.
    const swap = <T extends { index: number }>(list: T[]) =>
      list.map((item) =>
        item.index === index
          ? { ...item, index: target }
          : item.index === target
            ? { ...item, index }
            : item,
      );
    setShots(swap);
    setTakes(swap);
  }

  /** Remove a scene, and the picture and spoken line that were its own. */
  function dropScene(index: number) {
    if (!script || script.scenes.length <= 1) return;
    setEvery((one) => ({ ...one, scenes: one.scenes.filter((_, j) => j !== index) }));
    const after = <T extends { index: number }>(list: T[]) =>
      list
        .filter((item) => item.index !== index)
        .map((item) => (item.index > index ? { ...item, index: item.index - 1 } : item));
    setShots(after);
    setTakes(after);
  }

  /**
   * Wait for a job to appear in the library, for when the live log is lost.
   *
   * Gives up after fifteen minutes, which is far longer than any render on
   * this machine, so a failed render does not leave a timer running forever.
   */
  /** `had` is how many of its videos were there before this pass at it. */
  function watchFor(runId: string, had: number, work: Work) {
    const until = Date.now() + 15 * 60_000;
    const tick = async () => {
      try {
        // An engine that was restarted is not rendering it any more, and says
        // so by offering it back.
        if ((await getRuns("short"))?.some((run) => run.id === runId)) {
          const why = "The engine was closed or restarted. Press Resume to carry on from there.";
          setRendering(false);
          setError(why);
          work.failed(why);
          return;
        }
        const videos = await getShorts();
        // A run of several languages numbers its videos after the run, so
        // what is watched for is its whole family, not one id.
        const mine = videos.filter((v) => v.id === runId || v.id.startsWith(`${runId}-`));
        if (mine.length > had) {
          setMade(mine.sort((a, b) => a.id.localeCompare(b.id)));
          refreshLibrary();
          setProgress(1);
          setRendering(false);
          work.done(mine.length === 1 ? mine[0].title : `${mine.length} videos.`);
          return;
        }
      } catch {
        /* the engine may be restarting; try again */
      }
      if (Date.now() < until) setTimeout(tick, 5000);
      else {
        setRendering(false);
        setError("Lost contact with the shorts engine while it was rendering.");
        work.failed("Lost contact with the shorts engine while it was rendering.");
      }
    };
    setTimeout(tick, 5000);
  }

  /** Start a render and follow its log over SSE. */
  /** Step two: every scene's picture, kept where they can be looked at. */
  /**
   * A newly written script, and nothing kept from the last one.
   *
   * Pictures and spoken lines are held by scene number, not by what they
   * show or say, so a rewrite that happens to have the same number of scenes
   * would hand scene 3's old picture to whatever scene 3 has become — the
   * wrong picture under the right words, discovered only in the finished
   * video. The takes would sort themselves out, because a take is matched on
   * its words and the words changed; the pictures would not.
   */
  function startFresh(first: Script, inLanguage: string) {
    setByLang({ [inLanguage]: first });
    setShowing(inLanguage);
    setScriptLang(inLanguage);
    setShots([]);
    setTakes([]);
    setProject("");
    setMade([]);
    setLangSteps([]);
    setRunLangs([]);
    setImgLines([]);
    setImgProgress(0);
    setLines([]);
    setProgress(0);
  }

  /**
   * Write the script, then say it again in every other language chosen.
   *
   * All of it before a single picture is drawn, so every language can be
   * read, corrected and approved while changing one costs nothing. Each
   * retelling lands on the page as it arrives rather than at the end — on
   * four languages that is four separate waits, and watching them come in
   * is the difference between slow and broken.
   */
  async function onWrite(from = idea) {
    if (!from.trim()) return;
    setError("");
    setWriting(true);
    setSaying("");
    const work = begin("shorts", "The script", true);
    const hold = pen.start(work);
    try {
      const first = await writeScript(from, seconds, tone, writeIn, hold);
      startFresh(first, writeIn);
      setWrittenFrom(from.trim());
      for (const also of wanted.filter((one) => one !== writeIn)) {
        setSaying(also);
        try {
          const said = await sayAgain(first, writeIn, also, hold);
          setByLang((was) => ({ ...was, [also]: said }));
        } catch (e) {
          if (e instanceof Stopped) throw e;
          // One language failing is its own: the ones already written stay,
          // and the render falls back to saying this one itself.
          setError(
            `The ${also} version could not be written: ` +
              `${e instanceof Error ? e.message : String(e)}. ` +
              `The render will try it again on its own.`,
          );
        }
      }
      work.done(first.title);
    } catch (e) {
      if (e instanceof Stopped) return work.drop();
      setError(e instanceof Error ? e.message : String(e));
      work.failed(e instanceof Error ? e.message : String(e));
    } finally {
      setSaying("");
      setWriting(false);
    }
  }

  async function onImages() {
    if (!script) return;
    setError("");
    setImgLines([]);
    setImgProgress(0);
    // Drawing again replaces the set, so the old pictures go now rather than
    // sitting under the scenes pretending to be this run's.
    setShots([]);
    setDrawing(true);
    try {
      const { jobId, project: id } = await startSceneImages(script, imageStyle, project || undefined);
      setImgJob(jobId);
      setProject(id);
      const source = follow(jobId, "shorts", "Your pictures");
      source.addEventListener("log", (e) => {
        const data = JSON.parse((e as MessageEvent).data) as { line: string; progress: number };
        setImgLines((prev) => [...prev, data.line]);
        setImgProgress(data.progress);
      });
      // Each picture as it lands, into its own scene — not all of them at
      // the end. Seven minutes of drawing should look like seven minutes of
      // pictures appearing.
      source.addEventListener("step", (e) => {
        const shot = JSON.parse((e as MessageEvent).data) as SceneShot;
        setShots((prev) => [...prev.filter((s) => s.index !== shot.index), shot]);
      });
      source.addEventListener("done", (e) => {
        const made = JSON.parse((e as MessageEvent).data) as { project: string; shots: SceneShot[] };
        setProject(made.project);
        setShots(made.shots);
        setImgProgress(1);
        setDrawing(false);
        source.close();
      });
      source.addEventListener("error", (e) => {
        const raw = (e as MessageEvent).data;
        if (raw) {
          setError((JSON.parse(raw) as { error: string }).error);
          setDrawing(false);
          source.close();
        }
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setDrawing(false);
    }
  }

  /** One scene again — a different picture, from the same words. */
  async function onRedraw(index: number) {
    if (!script || !project) return;
    setError("");
    setRedrawing(index);
    try {
      const { jobId } = await startSceneImage({
        project,
        index,
        prompt: script.scenes[index].imagePrompt,
        style: imageStyle,
      });
      const source = follow(jobId, "shorts", "The new picture", { small: true });
      source.addEventListener("done", (e) => {
        const shot = JSON.parse((e as MessageEvent).data) as SceneShot;
        setShots((prev) => prev.map((s) => (s.index === index ? shot : s)));
        setRedrawing(null);
        source.close();
      });
      source.addEventListener("error", (e) => {
        const raw = (e as MessageEvent).data;
        if (raw) {
          setError((JSON.parse(raw) as { error: string }).error);
          setRedrawing(null);
          source.close();
        }
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRedrawing(null);
    }
  }

  /** One scene spoken, so it can be heard now rather than after the render. */
  async function onSpeak(index: number) {
    // No project needed: the engine makes one when there is none, which is
    // what lets a line be heard before any picture has been drawn. This used
    // to return here, so the button did nothing at all.
    if (!script) return;
    setError("");
    setSpeaking(index);
    try {
      const { jobId, project: id } = await startSceneVoice({
        project: project || undefined,
        index,
        text: script.scenes[index].text,
        voice: { key: voice, style: read, energy, pace, mastering: master, speed },
      });
      // The first line spoken is what starts the project when no pictures
      // have been drawn; the pictures then join the same one.
      setProject(id);
      setVoiceJob(jobId);
      const source = follow(jobId, "shorts", "The spoken line", { small: true });
      source.addEventListener("done", (e) => {
        const take = JSON.parse((e as MessageEvent).data) as SceneTake;
        setTakes((prev) => [
          ...prev.filter((t) => !(t.index === index && (t.lang ?? shown) === shown)),
          { ...take, lang: shown },
        ]);
        setSpeaking(null);
        source.close();
      });
      source.addEventListener("error", (e) => {
        const raw = (e as MessageEvent).data;
        if (raw) {
          setError((JSON.parse(raw) as { error: string }).error);
          setSpeaking(null);
          source.close();
        }
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSpeaking(null);
    }
  }

  /**
   * Open a finished video as the thing it was made from.
   *
   * Not just "play this file": the script comes back into the editor, each
   * picture back into its scene, each spoken line back under it, and the
   * settings back onto the controls. Changing one line or redrawing one
   * picture and pressing render then costs that one scene — everything else
   * is already made and is reused.
   */
  function open(item: ShortVideo & { sisters: ShortVideo[] }) {
    /*
     * Every language of this short, not only the file that was clicked.
     *
     * A short made in Khmer and English is two files in the library. Opening
     * the English one and getting only the English back is how a short comes
     * home with half of itself missing — the Khmer script, its spoken lines
     * and its video all still on disk and all out of reach.
     */
    const { sisters } = item;
    setMade([...sisters].sort((a, b) => a.id.localeCompare(b.id)));
    setLangSteps([]);
    setError("");
    setWrittenFrom(item.request?.idea ?? "");
    // What this one's words are in, so rendering it again in another
    // language retells from the right source. Older videos recorded no
    // language; then the controls are all there is to go on.
    setScriptLang(item.language ?? item.request?.language ?? "");
    setLines([]);
    setProgress(0);
    const made = item.request;
    if (made?.script) {
      const was = item.language ?? made.language ?? writeIn;
      // One tab per language that is on disk, each with the script it was
      // actually rendered from.
      const back: Record<string, Script> = {};
      for (const one of sisters) {
        const script = one.request?.script;
        if (!script) continue;
        back[one.language ?? one.request?.language ?? was] = script;
      }
      setByLang(Object.keys(back).length ? back : { [was]: made.script });
      setShowing(was);
      // And the chips, so the languages ticked are the ones this short is
      // actually in — otherwise rendering it again quietly drops one.
      const inThere = sisters.map((one) => one.language).filter((x): x is string => !!x);
      if (inThere.length) setLangs(inThere);
    }
    setProject(item.project ?? "");
    setShots(item.shots ?? []);
    // Every language's takes, each marked with the language it was spoken
    // in, so switching tabs shows that tab's own lines.
    setTakes(
      sisters.flatMap((one) =>
        (one.takes ?? []).map((take) => ({ ...take, lang: one.language ?? undefined })),
      ),
    );
    setFreshVoice(false);
    if (made) putBack(made);
  }

  /** The controls as they were for something made, or part made, earlier. */
  function putBack(made: NonNullable<ShortVideo["request"]>) {
    if (made.voice) {
      // Loading an old video sets the app's voice to the one it was spoken
      // with, which is the point of loading it: the next render matches.
      voiceStore.set({
        voice: made.voice.key,
        read: made.voice.style ?? voiceStore.DEFAULTS.read,
        master: made.voice.mastering ?? voiceStore.DEFAULTS.master,
        pace: made.voice.pace ?? voiceStore.DEFAULTS.pace,
        speed: made.voice.speed ?? voiceStore.DEFAULTS.speed,
      });
    }
    if (made.visuals?.style !== undefined) setImageStyle(made.visuals.style);
    if (made.transition) {
      setTransition(made.transition.name);
      if (made.transition.seconds) setTransSeconds(made.transition.seconds);
    }
    if (made.captions) {
      setCapOn(made.captions.on);
      setCapStyle(made.captions.style as "pop" | "minimal" | "boxed");
      setCapPosition(made.captions.position as "middle" | "bottom");
      setCapUpper(made.captions.uppercase);
    }
    if (made.music) {
      setMusicOn(made.music.on);
      setMusicVolume(made.music.volume);
    }
  }

  async function onRender() {
    if (!script) return;
    setError("");
    setLines([]);
    setProgress(0);
    setMade([]);
    setLangSteps([]);
    setRunLangs(wanted);
    setRendering(true);
    if (writtenFrom) madeIdeas.sent([writtenFrom]);
    try {
      const { jobId } = await startRender({
        script,
        idea: writtenFrom || undefined,
        // What the script on the page is written in, and every language a
        // video is wanted in. They are separate questions: a Khmer script
        // can be asked for in English alone. See languages.ts.
        language: spokenIn,
        languages: wanted,
        // The scripts themselves, as they are on the page — read, and
        // possibly edited. The engine uses these rather than saying it
        // again itself, so what was approved is what gets rendered.
        scripts: written.map((name) => ({ language: name, script: byLang[name] })),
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
        // A folder of your own, with this video's title on it. Checked before
        // the render starts, so a mistyped path is not found twenty minutes in.
        saveTo,
        // The pictures that were looked at and kept. Without them the engine
        // would draw its own, which is the old one-button behaviour.
        // Whatever has been drawn, in scene order, with a gap where nothing
        // has. None at all means the engine draws them all, which is the
        // end-to-end render this button always did.
        images: shots.length
          ? script.scenes.map((_, i) => shotFor.get(i)?.name ?? "")
          : undefined,
        // The engine finds the kept takes itself, and only uses the ones that
        // still match these words and these voice settings.
        project: project || undefined,
        respeak: freshVoice,
      });
      listen(jobId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRendering(false);
    }
  }

  /** One from AI into the box, and on to its script when that was asked for. */
  function takeIdea([one]: Idea[], how: Use) {
    if (!one) return;
    setIdea(one.idea);
    if (how === "put") requestAnimationFrame(() => ideaBox.current?.focus());
    else void onWrite(one.idea);
  }

  /** What on the page would be lost to carrying this one on. */
  const replaces = (run: UnfinishedRun) =>
    script && script.title !== run.title ? "the script on the page" : "";

  /**
   * Carry on with a short that was put down.
   *
   * Its script, pictures and settings come back onto the page first, so what
   * is on screen is what is being made, as it was when it was paused.
   */
  async function onResume(waiting: UnfinishedRun) {
    setError("");
    setLines([]);
    setProgress(0);
    setLangSteps([]);
    setRendering(true);
    try {
      const { jobId, run } = await resumeRun(waiting.id);
      const { request, items } = run;
      const item = items[0];
      const first = request.language || writeIn;
      const all = pickLanguages(request.languages ?? [], first);
      const scripts: Record<string, Script> = { [first]: request.script };
      for (const one of request.scripts ?? []) scripts[one.language] = one.script;
      Object.assign(scripts, item.scripts);
      setWrittenFrom(request.idea ?? "");
      setScriptLang(first);
      setByLang(scripts);
      setShowing(all[0]);
      setLangs(all);
      setRunLangs(all);
      setProject(Object.values(item.projects)[0] ?? "");
      setShots(
        item.shots.flatMap((name, index) =>
          name ? [{ index, name, prompt: request.script.scenes[index]?.imagePrompt ?? "", seed: 0 }] : [],
        ),
      );
      setTakes([]);
      setFreshVoice(false);
      putBack(request);
      const before = Object.values(item.made);
      setMade(before);
      listen(jobId, run.id, before.length);
      // It is going on now, so it is no longer waiting.
      void unfinished.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRendering(false);
      void unfinished.refresh();
    }
  }

  /** Follow a render's log. Videos are named after the run, whichever job makes them. */
  function listen(jobId: string, runId = jobId, had = 0) {
    setRenderJob(jobId);
    const source = follow(jobId, "shorts", "Your short", {
      // The render itself is running on the other side and will finish
      // whether or not this window is listening, so rather than giving up
      // the library is watched for the video to appear.
      keeps: (work) => {
        setLines((prev) => [...prev, "Lost the live log — watching for the finished video…"]);
        watchFor(runId, had, work);
      },
    });
    source.addEventListener("log", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { line: string; progress: number };
      setLines((prev) => [...prev, data.line]);
      setProgress(data.progress);
    });
    // A render that draws its own pictures shows them in their scenes as it
    // goes, exactly as the picture step does — so pressing Make the video
    // with nothing drawn is still something to watch rather than a bar.
    source.addEventListener("step", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as Partial<SceneShot> & {
        project?: string;
        language?: LanguageStep;
      };
      // Which language is being made, when there is more than one.
      if (data.language) {
        setLangSteps((was) => {
          const rest = was.filter((one) => one.index !== data.language!.index);
          return [...rest, data.language!].sort((a, b) => a.index - b.index);
        });
        return;
      }
      if (data.project && !data.name) {
        setProject(data.project);
        return;
      }
      const shot = data as SceneShot;
      setShots((prev) => [...prev.filter((s) => s.index !== shot.index), shot]);
    });
    source.addEventListener("done", (e) => {
      const set = JSON.parse((e as MessageEvent).data) as LanguageSet;
      setMade(set.videos ?? []);
      // A language that did not come out is said once, plainly, rather
      // than leaving a gap the page never explains.
      if (set.failed?.length) {
        setError(set.failed.map((one) => `${one.language}: ${one.why}`).join(" · "));
      }
      setProgress(1);
      setRendering(false);
      source.close();
      refreshLibrary();
      madeIdeas.refresh();
    });
    source.addEventListener("error", (e) => {
      const raw = (e as MessageEvent).data;
      if (raw) {
        setError((JSON.parse(raw) as { error: string }).error);
        setRendering(false);
        source.close();
      }
    });
    source.addEventListener("paused", () => {
      setRendering(false);
      source.close();
    });
  }

  return (
    <>
      {preview && (
        <Preview src={preview.src} caption={preview.caption} onClose={() => setPreview(null)} />
      )}
      {config && (
        <div className="chips" style={{ marginBottom: 2 }}>
          {([
            ["Claude", config.claude],
            ["Voice", config.voice],
            ["ffmpeg", config.ffmpeg],
            ["Images", config.images],
          ] as const).map(([label, capability]) => (
            <span
              key={label}
              className={capability.ok ? "badge ready" : "badge error"}
              title={capability.detail}
            >
              <span className="dot" />
              {label}
            </span>
          ))}
        </div>
      )}
      {blocked && config && (
        <div className="alert">
          {[config.claude, config.voice, config.ffmpeg]
            .filter((c) => !c.ok)
            .map((c) => (
              <p key={c.detail}>{c.detail}</p>
            ))}
        </div>
      )}
      {error && <div className="alert">{error}</div>}

      <Unfinished
        items={unfinished.items}
        busy={rendering || drawing || blocked}
        replaces={replaces}
        onResume={(run) => void onResume(run)}
        onChange={() => void unfinished.refresh()}
        onError={setError}
      />

      {/* ── 1 ───────────────────────────────────────────────────────────── */}
      <Block
        fold
        title="Voice, visuals & captions"
        note="Four settings, four dialogs. Each tile says what this render will use; click it to change it."
      >
        {/*
          * One tile a group, each opening its own dialog.
          *
          * These were three groups of controls laid out flat, which filled a
          * screen with things that are set once and left — the look, the
          * transition, the caption colours, the music bed. A tile says what
          * the group is set to; the dialog behind it is where that changes.
          */}
        <div className="vd-row">
          <VoiceRow />

          <Sheet
            label="Visuals"
            value={lookLabel}
            detail={
              transition === "cut"
                ? "Hard cuts"
                : `${transitionLabel} · ${transSeconds}s`
            }
            note="What the pictures look like, and what happens between one scene and the next."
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
                    {TRANSITIONS.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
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
            <p className="hint muted set-note">
              {transition === "cut"
                ? "Scenes cut straight from one to the next — the quickest to render."
                : "Centred on the cut: every scene still starts at the same second it would with hard cuts."}
            </p>
          </Sheet>

          <Sheet
            label="Captions"
            value={capOn ? captionLabel : "Off"}
            detail={capOn ? `${capPosition === "middle" ? "Middle" : "Bottom"}${capUpper ? " · CAPS" : ""}` : "Nothing burnt on"}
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
                    onChange={(e) => setCapOn(e.target.checked)}
                  />
                  <span>{capOn ? "On" : "Off — the picture is rendered clean"}</span>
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
            note="A bed under the voice: one generated from the script's mood, or a file of your own."
          >
            <div className="set-grid">
              <span className="set-label">Music</span>
              <div className="set-ctl">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={musicOn}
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
                      disabled={rendering}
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
                      onChange={(e) => setMusicVolume(Number(e.target.value))}
                    />
                    {/* The reading is the live one. A worked example used to
                        be printed in the paragraph below — "20% is 14 dB
                        under" — which contradicted the slider at every
                        other setting. */}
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
            {musicOn && (
              <p className="hint muted set-note">
                Any length — it starts at the strongest part of the track, loops or is cut to
                fit, and fades up from silence. It is brought to the voice's own loudness first,
                so the slider is a real distance under the voice rather than a fraction of
                whatever the track was mastered at, and it comes back up in the gaps on its own.
              </p>
            )}
          </Sheet>
        </div>

        {/* Outside every dialog, because a file box inside one that is torn
            down on Done would lose the pick it was in the middle of. */}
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

        {/* A rule rather than a heading: SaveFolder names itself, and a
            heading over it would have said the same thing twice. */}
        <div className="set-divide">
          <SaveFolder value={saveTo} onChange={setSaveTo} disabled={rendering} />
        </div>
      </Block>

      {/* ── 2 ───────────────────────────────────────────────────────────── */}
      <Block
        fold
        title="Script"
        note="Claude writes the first draft and cuts each line into caption-sized pieces. Everything here is yours to edit."
        aside={
          script ? (
            <span className="count">
              {script.scenes.length} scenes · ~{runtime.toFixed(0)}s
            </span>
          ) : undefined
        }
      >
        <IdeaFinder
          page="shorts" pickOne several={false} room={1}
          formula={`${lengthLabel(seconds)}, ${tone.toLowerCase()}`}
          isMade={madeIdeas.isMade} one="short" many="shorts" written={!!script}
          disabled={writing || rendering || drawing || !config?.claude.ok}
          onFind={(ask) =>
            findShortIdeas({ ...ask, not: [...madeIdeas.had(), ...ask.not, ...(idea.trim() ? [idea.trim()] : [])], seconds, tone, language: writeIn })
          }
          onUse={takeIdea}
        />
        <label className="field" style={{ marginTop: 0 }}>
          <span>Video idea</span>
          <textarea
            ref={ideaBox}
            className="script"
            style={{ minHeight: 70 }}
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="Three things tourists get wrong about Khmer coffee"
          />
        </label>

        <div className="shorts-row">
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
          <button
            className="btn primary"
            disabled={writing || !idea.trim()}
            onClick={() => void onWrite()}
          >
            {(writing ? pen : addPen).paused
              ? "Paused"
              : saying
              ? `Saying it in ${saying}…`
              : writing
                ? "Writing…"
                : script
                  ? manyLangs
                    ? `Rewrite ${wanted.length}`
                    : "Rewrite"
                  : manyLangs
                    ? `Write ${wanted.length} scripts`
                    : "Write script"}
          </button>
          {(writing || saying) && (
            <WritingButtons writing={writing ? pen : addPen}>
              {written.length ? "The scripts already written are kept." : ""}
            </WritingButtons>
          )}
        </div>

        {/*
          * The languages this short is made in. One control: tick two and
          * two videos come out, each with its own script and voice.
          *
          * Chips rather than a list you can multi-select, because every
          * option is visible and one tap changes one of them — a
          * `<select multiple>` hides how many are on and loses the lot to a
          * stray click.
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
                  disabled={rendering}
                  // The last one on cannot be turned off: a short with no
                  // language is nothing the engine can make.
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
          * Before a script exists this is an estimate from the length asked
          * for. Once one exists it is the script itself: the finished video
          * is as long as the narration turns out to be — the length above is
          * what Claude was aiming at, never a limit the video is cut to.
          */}
        <p className="hint muted">
          {script ? (
            <>
              The script that came out runs <strong>~{runtime.toFixed(0)}s</strong> over{" "}
              {script.scenes.length} scenes — that is the length of the video, and{" "}
              {script.scenes.length} pictures to draw on this Mac, roughly{" "}
              <strong>{renderMinutes(script.scenes.length, runtime, khmerScript)} minutes</strong>.
            </>
          ) : (
            <>
              {lengthLabel(seconds)} is about {plannedScenes(seconds)} scenes, so{" "}
              {plannedScenes(seconds)} pictures drawn on this Mac — roughly{" "}
              <strong>{effortMinutes(seconds, khmerScript)} minutes</strong> to render once the
              script is written. The finished video runs as long as the script does, not to the
              number above.
              {seconds > 90 &&
                " A script this long is written in parts, which takes a few minutes of its own."}
            </>
          )}
          {/*
            * What picking more than one language actually gets you, and what
            * it costs. Said here because "two videos" sounds like twice the
            * wait and it is not — the pictures, which are most of the wait,
            * are drawn once and shared.
            */}
          {manyLangs && (
            <>
              {" "}
              <strong>
                {wanted.length} videos: {wanted.join(", ")}.
              </strong>{" "}
              Each has its own script, voice, captions, title and hashtags. They share one set
              of pictures, so every language after the first costs only its own narration — a
              few minutes, not another full render. Every script is written before anything is
              drawn — switch between them below and fix whatever you want.
            </>
          )}
        </p>

        {script && (
          <>
            {/*
              * One tab per language, so every script can be read and fixed
              * before a picture is drawn. The narration, title, caption and
              * hashtags are each language's own; the picture prompts and the
              * scene list are shared, because the pictures are.
              */}
            {written.length > 1 && (
              <div className="lang-tabs">
                {written.map((one) => (
                  <button
                    key={one}
                    className={one === shown ? "lang-tab on" : "lang-tab"}
                    onClick={() => setShowing(one)}
                  >
                    {one}
                    {one === spokenIn && <i>written</i>}
                  </button>
                ))}
                {saying && (
                  <span className="lang-tab waiting">
                    {saying}
                    <i>{(writing ? pen : addPen).paused ? "paused" : "writing…"}</i>
                  </span>
                )}
              </div>
            )}

            <label className="field">
              <span>Title</span>
              <input
                type="text"
                value={script.title}
                onChange={(e) => setScript({ ...script, title: e.target.value })}
              />
            </label>

            <div className="scenes">
              {script.scenes.map((scene, i) => (
                <div className="scene" key={i}>
                  {/*
                    * The picture for this scene, beside the words it was
                    * drawn from. Apart, in a grid of their own, you could see
                    * that a picture was wrong but not which line it belonged
                    * to — which is the thing you need in order to fix it.
                    */}
                  <div className="scene-shot">
                    {shotFor.has(i) ? (
                      <>
                        <button
                          className="scene-shot-open"
                          title="Click to see it full size"
                          onClick={() =>
                            setPreview({
                              src: sceneUrl(shotFor.get(i)!.name),
                              caption: `Scene ${i + 1} — ${scene.imagePrompt}`,
                            })
                          }
                        >
                          <img
                            src={sceneUrl(shotFor.get(i)!.name)}
                            alt={scene.imagePrompt}
                            loading="lazy"
                          />
                        </button>
                        <button
                          className="btn ghost tiny"
                          disabled={redrawing !== null || drawing || rendering}
                          onClick={() => onRedraw(i)}
                        >
                          {redrawing === i ? "Drawing…" : "Redraw"}
                        </button>
                      </>
                    ) : (
                      <div className="scene-shot-empty">
                        {drawing ? "drawing…" : "no picture yet"}
                      </div>
                    )}
                  </div>
                  <div className="scene-words">
                  <div className="scene-head">
                    <strong>Scene {i + 1}</strong>
                    <div className="scene-tools">
                      <button onClick={() => moveScene(i, -1)} disabled={i === 0} title="Move up">
                        ↑
                      </button>
                      <button
                        onClick={() => moveScene(i, 1)}
                        disabled={i === script.scenes.length - 1}
                        title="Move down"
                      >
                        ↓
                      </button>
                      <button
                        onClick={() => dropScene(i)}
                        disabled={script.scenes.length <= 1}
                        title="Delete scene"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  <textarea
                    className="script"
                    style={{ minHeight: 58 }}
                    value={scene.text}
                    // The chunks belonged to the old wording, so they are
                    // dropped; the renderer re-cuts the line by itself.
                    onChange={(e) => patchScene(i, { text: e.target.value, chunks: [] })}
                  />
                  <input
                    type="text"
                    className="prompt"
                    value={scene.imagePrompt}
                    onChange={(e) => patchScene(i, { imagePrompt: e.target.value })}
                  />
                  {/*
                    * Hearing one line costs about ten seconds; hearing it for
                    * the first time in a finished video costs the render. A
                    * scene with no take here is simply spoken during the
                    * render, exactly as before.
                    */}
                  <div className="scene-voice">
                    <button
                      className="btn ghost tiny"
                      disabled={speaking !== null || drawing || rendering || !scene.text.trim()}
                      onClick={() => onSpeak(i)}
                    >
                      {speaking === i
                        ? "Speaking…"
                        : takeFor.has(i)
                          ? "Speak again"
                          : "Generate voice"}
                    </button>
                    {speaking === i && voiceJob && (
                      <Stop
                        what="speaking"
                        onClick={async () => {
                          await cancelJob(voiceJob);
                          setSpeaking(null);
                        }}
                      />
                    )}
                    {takeFor.has(i) && (
                      <>
                        <audio controls preload="none" src={sceneUrl(takeFor.get(i)!.name)} />
                        <span className="hint muted" style={{ margin: 0 }}>
                          {takeFor.get(i)!.seconds.toFixed(1)}s
                        </span>
                      </>
                    )}
                  </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="setup-row">
              <button
                className="btn ghost tiny"
                onClick={() =>
                  setScript({
                    ...script,
                    scenes: [...script.scenes, { text: "", imagePrompt: "", chunks: [] }],
                  })
                }
              >
                Add scene
              </button>
            </div>

            {/*
              * The pictures are made from the scenes directly above, so the
              * button belongs here rather than in a block of its own further
              * down the page.
              */}
            <div className="setup-row">
              <button
                className="btn primary"
                onClick={onImages}
                disabled={!script || drawing || rendering || blocked}
              >
                {drawing
                  ? "Drawing…"
                  : ready
                    ? "Draw them all again"
                    : `Generate ${script.scenes.length} images`}
              </button>
              {drawing && imgJob && (
                <Stop
                  what="drawing"
                  onClick={async () => {
                    await cancelJob(imgJob);
                    setDrawing(false);
                    setImgLines((prev) => [...prev, "Stopped. The pictures already drawn are kept."]);
                  }}
                />
              )}
              {(drawing || imgProgress > 0) && (
                <div className="progress">
                  <i style={{ width: `${Math.round(imgProgress * 100)}%` }} />
                </div>
              )}
              <span className="hint muted" style={{ margin: 0 }}>
                {drawing
                  ? `${shots.length}/${script.scenes.length} drawn — each appears in its scene above`
                  : ready
                    ? `${shots.length} kept — redraw any one above, or edit its description first`
                    : `about ${Math.round((script.scenes.length * 40) / 60)} min on this Mac`}
              </span>
            </div>

            {imgLines.length > 0 && (
              <pre className="setup-log" ref={imgLogRef}>
                {imgLines.join("\n")}
              </pre>
            )}

            <div className="shorts-row">
              <label className="field grow" style={{ marginTop: 0 }}>
                <span>Post caption</span>
                <textarea
                  className="script"
                  style={{ minHeight: 58 }}
                  value={script.caption}
                  onChange={(e) => setScript({ ...script, caption: e.target.value })}
                />
              </label>
              <label className="field" style={{ marginTop: 0 }}>
                <span>Music mood</span>
                <span className="select-wrap">
                  <select
                    value={script.musicMood}
                    onChange={(e) =>
                      setScript({ ...script, musicMood: e.target.value as Script["musicMood"] })
                    }
                  >
                    {MOODS.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </span>
              </label>
            </div>
            <div className="setup-row">
              <span className="hint muted" style={{ margin: 0, flex: "1 1 auto" }}>
                {script.hashtags.join(" ")}
              </span>
              <button
                className="btn ghost tiny"
                onClick={() =>
                  navigator.clipboard.writeText(`${script.caption}\n\n${script.hashtags.join(" ")}`)
                }
              >
                Copy caption + tags
              </button>
            </div>
          </>
        )}
      </Block>

      {/* ── 3 ───────────────────────────────────────────────────────────── */}
      <Block
        fold
        title="Render"
        note={
          ready
            ? "Lays the voice over the pictures you kept and cuts it together. Lines already spoken are reused unless you ask for them again."
            : shots.length
              ? "Draws the scenes that have no picture yet, keeps the ones that do, then speaks and cuts it together."
              : "Does the whole thing: draws every picture, speaks every scene, and cuts it together."
        }
      >
        <div className="setup-row" style={{ marginTop: 0 }}>
          <button
            className="btn primary"
            onClick={onRender}
            disabled={!script || rendering || drawing || blocked}
          >
            {rendering
              ? "Rendering…"
              : manyLangs
                ? `Make ${wanted.length} videos`
                : ready
                  ? "Generate the video"
                  : "Make the video"}
          </button>
          <label className="switch" style={{ marginLeft: 4 }}>
            <input
              type="checkbox"
              checked={freshVoice}
              disabled={rendering || drawing}
              onChange={(e) => setFreshVoice(e.target.checked)}
            />
            <span>Speak every scene again</span>
          </label>
          {rendering && renderJob && unfinished.able && <PauseButton job={renderJob} onError={setError} />}
          {rendering && renderJob && (
            <Stop
              what="the render"
              onClick={async () => {
                await cancelJob(renderJob);
                setRendering(false);
                setLines((prev) => [
                  ...prev,
                  "Stopped. The pictures and spoken lines already made are kept.",
                ]);
              }}
            />
          )}
          {(rendering || progress > 0) && (
            <div className="progress">
              <i style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>

        {/*
          * Which language is being made, while several are.
          *
          * A run of three is three renders back to back, and without this
          * the log is the only clue which one the bar belongs to.
          */}
        {runLangs.length > 1 && (rendering || langSteps.length > 0) && (
          <div className="lang-run">
            {runLangs.map((name, i) => {
              const at = langSteps.find((one) => one.index === i);
              const state = at?.state ?? "waiting";
              return (
                <span key={name} className={`lang-at ${state}`} title={at?.why}>
                  <i />
                  {name}
                  <em>
                    {state === "saying"
                      ? "writing it"
                      : state === "rendering"
                        ? "rendering"
                        : state === "done"
                          ? "done"
                          : state === "failed"
                            ? "did not come out"
                            : "waiting"}
                  </em>
                </span>
              );
            })}
          </div>
        )}

        {lines.length > 0 && (
          <StepLog lines={lines} running={rendering} boxRef={logRef} />
        )}

        {/* Side by side once there is more than one. Stacked, two full-size
            players are most of a screen and three are a scroll. */}
        <div className={made.length > 1 ? "short-results side-by-side" : "short-results"}>
        {made.map((one) => (
          <div className="short-result" key={one.id}>
            <video src={videoUrl(one.file)} controls playsInline />
            <div className="short-side">
              {/* Which language this file is, when there is more than one to
                  tell apart. One on its own needs no label. */}
              {made.length > 1 && one.language && (
                <span className="lang-tag">{one.language}</span>
              )}
              <strong>{one.title}</strong>
              <span className="hint muted" style={{ margin: 0 }}>
                {one.seconds.toFixed(1)}s · {(one.bytes / 1e6).toFixed(1)} MB · 1080×1920
              </span>
              {one.saved && (
                <span className="hint muted" style={{ margin: 0 }}>
                  Saved in <code>{one.saved}</code>
                </span>
              )}
              {/*
                * What it was made with, read back from the file the engine
                * saved beside the video. Six months from now "which voice was
                * that one?" has an answer, and a video worth repeating can be
                * repeated.
                */}
              {madeWith(one) && <span className="made-with">{madeWith(one)}</span>}
              <CoverPictures covers={one.covers} urlOf={videoUrl} onOpen={(file) => saveFile(file, setError)} />
              <button className="btn ghost tiny" onClick={() => saveFile(one.file, setError)}>
                {isTauri() ? "Show the MP4 in Finder" : "Download MP4"}
              </button>
              <button className="btn ghost tiny" onClick={() => saveFile(one.srt, setError)}>
                {isTauri() ? "Show the .srt in Finder" : "Download .srt"}
              </button>
            </div>
          </div>
        ))}
        </div>
      </Block>

      {/*
        * Publishing, under the video it is about. Only once there is one: a
        * panel asking which account to post to, with nothing to post, is
        * noise on a page that is already long.
        */}
      {made.length > 0 && <Publish videos={made} />}
      {made.length > 0 && <Social videos={made} />}

      {library.length > 0 && (
        <Block
          fold
          title="Library"
          note="Everything rendered on this machine, newest first. Open one and it comes back as it was made — script, pictures and spoken lines in their scenes — so changing one thing and rendering again only costs that one thing."
        >
          <div className="takes">
            {library.map((item) => (
              <div
                key={item.id}
                className={`take${made.some((one) => one.id === item.id) ? " active" : ""}${costOpen === item.id ? " opened" : ""}`}
              >
                <button className={item.spent ? "take-main costed brief" : "take-main"} onClick={() => open(item)}>
                  <span className="take-text">
                    {item.title}
                    {/* Which language, and how many sisters it has. Two cuts
                        of one short sit side by side here under titles in
                        different languages, which looks like two unrelated
                        videos until they are labelled. */}
                    {item.language && <i className="yt-lang">{item.language}</i>}
                  </span>
                  <span className="take-meta">
                    {new Date(item.created).toLocaleString()} · {item.seconds.toFixed(0)}s ·{" "}
                    {(item.bytes / 1e6).toFixed(1)} MB
                    {(() => {
                      const others = item.sisters.length - 1;
                      return others > 0
                        ? ` · opens with ${others} more language${others > 1 ? "s" : ""}`
                        : "";
                    })()}
                  </span>
                  {item.spent && <CostGauge spent={item.spent} />}
                </button>
                <CostToggle
                  spent={item.spent}
                  id={item.id}
                  title={item.title}
                  open={costOpen === item.id}
                  onToggle={() => setCostOpen(costOpen === item.id ? "" : item.id)}
                />
                {item.request?.script && (
                  <button
                    className="take-drop"
                    title="Load this script into the editor"
                    onClick={() => {
                      // The script only — every language of it, if it has
                      // sisters, so a rewrite starts from the whole short.
                      const family = item.sisters;
                      const was = item.language ?? item.request!.language ?? writeIn;
                      const back: Record<string, Script> = {};
                      for (const one of family) {
                        if (one.request?.script) {
                          back[one.language ?? one.request.language ?? was] = one.request.script;
                        }
                      }
                      setByLang(Object.keys(back).length ? back : { [was]: item.request!.script });
                      setShowing(was);
                      setScriptLang(was);
                      const inThere = family
                        .map((one) => one.language)
                        .filter((x): x is string => !!x);
                      if (inThere.length) setLangs(inThere);
                    }}
                  >
                    ⤒
                  </button>
                )}
                <button
                  className="take-drop"
                  title="Delete this video"
                  onClick={async () => {
                    await deleteShort(item.id).catch(() => undefined);
                    setMade((was) => was.filter((one) => one.id !== item.id));
                    refreshLibrary();
                  }}
                >
                  ✕
                </button>
                {costOpen === item.id && item.spent?.steps && (
                  <CostDetail
                    spent={item.spent}
                    id={item.id}
                    free={SHORT_FREE}
                    apart="Research and drafts that were not used are not counted here."
                  />
                )}
              </div>
            ))}
          </div>
          <Pager {...libraryPage.turn} of="videos" />
        </Block>
      )}
    </>
  );
}

/**
 * Hand a finished file to the person.
 *
 * Never as a link. WKWebView ignores the `download` attribute, so an anchor
 * pointing at a video navigates this window to it — the app appears to crash,
 * replaced by a bare video player. In the app the file is revealed in Finder
 * instead; in a browser, where anchors work, the anchor is used.
 */
async function saveFile(file: string, setError: (m: string) => void) {
  try {
    if (isTauri()) {
      await revealItemInDir(await filePath(file));
    } else {
      const link = document.createElement("a");
      link.href = videoUrl(file);
      link.download = file;
      link.click();
    }
  } catch (e) {
    setError(e instanceof Error ? e.message : String(e));
  }
}
