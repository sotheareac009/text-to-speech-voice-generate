/**
 * How much of the Claude plan's five-hour session is gone, on every page.
 *
 * Scripts and cartoons are paid for out of it, and so is anything else the
 * same account does in VS Code or a terminal, so this is the number that
 * decides whether to start something now. The engine asks Claude Code itself,
 * which costs no tokens but does cost a few seconds of processor: hence a
 * slow clock here, and none at all while the window is hidden.
 */

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { TokenUse } from "./TokenUse";
import { getUsage, type ClaudeUsage as Usage } from "./shortsApi";

const EVERY = 3 * 60_000;

function when(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

export function ClaudeUsage() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  const read = useCallback(() => {
    if (document.hidden) return;
    // An engine that does not answer leaves the last reading up, not a nought.
    getUsage().then((got) => got && setUsage(got));
  }, []);

  useEffect(() => {
    read();
    const tick = window.setInterval(read, EVERY);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [read]);

  // The moment it starts again is the moment somebody is waiting for.
  const resets = usage?.session?.resets ?? null;
  useEffect(() => {
    if (!resets) return;
    const left = resets - Date.now();
    if (left <= 0) return;
    const once = window.setTimeout(read, left + 5_000);
    return () => window.clearTimeout(once);
  }, [resets, read]);

  if (!usage || usage.state === "unknown") return null;

  if (!usage.session) {
    const missing = usage.state === "missing";
    return (
      <div className="usage off">
        <strong>{missing ? "Claude Code not installed" : "Claude not signed in"}</strong>
        <small>{missing ? "Install it, then run claude in Terminal." : "Run claude in Terminal and sign in."}</small>
      </div>
    );
  }

  const { percent } = usage.session;
  const { account } = usage;
  const level = percent >= 90 ? " full" : percent >= 75 ? " high" : "";
  const week = usage.week ? `This week: ${usage.week.percent}% used. ` : "";
  return (
    <>
    <button
      type="button"
      className={`usage${level}`}
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      title={`Click to see what this app used its tokens on. ${account ? `Signed in as ${account.email}. ` : ""}${week}Everything your Claude account does counts, in VS Code too. Read at ${when(usage.at)}.`}
    >
      {account && (
        <span className="usage-who">
          <strong>{account.name}</strong>
          {account.plan && <i>{account.plan}</i>}
        </span>
      )}
      <span className="usage-line">
        <span>
          Claude session <i>(5hr)</i>
        </span>
        <strong>{Math.round(percent)}%</strong>
      </span>
      <span
        className="usage-bar"
        role="progressbar"
        aria-label="Claude five-hour session used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <i style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
      {resets && <small>Resets at {when(resets)}</small>}
    </button>
    {/* On the body: the rail it sits in would clip it. */}
    {open && createPortal(<TokenUse onClose={close} />, document.body)}
    </>
  );
}
