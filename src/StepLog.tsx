/**
 * The log of a video being made, one row a step.
 *
 * The step being worked on is open and the finished ones are folded away, so
 * the page shows what is happening now and keeps the rest a click away.
 */

import { useEffect, useMemo, useState, type RefObject } from "react";
import { inTokens } from "./Cost";
import { going, left, sortLog, ticking, took, type Count, type LogPart, type LogStep, type LogStepKey, type LogStepState } from "./logSteps";
import { getSpentSoFar, type SpentStep } from "./shortsApi";

const STEP: Record<LogStepKey, [name: string, what: string]> = {
  start: ["Getting ready", "Reading what was asked for"],
  outline: ["Planning the script", "Deciding the parts of a longer video"],
  script: ["Script", "The words, captions and descriptions"],
  retell: ["Saying it in this language", "The same script, in another language"],
  pictures: ["Pictures", "Drawing one for each scene"],
  voice: ["Voice", "Speaking each line and timing the captions"],
  plan: ["Planning", "Reading the script and tools, planning the shots"],
  build: ["Drawing characters and scenes", "Writing the world, the cast and their movement"],
  check: ["Checking test pictures", "Looking at sample frames and fixing mistakes"],
  frames: ["Rendering the frames", "Drawing every frame of the film"],
  motion: ["Moving the pictures", "Animating each scene and joining them up"],
  sound: ["Music and sound effects", "Making the sound that goes under the voice"],
  finish: ["Putting the video together", "Encoding and the last check"],
};

const STATE: Record<LogStepState, string> = {
  done: "Done",
  now: "Working",
  background: "Still running",
  stopped: "Stopped",
  paused: "Paused",
  failed: "Failed",
};

/** Made on this computer, so nought is a fact and not a gap. */
const FREE: LogStepKey[] = ["voice", "pictures", "motion"];

interface SoFar {
  steps: SpentStep[];
  /** The first count of its frames since the page opened, and the latest. */
  first?: Count;
  now?: Count;
}

/**
 * Each film's tokens and frames so far, by its work folder.
 *
 * The one being drawn is asked about every ten seconds. The others are asked
 * once, when the list moves past them, and that answer is final.
 */
function useSoFar(parts: LogPart[]): Record<string, SoFar> {
  const [soFar, setSoFar] = useState<Record<string, SoFar>>({});
  // As text, because the parts are new objects with every line.
  const asked = parts.flatMap((p) => (p.work ? [`${p.state === "now" ? "live" : "over"} ${p.work}`] : [])).join("\n");
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    const ask = async (work: string) => {
      const got = await getSpentSoFar(work);
      if (!got || gone) return;
      const now = got.frames ? { at: Date.now(), frames: got.frames } : undefined;
      setSoFar((was) => ({ ...was, [work]: { steps: got.steps, now, first: was[work]?.first ?? now } }));
    };
    const all = asked.split("\n").map((one) => one.split(" "));
    for (const [, work] of all) void ask(work);
    const live = all.filter(([when]) => when === "live");
    const tick = live.length ? setInterval(() => live.forEach(([, work]) => void ask(work)), 10_000) : undefined;
    return () => {
      gone = true;
      clearInterval(tick);
    };
  }, [asked]);
  return soFar;
}

/** "1.2M tokens", or nothing when it is not known. */
function Tokens({ n, known }: { n: number; known: boolean }) {
  return (
    <span className="steplog-when steplog-tokens" title={known ? `${n.toLocaleString()} Claude tokens` : undefined}>
      {known && (
        <>
          <strong>{inTokens(n)}</strong>
          <span>tokens</span>
        </>
      )}
    </span>
  );
}

/** A step's time: moving while it is being worked on, still once it is not. */
function Clock({ step }: { step: LogStep }) {
  const [, beat] = useState(0);
  const live = step.asOf !== undefined;
  useEffect(() => {
    if (!live) return;
    const tick = setInterval(() => beat((n) => n + 1), 1000);
    return () => clearInterval(tick);
  }, [live]);
  if (live) return <strong>{ticking(going(step, new Date()))}</strong>;
  return <strong>{step.seconds ? took(step.seconds) : ""}</strong>;
}

/** How many frames are drawn, how many are not, and about how long that is. */
function Frames({ all, first, now, moving }: { all: number; first: Count; now: Count; moving: boolean }) {
  const drawn = Math.min(now.frames, all);
  const wait = moving && drawn < all ? left(first, now, all) : undefined;
  return (
    <div className="steplog-frames">
      <div className="cost-bar" role="progressbar" aria-label="Frames drawn" aria-valuemin={0} aria-valuemax={all} aria-valuenow={drawn}>
        <i style={{ width: `${(drawn / all) * 100}%` }} />
      </div>
      <p>
        <span>
          <strong>{drawn.toLocaleString()}</strong> of {all.toLocaleString()} frames done
        </span>
        <span>{(all - drawn).toLocaleString()} left</span>
        {wait !== undefined && <span>about {wait < 90 ? "a minute" : took(Math.round(wait / 60) * 60).replace(" 00s", "")} to go</span>}
      </p>
    </div>
  );
}

function Chevron() {
  return (
    <svg className="steplog-arrow" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path
        d="M5 8l7 8 7-8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Mark({ state }: { state: LogStepState }) {
  return (
    <span className={`steplog-mark ${state}`} aria-hidden="true">
      {state === "done" && (
        <svg viewBox="0 0 24 24" width="11" height="11">
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}

export function StepLog({
  lines,
  running,
  boxRef,
}: {
  lines: string[];
  running: boolean;
  /** Given the open step's log, so the page can keep it scrolled to the end. */
  boxRef: RefObject<HTMLPreElement | null>;
}) {
  const parts = useMemo(() => sortLog(lines, running), [lines, running]);
  const soFar = useSoFar(parts);
  /** Rows folded or opened by hand, against what they would do by themselves. */
  const [byHand, setByHand] = useState<Record<string, boolean>>({});
  const toggle = (id: string, usual: boolean) =>
    setByHand((was) => {
      const { [id]: had, ...rest } = was;
      // Back to usual is forgotten, so the row folds itself when it is done.
      return had === undefined ? { ...rest, [id]: !usual } : rest;
    });
  const isOpen = (id: string, usual: boolean) => byHand[id] ?? usual;

  const row = (step: LogStep, at: number, last: boolean, part: LogPart) => {
    const id = `${at}-${step.key}`;
    const current = last && step.state !== "done" && step.state !== "background";
    const open = isOpen(id, current);
    const [name, what] = STEP[step.key];
    const got = part.work ? soFar[part.work] : undefined;
    const tokens = (got?.steps ?? []).filter((s) => s.key === step.key).reduce((n, s) => n + s.inTokens + s.outTokens, step.tokens);
    return (
      <li key={id} className={step.state}>
        <button type="button" className="steplog-row" aria-expanded={open} onClick={() => toggle(id, current)}>
          <Mark state={step.state} />
          <span className="steplog-name">
            <strong>{name}</strong>
            <span>{what}</span>
          </span>
          <Tokens n={tokens} known={tokens > 0 || FREE.includes(step.key)} />
          <span className="steplog-when">
            <Clock step={step} />
            <span className={`steplog-state ${step.state}`}>{STATE[step.state]}</span>
          </span>
          <Chevron />
        </button>
        {step.key === "frames" && step.state !== "done" && got?.now && part.frames && (
          <Frames all={part.frames} first={got.first ?? got.now} now={got.now} moving={step.state === "now" || step.state === "background"} />
        )}
        {open && (
          <pre className="setup-log" ref={current ? boxRef : undefined}>
            {step.lines.length ? step.lines.join("\n") : "Nothing to show yet."}
          </pre>
        )}
      </li>
    );
  };

  return (
    <div className="steplog">
      {parts.map((part, at) => {
        const last = at === parts.length - 1;
        const drawn = (part.work && soFar[part.work]?.steps) || [];
        const total =
          drawn.reduce((n, s) => n + s.inTokens + s.outTokens, 0) + part.steps.reduce((n, s) => n + s.tokens, 0);
        const steps = <ul>{part.steps.map((step) => row(step, at, last, part))}</ul>;
        if (!part.title) return <div key={at}>{steps}</div>;
        const id = `part-${at}`;
        const open = isOpen(id, last);
        return (
          <section key={at}>
            <button type="button" className="steplog-row steplog-part" aria-expanded={open} onClick={() => toggle(id, last)}>
              <Mark state={part.state} />
              <span className="steplog-name">
                <strong>{part.title}</strong>
                {part.count && <span>{part.count}</span>}
              </span>
              <Tokens n={total} known={total > 0} />
              <span className="steplog-when">
                <span className={`steplog-state ${part.state}`}>{STATE[part.state]}</span>
              </span>
              <Chevron />
            </button>
            {open && steps}
          </section>
        );
      })}
    </div>
  );
}
