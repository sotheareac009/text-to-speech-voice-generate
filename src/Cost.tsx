/**
 * What a video cost in Claude tokens: the figure on its row, the arrow beside
 * it, and the detail the arrow opens. One copy for Cartoon, Shorts and Batch.
 */

import type { Spent, SpentStep } from "./shortsApi";

/** Tokens as somebody says them: 3.4M, 812k, 420. */
export const inTokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n));

/**
 * The same cost, to be read at a glance: a ring filled to the share of one
 * five-hour session, coloured by how heavy that is.
 *
 * A film that ran past a reset has no share to fill a ring with, so it gets a
 * ring in two halves and the words — never a made-up number.
 */
export function CostGauge({ spent }: { spent: Spent }) {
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
        : "Claude tokens this used. Its share of a session is too small to have been measured.";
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
  outline: ["Planning the script", "Deciding the parts of a longer video"],
  script: ["Writing the script", "The narration, captions and picture descriptions"],
  retell: ["Saying it in this language", "The same script, rewritten from the other language"],
  other: ["Earlier attempts", "Counted, but the record of which step is gone"],
};

/** A step that takes no Claude, listed because people look for it here. */
interface FreeStep {
  name: string;
  what: string;
}
export const VOICE_FREE: FreeStep[] = [{ name: "Voice", what: "Spoken on this computer, no Claude tokens" }];
/** A short's pictures and video are made here too. */
export const SHORT_FREE: FreeStep[] = [
  ...VOICE_FREE,
  { name: "Pictures", what: "Drawn by the picture model, no Claude tokens" },
  { name: "Putting the video together", what: "Rendered on this computer, no Claude tokens" },
];

/** The arrow that opens the detail. Nothing when there is none to show. */
export function CostToggle({
  spent,
  id,
  title,
  open,
  onToggle,
}: {
  spent: Spent | undefined;
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
}) {
  if (!spent?.steps?.length) return null;
  return (
    <button
      type="button"
      className="cost-toggle"
      aria-expanded={open}
      aria-controls={`cost-${id}`}
      aria-label={`Where the tokens went: ${title}`}
      title={open ? "Hide where the tokens went" : "See where the tokens went"}
      onClick={onToggle}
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
  );
}

/**
 * Where a video's tokens went, one line a step.
 *
 * The steps made without Claude are listed at nought, because they are the
 * ones people expect to find here.
 */
export function CostDetail({
  spent,
  id,
  free,
  apart,
}: {
  spent: Spent;
  id: string;
  free: FreeStep[];
  /** What is left out of the total, in a sentence. */
  apart: string;
}) {
  const total = spent.inTokens + spent.outTokens;
  /** Drawn over a long conversation, rather than asked for in a few questions. */
  const film = !!spent.steps?.some((s) => s.key === "build" || s.key === "plan" || s.key === "frames");
  const rows = [
    ...free.map((one) => ({ ...one, key: one.name, tokens: 0, turns: 0 })),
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
    <div className="cost-detail" id={`cost-${id}`}>
      <h3>Share of this video's own tokens</h3>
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
          ? `${inTokens(spent.reread)} of the ${inTokens(total)} is ${film ? "Claude re-reading its own work, which it does before every reply" : "standing instructions Claude reads each time it is asked"}. It wrote ${inTokens(spent.outTokens)} new tokens. `
          : ""}
        {apart}
      </p>
    </div>
  );
}
