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
 * about ten seconds a frame on this machine, so half an hour of rendering for
 * twenty-five seconds of film, on top of the time it spends building the
 * world. The form says so, because somebody who does not know that will think
 * it has hung.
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
} from "./shortsApi";

const LANGUAGES = ["English", "Khmer", "Thai", "Vietnamese"];

/** Words a second, spoken — the same figure the engine sizes a script by. */
const WORDS_PER_SECOND = 3.7;

/** The lengths worth offering. Under fifteen there is no room for a twist. */
const LENGTHS = [15, 20, 25, 30, 45, 60];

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

export default function Cartoon() {
  const { voice, read, energy, master, pace } = useVoiceSettings();

  const [idea, setIdea] = useKept("idea", "");
  const [seconds, setSeconds] = useKept("seconds", 25);
  const [language, setLanguage] = useKept("language", "English");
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
      const got = await writeCartoonScript({ idea: idea.trim(), seconds, language });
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
    setRunning(true);
    setBegan(Date.now());
    setNow(Date.now());

    startCartoon({
      idea: idea.trim(),
      seconds,
      language,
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
            detail={`about ${Math.round(seconds * WORDS_PER_SECOND)} words`}
            note="How long the finished film runs. The voice decides it exactly; this is what the script is written to."
          >
            <div className="set-grid">
              <span className="set-label">Length</span>
              <div className="set-ctl">
                <div className="chips">
                  {LENGTHS.map((n) => (
                    <button
                      key={n}
                      className={seconds === n ? "chip on" : "chip"}
                      onClick={() => setSeconds(n)}
                    >
                      {n}s
                    </button>
                  ))}
                </div>
              </div>
              <span className="set-label">Spoken in</span>
              <div className="set-ctl">
                <div className="chips">
                  {LANGUAGES.map((l) => (
                    <button
                      key={l}
                      className={language === l ? "chip on" : "chip"}
                      onClick={() => setLanguage(l)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            </div>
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
            {running ? `Working… ${clock}` : "Make the cartoon"}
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
          Every frame is drawn on the processor, at roughly ten seconds a frame, so a twenty-five second
          film is about half an hour of rendering — and that is after it has planned its shots, built the
          world and checked its own stills. Leave it running; it says what it is doing as it goes.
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

        {made && !running && (
          <div className="short-result">
            <video src={cartoonUrl(made.file)} controls playsInline />
            <div className="short-side">
              <strong>{made.title}</strong>
              <span className="hint muted" style={{ margin: 0 }}>
                {made.seconds.toFixed(1)}s · {(made.bytes / 1e6).toFixed(1)} MB
              </span>
              <button className="btn ghost tiny" onClick={() => show(made.file)}>
                {isTauri() ? "Show the MP4 in Finder" : "Open the MP4"}
              </button>
              {made.voice && (
                <button className="btn ghost tiny" onClick={() => show(made.voice!)}>
                  {isTauri() ? "Show the voiceover" : "Open the voiceover"}
                </button>
              )}
            </div>
          </div>
        )}
      </Block>

      {items.length > 0 && (
        <Block title="Cartoons" note="Everything made here, newest first.">
          <div className="takes">
            {items.map((item) => (
              <div key={item.id} className={made?.id === item.id ? "take active" : "take"}>
                <button className="take-main" onClick={() => setMade(item)}>
                  <span className="take-text">{item.title}</span>
                  <span className="take-meta">
                    {new Date(item.created).toLocaleString()} · {item.seconds.toFixed(0)}s ·{" "}
                    {(item.bytes / 1e6).toFixed(1)} MB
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
