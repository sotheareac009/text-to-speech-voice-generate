/**
 * What type of script to write, over the button that writes it.
 *
 * It goes on top of the chosen formula and never replaces it. With nothing
 * chosen the script is written the way it always was, so nobody has to choose.
 * Folded to start with, always, with what is chosen still said on the row.
 */
import { useState } from "react";
import type { ScriptType } from "./shortsApi";

export const SCRIPT_TYPES: { key: ScriptType; label: string; note: string }[] = [
  { key: "deep", label: "Deep story", note: "Real feeling, and something to think about after it ends." },
  { key: "easy", label: "Easy to understand", note: "Simple words and one clear point, so viewers get it the first time." },
  { key: "funny", label: "Funny", note: "Jokes from start to end, with the biggest one last." },
  { key: "science", label: "Science", note: "The true reason something happens, explained step by step." },
  { key: "emotional", label: "Emotional", note: "Touches the heart, and ends warm." },
  { key: "motivation", label: "Motivation", note: "Makes viewers want to get up and try." },
  { key: "lesson", label: "Life lesson", note: "One useful lesson about life, shown by what happens." },
  { key: "mystery", label: "Mystery", note: "A strange question, with clues until the answer comes." },
  { key: "scary", label: "Scary", note: "Eerie and tense, never bloody." },
  { key: "exciting", label: "Exciting", note: "Fast action, where every moment gets harder." },
  { key: "surprise", label: "Surprise ending", note: "The last moment changes everything." },
];

/** Their names in the list's order, or how it is without any. */
const named = (types: ScriptType[]) =>
  SCRIPT_TYPES.filter((one) => types.includes(one.key)).map((one) => one.label).join(" + ") || "Normal";

export function ScriptTypes({ value, onChange, wrote, disabled }: {
  value: ScriptType[];
  onChange: (next: ScriptType[]) => void;
  /** What the script on show was written as. Absent when there is none. */
  wrote?: ScriptType[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const chosen = SCRIPT_TYPES.filter((one) => value.includes(one.key));
  return (
    <div className="script-types">
      <button type="button" className="idea-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg className="idea-turn" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 5l8 7-8 7" />
        </svg>
        <strong>Script type</strong>
        <small>{named(value)}</small>
      </button>
      {open && <>
      <div className="own-moods" role="group" aria-label="Script type">
        {SCRIPT_TYPES.map(({ key, label, note }) => {
          const on = value.includes(key);
          return (
            <button
              key={key} type="button" className={on ? "steps-block on" : "steps-block"} aria-pressed={on} title={note} disabled={disabled}
              onClick={() => onChange(on ? value.filter((one) => one !== key) : [...value, key])}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p className="hint muted">
        {chosen.length ? chosen.map((one) => one.note).join(" ") : "Choose one or more, or none to write it the normal way."}
      </p>
      </>}
      {wrote && named(wrote) !== named(value) && (
        <p className="hint">
          This script was written as <strong>{named(wrote)}</strong>. Write it again to use <strong>{named(value)}</strong>.
        </p>
      )}
    </div>
  );
}
