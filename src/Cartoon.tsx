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
import { Sheet } from "./Sheet";
import { VoiceRow, useVoiceSettings } from "./VoiceDialog";
import {
  cancelJob,
  cartoonPath,
  cartoonUrl,
  deleteCartoon,
  eventsUrl,
  getCartoons,
  startCartoon,
  writeCartoonScript,
  type CartoonItem,
  type MusicLevel,
} from "./shortsApi";

/** The same list the other pages offer, in the same order. Khmer first: it is
 *  what this studio is for, and it is what a blank choice means. */
const LANGUAGES = ["Khmer", "English", "Thai", "Vietnamese", "French", "Chinese"];

/** Words a second, spoken — the same figure the engine sizes a script by. */
const WORDS_PER_SECOND = 3.7;

/** The lengths worth offering. Under fifteen there is no room for a twist. */
const LENGTHS = [15, 20, 25, 30, 45, 60];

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

export default function Cartoon() {
  const { voice, read, energy, master, pace } = useVoiceSettings();

  const [idea, setIdea] = useKept("idea", "");
  const [seconds, setSeconds] = useKept("seconds", 25);
  const [langs, setLangs] = useKept<string[]>("langs", firstLanguages());
  const [music, setMusic] = useKept<MusicLevel>("music", "normal");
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

  /** Which language of a finished cartoon is in the player. */
  const [shown, setShown] = useState("");

  const [began, setBegan] = useState(0);
  const [now, setNow] = useState(0);
  const logRef = useRef<HTMLPreElement>(null);

  const refresh = useCallback(() => {
    getCartoons()
      .then((got) => setItems(got.items))
      .catch((e: Error) => setError(e.message));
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
      const got = await writeCartoonScript({ idea: idea.trim(), seconds, language: spokenIn });
      setTitle(got.title);
      setScript(got.script);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWriting(false);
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
      music,
      script: script.trim() || undefined,
      title: title.trim() || undefined,
      voice: { key: voice, style: read, energy, pace, mastering: master },
    })
      .then(({ jobId }) => {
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
      })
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
        <div className="vd-row">
          <Sheet
            label="Length"
            value={`${seconds} seconds`}
            detail={
              langs.length > 1
                ? `${langs.join(", ")} — ${langs.length} videos · music ${music}`
                : `${spokenIn} · about ${Math.round(seconds * WORDS_PER_SECOND)} words · music ${music}`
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
              short enough that nobody scrolls away. Sixty is the most the engine will animate in one go.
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
          Every frame is drawn on the processor, a few seconds each, so a twenty-five second film is an
          hour or more of rendering — and that is after it has planned its shots, built the world and
          checked its own stills. Leave it running; it says what it is doing as it goes.
          {langs.length > 1 && (
            <>
              {" "}
              The {langs.length - 1} other language{langs.length > 2 ? "s" : ""} come after it and take
              minutes, because they re-use the frames.
            </>
          )}
        </p>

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
