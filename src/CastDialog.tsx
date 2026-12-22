/**
 * Everybody drawn so far, a page at a time, to pick one or throw one away.
 *
 * Picking closes it: the page behind shows who was picked, drawn large.
 * Deleting does not, since somebody clearing out old drawings has more than
 * one to clear.
 *
 * The chrome is the voice dialog's, as in Sheet.tsx, only wider.
 */

import { useCallback, useEffect, useState } from "react";
import { CastFull, EditIcon, FullIcon } from "./CastFull";
import { castImage, type CastEntry } from "./shortsApi";

/** Two rows of five on a wide window. */
const PER_PAGE = 10;

export interface CastDialogProps {
  people: CastEntry[];
  /** The id in use, `usual` for the channel's own man, or nobody. */
  chosen: string | undefined;
  /** What the usual one is called. */
  usual: string;
  error: string;
  /** Null is the usual look. */
  onPick: (one: CastEntry | null) => void;
  onDelete: (one: CastEntry) => Promise<void>;
  /** Resolves to whether it was saved. */
  onRename: (one: CastEntry, name: string) => Promise<boolean>;
  onClose: () => void;
}

const when = (at: number) =>
  new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function CastDialog({ people, chosen, usual, error, onPick, onDelete, onRename, onClose }: CastDialogProps) {
  const all: (CastEntry | null)[] = [null, ...people];
  const pages = Math.ceil(all.length / PER_PAGE);
  // Opens where the one in use is, rather than making somebody look for them.
  const [wanted, setPage] = useState(() =>
    Math.max(0, Math.floor(all.findIndex((one) => (one?.id ?? "usual") === chosen) / PER_PAGE)),
  );
  // Deleting the last one on the last page takes the page with it.
  const page = Math.min(wanted, pages - 1);
  const shown = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
  /** The one whose × was pressed, waiting for a second press. */
  const [dropping, setDropping] = useState("");
  /** The one being named, and what has been typed so far. */
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function saveName(one: CastEntry) {
    const name = naming?.name.trim();
    if (!name || saving) return;
    setSaving(true);
    const saved = name === one.name || (await onRename(one, name));
    setSaving(false);
    if (saved) setNaming(null);
  }

  /** The one being looked at full screen, over this. */
  const [full, setFull] = useState<{ image: string; name: string } | null>(null);
  const closeFull = useCallback(() => setFull(null), []);

  function turn(to: number) {
    setDropping("");
    setNaming(null);
    setPage(to);
  }

  useEffect(() => {
    // Escape belongs to the picture while it is up, and then to this.
    if (full) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      // Out of the name first, so a slip does not lose the page as well.
      if (naming) setNaming(null);
      else onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, full, naming]);

  return (
    <>
      <div className="vd-shade" onMouseDown={onClose}>
        <div
          className="vd-box cast-box"
          role="dialog"
          aria-modal="true"
          aria-label="Your characters"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="vd-head">
            <div>
              <strong>Your characters</strong>
              <p>Click one to use it in your next cartoon. Deleting one does not change cartoons you already made.</p>
            </div>
            <button type="button" className="pick-x" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>

          {error && <div className="alert">{error}</div>}

          <div className="cast-grid">
            {shown.map((one) => {
              const id = one?.id ?? "usual";
              const called = one ? one.name || "No name yet" : usual;
              return (
                <figure key={id} className={chosen === id ? "cast-tile active" : "cast-tile"}>
                  <button
                    type="button"
                    className="cast-pick"
                    aria-pressed={chosen === id}
                    title={one?.appearance || undefined}
                    onClick={() => onPick(one)}
                  >
                    <img src={castImage(id)} alt="" />
                    <strong>{called}</strong>
                    <small>{one ? when(one.created) : "The usual look"}</small>
                  </button>
                  {dropping !== id && naming?.id !== id && (
                    <button
                      type="button"
                      className="take-drop cast-zoom"
                      title="See full screen"
                      aria-label={`See ${called} full screen`}
                      onClick={() => setFull({ image: castImage(id), name: called })}
                    >
                      <FullIcon />
                    </button>
                  )}
                  {one && dropping === id && (
                    <div className="cast-sure" role="group" aria-label={`Delete ${called}?`}>
                      <strong>Delete for good?</strong>
                      <button
                        type="button"
                        className="btn danger tiny"
                        onClick={() => onDelete(one).finally(() => setDropping(""))}
                      >
                        Delete
                      </button>
                      <button type="button" className="btn ghost tiny" autoFocus onClick={() => setDropping("")}>
                        Keep
                      </button>
                    </div>
                  )}
                  {one && dropping !== id && naming?.id !== id && (
                    <button
                      type="button"
                      className="take-drop"
                      title="Delete this character"
                      aria-label={`Delete ${called}`}
                      onClick={() => {
                        setNaming(null);
                        setDropping(id);
                      }}
                    >
                      ✕
                    </button>
                  )}
                  {one && dropping !== id && naming?.id !== id && (
                    <button
                      type="button"
                      className="take-drop cast-edit"
                      title={one.name ? "Change the name" : "Give a name"}
                      aria-label={one.name ? `Change the name of ${called}` : `Name the character drawn ${when(one.created)}`}
                      onClick={() => {
                        setDropping("");
                        setNaming({ id, name: one.name });
                      }}
                    >
                      <EditIcon />
                    </button>
                  )}
                  {one && naming?.id === id && (
                    <form
                      className="cast-sure"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveName(one);
                      }}
                    >
                      <strong>Name</strong>
                      <input
                        type="text"
                        autoFocus
                        maxLength={80}
                        value={naming.name}
                        aria-label="Name of the character"
                        placeholder="Tola (តុលា)"
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setNaming({ id, name: e.target.value })}
                      />
                      <button type="submit" className="btn primary tiny" disabled={saving || !naming.name.trim()}>
                        Save
                      </button>
                      <button type="button" className="btn ghost tiny" onClick={() => setNaming(null)}>
                        Cancel
                      </button>
                    </form>
                  )}
                </figure>
              );
            })}
            {/* A short last page keeps its height, so the buttons under it stay put. */}
            {pages > 1 &&
              Array.from({ length: PER_PAGE - shown.length }, (_, n) => (
                <div key={`blank-${n}`} className="cast-blank" aria-hidden="true" />
              ))}
          </div>

          <div className="vd-foot cast-foot">
            {pages > 1 && (
              <nav className="cast-pages" aria-label="Pages of characters">
                <button type="button" className="btn ghost" disabled={page === 0} onClick={() => turn(page - 1)}>
                  Previous
                </button>
                <span aria-live="polite">
                  Page {page + 1} of {pages}
                </span>
                <button type="button" className="btn ghost" disabled={page === pages - 1} onClick={() => turn(page + 1)}>
                  Next
                </button>
              </nav>
            )}
            <button type="button" className="btn ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
      {full && <CastFull {...full} onClose={closeFull} />}
    </>
  );
}
