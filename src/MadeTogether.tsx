import { useState, type ReactNode } from "react";

/** The films of one list of ideas in the library, in one box that folds. Open to start with, always. */
export function MadeTogether({
  titles,
  on,
  disabled,
  onOpenAll,
  children,
}: {
  titles: string[];
  /** One of them is the film open above. */
  on: boolean;
  disabled: boolean;
  onOpenAll: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);

  return (
    <div className={on ? "take-batch on" : "take-batch"}>
      <div className="take-batch-head">
        <button
          type="button"
          className="take-batch-fold"
          aria-expanded={open}
          title={open ? "Hide these films" : "Show these films"}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" width="13" height="13">
            <path
              d="M8 5l8 7-8 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <strong>Made together</strong>
          {/* Folded, the titles are what tells one list from another. */}
          <span className="take-meta">{open ? "one list of ideas" : titles.join(" · ")}</span>
        </button>
        <button className="btn ghost tiny" disabled={disabled} onClick={onOpenAll}>
          Open all
        </button>
      </div>
      {open && children}
    </div>
  );
}
