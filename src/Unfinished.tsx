/**
 * Shorts and batches that were paused or cut off, with the way back to them.
 *
 * Shared by the two pages: the same list, the same two buttons, the same
 * Pause. The engine keeps the note of each one; see runs.ts there.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Block } from "./Block";
import { discardRun, getRuns, pauseJob, type UnfinishedRun } from "./shortsApi";

/**
 * What is waiting to be carried on with.
 *
 * `able` is whether the engine keeps such notes at all. One from before it
 * did would take a pause as a stop and lose the rest, so no Pause is offered.
 */
export function useUnfinished(kind: UnfinishedRun["kind"], busy: boolean) {
  const [items, setItems] = useState<UnfinishedRun[]>([]);
  const [able, setAble] = useState(false);
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const got = await getRuns(kind);
      // A later question has been asked, and its answer is the newer one.
      if (mine !== asked.current) return;
      setAble(got !== null);
      setItems(got ?? []);
    } catch {
      /* not answering; the page says so already, and this asks again */
    }
  }, [kind]);
  // Again whenever something starts or ends, and now and then: an engine that
  // died under a render only has this to say once it is back.
  useEffect(() => {
    void refresh();
    const tick = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(tick);
  }, [refresh, busy]);
  return { items, able, refresh };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function when(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

/** What is safe, in the order it was made. */
function soFar(run: UnfinishedRun): string {
  const parts = [`${run.made} of ${plural(run.total, "video")} made`];
  if (run.now) {
    const { title, pictures, lines, scenes } = run.now;
    parts.push(
      `${run.kind === "batch" ? `“${title}”: ` : ""}${pictures} of ${plural(scenes, "picture")}, ` +
        `${lines} of ${plural(scenes, "line")} spoken`,
    );
  }
  return parts.join(" · ");
}

export function Unfinished({
  items,
  busy,
  replaces,
  onResume,
  onChange,
  onError,
}: {
  items: UnfinishedRun[];
  busy: boolean;
  /** What on the page resuming this one would write over, if anything. */
  replaces: (run: UnfinishedRun) => string;
  onResume: (run: UnfinishedRun) => void;
  onChange: () => void;
  onError: (why: string) => void;
}) {
  // The button that was pressed once and asks to be pressed again.
  const [sure, setSure] = useState("");
  if (!items.length) return null;
  const what = items[0].kind === "batch" ? ["batch", "batches"] : ["short", "shorts"];

  async function discard(run: UnfinishedRun) {
    if (sure !== `discard ${run.id}`) return setSure(`discard ${run.id}`);
    setSure("");
    try {
      await discardRun(run.id);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
    onChange();
  }

  function resume(run: UnfinishedRun) {
    if (replaces(run) && sure !== `resume ${run.id}`) return setSure(`resume ${run.id}`);
    setSure("");
    onResume(run);
  }

  return (
    <Block
      title={items.length === 1 ? `One ${what[0]} is unfinished` : `${items.length} ${what[1]} are unfinished`}
      note="Everything made so far is kept. Resume makes only what is missing, with the settings it was started with."
    >
      <div className="takes">
        {items.map((run) => (
          <div key={run.id} className="take">
            <div className="take-main" style={{ cursor: "default" }}>
              <span className="take-text">{run.title}</span>
              <span className="take-meta">{soFar(run)}</span>
              <span className="take-meta">
                {run.stopped?.why === "paused"
                  ? `paused ${when(run.stopped.at)}`
                  : run.stopped
                    ? `stopped ${when(run.stopped.at)}: ${run.stopped.said}`
                    : `cut off ${when(run.updated)}: the engine was closed or restarted`}
              </span>
            </div>
            <button className="btn primary tiny" onClick={() => resume(run)} disabled={busy}>
              {sure === `resume ${run.id}` ? `Replace ${replaces(run)}?` : "Resume"}
            </button>
            <button
              className="btn ghost tiny"
              onClick={() => void discard(run)}
              disabled={busy}
              title="Give up on the rest. Videos already finished stay in the library."
            >
              {sure === `discard ${run.id}` ? "Discard for good?" : "Discard"}
            </button>
          </div>
        ))}
      </div>
    </Block>
  );
}

/**
 * Put a job down. It says "Pausing…" until the engine answers that it has:
 * the line being spoken, or the script being written, is finished first.
 */
export function PauseButton({ job, onError }: { job: string; onError: (why: string) => void }) {
  const [asked, setAsked] = useState("");
  const pausing = asked === job;
  return (
    <button
      className="btn ghost"
      disabled={pausing}
      title="Put it down for now. Everything made so far is kept, and Resume carries on from here."
      onClick={async () => {
        setAsked(job);
        const { paused } = await pauseJob(job);
        if (paused) return;
        setAsked("");
        onError("It could not be paused. It may have just finished.");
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
      {pausing ? "Pausing…" : "Pause"}
    </button>
  );
}
