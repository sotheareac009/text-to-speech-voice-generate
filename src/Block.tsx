import { useState } from "react";

/**
 * One card: a heading, an optional line of explanation, and its controls.
 *
 * A card can be folded away. Open is the default and the only state anybody
 * is put in: a page that remembered itself folded would hide the controls
 * somebody is looking for, and a first-time reader would meet a column of
 * closed headings with no way to know which one they want. Folding is for
 * getting a long page out of the way once you know it, not for deciding what
 * someone sees first.
 *
 * `fold` is opt-in rather than automatic because some cards are one line
 * with nothing to hide, and a chevron on those is noise.
 */
export function Block({
  title,
  note,
  aside,
  fold = false,
  children,
}: {
  title: string;
  note?: string;
  aside?: React.ReactNode;
  /** Let this card be folded away. Open to start with, always. */
  fold?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const folded = fold && !open;

  return (
    <section className={folded ? "block folded" : "block"}>
      <div className="block-head">
        {fold ? (
          /*
           * The heading is the control. A separate chevron to the side is a
           * small target next to a large piece of text that does nothing,
           * which is exactly backwards — so the whole heading toggles, and
           * the chevron only says which way it will go.
           */
          <button
            type="button"
            className="block-fold"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14">
              <path
                d="M8 5l8 7-8 7"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              <h2>{title}</h2>
              {note && <p className="block-note">{note}</p>}
            </span>
          </button>
        ) : (
          <div>
            <h2>{title}</h2>
            {note && <p className="block-note">{note}</p>}
          </div>
        )}
        {aside}
      </div>
      {!folded && <div className="block-body">{children}</div>}
    </section>
  );
}
