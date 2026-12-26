// Thin client for the local VoxCPM2 engine (http://127.0.0.1:8008).
// The Rust side starts that server; here we just talk to it.

const BASE = "http://127.0.0.1:8008";

export type EngineStatus = "loading" | "ready" | "error";

export interface Health {
  status: EngineStatus;
  device: string;
  detail: string;
  model: string;
  /** What this engine can do — "script", "join", "check" and so on. Empty from
   *  an engine old enough not to report any, which is itself the answer. */
  features: string[];
}

/** A generated clip, kept on disk by the engine and served over HTTP. */
export interface Clip {
  /** 32-char hex id — also what the Rust `save_audio` command takes. */
  id: string;
  /** Absolute http:// URL for the <audio> element. */
  url: string;
  /** Where the engine wrote the WAV. */
  path: string;
  sampleRate: number;
  /** Length of the speech itself, in seconds. */
  durationSec: number;
  /** Wall-clock seconds the engine spent making this clip. */
  renderSec: number;
  /** "mps" or "cpu" — what actually ran it, which is why it took that long. */
  device: string;
  /** Preset used, or "none" when the tuner was off. */
  style: string;
  /** The exact control instruction the model was given. */
  instruction: string;
  mastering: string;
  /** Delivered loudness and true peak; null for a silent clip. */
  lufs: number | null;
  peakDb: number | null;
  gainDb: number;
  /** For a scene of a script: how it came out against the rest of the film. */
  check?: SceneCheck;
  /** For a scene of a script: its heading, which was never spoken. */
  title?: string;
}

/**
 * What a scene came out as, measured rather than assumed.
 *
 * A nineteen-minute script is an hour and a half of the machine's time, and
 * going through the result by ear afterwards to find the one sentence that did
 * not come into line is not a reasonable thing to ask. So the engine measures
 * every scene against what the film is held to and says which ones to look at.
 */
export interface SceneCheck {
  /** Nothing was left off the voice or the pace. */
  ok: boolean;
  /** What to look at, or that there is nothing to look at. */
  note: string;
  /** Delivered loudness, and the figure the chosen mastering preset aims at.
   *  Mastering brings every scene to the same target, so these should all
   *  match — and the delivered figure sits a little under the target by
   *  design, because the limiter takes the peaks off after the gain is set.
   *  Shown together for that reason: -14.8 alone looks like a fault and is
   *  the punchy preset working exactly as intended. */
  lufs: number | null;
  targetLufs: number | null;
  preset: string;
  /** This scene's pace and the film's, in seconds of speech per syllable. */
  rate: number | null;
  filmRate: number | null;
  /** How far this scene's pace is off the film's, as a fraction. */
  offPace: number;
  chunks: number;
  /** Sentences regenerated for voice drift, and sentences that drifted and
   *  could not be: the re-roll budget is finite on purpose. */
  rerolled: number;
  drifted: number;
  /** Sentences whose tempo was moved, and those needing more than the limit.
   *  A clamped sentence still came in within the bar; it is not a fault. */
  paced: number;
  clamped: number;
  /** Sentences the model got *wrong* rather than uneven — silence where a
   *  line should be, or a line said twice. `redone` were generated again;
   *  `misread` still look wrong, and mean the scene needs doing over. This is
   *  the only count here that can make a scene unusable. */
  redone: number;
  misread: number;
}

// ─────────────────────────── commercial tuner ────────────────────────────

export interface StyleOption {
  key: string;
  label: string;
  blurb: string;
  /** The wording handed to the model. */
  describe: string;
  /** Where this style's sliders sit by default. */
  mastering: string;
  energy: number;
  pace: string;
}

export interface MasteringOption {
  key: string;
  label: string;
  blurb: string;
  target_lufs: number;
}

/** `phrase` is exactly what the engine appends, so previews are truthful. */
export interface LevelOption<T> {
  value: T;
  label: string;
  phrase: string;
}

export interface BuiltinVoice {
  key: string;
  label: string;
  blurb: string;
  describe: string;
  /** Voices sharing a group are variants of one choice in the picker. */
  group: string;
  /** Short name for the variant dropdown, where the group is on the button. */
  variant: string;
  /** True for one of the person's own cloned voices, kept on this machine. */
  saved?: boolean;
}

export interface TunerCatalog {
  /** The built-in voices, designed from a description by the engine. */
  voices: BuiltinVoice[];
  styles: StyleOption[];
  mastering: MasteringOption[];
  energy: LevelOption<number>[];
  pace: LevelOption<string>[];
  defaults: {
    style: string;
    energy: number;
    pace: string;
    mastering: string;
    /** What still runs when the performance direction is switched off. */
    cleanup: string;
  };
}

/**
 * How the script should be performed and mastered. `style: ""` means no
 * performance direction — `mastering` still applies, because shipping an
 * uncleaned read is never the goal.
 */
export interface Tuning {
  style: string;
  energy: number;
  pace: string;
  mastering: string;
}

/** The tuner's presets. Owned by the engine so the UI can't drift from it. */
export async function getTuner(): Promise<TunerCatalog> {
  const res = await fetch(`${BASE}/tuner`);
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

/** Poll until `status` is "ready" — the model takes a while to load. */
export async function getHealth(): Promise<Health> {
  const res = await fetch(`${BASE}/health`);
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  const data = (await res.json()) as Health;
  // An engine too old to list its features reports none, rather than undefined
  // that every caller then has to guard.
  return { ...data, features: Array.isArray(data.features) ? data.features : [] };
}

/** What the engine did to a sample on the way in. */
export interface Cleanup {
  /** Signal-to-noise before and after, in dB. */
  snr_before: number;
  snr_after: number;
  floor_before: number;
  floor_after: number;
  duration_before: number;
  duration_after: number;
  improvement_db: number;
  /** Whether the voice was actually separated from the background. */
  separated: boolean;
  trimmed: boolean;
  /** Set when separation was wanted but unavailable. */
  separation_error: string;
  seconds: number;
  /** Present instead of the rest when cleanup failed outright. */
  failed?: string;
}

export interface RegisteredVoice {
  voiceId: string;
  /** Null when cleaning was switched off, or the engine predates it. */
  cleanup: Cleanup | null;
  /** The name it was saved under, so it can be shown and renamed. */
  name: string;
}

/**
 * Upload a voice sample to clone. `transcript` is optional: when it really
 * matches what the clip says, the clone comes out noticeably closer.
 *
 * The engine strips background from the sample before using it. That is on
 * by default because the model clones the *sound* of the reference, not only
 * the speaker — a clip recorded over music gives a voice with music under
 * everything it later says.
 */
export async function registerVoice(
  sample: File,
  transcript = "",
  clean = true,
  name = "",
): Promise<RegisteredVoice> {
  const form = new FormData();
  form.append("sample", sample);
  if (transcript.trim()) form.append("transcript", transcript.trim());
  form.append("clean", clean ? "true" : "false");
  if (name.trim()) form.append("name", name.trim());
  const res = await fetch(`${BASE}/voices`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await errorText(res));
  const data = (await res.json()) as {
    voice_id: string;
    cleanup?: Cleanup | null;
    name?: string;
  };
  return { voiceId: data.voice_id, cleanup: data.cleanup ?? null, name: data.name ?? "" };
}

/** A voice made from words. Only a clip, until it is given to `registerVoice`. */
export interface DesignedVoice {
  url: string;
  sample: Blob;
  /** What it says, which makes a closer copy of it. */
  text: string;
}

/** Make a new voice. Null while the engine is busy with something else. */
export async function designVoice(describe: string, kind: "man" | "woman" | "child"): Promise<DesignedVoice | null> {
  const res = await fetch(`${BASE}/voices/design`, { method: "POST", body: new URLSearchParams({ describe, kind }) });
  if (res.status === 503) return null;
  if (!res.ok) throw new Error(await errorText(res));
  const { url, text } = (await res.json()) as { url: string; text: string };
  // At once: the engine only keeps its latest clips.
  const clip = await fetch(`${BASE}${url}`);
  if (!clip.ok) throw new Error(await errorText(clip));
  return { url: `${BASE}${url}`, sample: await clip.blob(), text };
}

/** A few words from a voice. Made the first time it is asked for, so that can take a while. */
export async function voiceDemo(voice: string): Promise<Blob> {
  const res = await fetch(`${BASE}/voices/${encodeURIComponent(voice)}/demo`).catch(() => {
    throw new Error("The voice engine is not running.");
  });
  if (res.ok) return res.blob();
  // An engine from before demos knows no such address.
  const why = await errorText(res);
  throw new Error(res.status === 404 && /^not found$/i.test(why.trim()) ? "Close Throughline and open it again to hear voices." : why);
}

/** One page of the saved clones, and how many there are without the search. */
export interface SavedVoicesPage {
  items: BuiltinVoice[];
  page: number;
  pages: number;
  total: number;
  all: number;
}

/** The saved clones named like `q`, newest first, found and cut into pages by the engine. */
export async function savedVoices(page: number, q: string, size: number): Promise<SavedVoicesPage> {
  const res = await fetch(`${BASE}/voices?${new URLSearchParams({ q, page: String(page), size: String(size) })}`).catch(() => {
    throw new Error("The voice engine is not running.");
  });
  // An engine from before pages only takes new voices at this address.
  if (res.status === 405) throw new Error("Close Throughline and open it again to see your voices here.");
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()) as SavedVoicesPage;
}

/** Rename one of the saved clones. */
export async function renameVoice(voiceId: string, name: string): Promise<void> {
  const form = new FormData();
  form.append("name", name);
  const res = await fetch(`${BASE}/voices/${voiceId}`, { method: "PATCH", body: form });
  if (!res.ok) throw new Error(await errorText(res));
}

/** Forget a saved clone and delete its recording. */
export async function forgetVoice(voiceId: string): Promise<void> {
  const res = await fetch(`${BASE}/voices/${voiceId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorText(res));
}

/**
 * Speak `text`. `voice` is "female", "male", or a voice id from registerVoice.
 * Language is detected from the text itself — no need to pick one. Pass
 * `tuning` to direct the read like an ad and master it for delivery.
 *
 * The engine returns a URL rather than the audio itself: the webview's media
 * player needs a real URL it can issue byte-range requests against, and a
 * `blob:` URL from `URL.createObjectURL` does not reliably play in WKWebView.
 */
export async function synthesize(
  voice: string,
  text: string,
  tuning?: Tuning,
): Promise<Clip> {
  const form = new FormData();
  form.append("text", text);
  form.append("voice", voice);
  // Mastering is independent of the performance direction, so it goes either way.
  if (tuning?.mastering) form.append("mastering", tuning.mastering);
  if (tuning?.style) {
    form.append("style", tuning.style);
    form.append("energy", String(tuning.energy));
    form.append("pace", tuning.pace);
  }
  const res = await fetch(`${BASE}/tts`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await errorText(res));
  const data = (await res.json()) as {
    id: string;
    url: string;
    path: string;
    sample_rate: number;
    duration: number;
    render_seconds: number;
    device: string;
    style: string;
    instruction: string;
    mastering: string;
    lufs: number | null;
    peak_db: number | null;
    gain_db: number;
  };
  return {
    id: data.id,
    url: `${BASE}${data.url}`,
    path: data.path,
    sampleRate: data.sample_rate,
    durationSec: data.duration,
    renderSec: data.render_seconds,
    device: data.device,
    style: data.style,
    instruction: data.instruction,
    mastering: data.mastering,
    lufs: data.lufs,
    peakDb: data.peak_db,
    gainDb: data.gain_db,
  };
}

/**
 * A long read, while it is happening.
 *
 * Ten minutes of speech is around a hundred and thirty generations, which on
 * this machine is half an hour of work. A request cannot carry that — the
 * socket would be long dead — so the engine runs it as a job and this is what
 * it says about it on the way.
 */
export interface LongProgress {
  /** "speaking" is the long part. Then "voice" and "pace" even it out, and
   *  "mastering" finishes it. */
  phase:
    | "starting"
    | "speaking"
    | "redo"
    | "voice"
    | "pace"
    | "mastering"
    | "done"
    | "stopped"
    | "error";
  done: number;
  total: number;
  /** The words it is on, so the wait shows something real. */
  saying: string;
  elapsedSec: number;
  /** Seconds left, measured from this read's own chunks — absent until it has
   *  a couple behind it, because before that it would be a guess. */
  etaSec?: number;
  /** Which scene of a script it is on, and how many there are. 0 and 1 for a
   *  plain passage. */
  part: number;
  parts: number;
  partTitle: string;
  /** The scenes already finished. A screenplay takes hours, so they arrive as
   *  they are made rather than all at the end. */
  clips: Clip[];
}

/** What a script will cost, before committing to it. */
export interface LongPlan {
  id: string;
  chunks: number;
  parts: number;
  speechSec: number;
  renderSec: number;
  limitSec: number;
}

/** One scene handed to the engine. The title is shown and never spoken. */
export interface ScenePart {
  title: string;
  text: string;
}

const clipFrom = (data: Record<string, unknown>): Clip => ({
  id: String(data.id),
  url: `${BASE}${String(data.url)}`,
  path: String(data.path),
  sampleRate: Number(data.sample_rate),
  durationSec: Number(data.duration),
  renderSec: Number(data.render_seconds),
  device: String(data.device ?? ""),
  style: String(data.style ?? ""),
  instruction: String(data.instruction ?? ""),
  mastering: String(data.mastering ?? ""),
  lufs: data.lufs === null || data.lufs === undefined ? null : Number(data.lufs),
  peakDb: data.peak_db === null || data.peak_db === undefined ? null : Number(data.peak_db),
  gainDb: Number(data.gain_db ?? 0),
  ...(data.title ? { title: String(data.title) } : {}),
  ...(data.check ? { check: checkFrom(data.check as Record<string, unknown>) } : {}),
});

const number = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

const checkFrom = (data: Record<string, unknown>): SceneCheck => ({
  ok: Boolean(data.ok),
  note: String(data.note ?? ""),
  lufs: number(data.lufs),
  targetLufs: number(data.target_lufs),
  preset: String(data.preset ?? ""),
  rate: number(data.rate),
  filmRate: number(data.film_rate),
  offPace: Number(data.off_pace ?? 0),
  chunks: Number(data.chunks ?? 0),
  rerolled: Number(data.rerolled ?? 0),
  drifted: Number(data.drifted ?? 0),
  paced: Number(data.paced ?? 0),
  clamped: Number(data.clamped ?? 0),
  redone: Number(data.redone ?? 0),
  misread: Number(data.misread ?? 0),
});

/**
 * Speak a long script in one read, reporting progress until it is done.
 *
 * The result is one continuous take on one rhythm, not a pile of clips to join
 * afterwards: the engine holds the voice, the level and the pace across the
 * whole thing and chooses every pause itself.
 *
 * `onProgress` is called about once a second. The returned promise settles when
 * the read does; aborting the signal asks the engine to stop after the chunk it
 * is on, and rejects.
 */
export async function synthesizeLong(
  voice: string,
  text: string,
  tuning: Tuning | undefined,
  onProgress: (progress: LongProgress, plan: LongPlan) => void,
  signal?: AbortSignal,
): Promise<Clip> {
  const clips = await readWith({ text }, voice, tuning, onProgress, signal);
  if (!clips.length) throw new Error("The read produced nothing.");
  return clips[0];
}

/**
 * Read a script scene by scene, one clip per scene.
 *
 * Scene titles are directions to whoever is making the film, not lines, so
 * they are sent along to label the clips and are never spoken. Every scene is
 * held to the same voice, level and pace, so fifteen clips are one performance
 * rather than fifteen — and each is saved as it finishes, because a half-hour
 * screenplay is a couple of hours of work and nobody should wait that long to
 * hear the first scene.
 */
export async function synthesizeScript(
  voice: string,
  scenes: ScenePart[],
  tuning: Tuning | undefined,
  onProgress: (progress: LongProgress, plan: LongPlan) => void,
  signal?: AbortSignal,
  /** An earlier read to match. Pass this when re-reading one scene of a
   *  script, or it will be levelled and paced against its own median and will
   *  not match the scenes either side of it — measured, 32% adrift. */
  holdFrom?: string,
): Promise<Clip[]> {
  return readWith(
    { parts: JSON.stringify(scenes), holdFrom },
    voice,
    tuning,
    onProgress,
    signal,
  );
}

async function readWith(
  what: { text?: string; parts?: string; holdFrom?: string },
  voice: string,
  tuning: Tuning | undefined,
  onProgress: (progress: LongProgress, plan: LongPlan) => void,
  signal?: AbortSignal,
): Promise<Clip[]> {
  const form = new FormData();
  if (what.text !== undefined) form.append("text", what.text);
  if (what.parts !== undefined) form.append("parts", what.parts);
  if (what.holdFrom) form.append("hold_from", what.holdFrom);
  form.append("voice", voice);
  if (tuning?.mastering) form.append("mastering", tuning.mastering);
  if (tuning?.style) {
    form.append("style", tuning.style);
    form.append("energy", String(tuning.energy));
    form.append("pace", tuning.pace);
  }
  const started = await fetch(`${BASE}/tts/long`, { method: "POST", body: form });
  if (!started.ok) {
    const said = await errorText(started);
    // 404 means the engine has no such endpoint; 422 means it has an older
    // version of it that wants different fields. Both mean the same thing in
    // practice, and neither is something to debug from the message.
    if (started.status === 404 || started.status === 422) {
      throw new Error(
        `This engine is running older code than the app (${said}). ` +
          "Quit Throughline and open it again.",
      );
    }
    throw new Error(said);
  }
  const begun = (await started.json()) as {
    id: string;
    chunks: number;
    parts: number;
    speech_seconds: number;
    render_seconds: number;
    limit_seconds: number;
  };
  const plan: LongPlan = {
    id: begun.id,
    chunks: begun.chunks,
    parts: begun.parts ?? 1,
    speechSec: begun.speech_seconds,
    renderSec: begun.render_seconds,
    limitSec: begun.limit_seconds,
  };

  const stop = () => {
    // Best effort, and deliberately unawaited: the caller has already given up,
    // and a failure to deliver the message changes nothing it can act on.
    void fetch(`${BASE}/tts/long/${plan.id}/stop`, { method: "POST" }).catch(() => {});
  };
  signal?.addEventListener("abort", stop, { once: true });

  try {
    for (;;) {
      await new Promise((resume) => setTimeout(resume, 1000));
      const res = await fetch(`${BASE}/tts/long/${plan.id}`);
      if (!res.ok) throw new Error(await errorText(res));
      const state = (await res.json()) as {
        phase: LongProgress["phase"];
        done: number;
        total: number;
        saying: string;
        elapsed_seconds: number;
        eta_seconds?: number;
        part: number;
        parts: number;
        part_title: string;
        error: string;
        results: Record<string, unknown>[];
      };
      const clips = (state.results ?? []).map(clipFrom);
      onProgress(
        {
          phase: state.phase,
          done: state.done,
          total: state.total,
          saying: state.saying,
          elapsedSec: state.elapsed_seconds,
          etaSec: state.eta_seconds,
          part: state.part ?? 0,
          parts: state.parts ?? 1,
          partTitle: state.part_title ?? "",
          clips,
        },
        plan,
      );

      if (state.phase === "done") return clips;
      if (state.phase === "error") throw new Error(state.error || "The read failed.");
      if (state.phase === "stopped") {
        // Stopping keeps the scenes already finished, so this is not a failure
        // when there are any — the caller gets what was made.
        if (clips.length) return clips;
        throw new Error("Stopped.");
      }
    }
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** Roughly how long this script is, in seconds of speech. The same figure the
 *  engine uses — 15.7 characters a second, the median of 42 real reads on this
 *  machine — so the app can size a script before sending it anywhere. */
export function speechSeconds(text: string): number {
  return text.trim().length / 15.7;
}

/**
 * Put finished scenes together into one read.
 *
 * No model: these clips exist. It is seconds of work, which is the point — a
 * script is read a scene at a time so that one bad scene costs two minutes
 * instead of ninety, and this is what turns the scenes back into the thing you
 * actually wanted, without re-reading any of them.
 */
export async function joinClips(ids: string[], pauseSec?: number): Promise<Clip> {
  const form = new FormData();
  form.append("clips", JSON.stringify(ids));
  if (pauseSec !== undefined) form.append("pause", String(pauseSec));
  const res = await fetch(`${BASE}/tts/join`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await errorText(res));
  return clipFrom((await res.json()) as Record<string, unknown>);
}

/** Fetch a clip's bytes — used by the browser download fallback. */
export async function fetchClip(clip: Clip): Promise<Blob> {
  const res = await fetch(clip.url);
  if (!res.ok) throw new Error(await errorText(res));
  return res.blob();
}

// ──────────────────────────── sharing to chat apps ────────────────────────

/** Where a clip can be sent. The engine owns the encoding for each one. */
export type ShareTarget = "telegram" | "messenger";

/** A clip re-encoded for one chat app. */
export interface Export {
  target: ShareTarget;
  label: string;
  /** What the format is and why, straight from the engine. */
  note: string;
  /** "ogg", "m4a" or "mp3" — the fallback encoder changes the container. */
  format: string;
  /** "ffmpeg" or "libsndfile"; the UI says so when the format is not the ideal one. */
  encoder: string;
  /** Absolute path on disk, for revealing the file in Finder. */
  path: string;
  /** Absolute http:// URL, for the browser download fallback. */
  url: string;
  bytes: number;
}

/**
 * Re-encode a clip for a chat app.
 *
 * Telegram only draws the voice-message bubble for OGG/Opus, so sending the
 * WAV would arrive as a file attachment instead. The engine caches the result
 * next to the clip, so re-sharing the same take is instant.
 */
export async function exportFor(clip: Clip, target: ShareTarget): Promise<Export> {
  const form = new FormData();
  form.append("target", target);
  const res = await fetch(`${BASE}/export/${clip.id}`, { method: "POST", body: form });
  if (!res.ok) throw new Error(await errorText(res));
  const data = (await res.json()) as Export;
  return { ...data, url: `${BASE}${data.url}` };
}

async function errorText(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: unknown };
    return detailText(data.detail) || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

/**
 * What the engine said went wrong.
 *
 * FastAPI puts a string in `detail` when the engine itself raised the problem,
 * and an array of objects in it when the *request* was rejected before the
 * engine saw it. Handing the second straight to `new Error()` renders it
 * "[object Object]" — which is how a perfectly clear message ("text: Field
 * required", the sign of an engine running older code than the window talking
 * to it) came out as the least useful string in the language.
 */
function detailText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((one) => {
        const { msg, loc } = one as { msg?: string; loc?: unknown[] };
        const field = Array.isArray(loc)
          ? loc.filter((part) => part !== "body" && part !== "query").join(".")
          : "";
        return field ? `${field}: ${msg ?? "rejected"}` : (msg ?? "rejected");
      })
      .filter(Boolean)
      .join("; ");
  }
  if (detail && typeof detail === "object") return JSON.stringify(detail);
  return "";
}
