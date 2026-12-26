/**
 * The voice, the read and the master — once, for the whole app.
 *
 * Opened from the button beside the theme switch, so it is reachable from
 * every screen without any screen having to carry it. Studio's three summary
 * buttons open it too, each on its own tab, as does every `VoiceRow` on
 * Shorts, Batch and Explainer.
 *
 * It is a centred modal rather than a dropdown under a field, and that is not
 * a style preference: `.main` scrolls, and an absolutely positioned panel
 * inside a scrolling container is clipped by it. A panel fixed to the
 * viewport is the only kind that cannot be cut off by whatever it opened in.
 */

import { useEffect, useMemo, useSyncExternalStore } from "react";

import {
  ChoiceList,
  instructionFor,
  masterChoices,
  readChoices,
  readDefaults,
  refreshVoices,
  useTuner,
  voiceChoices,
  type Choice,
} from "./Picker";
import { askingAboutVoice, type MyVoiceActions } from "./MyVoice.tsx";
import { buttonText } from "./choices.ts";
import * as settings from "./voiceSettings.ts";

/** The engine's own word for a slider position, or the number if it has none. */
function labelOf<T>(options: { value: T; label: string }[], value: T): string {
  return options.find((o) => o.value === value)?.label ?? String(value);
}

/** Which tab the dialog opens on, and the three it has. */
export type VoiceTab = "voice" | "read" | "master";

const TABS: { key: VoiceTab; label: string; note: string }[] = [
  {
    key: "voice",
    label: "Voice",
    note: "The built-in voices, and anything you have cloned on this machine.",
  },
  {
    key: "read",
    label: "Read as",
    note:
      "How the words are performed. A directed read is livelier but lets the " +
      "voice drift a little between scenes; undirected is steadier and flatter.",
  },
  {
    key: "master",
    label: "Master",
    note:
      "What happens to the recording after it is spoken: how loud it ends up, " +
      "how clean, how produced.",
  },
];

/** Everything in the app reads the one setting, and re-reads it when it moves. */
export function useVoiceSettings(): settings.VoiceSettings {
  return useSyncExternalStore(settings.subscribe, settings.get, settings.get);
}

/**
 * Whether the dialog is open, and on which tab.
 *
 * This lives in the module, next to the dialog, rather than in App's state.
 * Everything can open it — the top bar button, Studio's three summary
 * buttons, and the voice row on Shorts, Batch and Explainer — and threading
 * an `onVoice` prop down through five pages to reach one dialog is a great
 * deal of wiring for one boolean. `null` means closed.
 */
let openTab: VoiceTab | null = null;
const watchers = new Set<() => void>();

/** Open it, on the tab the thing that was clicked is about. */
export function openVoiceDialog(tab: VoiceTab = "voice"): void {
  openTab = tab;
  for (const tell of watchers) tell();
}

export function closeVoiceDialog(): void {
  if (openTab === null) return;
  openTab = null;
  for (const tell of watchers) tell();
}

const tabNow = () => openTab;

function watchTab(listener: () => void): () => void {
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
}

/** The tab the dialog is open on, or `null` while it is closed. */
export function useVoiceDialog(): VoiceTab | null {
  return useSyncExternalStore(watchTab, tabNow, tabNow);
}

/**
 * What a summary button shows for each setting.
 *
 * Studio's three buttons and anything else that wants to name the current
 * choice go through here, so the app never has two ways of spelling the same
 * voice. A key the engine no longer has is named rather than blanked — a
 * brief can outlive a cloned voice, and "cloned_dara" is a fixable answer
 * where an empty button is not.
 */
export function labelFor(
  tab: VoiceTab,
  value: settings.VoiceSettings,
  choices: { voice: Choice[]; read: Choice[]; master: Choice[] },
): string {
  if (tab === "voice") return buttonText(choices.voice, value.voice, "Not set");
  if (tab === "read") return buttonText(choices.read, value.read, "Undirected");
  return buttonText(choices.master, value.master, "Not set");
}

/** The three lists, built from the engine's catalogue. */
export function useVoiceChoices() {
  const tuner = useTuner();
  // The same lists until the engine sends others: a new one sends the reader back to the chosen row.
  const lists = useMemo(
    () => ({ voice: voiceChoices(tuner.catalog), read: readChoices(tuner.catalog), master: masterChoices(tuner.catalog) }),
    [tuner.catalog],
  );
  return {
    why: tuner.why,
    ...lists,
    /** How loud each step of the energy slider is called, in the engine's words. */
    energy: tuner.catalog?.energy ?? [],
    /** The sentence the engine will be handed, for the dialog to show. */
    instruction: (value: settings.VoiceSettings) =>
      instructionFor(tuner.catalog, value.read, value.energy, value.pace),
    /** Picking a read also lands its own energy and pace. See readDefaults. */
    pickRead: (key: string) => settings.set(readDefaults(tuner.catalog, key)),
  };
}

/**
 * The voice as it stands, as one tile that opens the dialog.
 *
 * It was four tiles — voice, read, master, pace — which was four of the
 * seven across the top of the Shorts page, for one setting. One tile with
 * the voice on it and the rest of the performance under it says the same
 * thing in a quarter of the room.
 */
export function VoiceRow() {
  const value = useVoiceSettings();
  const lists = useVoiceChoices();
  const rest = [
    labelFor("read", value, lists),
    labelFor("master", value, lists),
    value.pace[0].toUpperCase() + value.pace.slice(1),
    Math.abs(value.speed - 1) < 0.005 ? "" : `${value.speed.toFixed(2)}×`,
  ].filter(Boolean);
  return (
    <button
      type="button"
      className="vd-sum"
      title="The voice, the read, the master and the pace — used by every screen"
      onClick={() => openVoiceDialog("voice")}
    >
      <span>Voice</span>
      <strong>{labelFor("voice", value, lists)}</strong>
      <em>{rest.join(" · ")}</em>
    </button>
  );
}

export interface VoiceDialogProps {
  /** Opens the page where a new voice is cloned from a sample. */
  onClone?: () => void;
  /** Renames and deletes the voices made on this machine. */
  mine?: MyVoiceActions;
}

export function VoiceDialog({ onClone, mine }: VoiceDialogProps) {
  const tab = useVoiceDialog();
  const value = useVoiceSettings();
  const lists = useVoiceChoices();
  const open = tab !== null;

  // The list as it is now, and not as it was when the app started.
  useEffect(() => {
    if (open) void refreshVoices();
  }, [open]);

  // Escape closes it from anywhere, including from inside the filter box.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !askingAboutVoice()) {
        event.stopPropagation();
        closeVoiceDialog();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (tab === null) return null;

  const here = TABS.find((t) => t.key === tab) ?? TABS[0];
  // One place that says what each tab is: its list, its current value and
  // where a pick is written. Three parallel ternaries said it three times and
  // one of them compared arrays by identity to work out which value to show.
  const of: Record<VoiceTab, { choices: Choice[]; value: string; pick: (key: string) => void }> = {
    voice: { choices: lists.voice, value: value.voice, pick: (voice) => settings.set({ voice }) },
    read: { choices: lists.read, value: value.read, pick: lists.pickRead },
    master: { choices: lists.master, value: value.master, pick: (master) => settings.set({ master }) },
  };
  const now = of[tab];

  return (
    <div className="vd-shade" onMouseDown={closeVoiceDialog}>
      {/* The click that closes it is on the shade, so a click that lands on
          the panel must not travel up to it and close the thing it hit. */}
      <div
        className="vd-box voice-box"
        role="dialog"
        aria-modal="true"
        aria-label="Voice settings"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vd-head">
          <div>
            <strong>Voice settings</strong>
            <p>One setting, used by every screen that speaks.</p>
          </div>
          <button type="button" className="pick-x" onClick={closeVoiceDialog} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="vd-tabs" role="tablist">
          {TABS.map((one) => (
            <button
              key={one.key}
              type="button"
              role="tab"
              aria-selected={one.key === tab}
              className={one.key === tab ? "vd-tab active" : "vd-tab"}
              onClick={() => openVoiceDialog(one.key)}
            >
              <span>{one.label}</span>
              <strong>{labelFor(one.key, value, lists)}</strong>
            </button>
          ))}
        </div>

        <p className="pick-note">{here.note}</p>

        <ChoiceList
          key={tab}
          value={now.value}
          choices={now.choices}
          why={lists.why}
          grab
          onPick={now.pick}
          mine={tab === "voice" ? mine : undefined}
        />

        {/* Pace and speed sit under every tab because they apply to all of
            them: the pace is a phrase handed to the model, the speed is
            `atempo` afterwards, and neither is a thing you pick instead of a
            voice. */}
        <div className="vd-knobs">
          {/* The energy belongs to the read, so it sits first and moves when
              a read is picked. A read with no energy behind it — "undirected"
              — has nothing for this to mean, so it is not offered there. */}
          {value.read && lists.energy.length ? (
            <label className="knob">
              <span>
                Energy — <strong>{labelOf(lists.energy, value.energy)}</strong>
              </span>
              <input
                type="range"
                min={lists.energy[0].value}
                max={lists.energy[lists.energy.length - 1].value}
                step={1}
                value={value.energy}
                onChange={(e) => settings.set({ energy: Number(e.target.value) })}
              />
            </label>
          ) : null}
          <label className="knob">
            <span>Pace</span>
            <div className="segmented small" role="tablist">
              {["slow", "natural", "fast"].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={p === value.pace ? "seg active" : "seg"}
                  onClick={() => settings.set({ pace: p })}
                >
                  {p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </label>
          <label className="knob">
            <span>
              Speed — <strong>{value.speed.toFixed(2)}×</strong>
            </span>
            <input
              type="range"
              min={0.75}
              max={1.5}
              step={0.05}
              value={value.speed}
              onChange={(e) => settings.set({ speed: Number(e.target.value) })}
            />
          </label>
        </div>

        {/* What all of that adds up to, in the words the engine is handed: one
            line of it, and the rest on hover, because the list needs the room. */}
        <div className="vd-foot">
          <p className="hint muted mono vd-say" title={lists.instruction(value) || undefined}>{lists.instruction(value)}</p>
          {onClone ? (
            <button
              type="button"
              className="btn ghost tiny"
              title="Clone a new voice from a sample"
              // Closed first: it covers the page this goes to.
              onClick={() => {
                closeVoiceDialog();
                onClone();
              }}
            >
              + Clone a voice
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
