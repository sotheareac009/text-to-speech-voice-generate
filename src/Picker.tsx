/**
 * The list of choices, and the engine's catalogue behind it.
 *
 * This used to be a button-plus-dialog dropped into each tab, and that was
 * wrong twice over. It was wrong to look at — the dialog was absolutely
 * positioned inside `.main`, which is a scrolling container, so it was
 * clipped by the scroll area it opened in. And it was wrong to use: a setting
 * that belongs to the whole app does not belong three times in every form.
 *
 * So the list is the reusable part now, and `VoiceDialog.tsx` is the one
 * place it is shown. The choosing itself is in `choices.ts`, where it can be
 * tested without a browser.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { getTuner, type TunerCatalog } from "./engine.ts";
import {
  chosen,
  filtered,
  groupsOf,
  inGroup,
  loudness,
  moveBy,
  type Choice,
} from "./choices.ts";

export type { Choice } from "./choices.ts";

/**
 * The engine's catalogue, fetched once for the whole app.
 *
 * A module-level store rather than a fetch inside each screen: whichever
 * screen asks first does the work and the rest read the same answer. A
 * failure is not kept — the engine is usually still loading its model when
 * the window opens, and the next screen to ask should try again rather than
 * inherit a stale refusal.
 *
 * It can also be asked again, which matters: cloning, renaming or deleting a
 * voice changes the list, and while each screen held its own copy a voice
 * cloned on one tab stayed invisible on the others until a restart.
 */
let catalog: TunerCatalog | undefined;
let why: string | undefined;
let asked = false;

export interface Tuner {
  catalog?: TunerCatalog;
  /** Why there is no catalogue, for the dialog to say out loud. */
  why?: string;
}

/*
 * Held as one object so `useSyncExternalStore` has something stable to
 * compare. Building a fresh `{ catalog, why }` on every read would be a new
 * object every time, which React reads as a change, for ever.
 */
let snapshot: Tuner = {};
const watchers = new Set<() => void>();

function publish(): void {
  snapshot = { catalog, why };
  for (const tell of watchers) tell();
}

async function load(): Promise<TunerCatalog | undefined> {
  try {
    catalog = await getTuner();
    why = undefined;
  } catch (reason: unknown) {
    why = reason instanceof Error ? reason.message : String(reason);
    // Deliberately not left marked as asked, so the next screen tries again.
    asked = false;
  }
  publish();
  return catalog;
}

/** Ask the engine again — after a voice is cloned, renamed or deleted. */
export function refreshVoices(): Promise<TunerCatalog | undefined> {
  asked = true;
  return load();
}

function watch(listener: () => void): () => void {
  watchers.add(listener);
  if (!asked) {
    asked = true;
    void load();
  }
  return () => {
    watchers.delete(listener);
  };
}

const snapshotNow = () => snapshot;

/** The engine's voices, reads and masters, once they arrive. */
export function useTuner(): Tuner {
  return useSyncExternalStore(watch, snapshotNow, snapshotNow);
}

/** The engine's voices as choices, grouped the way it grouped them. */
export function voiceChoices(catalog: TunerCatalog | undefined): Choice[] {
  return (catalog?.voices ?? []).map((v) => ({
    key: v.key,
    label: v.label,
    blurb: v.blurb,
    group: v.group,
    variant: v.variant,
    note: v.saved ? "yours" : undefined,
  }));
}

/**
 * The engine's performance styles, with "no direction" at the top.
 *
 * It belongs in the list rather than beside it: an undirected read is a
 * choice with a reason, not the absence of one, and the reason is worth
 * reading before picking a style over it.
 */
export function readChoices(catalog: TunerCatalog | undefined): Choice[] {
  return [
    {
      key: "",
      label: "Undirected",
      blurb:
        "Steadier and flatter. The voice does not perform each scene, so it " +
        "does not drift between them either.",
    },
    ...(catalog?.styles ?? []).map((s) => ({
      key: s.key,
      label: s.label,
      blurb: s.blurb,
      note: s.pace === "natural" ? undefined : s.pace,
    })),
  ];
}

/** The engine's masters, each with the loudness it aims at. */
export function masterChoices(catalog: TunerCatalog | undefined): Choice[] {
  return (catalog?.mastering ?? []).map((m) => ({
    key: m.key,
    label: m.label,
    blurb: m.blurb,
    note: loudness(m.target_lufs),
  }));
}

/**
 * What picking a read means for the rest of the settings.
 *
 * A read is designed around an energy and a pace — "promo" is loud and quick,
 * "narrative" is level — so picking one lands on its own and the sliders move
 * from there. The master is deliberately left alone: it used to be reset by
 * the same move, which quietly undid a master the person had chosen, and it
 * is a visible setting of its own now rather than a hidden part of a preset.
 */
export function readDefaults(
  catalog: TunerCatalog | undefined,
  key: string,
): { read: string; energy: number; pace: string } {
  const style = catalog?.styles.find((s) => s.key === key);
  if (style) return { read: style.key, energy: style.energy, pace: style.pace };
  // An undirected read keeps whatever the engine would use with no style.
  const d = catalog?.defaults;
  return { read: key, energy: d?.energy ?? 3, pace: d?.pace ?? "natural" };
}

/** The exact instruction the engine will build, assembled from the same parts. */
export function instructionFor(
  catalog: TunerCatalog | undefined,
  read: string,
  energy: number,
  pace: string,
): string {
  const style = catalog?.styles.find((s) => s.key === read);
  if (!catalog || !style) return "";
  const parts = [
    style.describe,
    catalog.energy.find((e) => e.value === energy)?.phrase ?? "",
    catalog.pace.find((p) => p.value === pace)?.phrase ?? "",
  ];
  return `(${parts.filter(Boolean).join(", ")})`;
}

export interface ChoiceListProps {
  value: string;
  choices: Choice[];
  /** Why the list is empty, shown instead of an empty list. */
  why?: string;
  /** Take the keyboard when this list appears, for the filter. */
  grab?: boolean;
  onPick: (key: string) => void;
}

/**
 * One scrollable list of choices, with a filter once there are enough.
 *
 * Every row carries the sentence the engine wrote about it. That sentence is
 * the whole reason this is a list and not a `<select>`: picking a read called
 * "promo" over one called "premium" is guesswork, and picking between
 * "Retail-ad energy" and "Calm, low and deliberate" is a decision.
 */
export function ChoiceList({ value, choices, why, grab, onPick }: ChoiceListProps) {
  const [query, setQuery] = useState("");
  // What the arrows are on, which is not the choice until Enter is pressed.
  const [cursor, setCursor] = useState(value);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery("");
    setCursor(value);
    if (grab) search.current?.focus();
    // Scrolled to the one already chosen, which is otherwise the one thing
    // you cannot see: nine reads do not fit, and the chosen one was as
    // likely as not below the fold when the list opened.
    const here = list.current?.querySelector(".pick-row.chosen");
    here?.scrollIntoView({ block: "center" });
    // Re-running when the list changes is the point: the dialog keeps one
    // list mounted per tab, so switching tabs has to reset the filter.
  }, [choices, value, grab]);

  const shown = filtered(choices, query);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(moveBy(shown, cursor, event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Enter on a filter that matched one thing takes that thing, which is
      // the whole point of having typed into it.
      const only = shown.length === 1 ? shown[0].key : cursor;
      if (chosen(shown, only)) onPick(only);
    }
  };

  return (
    <div className="pick-pane" onKeyDown={onKeyDown}>
      {choices.length > 6 ? (
        <input
          ref={search}
          className="pick-search"
          value={query}
          placeholder="Type to narrow it down"
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : null}
      <div className="pick-list" ref={list}>
        {shown.length === 0 ? (
          <p className="pick-empty">
            {why ??
              (choices.length === 0
                ? "The voice engine has not sent its list yet."
                : `Nothing matches “${query.trim()}”.`)}
          </p>
        ) : (
          groupsOf(shown).map((group) => (
            <div key={group || "_"} className="pick-group">
              {group ? <h4>{group}</h4> : null}
              {inGroup(shown, group).map((one) => (
                <button
                  key={one.key || "_none"}
                  type="button"
                  className={
                    one.key === value
                      ? "pick-row chosen"
                      : one.key === cursor
                        ? "pick-row at"
                        : "pick-row"
                  }
                  onMouseEnter={() => setCursor(one.key)}
                  onClick={() => onPick(one.key)}
                >
                  <span className="pick-row-main">
                    <strong>{one.variant ?? one.label}</strong>
                    {one.blurb ? <small>{one.blurb}</small> : null}
                  </span>
                  {one.note ? <em className="pick-tag">{one.note}</em> : null}
                  {one.key === value ? <em className="pick-tick">✓</em> : null}
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
