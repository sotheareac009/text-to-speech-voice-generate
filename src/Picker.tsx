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

import { HearNote, HearVoice } from "./HearVoice";
import { MyVoiceAsk, MyVoiceButtons, type MyVoiceActions } from "./MyVoice.tsx";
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
 * failure is not kept — the engine is usually still starting when the window
 * opens, so a first request that fails is asked again until it is answered.
 * Waiting for another screen to ask left the top bar showing a cloned voice's
 * raw id for as long as the window stayed on one tab.
 *
 * It can also be asked again, which matters: cloning, renaming or deleting a
 * voice changes the list, and while each screen held its own copy a voice
 * cloned on one tab stayed invisible on the others until a restart.
 */
let catalog: TunerCatalog | undefined;
let why: string | undefined;
let asked = false;
let again: ReturnType<typeof setTimeout> | undefined;
const RETRY_MS = 1500;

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
    clearTimeout(again);
  } catch (reason: unknown) {
    why = reason instanceof Error ? reason.message : String(reason);
    // Only until the first answer: a list already held is still good to show.
    if (!catalog && watchers.size) {
      clearTimeout(again);
      again = setTimeout(() => void load(), RETRY_MS);
    } else if (!catalog) {
      // Nobody is looking any more, so the next screen to open asks afresh.
      asked = false;
    }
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

// A voice can be added from outside this window, so coming back to it asks again.
if (typeof window !== "undefined") window.addEventListener("focus", () => asked && void load());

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
    hear: v.key,
    mine: v.saved,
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
  /** What can be done to the ones that are the person's own. */
  mine?: MyVoiceActions;
}

const FOLDED = "pickFolded";
function foldedBefore(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? "[]");
    return Array.isArray(kept) ? kept.filter((one) => typeof one === "string") : [];
  } catch {
    return [];
  }
}
function keepFolded(groups: string[]): void {
  try {
    localStorage.setItem(FOLDED, JSON.stringify(groups));
  } catch {
    // Only open again next time.
  }
}

/** The colour of each group's mark. One not named here has the page's own. */
const KINDS: Record<string, string> = { Female: "female", Male: "male" };

/**
 * One scrollable list of choices, with a filter once there are enough.
 *
 * Every row carries the sentence the engine wrote about it. That sentence is
 * the whole reason this is a list and not a `<select>`: picking a read called
 * "promo" over one called "premium" is guesswork, and picking between
 * "Retail-ad energy" and "Calm, low and deliberate" is a decision.
 */
export function ChoiceList({ value, choices, why, grab, onPick, mine }: ChoiceListProps) {
  const [query, setQuery] = useState("");
  /** The groups folded away, as they were left last time. */
  const [folded, setFolded] = useState(foldedBefore);
  /** The one being renamed or deleted. */
  const [asking, setAsking] = useState<{ key: string; what: "rename" | "delete" } | null>(null);
  // What the arrows are on, which is not the choice until Enter is pressed.
  const [cursor, setCursor] = useState(value);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const arrived = choices.length > 0;
  useEffect(() => {
    if (grab) search.current?.focus();
    // Scrolled to the one already chosen, which is otherwise the one thing
    // you cannot see: nine reads do not fit, and the chosen one was as
    // likely as not below the fold when the list opened.
    list.current?.querySelector(".pick-row.chosen")?.scrollIntoView({ block: "center" });
    // Once, when there is a list. Not when one of them is picked, renamed or
    // deleted: the reader is looking at that row, and it must not move away.
    // Each tab has a list of its own, so switching still starts afresh.
  }, [arrived, grab]);
  useEffect(() => setCursor(value), [value]);

  const shown = filtered(choices, query);
  const shut = (group: string) => !query.trim() && folded.includes(group);
  const fold = (group: string, header: HTMLElement) => {
    const next = folded.includes(group) ? folded.filter((one) => one !== group) : [...folded, group];
    setFolded(next);
    setAsking(null);
    keepFolded(next);
    // Folded from half way down, its title would be left somewhere above.
    requestAnimationFrame(() => header.closest(".pick-group")?.scrollIntoView({ block: "nearest" }));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(moveBy(shown.filter((one) => !shut(one.group ?? "")), cursor, event.key === "ArrowDown" ? 1 : -1));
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
            <div key={group || "_"} className={shut(group) ? "pick-group shut" : "pick-group"}>
              {group ? (
                <h4>
                  <button
                    type="button"
                    aria-expanded={!shut(group)}
                    // Enter folds it, and does not pick the row the arrows are on.
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation()}
                    // While a word is typed, every group with a match is open.
                    disabled={!!query.trim()}
                    onClick={(e) => fold(group, e.currentTarget)}
                  >
                    <i className={`pick-kind ${KINDS[group] ?? ""}`} aria-hidden="true" />
                    <span>{group}</span>
                    {shut(group) && inGroup(shown, group).some((one) => one.key === value) ? (
                      <em>✓ {chosen(shown, value)?.variant ?? chosen(shown, value)?.label}</em>
                    ) : null}
                    <b aria-label={`${inGroup(shown, group).length} in this group`}>{inGroup(shown, group).length}</b>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6.2l4 4 4-4" /></svg>
                  </button>
                </h4>
              ) : null}
              {(shut(group) ? [] : inGroup(shown, group)).map((one) => {
                const own = !!mine && !!one.mine;
                if (own && asking?.key === one.key)
                  return (
                    <MyVoiceAsk
                      key={one.key} what={asking.what} voice={one.key} name={one.variant ?? one.label}
                      chosen={one.key === value} actions={mine} onDone={() => setAsking(null)}
                    />
                  );
                return (
                  <div key={one.key || "_none"} className={`dd-row${one.hear ? " heard" : ""}${own ? " own-voice" : ""}`}>
                    <button
                      type="button"
                      className={one.key === value ? "pick-row chosen" : one.key === cursor ? "pick-row at" : "pick-row"}
                      onMouseEnter={() => setCursor(one.key)}
                      onClick={() => onPick(one.key)}
                    >
                      <span className="pick-row-main">
                        <strong>{one.variant ?? one.label}</strong>
                        <HearNote voice={one.hear}>{one.blurb}</HearNote>
                      </span>
                      {one.note ? <em className="pick-tag">{one.note}</em> : null}
                      {one.key === value ? <em className="pick-tick">✓</em> : null}
                    </button>
                    {one.hear ? <HearVoice voice={one.hear} name={one.label} /> : null}
                    {own ? <MyVoiceButtons name={one.label} onAsk={(what) => setAsking({ key: one.key, what })} /> : null}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
