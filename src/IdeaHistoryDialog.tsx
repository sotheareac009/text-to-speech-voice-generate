/**
 * What was asked for before, a page at a time, to go back to or throw away.
 *
 * The chrome is the voice dialog's, as in CreateCastDialog.tsx.
 */

import { useEffect, useState } from "react";
import type { Asked } from "./ideaHistory.ts";
import { Pager } from "./Pager";
import { usePaged } from "./usePaged";

const PER_PAGE = 6;

const when = (at: number) =>
  new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

interface IdeaHistoryDialogProps {
  items: Asked[];
  /** Whether an idea is a film already. */
  isMade: (idea: string) => boolean;
  /** The one on the page now. */
  current: string;
  /** Ideas are being found, so nothing can take their place. */
  busy: boolean;
  onPick: (one: Asked) => void;
  onDelete: (one: Asked) => void;
  onClose: () => void;
}

export function IdeaHistoryDialog({ items, isMade, current, busy, onPick, onDelete, onClose }: IdeaHistoryDialogProps) {
  // Read while the button that was clicked still has the focus, to give it back.
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => from?.focus?.(), [from]);
  const { shown, turn } = usePaged(items, PER_PAGE);
  /** The one whose ✕ was pressed, waiting for a second press. */
  const [dropping, setDropping] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (dropping) setDropping("");
      else onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [dropping, onClose]);

  return (
    <div className="vd-shade" onMouseDown={onClose}>
      <div
        className="vd-box asked-box" role="dialog" aria-modal="true" aria-label="Ideas history"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vd-head">
          <div>
            <strong>Ideas history</strong>
            <p>What you asked for before. Choose one to bring it back with its ideas.</p>
          </div>
          <button type="button" className="pick-x" autoFocus onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body asked">
          {!items.length && <p className="hint muted">Nothing yet. What you ask for will be kept here.</p>}
          {shown.map((one) => {
            const said = one.wanted || (one.video ? "Only a video" : "A surprise");
            const made = one.ideas.filter((idea) => isMade(idea.idea)).length;
            return (
              <div key={one.id} className={one.id === current ? "asked-row active" : "asked-row"}>
                <button type="button" className="asked-pick" disabled={busy} onClick={() => onPick(one)}>
                  <strong title={one.wanted || undefined}>{said}</strong>
                  <small>
                    {[
                      when(one.at),
                      one.moods.join(", "),
                      one.from,
                      one.video && `Video: ${one.video.name}`,
                      one.ideas.length ? `${one.ideas.length} idea${one.ideas.length === 1 ? "" : "s"}` : "No ideas came back",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {made > 0 && <b> · {made} already made</b>}
                  </small>
                </button>
                {dropping === one.id ? (
                  <span className="asked-sure" role="group" aria-label={`Delete “${said}”?`}>
                    <button
                      type="button" className="btn danger tiny"
                      onClick={() => {
                        setDropping("");
                        onDelete(one);
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" className="btn ghost tiny" autoFocus onClick={() => setDropping("")}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button" className="take-drop" disabled={busy} title="Delete from history"
                    aria-label={`Delete “${said}” from history`} onClick={() => setDropping(one.id)}
                  >
                    ✕
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <Pager
          page={turn.page} pages={turn.pages} of="history"
          onTurn={(to) => {
            setDropping("");
            turn.onTurn(to);
          }}
        />
      </div>
    </div>
  );
}
