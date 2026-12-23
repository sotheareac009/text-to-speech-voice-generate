/**
 * Who a character plays, asked when one is clicked in a formula with more
 * than one person in it.
 *
 * The chrome is the voice dialog's, as in CreateCastDialog.tsx.
 */

import { useEffect, useState } from "react";
import type { Role } from "./castVoices";
import { useKind } from "./filmKind.ts";

export interface PlaysDialogProps {
  /** The character clicked: an id, or `usual`. */
  id: string;
  name: string;
  /** Everybody in the formula, and the drawing that plays each now, if any. */
  parts: { key: Role; label: string; what: string; player: string; playedBy: string }[];
  onPick: (role: Role) => void;
  onClose: () => void;
}

export function PlaysDialog({ id, name, parts, onPick, onClose }: PlaysDialogProps) {
  // Read while the tile that was clicked still has the focus, to give it back.
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  const castImage = useKind().picture;
  useEffect(() => () => from?.focus?.(), [from]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="vd-shade" onMouseDown={onClose}>
      <div
        className="vd-box"
        role="dialog"
        aria-modal="true"
        aria-label={`Who does ${name} play?`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vd-head plays-head">
          <img src={castImage(id)} alt="" />
          <div>
            <strong>Who does {name} play?</strong>
            <p>Choose one person in the story.</p>
          </div>
          <button type="button" className="pick-x" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body plays">
          {parts.map((part, n) => {
            const now = part.player === id;
            return (
              <button
                key={part.key}
                type="button"
                className={now ? "plays-part active" : "plays-part"}
                aria-pressed={now}
                autoFocus={n === 0}
                onClick={() => onPick(part.key)}
              >
                {part.player ? <img src={castImage(part.player)} alt="" /> : <i aria-hidden="true">?</i>}
                <span>
                  <strong>{part.label}</strong>
                  <small>{part.what}</small>
                </span>
                <em>{now ? "✓ Plays this now" : `Now: ${part.playedBy}`}</em>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
