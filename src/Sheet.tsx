/**
 * One group of settings behind one button.
 *
 * A render has a lot of settings and almost all of them are set once and
 * left: the look, the transition, the caption style, the music bed. Laid out
 * flat they filled a screen with controls nobody was going to touch, and the
 * two or three that matter on any given day were lost in them.
 *
 * So each group collapses to a tile that says what it is currently set to,
 * and the controls themselves live in a dialog behind it. The tile is the
 * answer to "what will this render look like"; the dialog is for changing it.
 *
 * The chrome is the voice dialog's, deliberately: `.vd-shade` and `.vd-box`
 * are fixed to the viewport, which is the only way a panel inside `.main`
 * escapes that container's own scrolling.
 */

import { useEffect, useState, type ReactNode } from "react";

export interface SheetProps {
  /** The group's name, on the tile and as the dialog's heading. */
  label: string;
  /** What it is set to, in two or three words. */
  value: string;
  /** The rest of the setting, smaller, under the value. */
  detail?: string;
  /** A sentence under the dialog's heading. */
  note?: string;
  /** Nothing in here applies — the tile is dimmed and will not open. */
  off?: boolean;
  /** A small picture of the setting, for one that is easier seen than said. */
  picture?: string;
  /** Something else is open over the dialog, and Escape is for that. */
  hold?: boolean;
  children: ReactNode;
}

export function Sheet({ label, value, detail, note, off, picture, hold, children }: SheetProps) {
  const [open, setOpen] = useState(false);

  // Escape closes it from anywhere, including from inside a field.
  useEffect(() => {
    if (!open || hold) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, hold]);

  return (
    <>
      <button
        type="button"
        className={`vd-sum${off ? " off" : ""}${picture ? " pictured" : ""}`}
        onClick={() => setOpen(true)}
      >
        {picture ? <img src={picture} alt="" /> : null}
        <span>{label}</span>
        <strong>{value}</strong>
        {detail ? <em>{detail}</em> : null}
      </button>

      {open ? (
        // The click that closes it is on the shade, so a click that lands on
        // the panel must not travel up to it and close the thing it hit.
        <div className="vd-shade" onMouseDown={() => setOpen(false)}>
          <div
            className="vd-box"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="vd-head">
              <div>
                <strong>{label}</strong>
                {note ? <p>{note}</p> : null}
              </div>
              <button
                type="button"
                className="pick-x"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className="sheet-body">{children}</div>

            <div className="vd-foot">
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
