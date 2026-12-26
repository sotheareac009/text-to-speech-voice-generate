/**
 * The person's own clones, to rename or delete: found and paged by the engine.
 *
 * The pickers have every voice already. This list only ever holds the page it
 * shows, so it stays quick however many there are.
 */
import { useEffect, useState } from "react";
import { savedVoices } from "./engine";
import { Pager } from "./Pager";
import { PAGE_ROWS, useEnginePages } from "./usePaged";

/** How long typing has to stop before the engine is asked. */
const PAUSE_MS = 250;

export function SavedVoices({ changed, onRename, onForget }: {
  /** Anything that is new whenever the voices are: the list is asked for again. */
  changed: unknown;
  onRename: (id: string, name: string) => void;
  onForget: (id: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [why, setWhy] = useState("");
  const { got, refresh, turn } = useEnginePages(
    async (page) => {
      const answer = await savedVoices(page, q, PAGE_ROWS);
      setWhy("");
      return answer;
    },
    (e) => setWhy(e.message),
  );
  const { onTurn } = turn;

  useEffect(() => {
    const wait = setTimeout(() => setQ(typed.trim()), PAUSE_MS);
    return () => clearTimeout(wait);
  }, [typed]);
  // Another search starts at its first page.
  useEffect(() => onTurn(0), [q, onTurn]);
  useEffect(() => void refresh(), [changed, refresh]);

  return (
    <>
      {(!!got?.all || !!typed) && (
        <div className="saved-find">
          <input
            type="text"
            aria-label="Search your cloned voices"
            placeholder="Search by name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <span className="hint muted" aria-live="polite">
            {got ? (q ? `${got.total} of ${got.all}` : `${got.all} voice${got.all === 1 ? "" : "s"}`) : ""}
          </span>
        </div>
      )}
      {why && <div className="alert">{why}</div>}
      {got?.items.map((v) => (
        // By its name too, so a box never keeps an older one.
        <div className="saved-row" key={`${v.key} ${v.label}`}>
          <input
            type="text"
            aria-label="Voice name"
            defaultValue={v.label}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = v.label;
              else if (name !== v.label) onRename(v.key, name);
            }}
          />
          <button className="btn danger tiny" onClick={() => onForget(v.key)}>
            Delete voice
          </button>
        </div>
      ))}
      {got && !got.items.length && !why && (
        <p className="hint muted">
          {got.all
            ? `No voice is called “${q}”.`
            : "None yet. Clone one above and it appears in the voice list beside the built-in ones, marked as yours."}
        </p>
      )}
      <Pager {...turn} of="cloned voices" />
    </>
  );
}
