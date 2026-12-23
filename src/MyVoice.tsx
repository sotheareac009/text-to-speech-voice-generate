/**
 * The two things that can be done to a voice of your own, in its row.
 *
 * Renaming happens where the name is. Deleting takes the recording with it and
 * cannot be undone, so it is asked about first, in the same place.
 */
import { useEffect, useRef, useState } from "react";

export interface MyVoiceActions {
  rename: (voice: string, name: string) => Promise<void>;
  remove: (voice: string) => Promise<void>;
}

/** Whether a name is being typed or a deletion asked about: Escape is for that first, and not for the window. */
export const askingAboutVoice = () => !!document.querySelector(".mine-ask");

export function MyVoiceButtons({ name, onAsk }: { name: string; onAsk: (what: "rename" | "delete") => void }) {
  return (
    <span className="mine-tools">
      <button type="button" title="Rename" aria-label={`Rename ${name}`} onKeyDown={keepKeys} onClick={() => onAsk("rename")}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.9 2.9l2.2 2.2-7.6 7.6-2.9.7.7-2.9zM9.5 4.3l2.2 2.2" /></svg>
      </button>
      <button type="button" className="mine-delete" title="Delete" aria-label={`Delete ${name}`} onKeyDown={keepKeys} onClick={() => onAsk("delete")}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.4h10.4M6.2 4.2V2.9h3.6v1.3M4.1 4.6l.6 8.5h6.6l.6-8.5M6.7 7v3.8M9.3 7v3.8" /></svg>
      </button>
    </span>
  );
}

/** Enter on a button is the button's, and not for the row the list is on. */
const keepKeys = (e: React.KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") e.stopPropagation();
};

export function MyVoiceAsk({ what, voice, name, chosen, actions, onDone }: {
  what: "rename" | "delete";
  voice: string;
  name: string;
  /** It is the one the app speaks with now. */
  chosen: boolean;
  actions: MyVoiceActions;
  onDone: () => void;
}) {
  const [text, setText] = useState(name);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const leave = useRef(onDone);
  leave.current = busy ? () => {} : onDone;

  useEffect(() => {
    field.current?.select();
    // Not on the button that deletes: Enter should never be enough.
    (field.current ?? no.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      leave.current();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);

  const go = async () => {
    if (busy) return;
    const next = text.trim();
    if (what === "rename" && (!next || next === name)) return onDone();
    setBusy(true);
    setWhy("");
    try {
      await (what === "rename" ? actions.rename(voice, next) : actions.remove(voice));
      onDone();
    } catch (e) {
      setWhy((e as Error).message === "Failed to fetch" || (e as Error).message === "Load failed" ? "The voice engine is not running." : (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className={`mine-ask ${what}`}
      aria-label={what === "rename" ? `Rename ${name}` : `Delete ${name}`}
      onKeyDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {what === "rename" ? (
        <input ref={field} value={text} maxLength={60} aria-label="New name" disabled={busy} onChange={(e) => setText(e.target.value)} />
      ) : (
        <span className="mine-sure">
          <strong>Delete “{name}”?</strong>
          <small>
            Its recording is deleted too. You cannot undo this.{chosen ? " This is the voice in use, so the app will change to a built-in one." : ""}
          </small>
        </span>
      )}
      <button ref={no} type="button" className="btn ghost tiny" disabled={busy} onClick={onDone}>Cancel</button>
      <button type="submit" className={what === "rename" ? "btn primary tiny" : "btn tiny mine-yes"} disabled={busy || (what === "rename" && !text.trim())}>
        {what === "rename" ? (busy ? "Saving…" : "Save") : busy ? "Deleting…" : "Delete"}
      </button>
      {why && <small className="mine-why" role="alert">{why}</small>}
    </form>
  );
}
