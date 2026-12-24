/**
 * Another voice for a film that is finished. The pictures stay.
 *
 * The chrome is the voice dialog's, as in IdeaHistoryDialog.tsx.
 */

import { useEffect, useState } from "react";
import { Dropdown, type Option } from "./Dropdown";
import { cartoonVoices, type CartoonItem, type CartoonVoices, type Revoice } from "./shortsApi";

interface RevoiceDialogProps {
  film: CartoonItem;
  options: Option[];
  search: (text: string) => Promise<Option[]>;
  nameOf: (key: string) => string;
  onStart: (ask: Revoice) => void;
  onClose: () => void;
}

export function RevoiceDialog({ film, options, search, nameOf, onStart, onClose }: RevoiceDialogProps) {
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => from?.focus?.(), [from]);
  const [now, setNow] = useState<CartoonVoices | null>(null);
  const [wrong, setWrong] = useState("");
  const [voice, setVoice] = useState("");
  const [people, setPeople] = useState<Record<string, string>>({});
  /** The versions that get it. */
  const [which, setWhich] = useState<string[]>([]);

  useEffect(() => {
    let gone = false;
    cartoonVoices(film.id)
      .then((got) => {
        if (gone) return;
        setNow(got);
        setVoice(got.versions[0]?.voice ?? "");
        setPeople(Object.fromEntries(got.people.map((one) => [one.key, one.voice])));
        setWhich(got.versions.map((one) => one.id));
      })
      .catch((e: Error) => !gone && setWrong(e.message));
    return () => {
      gone = true;
    };
  }, [film.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open list closes first.
      if (event.key === "Escape" && !document.querySelector(".revoice-box [aria-expanded=true]")) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // A voice that is not in the list, a deleted one for instance, still has to be shown.
  const withNow = (key: string) =>
    !key || options.some((one) => one.key === key) ? options : [{ key, label: nameOf(key), hear: key }, ...options];
  const toggle = (id: string) =>
    setWhich(which.includes(id) ? (which.length > 1 ? which.filter((one) => one !== id) : which) : [...which, id]);

  return (
    <div className="vd-shade" onMouseDown={onClose}>
      <div
        className="vd-box revoice-box" role="dialog" aria-modal="true" aria-label="Change the voice"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vd-head">
          <div>
            <strong>Change the voice</strong>
            <p title={film.title}>{film.title}</p>
          </div>
          <button type="button" className="pick-x" autoFocus onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body revoice">
          {wrong && <div className="alert">{wrong}</div>}
          {!now && !wrong && <p className="hint muted">Looking at who speaks in it…</p>}
          {now && (
            <>
              <div className="revoice-row">
                <span>{now.people.length ? "Narrator" : "Voice"}</span>
                <Dropdown
                  label={now.people.length ? "Voice for the narrator" : "Voice"}
                  options={withNow(voice)} value={[voice]} search={search} onPick={setVoice}
                />
              </div>
              {now.people.map((one) => (
                <div className="revoice-row" key={one.key}>
                  <span>{one.name}</span>
                  <Dropdown
                    label={`Voice for ${one.name}`} options={withNow(people[one.key])} value={[people[one.key]]}
                    search={search} onPick={(key) => setPeople({ ...people, [one.key]: key })}
                  />
                </div>
              ))}
              {now.versions.length > 1 && (
                <div className="revoice-row">
                  <span>Languages</span>
                  <div className="lang-tabs" role="group" aria-label="Languages to change">
                    {now.versions.map((one) => (
                      <button
                        type="button" key={one.id} aria-pressed={which.includes(one.id)}
                        className={which.includes(one.id) ? "lang-tab on" : "lang-tab"} onClick={() => toggle(one.id)}
                      >
                        {one.language ?? "Video"}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="hint muted">
                The words and the pictures stay the same. Only the voice is made again, with the captions, music and
                sounds moved to fit it. It uses no Claude tokens. The new video takes the place of this one when it is
                ready.
              </p>
            </>
          )}
        </div>
        <div className="vd-foot">
          <button
            type="button" className="btn primary" disabled={!now || !voice}
            onClick={() => onStart({ voice: { key: voice }, voices: people, versions: which })}
          >
            Speak it again
          </button>
        </div>
      </div>
    </div>
  );
}
