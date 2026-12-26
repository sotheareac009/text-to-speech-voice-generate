/**
 * The icon beside the script, and the script format it opens.
 *
 * Only there for a formula whose people speak in their own voices, and it
 * uses that formula's own names, so an example can be copied and changed.
 *
 * The chrome is the voice dialog's, as in PlaysDialog.tsx.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { plainExample, taggedExample } from "./speakerFormat.ts";

export interface ScriptFormatProps {
  /** Everybody with their own voice, as the script has to spell them. */
  names: string[];
  khmer: boolean;
  /** The Test formula reads names in brackets and nothing else. */
  tagsOnly: boolean;
  /** Nobody has a voice yet in this formula, so what has to be done first. */
  first?: string;
}

interface IconProps extends ScriptFormatProps {
  /** Another look for the button, on a row that has its own. */
  className?: string;
  /** Told when it opens and closes, for a dialog under it that also listens for Escape. */
  onOpen?: (open: boolean) => void;
}

export function ScriptFormat({ className = "icon-btn", onOpen, ...props }: IconProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    onOpen?.(false);
    button.current?.focus();
  }, [onOpen]);
  return (
    <>
      <button
        ref={button} type="button" className={className} aria-haspopup="dialog"
        aria-label="How to write your script" title="How to write your script"
        onClick={() => { setOpen(true); onOpen?.(true); }}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5.5M12 7.5v.01" />
        </svg>
      </button>
      {open && createPortal(<FormatDialog {...props} onClose={close} />, document.body)}
    </>
  );
}

function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState("Copy example");
  const copy = () =>
    navigator.clipboard.writeText(text).then(() => setSaid("✓ Copied"), () => setSaid("Could not copy"));
  return <button type="button" className="btn ghost tiny" onClick={() => void copy()}>{said}</button>;
}

/** Each line with whose voice says it beside it. */
function WhoSays({ text }: { text: string }) {
  return (
    <div className="format-example">
      <ul className="format-lines">
        {text.split("\n").map((line) => {
          const [, name, words] = /^\[([^\]]+)\]\s*(.*)$/.exec(line) ?? [];
          return (
            <li key={line} className={name ? "speaks" : undefined}>
              <span>{name ? <><b>[{name}]</b> {words}</> : line}</span>
              <small>{name ? `${name}'s voice` : "Narrator's voice"}</small>
            </li>
          );
        })}
      </ul>
      <Copy text={text} />
    </div>
  );
}

function FormatDialog({ names, khmer, tagsOnly, first, onClose }: ScriptFormatProps & { onClose: () => void }) {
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
      <div className="vd-box" role="dialog" aria-modal="true" aria-label="How to write your script" onMouseDown={(e) => e.stopPropagation()}>
        <div className="vd-head">
          <div>
            <strong>How to write your script</strong>
            <p>So that each person speaks in their own voice.</p>
          </div>
          <button type="button" className="pick-x" autoFocus onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body format">
          {first && <p className="format-first"><b>Do this first:</b> {first}</p>}

          <section>
            <h4>The app writes the script</h4>
            <p><b>You do nothing.</b> It is already in the right format.</p>
          </section>

          <section>
            <h4>You write or paste your own script</h4>
            <p><b>Do these 3 steps:</b></p>
            <ol>
              <li>Start a new line each time somebody speaks.</li>
              <li>
                Put their name in <b>[ ]</b> at the start of the line. Use only these names:
                <span className="format-names">{names.map((name) => <code key={name}>[{name}]</code>)}</span>
              </li>
              <li>For the narrator, write the line with no name.</li>
            </ol>
            <h5>Example</h5>
            <WhoSays text={taggedExample(names, khmer)} />
            <p>The name in [ ] is not read aloud.</p>
          </section>

          <details>
            <summary>More choices (you can skip this)</summary>
            <p><b>Add a feeling.</b> Write it after the name, like <code>[{names[0]}, surprised]</code>. You can use: plain, calm, teasing, surprised, worried, annoyed.</p>
            <p><b>Interrupt.</b> End a line with <code>—</code> and the next person speaks at once.</p>
            <p><b>Wait.</b> Put <code>…</code> before their words for a short silence.</p>
            {!tagsOnly && (
              <>
                <p>
                  <b>Change a script the app wrote.</b> It has no [ ]. It says who speaks inside the story, so keep it that way:{" "}
                  {khmer ? <>name, then a word like <b>សួរ</b> or <b>ឆ្លើយ</b>, then <b>ថា</b>, a space, and their words.</> : <>name, then a word like <b>asked</b>, then their words in quotation marks.</>}{" "}
                  Do not add [ ] to only some lines.
                </p>
                <div className="format-example">
                  <pre>{plainExample(names, khmer)}</pre>
                  <Copy text={plainExample(names, khmer)} />
                </div>
              </>
            )}
          </details>
        </div>
        <div className="vd-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
