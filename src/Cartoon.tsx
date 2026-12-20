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
import { SaveFolder } from "./SaveFolder";
import { Sheet } from "./Sheet";
import { VoiceRow, useVoiceSettings } from "./VoiceDialog";
import {
  cancelJob,
  cartoonPath,
  cartoonUrl,
  deleteCartoon,
  discardCartoon,
  eventsUrl,
  getCartoons,
  getUnfinishedCartoons,
  resumeCartoon,
  startCartoon,
  writeCartoonScript,
  type CartoonItem,
  type MusicLevel,
  type UnfinishedCartoon,
} from "./shortsApi";

/** The same list the other pages offer, in the same order. Khmer first: it is
 *  what this studio is for, and it is what a blank choice means. */
const LANGUAGES = ["Khmer", "English", "Thai", "Vietnamese", "French", "Chinese"];

/**
 * The channel's standing character, when the box is left empty.
 *
 * Only his name is set here. What he looks like belongs to the engine and
 * does not change with it — the krama, the build, the earth-tone shirt and
 * the still, amused face are the same man whatever he is called, because a
 * channel is recognised by a silhouette rather than by a caption.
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

function howLong(seconds: number): string {
  const minutes = Math.round(((seconds * OVERSHOOT * 30) / FRAMES_A_MINUTE + OVERHEAD_MINUTES) / 5) * 5;
  if (minutes < 60) return `about ${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const name = hours === 1 ? "an hour" : `${hours} hours`;
  return rest ? `about ${name} and ${rest} minutes` : `about ${name}`;
}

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
  bits.push(`stopped ${when(item.updated)}`);
  return bits.join(" · ");
}

export default function Cartoon() {
  const { voice, read, energy, master, pace } = useVoiceSettings();

  const [idea, setIdea] = useKept("idea", "");
  const [character, setCharacter] = useKept("character", "");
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
  /** Films that were cut off part way and can be carried on. */
  const [open, setOpen] = useState<UnfinishedCartoon[]>([]);

  /** Which language of a finished cartoon is in the player. */
  const [shown, setShown] = useState("");

  const [began, setBegan] = useState(0);
  const [now, setNow] = useState(0);
  const logRef = useRef<HTMLPreElement>(null);

  const refresh = useCallback(() => {
    getCartoons()
      .then((got) => setItems(got.items))
      .catch((e: Error) => setError(e.message));
    // Asked for every time the library is: a run that just ended badly has
    // left one of these behind, and it is the first thing worth seeing.
    getUnfinishedCartoons()
      .then((got) => setOpen(got.items))
      .catch(() => setOpen([]));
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

  /** Tick a language on or off. The last one on stays on. */
  function toggleLanguage(one: string) {
    const on = langs.includes(one);
    if (on && langs.length === 1) return;
    setLangs(on ? langs.filter((other) => other !== one) : [...langs, one]);
  }

  /** A finished cartoon and its other languages, and the one being played. */
  const versions = made ? [made, ...(made.also ?? [])] : [];
  const playing = versions.find((one) => one.id === shown) ?? made;

  const words = countWords(script);
  const willRun = words / WORDS_PER_SECOND;
  /** How far off the asked-for length this script is, as a fraction. */
  const drift = seconds > 0 ? (willRun - seconds) / seconds : 0;

  async function show(file: string) {
    try {
      const { path } = await cartoonPath(file);
      if (isTauri()) await revealItemInDir(path);
      else window.open(cartoonUrl(file), "_blank");
    } catch (e) {
      setError((e as Error).message);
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
      const item = JSON.parse((e as MessageEvent).data) as CartoonItem;
      setMade(item);
      if (item.script) setScript(item.script);
      if (item.title) setTitle(item.title);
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
    if (!idea.trim() && !script.trim()) return;
    setError("");
    setLines([]);
    setProgress(0);
    setMade(null);
    setShown("");
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());

    startCartoon({
      idea: idea.trim(),
      seconds,
      // What the script is written in and the film drawn to, and then every
      // language wanted — the first of which is that same one.
      language: spokenIn,
      languages: langs,
      character: character.trim() || undefined,
      music,
      captions,
      captionsAt,
      // A copy of each language in a folder of its own, named by that
      // language's own title. Checked by the engine before it starts.
      saveTo: saveTo.trim() || undefined,
      script: script.trim() || undefined,
      title: title.trim() || undefined,
      voice: { key: voice, style: read, energy, pace, mastering: master },
    })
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
      {open.length > 0 && (
        <Block
          title={open.length === 1 ? "One cartoon is unfinished" : `${open.length} cartoons are unfinished`}
          note="Cut off part way through. The script, the voice, the timings and every frame already drawn are still here — carrying one on pays only for what is left."
        >
          <div className="takes">
            {open.map((item) => (
              <div key={item.id} className="take">
                <div className="take-main" style={{ cursor: "default" }}>
                  <span className="take-text">{item.title}</span>
                  <span className="take-meta">{survived(item)}</span>
                </div>
                <button
                  className="btn primary tiny"
                  onClick={() => carryOn(item)}
                  disabled={running || writing}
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
                  disabled={running || writing}
                  title={`Throw away the drawing as well — ${inGb(item.bytes)}`}
                >
                  Discard
                </button>
              </div>
            ))}
          </div>
          {open.some((item) => item.stopped?.why === "limit") && (
            <p className="hint muted">
              {(() => {
                const hit = open.find((item) => item.stopped?.why === "limit");
                const back = hit?.stopped?.resets;
                return back && back > Date.now()
                  ? `The usage limit stopped it. It comes back ${when(back)} — resuming before then will only stop again, and nothing is lost either way.`
                  : "The usage limit stopped it, not anything wrong with the film. Resuming carries on inside the same conversation, so it still knows the world it was building.";
              })()}
            </p>
          )}
        </Block>
      )}

      <Block
        title="1. What is the cartoon about?"
        note="One story with a surprise in it. A thing that happened, a thing that went wrong, a thing nobody believed."
        fold
      >
        <textarea
          className="script"
          style={{ minHeight: 70 }}
          placeholder="A man sold the Eiffel Tower for scrap. Twice."
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
        />
        {/*
          * Who it happens to, not what happens.
          *
          * Here rather than in a settings sheet because it has to be decided
          * before the script is written: the script names him in its first
          * sentence and the escalation is built around people doubting him.
          */}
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
          The same man in every film: fifties or sixties, a red-and-white checkered krama tied round his
          head, an earth-tone shirt, calm while everyone else doubts him. Only his name is set here — put
          both spellings as <code>{DEFAULT_CHARACTER}</code> and each language uses its own. Empty means{" "}
          {DEFAULT_CHARACTER}.
        </p>
        <div className="vd-row">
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
      </Block>

      <Block
        title="2. The script"
        note="Written to the shape these shorts use: hook, setting, escalation, pivot, twist. Read it before it is spoken — the script is the timing."
        fold
      >
        <div className="sample-row">
          <button className="btn" onClick={write} disabled={writing || running || !idea.trim()}>
            {writing ? `Writing… ${clock}` : script ? "Write it again" : "Write the script"}
          </button>
          {script && (
            <span className="hint muted" style={{ margin: 0 }}>
              {words} words · about {willRun.toFixed(0)}s spoken
              {Math.abs(drift) > 0.15 && (
                <>
                  {" "}
                  — {drift > 0 ? "longer" : "shorter"} than the {seconds}s you asked for
                </>
              )}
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
      </Block>

      <Block
        title="3. Make it"
        note="It speaks the script a line at a time, measures every line, then builds a world and animates it to those measurements."
      >
        <div className="sample-row">
          <button
            className="btn primary"
            onClick={make}
            disabled={running || writing || (!idea.trim() && !script.trim())}
          >
            {running
              ? `Working… ${clock}`
              : langs.length > 1
                ? `Make ${langs.length} cartoons`
                : "Make the cartoon"}
          </button>
          {running && job && (
            <button
              className="stop"
              title="Stop"
              aria-label="Stop"
              onClick={() => {
                cancelJob(job).catch(() => undefined);
                setRunning(false);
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
        <p className="hint muted">
          Every frame is drawn on the processor, a little over a second each, so {seconds}s is around{" "}
          {Math.round((seconds * OVERSHOOT * 30) / 10) * 10} frames and {howLong(seconds)} — most of it
          rendering, the rest planning the shots, building the world and checking its own stills. Leave
          it running; it says what it is doing as it goes, and if it is cut off part way you can carry it
          on from where it stopped.
          {langs.length > 1 && (
            <>
              {" "}
              The {langs.length - 1} other language{langs.length > 2 ? "s" : ""} come after it and take
              minutes, because they re-use the frames.
            </>
          )}
        </p>

        {/* A rule rather than a heading: SaveFolder names itself. Each
            language is a video of its own in here, under its own title — the
            Khmer one under the Khmer title, the English one under the English
            one — because the library's own names are made for the machine. */}
        <div className="set-divide">
          <SaveFolder value={saveTo} onChange={setSaveTo} disabled={running} />
        </div>

        {!script.trim() && idea.trim() && (
          <p className="hint muted">No script yet — it will write one first.</p>
        )}

        {lines.length > 0 && (
          <pre className="setup-log" ref={logRef}>
            {lines.join("\n")}
          </pre>
        )}

        {error && <p className="error">{error}</p>}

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

      {items.length > 0 && (
        <Block title="Cartoons" note="Everything made here, newest first.">
          <div className="takes">
            {items.map((item) => (
              <div key={item.id} className={made?.id === item.id ? "take active" : "take"}>
                <button
                  className="take-main"
                  onClick={() => {
                    setMade(item);
                    setShown("");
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
                </button>
                <button
                  className="btn ghost tiny"
                  onClick={() => forget(item)}
                  title="Throw this one away"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </Block>
      )}
    </>
  );
}
