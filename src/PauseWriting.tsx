/**
 * Pause, for a script being written.
 *
 * Shared by every page that writes one. The page's own function simply waits
 * while it is paused, so whatever it was in the middle of, the fourth script
 * of ten or the second language of three, is where it carries on from.
 */

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { Work } from "./jobs";
import { Hold } from "./shortsApi";

export interface Writing {
  paused: boolean;
  /** Before the work begins. What it returns goes to every call the work makes. */
  start: (work?: Work) => Hold;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
}

/** `onBack` is told how long it was paused for, for a page that shows a clock. */
export function useWriting(onBack?: (ms: number) => void): Writing {
  const [paused, setPaused] = useState(false);
  const hold = useRef<Hold | null>(null);
  const since = useRef(0);
  const back = useRef(onBack);
  back.current = onBack;

  const start = useCallback((work?: Work) => {
    setPaused(false);
    const mine = new Hold((state) => {
      if (hold.current !== mine) return;
      setPaused(state === "paused");
      work?.rest(state === "paused");
      if (state === "paused") since.current = Date.now();
      if (state === "going") back.current?.(Date.now() - since.current);
    });
    hold.current = mine;
    return mine;
  }, []);

  // The same one always: a dialog calls it when it closes, and only then.
  const cancel = useCallback(() => hold.current?.set("stopped"), []);

  return useMemo(
    () => ({
      paused,
      start,
      cancel,
      pause: () => hold.current?.set("paused"),
      resume: () => hold.current?.set("going"),
    }),
    [paused, start, cancel],
  );
}

/** Pause while it writes; Resume and Cancel, and what is safe, while it is paused. */
export function WritingButtons({ writing, children }: { writing: Writing; children?: ReactNode }) {
  if (!writing.paused)
    return (
      <button type="button" className="btn ghost" title="Stop writing for now. Resume carries on from here." onClick={writing.pause}>
        <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ marginRight: 6, verticalAlign: "-1px" }}>
          <rect x="6" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
          <rect x="14" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
        </svg>
        Pause
      </button>
    );
  return (
    <>
      <button type="button" className="btn primary" onClick={writing.resume}>
        Resume
      </button>
      <button type="button" className="btn ghost" title="Stop writing for good" onClick={writing.cancel}>
        Cancel
      </button>
      {children && (
        <span className="hint muted" role="status" style={{ margin: 0 }}>
          {children}
        </span>
      )}
    </>
  );
}
