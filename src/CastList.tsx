/**
 * Everybody drawn so far, a page at a time, to pick one or throw one away.
 *
 * It sits in the Character dialog and leaves it open: the lit tile says who
 * is in use, and somebody clearing out old drawings has more than one to clear.
 */

import { useCallback, useEffect, useState } from "react";
import { CastFull, EditIcon, FullIcon } from "./CastFull";
import { Pager } from "./Pager";
import { useKind } from "./filmKind.ts";
import type { CastEntry } from "./shortsApi";

/** Two rows of six on a wide window, and whole rows on a narrower one. */
const PER_PAGE = 12;

export interface CastListProps {
  people: CastEntry[];
  /** Told when the list comes up, to read it again. */
  onOpen: () => void;
  /** The id in use, `usual` for the channel's own man, or nobody. */
  chosen: string | undefined;
  /** In a formula with several people, who each drawing plays, by its id. */
  plays?: Record<string, string[]>;
  /** What the usual one is called. */
  usual: string;
  /** Somebody new is being drawn, and will be the one in use. */
  busy: boolean;
  /** Null is the usual look. */
  onPick: (one: CastEntry | null) => void;
  onDelete: (one: CastEntry) => Promise<void>;
  /** Resolves to whether it was saved. */
  onRename: (one: CastEntry, name: string) => Promise<boolean>;
}

const when = (at: number) =>
  new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function CastList({ people, onOpen, chosen, plays, usual, busy, onPick, onDelete, onRename }: CastListProps) {
  const castImage = useKind().picture;
  useEffect(onOpen, [onOpen]);
  const all: (CastEntry | null)[] = [null, ...people];
  const pages = Math.ceil(all.length / PER_PAGE);
  // Opens where the one in use is, rather than making somebody look for them.
  const at = all.findIndex((one) => (one?.id ?? "usual") === chosen);
  const [wanted, setPage] = useState(() => Math.max(0, Math.floor(at / PER_PAGE)));
  // And goes there when it becomes somebody else, such as one just created.
  const [lit, setLit] = useState(chosen);
  if (chosen !== lit) {
    setLit(chosen);
    if (at >= 0) setPage(Math.floor(at / PER_PAGE));
  }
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

  const inside = !!full || !!naming || !!dropping;
  useEffect(() => {
    if (!inside) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setFull(null);
      setNaming(null);
      setDropping("");
    };
    // On the window, which hears it before the dialog around this does.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inside]);

  return (
    <>
      <div className="cast-grid">
        {shown.map((one) => {
          const id = one?.id ?? "usual";
          const called = one ? one.name || "No name yet" : usual;
          const parts = plays?.[id];
          const used = plays ? !!parts : chosen === id;
          return (
            <figure key={id} className={used ? "cast-tile active" : "cast-tile"}>
              <button
                type="button"
                className="cast-pick"
                aria-pressed={plays ? undefined : used}
                aria-haspopup={plays ? "dialog" : undefined}
                disabled={busy}
                title={one?.appearance || undefined}
                onClick={() => onPick(one)}
              >
                <img src={castImage(id)} alt="" />
                <strong>{called}</strong>
                {parts ? (
                  <small className="cast-part" title={parts.join(", ")}>Plays {parts.join(", ")}</small>
                ) : (
                  <small>{one ? when(one.created) : "The usual look"}</small>
                )}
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
              {one && !busy && dropping !== id && naming?.id !== id && (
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
              {one && !busy && dropping !== id && naming?.id !== id && (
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
                    placeholder="Reach (រាជ្យ)"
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

      <Pager page={page} pages={pages} of="characters" onTurn={turn} />
      {full && <CastFull {...full} onClose={closeFull} />}
    </>
  );
}
