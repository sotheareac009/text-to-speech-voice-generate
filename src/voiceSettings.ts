/**
 * One voice setting for the whole app.
 *
 * Every tab used to keep its own. Studio held `tuning` in App.tsx, Shorts and
 * Batch shared a `shorts.` prefix in local storage, Explainer had its own
 * under `explainer.` — so the app had several answers to "which voice am
 * I using" and the person had to set it on every screen and remember which
 * one they were on.
 *
 * Now there is one, opened from the top bar, and every screen reads it. The
 * store is deliberately tiny and framework-free: a value, a subscriber list
 * and local storage. `VoiceDialog.tsx` writes it, everything else reads it.
 *
 * It lives apart from the dialog for the same reason `choices.ts` does —
 * `npm test` runs on plain Node and cannot import a `.tsx`.
 */

export interface VoiceSettings {
  /** A built-in voice key, or the id of one of the person's own clones. */
  voice: string;
  /** A performance style key, or "" for an undirected read. */
  read: string;
  /**
   * How much of that performance, 1 to 5.
   *
   * Picking a read sets this to the one that read was designed around, and
   * the slider moves it from there — "promo" at energy 1 is not promo, so
   * the pair travel together.
   */
  energy: number;
  /** A mastering key. There is no "off" here: `master: "none"` is the engine's. */
  master: string;
  pace: string;
  /** 1 is the voice's own speed; the rest is `atempo` after the fact. */
  speed: number;
}

/*
 * Directed by default, and "narrative" specifically.
 *
 * This has been both ways. The measurement that first argued for an
 * undirected read only told half the story:
 *
 *   directed     pitch drifts 73.8 Hz between scenes, 144.3 Hz range within
 *   undirected   drifts 29.7 Hz between scenes, 111.3 Hz range within
 *
 * Undirected is steadier and flatter — and flat is what a listener calls
 * robotic. Steadiness is a number; expression is what people actually hear,
 * so the performance wins and the drift is a known cost.
 *
 * "narrative" rather than any other read because the explainer engine reaches
 * the same answer from the other end: `readFor` in its voice.ts falls back to
 * narrative at energy 3 for a teaching film. An empty read here would not
 * mean "let the engine choose" — the engine reads `voice.style ?? its own`,
 * and "" is not nullish, so an empty read overrides its judgement with none.
 */
export const DEFAULTS: VoiceSettings = {
  voice: "female",
  read: "narrative",
  energy: 3,
  master: "broadcast",
  pace: "natural",
  speed: 1,
};

const KEY = "voice-studio.voice";

/**
 * Reading a stored setting back.
 *
 * Anything missing falls back to its default rather than the whole object
 * being thrown away: a setting added in a later version must not reset the
 * voice somebody chose in an earlier one. Anything of the wrong type is
 * ignored for the same reason — a hand-edited or half-written entry should
 * cost one field, not all five.
 */
export function read(stored: string | null): VoiceSettings {
  if (!stored) return { ...DEFAULTS };
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return { ...DEFAULTS };
  }
  if (typeof raw !== "object" || raw === null) return { ...DEFAULTS };
  const got = raw as Partial<Record<keyof VoiceSettings, unknown>>;
  const text = (key: "voice" | "read" | "master" | "pace"): string =>
    typeof got[key] === "string" ? (got[key] as string) : DEFAULTS[key];
  return {
    voice: text("voice"),
    // "" is a real read and must survive, which `||` would have discarded.
    read: text("read"),
    master: text("master"),
    pace: text("pace"),
    energy:
      typeof got.energy === "number" && Number.isFinite(got.energy)
        ? Math.min(5, Math.max(1, Math.round(got.energy)))
        : DEFAULTS.energy,
    speed:
      typeof got.speed === "number" && Number.isFinite(got.speed)
        ? Math.min(1.5, Math.max(0.75, got.speed))
        : DEFAULTS.speed,
  };
}

/**
 * What is on this machine, if anything can be read at all.
 *
 * Guarded rather than assumed. A private window refuses storage, and Node —
 * where the tests for this file run — defines `localStorage` but throws from
 * it unless the process was started with a file to keep it in, so checking
 * that the global exists is not enough to make reading it safe.
 */
function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

let current: VoiceSettings = read(stored());
const listeners = new Set<() => void>();

export function get(): VoiceSettings {
  return current;
}

/** Change one or more settings, and tell every screen that is showing them. */
export function set(change: Partial<VoiceSettings>): void {
  const next = { ...current, ...change };
  // Same object when nothing moved, so React skips the re-render.
  if ((Object.keys(next) as (keyof VoiceSettings)[]).every((k) => next[k] === current[k])) {
    return;
  }
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* a private window, or storage turned off: the setting just won't last */
  }
  for (const tell of listeners) tell();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * What the engine's `Tuning` looks like, built from these settings.
 *
 * Studio had its own shape before this and the engine still takes that shape,
 * so this is the one place where the two meet.
 */
export function tuningOf(settings: VoiceSettings) {
  return {
    style: settings.read,
    energy: settings.energy,
    pace: settings.pace,
    mastering: settings.master,
  };
}
