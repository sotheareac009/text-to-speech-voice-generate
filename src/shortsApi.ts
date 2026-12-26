/**
 * Client for the Shorts Studio engine.
 *
 * That engine is a separate process (`npm run dev` in ../shorts-studio) rather
 * than something this app starts: it needs Node, the Claude CLI and an ffmpeg
 * with libass, none of which Throughline installs. So this talks to it when it
 * is there and says plainly when it is not — see `getShortsConfig`.
 */

import type { Paged } from "./usePaged";

const BASE = "http://127.0.0.1:8787";

export interface Capability {
  ok: boolean;
  detail: string;
}

export interface ShortsVoice {
  key: string;
  label: string;
  group: string;
}

import type { RoleVoices } from "./castVoices.ts";

export interface ShortsConfig {
  ffmpeg: Capability;
  claude: Capability;
  voice: Capability & { voices: ShortsVoice[] };
  images: Capability;
  /** Absent from an engine that would write a batch's scripts again instead of using the ones on the page. */
  batchScripts?: boolean;
}

export interface Scene {
  text: string;
  imagePrompt: string;
  chunks: string[];
}

export interface Script {
  title: string;
  scenes: Scene[];
  caption: string;
  hashtags: string[];
  musicMood: "upbeat" | "calm" | "dramatic" | "mysterious" | "inspiring";
}

/** The pictures to post a video with, by name, beside the video. Absent on one from before they were made. */
export interface Covers {
  /** 3:4, the piece TikTok shows on a profile. */
  tiktok?: string;
  /** 9:16, for Facebook Reels. */
  reel?: string;
  wide?: string;
  made: number;
}

export interface ShortVideo {
  id: string;
  covers?: Covers;
  /** The Claude tokens its words took. Absent when no record of it is left. */
  spent?: Spent;
  /** What it was made of, so opening it restores the whole workbench. */
  project?: string;
  shots?: SceneShot[];
  takes?: SceneTake[];
  file: string;
  srt: string;
  title: string;
  /**
   * The folder your own copy went into, when a save folder was given. Named
   * after the title, so it is also the only readable name this video has —
   * the one in the engine's library is `short_<id>`, which no Khmer title
   * survives. See `SaveFolder`.
   */
  saved?: string;
  /**
   * The run that made this short in more than one language.
   *
   * The same string on every language of one short, absent when a short was
   * made in one. It is what lets the library put a short back together: the
   * ids cannot, because a batch numbers its videos by idea, so trimming the
   * number off one finds the other ideas rather than the other languages.
   */
  set?: string;
  /**
   * What this one is spoken in — "Khmer", "English".
   *
   * Only on a video made since the same short could be rendered in several
   * languages at once. Without it there is nothing to tell two files of the
   * same short apart in a list, and nothing to label the right set of
   * hashtags with when it is posted.
   */
  language?: string;
  seconds: number;
  bytes: number;
  created: number;
  /** Everything the video was made with — saved beside it by the engine. */
  request?: {
    /** What it was asked for with. Not on one from before that was kept. */
    idea?: string;
    script: Script;
    /** The language the script itself was written in. */
    language?: string;
    /** Every language this run was asked for, the script's own included. */
    languages?: string[];
    /*
     * Optional where the app has sent one only since the master became
     * visible: a video made before that has no `mastering` recorded, so
     * loading it leaves the app's own master where it is.
     */
    voice?: {
      key: string;
      style: string;
      pace: string;
      speed: number;
      energy?: number;
      mastering?: string;
    };
    visuals?: { style: string };
    transition?: { name: string; seconds: number };
    captions?: { on: boolean; style: string; position: string; uppercase: boolean };
    music?: { on: boolean; volume: number };
  };
}

/** Absolute, because the engine is on another origin than this window. */
export const videoUrl = (file: string) => `${BASE}/videos/${file}`;
export const pictureUrl = (file: string) => `${BASE}/pictures/${file}`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The shorts engine answered ${res.status}.`);
  }
  return res.json() as Promise<T>;
}

export async function getShortsConfig(): Promise<ShortsConfig> {
  const res = await fetch(`${BASE}/api/config`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`The shorts engine answered ${res.status}.`);
  return res.json() as Promise<ShortsConfig>;
}

export const getShorts = () =>
  fetch(`${BASE}/api/jobs`).then((r) => r.json() as Promise<ShortVideo[]>);

/**
 * One page, whichever engine answered.
 *
 * The engine cuts the page. One started before it could ignores the question
 * and sends the whole library, so then it is cut here.
 */
export function onePage<T>(
  got: { items: T[]; page?: number; pages?: number; total?: number },
  page: number,
  size: number,
): Paged<T> {
  const { items } = got;
  if (got.pages !== undefined) {
    return { items, page: got.page ?? 0, pages: got.pages, total: got.total ?? items.length };
  }
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(page, pages - 1);
  return { items: items.slice(at * size, (at + 1) * size), page: at, pages, total: items.length };
}

/** A page of the Shorts library, each with every language of itself. */
export const getShortsPage = (
  page: number,
  size: number,
): Promise<Paged<ShortVideo & { sisters: ShortVideo[] }>> =>
  fetch(`${BASE}/api/jobs?page=${page}&size=${size}`)
    .then((r) => r.json() as Promise<ShortVideo[] | Paged<ShortVideo & { sisters: ShortVideo[] }>>)
    .then((got) =>
      Array.isArray(got)
        ? onePage({ items: got.map((one) => ({ ...one, sisters: sameShort(one, got) })) }, page, size)
        : got,
    );

/** The person pressed Cancel. Nothing to report. */
export class Stopped extends Error {
  constructor() {
    super("Cancelled.");
  }
}

/** Whether something slow is to go on, wait or stop. One for everything a press of a button starts. */
export class Hold {
  state: "going" | "paused" | "stopped" = "going";
  private waiting: (() => void)[] = [];
  private readonly tell: (state: Hold["state"]) => void;

  constructor(tell: (state: Hold["state"]) => void) {
    this.tell = tell;
  }

  set(state: Hold["state"]) {
    if (state === this.state || this.state === "stopped") return;
    this.state = state;
    this.tell(state);
    for (const wake of this.waiting.splice(0)) wake();
  }

  changed(): Promise<void> {
    return new Promise((wake) => this.waiting.push(wake));
  }
}

/**
 * Start a slow call and wait for its answer by asking, not by holding.
 *
 * A script from opus takes about fifty seconds and a brief can take minutes,
 * while WebKit aborts any request at sixty — which surfaced as
 * "Failed to fetch" on a script that had in fact been written perfectly. The
 * engine now answers immediately with an id and keeps the result until it is
 * collected.
 */
async function waitFor<T>(path: string, body: unknown, hold?: Hold): Promise<T> {
  let workId = "";
  let until = 0;
  const tell = (what: string, method = "POST") => fetch(`${BASE}/api/work/${workId}${what}`, { method });
  for (;;) {
    if (hold?.state === "stopped") {
      if (workId) await tell("", "DELETE").catch(() => {});
      throw new Stopped();
    }
    if (hold?.state === "paused") {
      // The engine not hearing it is the engine still writing, so say so.
      if (workId && !(await tell("/pause").catch(() => null))?.ok) {
        hold.set("going");
        throw new Error("It could not be paused. Restart the shorts engine, then try again.");
      }
      while (hold.state === "paused") await hold.changed();
      if (hold.state === "stopped") continue;
      if (workId) {
        const res = await tell("/resume");
        // Restarted while this was paused: it is asked for again.
        if (res.status === 404) workId = "";
        else if (!res.ok) throw new Error(`The engine answered ${res.status}.`);
      }
      until = Date.now() + 20 * 60_000;
    }
    if (!workId) {
      workId = (await post<{ workId: string }>(path, body)).workId;
      until = Date.now() + 20 * 60_000;
    }
    await Promise.race([new Promise((r) => setTimeout(r, 1500)), ...(hold ? [hold.changed()] : [])]);
    if (hold && hold.state !== "going") continue;
    const res = await fetch(`${BASE}/api/work/${workId}`);
    if (res.status === 404) throw new Error("The engine forgot this request — try again.");
    const data = (await res.json()) as { status?: string; result?: T; error?: string };
    if (!res.ok) throw new Error(data.error || `The engine answered ${res.status}.`);
    if (data.status === "done") return data.result as T;
    if (Date.now() > until) throw new Error("Gave up waiting for the engine.");
  }
}

export const writeScript = (idea: string, seconds: number, tone: string, language: string, hold?: Hold) =>
  waitFor<Script>("/api/script", { idea, seconds, tone, language }, hold);

/**
 * The same script, said in another language.
 *
 * Called while the script is being written rather than during the render, so
 * every language can be read and fixed before any of them costs a picture.
 */
export const sayAgain = (script: Script, from: string, to: string, hold?: Hold) =>
  waitFor<Script>("/api/retell", { script, from, to }, hold);

/**
 * Start a render.
 *
 * `languages` says how many videos are coming: one language and the `done`
 * event carries that video exactly as it always did, several and it carries
 * the set. See `languages.ts` in the engine.
 */
export const startRender = (request: unknown) =>
  post<{ jobId: string; languages?: number }>("/api/render", request);

/**
 * Every file that is the same short as this one — its other languages.
 *
 * A short made in two languages is two files in the library, and opening one
 * should bring back both. Since this feature existed, each carries a `set`
 * that says so outright, and that is all this needs.
 *
 * Before it did, there was only the id. A run numbers its videos `<job>-1`,
 * `<job>-2`, so trimming the number off would find the sisters — and would
 * equally find the other *ideas* of a batch, which are different videos
 * entirely. The two are told apart by language: the languages of one short
 * are all different, and the ideas of a batch all share one. So the guess is
 * only made when every candidate names a language and no two name the same.
 * It leaves a batch alone, and it recovers the shorts made in the few days
 * between the languages landing and `set` landing.
 */
export function sameShort(item: ShortVideo, library: ShortVideo[]): ShortVideo[] {
  if (item.set) {
    const named = library.filter((one) => one.set === item.set);
    return named.length ? named : [item];
  }
  if (!item.language) return [item];
  const stem = item.id.replace(/-\d+$/, "");
  if (stem === item.id) return [item];
  const maybe = library.filter((one) => one.id.replace(/-\d+$/, "") === stem && !one.set);
  const languages = maybe.map((one) => one.language);
  if (maybe.length < 2) return [item];
  if (languages.some((one) => !one)) return [item];
  if (new Set(languages).size !== languages.length) return [item];
  return maybe;
}

/** Where one language of a render has got to, so the page can show a list. */
export interface LanguageStep {
  index: number;
  total: number;
  name: string;
  state: "saying" | "rendering" | "done" | "failed";
  why?: string;
  /** What is said in it, once that is known. */
  script?: Script;
}

/** What a render of several languages finishes with. */
export interface LanguageSet {
  videos: ShortVideo[];
  failed: { language: string; why: string }[];
}

/**
 * The languages a run will actually make, the script's own first.
 *
 * The same rule the engine holds to — it is repeated here only so the page
 * can say how many videos are coming before anything is started.
 */
export function pickLanguages(asked: string[], spokenIn: string): string[] {
  const same = (a: string, b: string) => {
    const left = a.trim().toLowerCase();
    const right = b.trim().toLowerCase();
    const khmer = (one: string) => /khmer|ខ្មែរ/.test(one);
    return left === right || (khmer(left) && khmer(right));
  };
  const picked = [spokenIn.trim() || "English"];
  for (const one of asked.map((x) => x.trim()).filter(Boolean)) {
    if (!picked.some((had) => same(had, one))) picked.push(one);
  }
  return picked.slice(0, 6);
}

/* ── A list of ideas, a video each ─────────────────────────────────────── */

/**
 * Where one idea of a batch has got to.
 *
 * Sent as the engine works through the list, so the page can show a row per
 * idea rather than only a log, and the script it is being made from.
 */
export interface BatchStep {
  index: number;
  total: number;
  idea: string;
  state: "writing" | "rendering" | "done" | "failed";
  title?: string;
  scenes?: number;
  why?: string;
  /** How many videos this idea made — more than one when several languages. */
  made?: number;
  script?: { language: string; script: Script };
}

export interface BatchResult {
  videos: ShortVideo[];
  failed: { idea: string; why: string }[];
}

/** The most ideas one batch will take — the engine holds to the same number. */
export const MOST_IDEAS = 20;

export const startBatch = (request: unknown) =>
  post<{ jobId: string; ideas: number }>("/api/batch", request);

/** A batch in the history: enough of it to list. */
export interface MadeBatch {
  id: string;
  created: number;
  videos: (Pick<ShortVideo, "id" | "file" | "title" | "language" | "seconds"> & { idea?: string })[];
}

/** Empty from an engine that has no history to give. */
export async function getBatchesPage(page: number, size: number): Promise<Paged<MadeBatch>> {
  const res = await fetch(`${BASE}/api/batches?page=${page}&size=${size}`);
  if (res.status === 404) return { items: [], page: 0, pages: 1, total: 0 };
  if (!res.ok) throw new Error(`The shorts engine answered ${res.status}.`);
  return (await res.json()) as Paged<MadeBatch>;
}

/** One of them, with everything its videos were made of. */
export async function getBatch(id: string): Promise<{ videos: ShortVideo[] }> {
  const res = await fetch(`${BASE}/api/batches/${encodeURIComponent(id)}`);
  const got = (await res.json().catch(() => ({}))) as { videos?: ShortVideo[]; error?: string };
  if (!res.ok || !got.videos) throw new Error(got.error || `The shorts engine answered ${res.status}.`);
  return { videos: got.videos };
}

/* ── Shorts and batches put down part way ──────────────────────────────── */

export interface UnfinishedRun {
  id: string;
  kind: "short" | "batch";
  title: string;
  /** A batch's list. */
  ideas?: string[];
  /** Absent when the engine went away under it. */
  stopped?: { why: "paused" | "failed"; at: number; said: string };
  updated: number;
  made: number;
  total: number;
  /** The one it was on. Absent before that has a script. */
  now?: { title: string; pictures: number; lines: number; scenes: number };
}

/** What it was asked for and has so far, to put back on the page. */
export interface ResumedRun {
  id: string;
  request: NonNullable<ShortVideo["request"]> & {
    ideas?: string[];
    scripts?: { language: string; script: Script }[];
  };
  items: {
    /** A batch's: the idea, its first script and what that is written in. */
    idea?: string;
    script?: Script;
    spokenIn?: string;
    scripts: Record<string, Script>;
    projects: Record<string, string>;
    shots: (string | null)[];
    made: Record<string, ShortVideo>;
  }[];
}

/** Null from an engine too old to keep them. */
export async function getRuns(kind: UnfinishedRun["kind"]): Promise<UnfinishedRun[] | null> {
  const res = await fetch(`${BASE}/api/runs?kind=${kind}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The shorts engine answered ${res.status}.`);
  return ((await res.json()) as { items: UnfinishedRun[] }).items;
}

export const resumeRun = (id: string) =>
  post<{ jobId: string; run: ResumedRun }>(`/api/runs/${encodeURIComponent(id)}/resume`, {});

/** Give up on the rest. Finished videos stay. */
export async function discardRun(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

/* ── Scene pictures, made before the video ─────────────────────────────── */

export interface SceneShot {
  index: number;
  /** Absent on a shot read back from a finished video: only the name matters. */
  file?: string;
  /** What it is served as — see `sceneUrl`. */
  name: string;
  source?: string;
  prompt: string;
  seed: number;
}

export const sceneUrl = (name: string) => `${BASE}/scenes/${name}`;

export const startSceneImages = (script: unknown, style: string, project?: string) =>
  post<{ jobId: string; project: string }>("/api/scene-images", { script, style, project });

export interface SceneTake {
  index: number;
  name: string;
  seconds: number;
}

export const startSceneVoice = (body: {
  /** Left out for the first scene spoken: the engine makes one and says so. */
  project?: string;
  index: number;
  text: string;
  voice: {
    key: string;
    style: string;
    energy: number;
    pace: string;
    mastering: string;
    speed: number;
  };
}) => post<{ jobId: string; project: string }>("/api/scene-voice", body);

export const startSceneImage = (body: {
  project: string;
  index: number;
  prompt: string;
  style: string;
  seed?: number;
}) => post<{ jobId: string }>("/api/scene-image", body);

export const eventsUrl = (jobId: string) => `${BASE}/api/jobs/${jobId}/events`;

/** Where a finished file is on disk, for showing it in Finder. */
export const filePath = (file: string) =>
  fetch(`${BASE}/api/videos/${encodeURIComponent(file)}/path`).then(async (r) => {
    if (!r.ok) throw new Error(`The engine could not find ${file}.`);
    return ((await r.json()) as { path: string }).path;
  });

/** Stop a running job. Never removes a finished video — see deleteShort. */
export const cancelJob = (jobId: string) =>
  fetch(`${BASE}/api/jobs/${jobId}/cancel`, { method: "POST" })
    .then((r) => r.json() as Promise<{ cancelled: boolean }>)
    .catch(() => ({ cancelled: false }));

/**
 * Put a job down for now, rather than throwing it away.
 *
 * The same stop underneath — everything already on disk survives either way —
 * but the engine writes down where it got to and why, so a cartoon comes back
 * as a Resume button instead of an hour of drawing reported as a failure. An
 * engine from before this existed has no such route; cancelling is then the
 * honest fallback, because the work is kept either way.
 */
export const pauseJob = async (jobId: string): Promise<{ paused: boolean }> => {
  try {
    const res = await fetch(`${BASE}/api/jobs/${jobId}/pause`, { method: "POST" });
    if (res.ok) return (await res.json()) as { paused: boolean };
    const { cancelled } = await cancelJob(jobId);
    return { paused: cancelled };
  } catch {
    return { paused: false };
  }
};

export const deleteShort = (id: string) =>
  fetch(`${BASE}/api/jobs/${id}`, { method: "DELETE" }).then((r) => r.json());

/**
 * How long a script will run.
 *
 * Khmer is counted in characters because it has no word spaces; this engine
 * speaks it at about 16 a second, measured. Everything else is counted in
 * words at 2.5 a second.
 */
export function estimateSeconds(script: Script): number {
  const text = script.scenes.map((s) => s.text).join(" ");
  if (/[ក-៿]/.test(text)) return [...text.replace(/\s/g, "")].length / 16;
  return text.split(/\s+/).filter(Boolean).length / 2.5;
}


/* ── Pictures ─────────────────────────────────────────────────────────────
 *
 * A picture drawn by the model on this Mac. The engine answers with a job id
 * rather than the picture, because one takes about forty seconds and WebKit
 * abandons a request at sixty.
 */

export interface PictureSize {
  key: string;
  label: string;
  width: number;
  height: number;
}

export interface Picture {
  id: string;
  file: string;
  prompt: string;
  /** What was actually drawn, when Claude put the description into English. */
  drawn?: string;
  /** Words set on the picture afterwards, in a real font. */
  text?: string;
  size: string;
  width: number;
  height: number;
  seed: number;
  steps: number;
  model: string;
  seconds: number;
  bytes: number;
  created: number;
}

export interface PictureDesk {
  sizes: PictureSize[];
  model: string;
  steps: number;
  /** False when the model has not been installed on this machine yet. */
  ready: boolean;
  items: Picture[];
}

export const getPictures = (page: number, size: number) =>
  fetch(`${BASE}/api/pictures?page=${page}&size=${size}`).then(async (r) => {
    if (!r.ok) throw new Error(`The shorts engine answered ${r.status}.`);
    const got = (await r.json()) as PictureDesk;
    return { ...got, ...onePage(got, page, size) };
  });

export const startPicture = (body: {
  prompt: string;
  size: string;
  steps: number;
  seed?: number;
  improve: boolean;
  khmer: boolean;
  text?: string;
  textPlace?: string;
}) => post<{ jobId: string }>("/api/picture", body);

/** Where a picture is on disk, for showing it in Finder. */
export const picturePath = (file: string) =>
  fetch(`${BASE}/api/pictures/${encodeURIComponent(file)}/path`).then(async (r) => {
    if (!r.ok) throw new Error(`The engine could not find ${file}.`);
    return ((await r.json()) as { path: string }).path;
  });

export const deletePicture = (id: string) =>
  fetch(`${BASE}/api/pictures/${id}`, { method: "DELETE" }).then((r) => r.json());

/** A poster: real type at an exact size, the model used only for a background. */
export const startPoster = (body: {
  heading: string;
  sub?: string;
  colour?: string;
  width: number;
  height: number;
  background?: string;
  place?: string;
  steps?: number;
  layout?: string;
  hero?: string;
  call?: string;
  phoneLabel?: string;
  phone?: string;
  telegramLabel?: string;
  telegram?: string;
  website?: string;
}) => post<{ jobId: string }>("/api/poster", body);

/**
 * Put a file where the engine can reach it; returns its path there.
 *
 * Pictures for a poster, music for a video — the engine accepts either and
 * keeps it in its work folder under a name of its own choosing.
 */
export async function uploadFile(file: File): Promise<string> {
  const form = new FormData();
  form.set("file", file, file.name);
  const res = await fetch(`${BASE}/api/upload`, { method: "POST", body: form });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
  return ((await res.json()) as { path: string }).path;
}

/** The old name, kept so the poster page does not have to change. */
export const uploadImage = uploadFile;

/**
 * A 404 from a route that should exist, named for what it really means.
 *
 * The app and the engine ship together but need not be *running* together:
 * a rebuilt window talking to an engine started before these routes existed
 * gets a 404 from every one of them, which reads as a bug in the app unless
 * it is said out loud.
 */
function staleEngine(status: number): Error | null {
  return status === 404
    ? new Error(
        "The video engine is older than this app. Update it in Settings.",
      )
    : null;
}

/* ── Explainers, written by the motion-graphics skills ───────────────────
 *
 * Not drawn by the engine: Claude Code writes the animation and renders it.
 * Its own endpoints and its own folder, like everything else that is not a
 * short.
 */

export interface ExplainerStyle {
  key: string;
  label: string;
  blurb: string;
  /** What this style is usually. */
  seconds: number;
  /** And the range it is designed to work inside. */
  min: number;
  max: number;
}

export interface ExplainerItem {
  id: string;
  /** Set when this is a voiced copy: the id of the video underneath it. */
  source?: string;
  /** What it was asked for, so the brief can be taken back into the form. */
  request?: {
    idea?: string;
    style?: string;
    format?: string;
    seconds?: number;
    takeaway?: string;
    brand?: string;
    url?: string;
    notes?: string;
    textLanguage?: string;
    pace?: "slow" | "normal" | "fast";
    quality?: "draft" | "final";
  };
  title: string;
  style: string;
  file: string;
  page?: string;
  seconds: number;
  /** Present only when the finished video is not the length that was asked. */
  asked?: number;
  bytes: number;
  created: number;
}

export const explainerUrl = (file: string) => `${BASE}/explainers/${file}`;

export const getExplainers = (page: number, size: number) =>
  fetch(`${BASE}/api/explainers?page=${page}&size=${size}`).then(async (r) => {
    const stale = staleEngine(r.status);
    if (stale) throw stale;
    const got = (await r.json()) as { styles: ExplainerStyle[]; items: ExplainerItem[] };
    return { ...got, ...onePage(got, page, size) };
  });

export async function startExplainer(request: unknown): Promise<{ jobId: string }> {
  const res = await fetch(`${BASE}/api/explainer`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const stale = staleEngine(res.status);
  if (stale) throw stale;
  const data = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
  if (!res.ok) throw new Error(data.error || `The engine answered ${res.status}.`);
  return { jobId: data.jobId as string };
}

export interface ExplainerSuggestion {
  style: string;
  seconds: number;
  takeaway: string;
  brand: string;
  notes: string;
  why: string;
}

/** The rest of the brief, worked out from the idea. Slow enough to need the queue. */
export const suggestBrief = (idea: string, format: string) =>
  waitFor<ExplainerSuggestion>("/api/explainer/brief", { idea, format });

/** A voice over an explainer that is already finished. */
export const startExplainerVoice = (
  id: string,
  body: {
    language: string;
    voice: { key: string; style?: string; energy?: number; pace?: string; mastering?: string };
    under?: number;
    captions?: boolean;
    colours?: { highlight: string; text: string };
    /** Write the narration again instead of reusing the one already saved. */
    rewrite?: boolean;
    /** The narration as the person left it. */
    lines?: NarrationLine[];
  },
) => post<{ jobId: string }>(`/api/explainer/${encodeURIComponent(id)}/voice`, body);

export interface NarrationLine {
  at: number;
  say: string;
  /** Speak this one again even though the words have not changed. */
  retake?: boolean;
  /** The take that was used, inside the explainers folder, for playing back. */
  take?: string;
  /** How long that take runs. */
  seconds?: number;
  /**
   * What the engine still says is wrong with this take, in plain words —
   * present only when something is. A line with one is worth listening to
   * and, usually, worth marking for another take.
   */
  note?: string;
}

/** The narration a voiced explainer was made from. */
export const getNarration = (id: string) =>
  fetch(`${BASE}/api/explainer/${encodeURIComponent(id)}/narration`).then((r) => {
    const stale = staleEngine(r.status);
    if (stale) throw stale;
    return r.json() as Promise<{ lines: NarrationLine[] }>;
  });

/** The same film, re-drawn on a faster or slower clock. */
export const startRetime = (id: string, speed: number) =>
  post<{ jobId: string }>(`/api/explainer/${encodeURIComponent(id)}/retime`, { speed });

export const explainerPath = (file: string) =>
  fetch(`${BASE}/api/explainers/${encodeURIComponent(file)}/path`).then(async (r) => {
    if (!r.ok) throw new Error(`The engine could not find ${file}.`);
    return (await r.json()) as { path: string };
  });

/* ── Cartoons ────────────────────────────────────────────────────────────
 *
 * An idea, a script, a voice, and a 3D toon world animated to that voice.
 * The engine writes and speaks; the cartoon-audio-short skill animates.
 */

/**
 * What a film cost, as the engine measured it.
 *
 * The percentage is not worked out from the tokens — it cannot be, because
 * nobody publishes what a five-hour window holds and it is not a token count.
 * The engine reads the live window off the CLI at the start of the drawing
 * and at the end, and the difference is the share. Which is why it can be
 * missing: there may have been nothing to compare.
 */
export interface Spent {
  inTokens: number;
  outTokens: number;
  turns: number;
  /** Share of one five-hour window, 0-100. Absent when it could not be measured. */
  percent?: number;
  /** The window reset while it was drawing, so no one share describes it. */
  spannedReset?: boolean;
  /** What the window read when it finished, 0-1, and when it resets. */
  used?: number;
  resets?: number;
  /** Where the tokens went, in working order, adding up to the total. */
  steps?: SpentStep[];
  /** How many of `inTokens` were the conversation so far, read again. */
  reread?: number;
}

export interface SpentStep {
  key:
    | "plan" | "build" | "check" | "frames" | "sound" | "finish" | "other"
    // A short's own: Claude only writes its words.
    | "outline" | "script" | "retell";
  inTokens: number;
  outTokens: number;
  turns: number;
}

/**
 * What a film being made has taken so far, and how many frames it has, by the folder its log names.
 * Null when it could not be asked, or the engine is older than the question.
 */
export const getSpentSoFar = (work: string): Promise<{ steps: SpentStep[]; frames?: number } | null> =>
  fetch(`${BASE}/api/spent?work=${encodeURIComponent(work)}`)
    .then(async (r) => (r.ok ? ((await r.json()) as { steps: SpentStep[]; frames?: number }) : null))
    .catch(() => null);

/** 9:16 for a phone, 16:9 for a screen. */
export type Shape = "tall" | "wide";

/** How a cartoon's story is told. `voiced` is `character` with a voice picked for somebody in it. */
export type Formula = "character" | "skill" | "test" | "own" | "voiced";

/** A formula somebody wrote, as the engine keeps it. */
export interface OwnFormula {
  /** Empty for one not saved yet. */
  id: string;
  name: string;
  /** How its stories go. */
  story: string;
  /** How the main character behaves. */
  main: string;
  /** Who they are. Absent is whoever is chosen under Character. */
  mainName?: string;
  /** How they look, for when they are drawn. */
  mainLook?: string;
  people: { key: string; name: string; about: string }[];
  /** One voice tells all of it. Absent is people talking, each in their own. The script reads the same. */
  narrated?: boolean;
  created: number;
}

/** Said by an engine that was started before it knew about these. */
const TOO_OLD = "Restart the shorts engine to use your own formulas.";

export async function getFormulas(): Promise<OwnFormula[]> {
  const res = await fetch(`${BASE}/api/formulas`);
  if (res.status === 404) throw new Error(TOO_OLD);
  if (!res.ok) throw new Error(`The engine answered ${res.status}.`);
  return ((await res.json()) as { items: OwnFormula[] }).items;
}

/** A new one, or with its id a changed one. */
export async function saveFormula(one: OwnFormula): Promise<OwnFormula> {
  const res = await fetch(`${BASE}/api/formulas`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(one),
  });
  if (res.status === 404) throw new Error(TOO_OLD);
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
  return (await res.json()) as OwnFormula;
}

/** A voice to make for somebody in a picture. */
export interface Sound {
  describe: string;
  kind: "man" | "woman" | "child";
}

/** A formula written from an idea, to put in the form. Nothing is saved. */
export interface SuggestedFormula {
  name: string;
  steps: string[];
  main: string;
  /** Absent from an engine that does not make one up. */
  mainName?: string;
  mainLook?: string;
  /** A voice's key, or empty when it had none to choose from. */
  mainVoice: string;
  /** For somebody in a picture, here and below. */
  mainSound?: Sound;
  people: { name: string; about: string; voice: string; sound?: Sound }[];
}

export async function suggestFormula(ask: {
  idea: string;
  /** As data URLs. */
  pictures?: string[];
  moods: string[];
  character?: string;
  appearance?: string;
  cast?: string;
}, hold?: Hold): Promise<SuggestedFormula> {
  try {
    return await waitFor<SuggestedFormula>("/api/formulas/suggest", ask, hold);
  } catch (e) {
    // An engine from before this says only that there is no such address.
    if (/404|not found/i.test((e as Error).message)) throw new Error("Restart the shorts engine to use AI here.");
    throw e;
  }
}

/** For good. Scripts and films made with it carry their own copy. */
export async function deleteFormula(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/formulas/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (res.status === 404) throw new Error(TOO_OLD);
  if (!res.ok) {
    // Still needed by a cartoon that is not finished, which the engine names.
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

export interface CartoonItem {
  id: string;
  covers?: Covers;
  title: string;
  file: string;
  seconds: number;
  bytes: number;
  created: number;
  /** Absent on a film from before there was a choice: the character's way. */
  formula?: Formula;
  /** The formula itself, when somebody wrote it. */
  own?: OwnFormula;
  /** The narration, so a second version can start from it. */
  script: string;
  /** The voiceover on its own, inside the cartoons folder. */
  voice?: string;
  /** What this one is narrated in. */
  language?: string;
  /** Absent on films from before there was a choice, which are all tall. */
  shape?: Shape;
  /**
   * Whether a 16:9 version is missing and can be drawn. False is a film whose
   * world is gone; absent is one that has it, or an engine that cannot.
   */
  canWide?: boolean;
  /** Whether its voice can be changed over the pictures it has. Absent from an engine that cannot. */
  canRevoice?: boolean;
  /** What ties one film's languages together; the drawn one's own id. */
  set?: string;
  /**
   * The same film in the other languages asked for, on the one that was
   * drawn. They are one thing the person made, so the page shows them as one
   * row with a tab each rather than as unrelated videos.
   */
  also?: CartoonItem[];
  /** Where your own copy of this one went, when a folder was given. */
  saved?: string;
  /** What it cost to make: tokens, and the share of a five-hour window. */
  spent?: Spent;
  request?: {
    idea?: string;
    seconds?: number;
    language?: string;
    /** Who it is about. Absent is the channel's usual one. */
    character?: string;
  };
}

/** How loud the music and effects sit under the narration. */
export type MusicLevel = "off" | "quiet" | "normal" | "loud";

export interface CartoonScript {
  title: string;
  script: string;
  words: number;
  /** How long it should take to say, at the engine's measured rate. */
  seconds: number;
}

/** `made` is when, so a film whose voice was changed is not played from the browser's memory. */
export const cartoonUrl = (file: string, made?: number) => `${BASE}/cartoons/${file}${made ? `?v=${made}` : ""}`;

/**
 * How much of the five-hour allowance is gone, as last seen.
 *
 * "As last seen" is the whole of it: the figure only arrives inside a run, so
 * the engine cannot ask without spending some, and before anything has been
 * run there is no answer. Everything is null in that case rather than nought,
 * because nought would be a claim.
 */
export const getAllowance = () =>
  fetch(`${BASE}/api/allowance`)
    .then((r) =>
      r.ok
        ? (r.json() as Promise<{ used: number | null; resets: number | null; at: number | null }>)
        : { used: null, resets: null, at: null },
    )
    .catch(() => ({ used: null, resets: null, at: null }));

export interface ClaudeLimit {
  /** 0 to 100. */
  percent: number;
  resets: number | null;
}

/** The Claude plan's own limits, for everything the account does. */
export interface ClaudeUsage {
  state: "ok" | "missing" | "signedOut" | "unknown";
  session: ClaudeLimit | null;
  week: ClaudeLimit | null;
  /** Whose plan it is. Absent from an engine that does not say. */
  account?: { name: string; email: string; plan: string } | null;
  at: number;
}

/** How a film is drawn: the Cartoon page's painted world, flat 2D people, a 3D explainer, or a story acted in 3D. */
export type FilmStyle = "toon" | "cutout" | "explain3d" | "toon3d";
/** Whether what came back is not this style at all: an engine from before a kind of film sends the cartoons instead. */
const tooOld = (style: FilmStyle, got: { style?: FilmStyle }) => (style === "explain3d" || style === "toon3d") && got.style !== style;
/** The two looks of a 3D explainer: a bright cartoon, or a dark studio that goes inside things. */
export type LessonLook = "toon" | "inside";

/** Null when there is no engine, or one from before it could be asked. */
export const getUsage = (): Promise<ClaudeUsage | null> =>
  fetch(`${BASE}/api/usage`)
    .then((r) => (r.ok ? (r.json() as Promise<ClaudeUsage>) : null))
    .catch(() => null);

/**
 * A page of films, and the two things the page needs from all of them: what
 * the newest measured one cost, and every film from the same list as `open`.
 */
export const getCartoons = (page: number, size: number, open = "", style: FilmStyle = "toon") =>
  fetch(
    `${BASE}/api/cartoons?style=${style}&page=${page}&size=${size}${open ? `&with=${encodeURIComponent(open)}` : ""}`,
  ).then(async (r) => {
    if (r.status === 404) {
      throw new Error(
        "The video engine is older than this app. Update it in Settings.",
      );
    }
    const got = (await r.json()) as {
      style?: FilmStyle;
      shortest: number;
      longest: number;
      items: CartoonItem[];
      pages?: number;
      lastSpent?: Spent;
      sameList?: CartoonItem[];
    };
    // One from before a kind of film would answer with the cartoons, and make one.
    if ((style === "cutout" && got.longest < 600) || tooOld(style, got))
      throw new Error("The shorts engine is an older version. Restart it, then try again.");
    // An older engine sends every film and neither of the two.
    const every = got.pages === undefined ? got.items : undefined;
    return {
      ...got,
      ...onePage(got, page, size),
      lastSpent: every
        ? every.find((one) => one.spent?.percent !== undefined && !one.spent.spannedReset)?.spent
        : got.lastSpent,
      sameList: every ?? got.sameList ?? [],
    };
  });

/** Every film of a style, for adding up what they cost. */
export const getAllCartoons = (style: FilmStyle): Promise<CartoonItem[]> =>
  fetch(`${BASE}/api/cartoons?style=${style}`).then(async (r) => {
    if (!r.ok) throw new Error(`The shorts engine answered ${r.status}.`);
    const got = (await r.json()) as { items: CartoonItem[]; longest: number; style?: FilmStyle };
    // One from before a kind of film ignores the style and sends the cartoons.
    return (style === "cutout" && got.longest < 600) || tooOld(style, got) ? [] : got.items;
  });

/** The script on its own, to read and edit before anything is spoken. */
/** One to choose, ready to go in the idea box. */
export interface Idea {
  title: string;
  idea: string;
}

export interface FoundIdeas {
  ideas: Idea[];
  /** With a video, whether anything said in it could be made out. */
  heard?: boolean;
}

const NO_IDEAS = "Restart the shorts engine to get ideas here.";

/** A video to get ideas from. Answers with the id to ask with. */
export async function sendIdeaVideo(file: File): Promise<string> {
  const form = new FormData();
  form.set("file", file, file.name);
  const res = await fetch(`${BASE}/api/cartoon/ideas/video`, { method: "POST", body: form });
  if (res.status === 404) throw new Error(NO_IDEAS);
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
  return ((await res.json()) as { video: string }).video;
}

/** Ideas that suit a formula. The rest is what a script would be asked for with. */
export async function findIdeas(
  ask: { wanted: string; moods: string[]; video?: string; not?: string[] } & Omit<Parameters<typeof writeCartoonScript>[0], "idea">,
): Promise<FoundIdeas> {
  try {
    return await waitFor<FoundIdeas>("/api/cartoon/ideas", ask);
  } catch (e) {
    if (/404|not found/i.test((e as Error).message)) throw new Error(NO_IDEAS);
    throw e;
  }
}

/** Ideas for a short, by its length and tone. The video is sent the same way as for a cartoon. */
export async function findShortIdeas(ask: {
  wanted: string;
  moods: string[];
  video?: string;
  not: string[];
  seconds: number;
  tone: string;
  language: string;
}): Promise<FoundIdeas> {
  try {
    return await waitFor<FoundIdeas>("/api/shorts/ideas", ask);
  } catch (e) {
    if (/404|not found/i.test((e as Error).message)) throw new Error(NO_IDEAS);
    throw e;
  }
}

/** The ideas that are shorts now. None from an engine too old to say. */
export const getShortIdeasMade = (): Promise<string[]> =>
  fetch(`${BASE}/api/shorts/made`).then(async (r) => (r.ok ? ((await r.json()) as { ideas: string[] }).ideas : []));

/** A product or a service told about inside the story, and shown on a banner in the scene. */
export interface Promo {
  name: string;
  about: string;
  /** What it adds to the film: 10 or 15. */
  seconds: number;
  /** The product, for a banner the engine makes. As the engine keeps it. */
  picture?: string;
  /** A whole banner of their own, wide or tall, shown as it is. */
  banner?: string;
}
export const promoUrl = (picture: string) => `${BASE}/promo/${encodeURIComponent(picture)}`;

const NO_PROMO_YET = "This shorts engine cannot promote a product yet. Restart the shorts engine, then try again.";
async function sendPromo(picture: string): Promise<{ picture?: string; error?: string } | null> {
  const res = await fetch(`${BASE}/api/cartoon/promo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ picture }),
  });
  if (res.status === 404) return null;
  return (await res.json().catch(() => ({}))) as { picture?: string; error?: string };
}
/** Keep a picture for the banner; what comes back is its name. */
export async function keepPromoPicture(data: string): Promise<string> {
  const got = await sendPromo(data);
  if (!got) throw new Error(NO_PROMO_YET);
  if (!got.picture) throw new Error(got.error || "That picture could not be kept. Try again.");
  return got.picture;
}
/** An older engine would leave the promotion out without a word. Asked with no picture, only a new one answers. */
export async function checkPromo(): Promise<void> {
  if (!(await sendPromo(""))) throw new Error(NO_PROMO_YET);
}

/** What a script should be, on top of its formula. None is the formula as it is. */
export type ScriptType =
  | "deep" | "easy" | "funny" | "science" | "emotional" | "motivation"
  | "lesson" | "mystery" | "scary" | "exciting" | "surprise";

/** An older engine would leave out a type it does not know without a word, so it is asked first. */
export async function checkScriptTypes(wanted: ScriptType[]): Promise<void> {
  const old = "This shorts engine does not know the script type you chose yet. Restart the shorts engine, or choose no type, then try again.";
  const res = await fetch(`${BASE}/api/cartoon/script-types`);
  if (res.status === 404) throw new Error(old);
  if (!res.ok) throw new Error(`The shorts engine answered ${res.status}.`);
  const { types } = (await res.json()) as { types: string[] };
  if (wanted.some((one) => !types.includes(one))) throw new Error(old);
}

export const writeCartoonScript = (body: {
  style?: FilmStyle;
  look?: LessonLook;
  idea: string;
  seconds: number;
  language: string;
  /** Whose way the story is told: this channel's character, or the skill's own. */
  formula?: Formula;
  /** The formula itself, when somebody wrote it. */
  own?: OwnFormula;
  /** Something to promote in the story, with any formula. */
  promo?: Promo;
  /** What type of script to write, when one was chosen. */
  scriptTypes?: ScriptType[];
  /** A voice for each person who talks. Only the `test` formula has any. */
  voices?: RoleVoices;
  /** The channel's standing character. Empty means the engine's default. */
  character?: string;
  /** What they look like, in the person's words. Empty means the default look. */
  appearance?: string;
  /** One particular drawing from the list of them, by id. */
  cast?: string;
}, hold?: Hold) => waitFor<CartoonScript>("/api/cartoon/script", body, hold);

/** One frame of the main character, drawn with the film's own kit. */
export interface CharacterPreview {
  /** Which drawing in the list; absent for the usual look. */
  id?: string;
  name: string;
  /** The words it was drawn from; empty for the usual look. */
  appearance: string;
  /** A data URL. */
  image: string;
}

/** Somebody drawn before, kept to be chosen from. */
export interface CastEntry {
  id: string;
  /** May be empty: they were drawn without one. */
  name: string;
  /** Empty only for one drawn before the words were kept. */
  appearance: string;
  created: number;
}

/**
 * `usual` is the channel's own man, who is always there. His address never
 * changes, so a window left open keeps showing his old picture: raise `v` when
 * his 3D look is redrawn.
 */
export const castImage = (id: string, style: FilmStyle = "toon") =>
  `${BASE}/api/cast/${encodeURIComponent(id)}/image${style === "toon" ? "" : `?style=${style}${style === "toon3d" ? "&v=2" : ""}`}`;

export async function getCast(style: FilmStyle = "toon"): Promise<CastEntry[]> {
  const res = await fetch(`${BASE}/api/cast?style=${style}`);
  if (!res.ok) throw new Error(`The engine answered ${res.status}.`);
  const got = (await res.json()) as { items: CastEntry[] };
  // An engine from before 3D cartoons sends the Cartoon page's people, who are not this page's.
  if (style === "toon3d" && got.items.some((one) => !one.id.startsWith("round-"))) throw new Error("The shorts engine is an older version. Restart it to see the 3D characters.");
  return got.items;
}

/** The voices whose name, group or description has these words, found by the engine. */
export async function searchVoices(text: string): Promise<ShortsVoice[]> {
  const res = await fetch(`${BASE}/api/voices?q=${encodeURIComponent(text)}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `The engine answered ${res.status}.`);
  const got = (await res.json()) as ShortsVoice[] | { items: ShortsVoice[] };
  // An engine started before it could search sends every voice, as it always did.
  if (Array.isArray(got)) throw new Error("Restart the shorts engine to search.");
  return got.items;
}

/**
 * The characters whose name or description has these words, found by the engine.
 *
 * `usual` is whether the channel's own man is one of them; he is not in the
 * list. An engine started before it could search sends everybody and does not
 * say, and that is not an answer to show as one.
 */
export async function searchCast(text: string, style: FilmStyle = "toon"): Promise<{ items: CastEntry[]; usual: boolean }> {
  const res = await fetch(`${BASE}/api/cast?style=${style}&q=${encodeURIComponent(text)}`);
  if (!res.ok) throw new Error(`The engine answered ${res.status}.`);
  const got = (await res.json()) as { items: CastEntry[]; usual?: boolean };
  if (got.usual === undefined) throw new Error("Restart the shorts engine to search.");
  return { items: got.items, usual: got.usual };
}

export async function renameCast(id: string, name: string): Promise<CastEntry> {
  const res = await fetch(`${BASE}/api/cast/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
  return (await res.json()) as CastEntry;
}

/** For good. Films already made have a copy of their own and are not touched. */
export async function deleteCast(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/cast/${encodeURIComponent(id)}`, { method: "DELETE" });
  // Already gone is what was asked for.
  if (!res.ok && res.status !== 404) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

/**
 * Draw the main character once, to look at before making a film with them.
 *
 * The design is kept by the engine, so the film uses the one shown here.
 * `again` designs another from the same words. The first one stays in the list.
 */
export const previewCharacter = async (body: {
  style?: FilmStyle;
  character?: string;
  appearance?: string;
  /** One particular drawing from the list of them, by id. */
  cast?: string;
  again?: boolean;
  /** One picture to draw them from, as a data URL. The answer's `appearance` is what was seen in it. */
  pictures?: string[];
}): Promise<CharacterPreview> => {
  try {
    const got = await waitFor<CharacterPreview>("/api/cartoon/character", body);
    // One from before pictures leaves it out, and says only what it drew without it.
    if (body.pictures?.length && !got.id) throw new Error("The shorts engine is an older version. Restart it, then try again.");
    return got;
  } catch (e) {
    // An engine started before this existed has no such address.
    if (/answered 404|Route POST|Not Found/i.test((e as Error).message))
      throw new Error("The shorts engine is an older version. Restart it, then try again.");
    throw e;
  }
};

export const startCartoon = (body: {
  style?: FilmStyle;
  look?: LessonLook;
  idea: string;
  seconds: number;
  script?: string;
  title?: string;
  /** What the script is written in and the picture drawn to. */
  language: string;
  /**
   * Every language a video is wanted in, that one included and first. The
   * engine draws the first and speaks the rest over its frames.
   */
  languages?: string[];
  /** Whose way the story is told: this channel's character, or the skill's own. */
  formula?: Formula;
  /** The formula itself, when somebody wrote it. */
  own?: OwnFormula;
  /** Something to promote in the story, with any formula. */
  promo?: Promo;
  /** What type of script to write, when one was chosen. */
  scriptTypes?: ScriptType[];
  /** A voice for each person who talks. Only the `test` formula has any. */
  voices?: RoleVoices;
  /**
   * Who the film is about: the channel's standing character, by name.
   *
   * A name only. Empty means the engine's own default character.
   */
  character?: string;
  /**
   * What they look like. Empty means the default look; the same words always
   * give the same drawing, from one film to the next.
   */
  appearance?: string;
  /** One particular drawing from the list of them, by id. */
  cast?: string;
  /** How loud the music and effects sit under the voice. */
  music?: MusicLevel;
  /** Burn the spoken words into the picture, pop-and-highlight. On by default. */
  captions?: boolean;
  /**
   * Where they sit: along the bottom, above the phone's own interface, or
   * across the middle. Chosen before the film is drawn, because the picture
   * is composed to keep that strip clear.
   */
  captionsAt?: "bottom" | "middle";
  /** 9:16, 16:9 or both. With both it is drawn tall, then again wide. */
  shapes?: Shape[];
  /**
   * A folder of your own for a copy of each finished video, one folder per
   * video under its own title — in its own language, for a film made in more
   * than one. Empty means the library only.
   */
  saveTo?: string;
  voice: { key: string; style?: string; energy?: number; pace?: string; mastering?: string };
}) => post<{ jobId: string }>("/api/cartoon", body);

/**
 * A cartoon that was cut off part way through and can be carried on.
 *
 * Not a film yet. The only useful thing to do with one is resume it, so the
 * page shows these apart from the library rather than among finished videos.
 */
export interface UnfinishedCartoon {
  id: string;
  title: string;
  /**
   * `animation` is the expensive stage — the world and every frame of it.
   * `languages` means the film is drawn and saved and only a re-spoken
   * version is left, which is minutes rather than an hour.
   */
  stage: "animation" | "languages";
  /** What it has cost so far, across every attempt. */
  spent?: Spent;
  /** Not all spoken yet, so its length and frames are not known. */
  voiced?: false;
  /** The language the picture was cut to. */
  language: string;
  /** Every other language asked for, and those already made. */
  extras: string[];
  done: string[];
  script: string;
  seconds: number;
  /** How many frames the finished film needs, and how many exist. */
  frames: number;
  drawn: number;
  /** What the work folder weighs, which is what discarding would free. */
  bytes: number;
  created: number;
  updated: number;
  /** Why it stopped last time. */
  stopped?: {
    /**
     * `paused` is the one the person chose. It is kept apart from the other
     * two because it is the only one that is not a problem: nothing failed,
     * nothing needs explaining, and the engine must never carry it on by
     * itself — that is the whole meaning of putting something down.
     */
    why: "limit" | "paused" | "other";
    at: number;
    /** When the allowance comes back, if the CLI said so. */
    resets?: number;
    said: string;
  };
  /**
   * When the engine will carry this on by itself, or 0 for never.
   *
   * Worked out by the engine rather than here on purpose: it is a policy —
   * a grace period, a backoff for a refusal that named no time, a cap on how
   * many times a film that keeps breaking may be retried — and a page that
   * computed its own answer would end up disagreeing with the engine about
   * when something is going to happen.
   */
  resumeAt?: number;
  /** It is on the queue right now, picked up by the engine itself. */
  running?: boolean;
}

/**
 * A list of cartoon ideas that is part way through.
 *
 * Ten cartoons is twenty hours of drawing across several allowance windows,
 * so the list outlives any one run of the engine: the films already made are
 * films, the one that was drawing keeps its own frames, and the ideas nobody
 * has started are still a list of ideas.
 */
export interface UnfinishedBatch {
  id: string;
  title: string;
  ideas: {
    idea: string;
    film?: string;
    state: "waiting" | "done" | "failed";
    title?: string;
    why?: string;
  }[];
  /** How many are still to make, and how many are finished. */
  left: number;
  made: number;
  created: number;
  updated: number;
  stopped?: UnfinishedCartoon["stopped"];
  resumeAt?: number;
  running?: boolean;
}

export interface UnfinishedCartoons {
  /** Whether the engine carries stopped films on by itself. */
  auto: boolean;
  items: UnfinishedCartoon[];
  batches: UnfinishedBatch[];
}

export const getUnfinishedCartoons = (style: FilmStyle = "toon"): Promise<UnfinishedCartoons> =>
  fetch(`${BASE}/api/cartoons/unfinished?style=${style}`).then(async (r) => {
    // An engine from before this existed has no such route, and an empty list
    // is the honest answer: there is nothing it could offer to carry on.
    if (!r.ok) return { auto: false, items: [], batches: [] };
    const got = (await r.json()) as Partial<UnfinishedCartoons> & { style?: FilmStyle };
    // One from before 3D explainers sends the cartoons, which are not this page's to carry on or discard.
    if (tooOld(style, got)) return { auto: false, items: [], batches: [] };
    // An engine from between the two also answers, with only half of this.
    return { auto: got.auto ?? false, items: got.items ?? [], batches: got.batches ?? [] };
  });

/**
 * Turn carrying-on-by-itself on or off.
 *
 * Kept by the engine rather than in this window, because what it governs
 * happens while the window is shut — that is the whole point of it.
 */
export const setAutoResume = (on: boolean) =>
  post<{ on: boolean }>("/api/cartoons/auto", { on });

/**
 * A list of ideas, a cartoon each.
 *
 * Everything but the idea is shared, which is why this takes the same
 * settings as one cartoon: ten films from one form, with no script to read on
 * the way — that step is the one thing a list gives up.
 */
export interface CartoonIdea {
  idea: string;
  /**
   * The script, if it was written and read before the list started.
   *
   * Optional, and that is the point: a list can be started from bare ideas
   * and let each script be written as its turn comes, or the scripts can be
   * read and edited first and handed over finished. The script is the timing
   * — every frame is cut to the spoken length of it — so it is the last cheap
   * moment to change anything about a film.
   */
  script?: string;
  /** The title that came with that script. */
  title?: string;
  /** Whose way the story is told: this channel's character, or the skill's own. */
  formula?: Formula;
  /** The formula itself, when somebody wrote it. */
  own?: OwnFormula;
  /** What is promoted in it. */
  promo?: Promo;
  /** Its people's voices, when they are not the rest of the list's. */
  voices?: RoleVoices;
  /** What that script calls the main character, when the list says another name now. */
  character?: string;
}

/** The ideas that are films now. None from an engine too old to say. */
export const getIdeasMade = (style: FilmStyle = "toon"): Promise<string[]> =>
  fetch(`${BASE}/api/cartoons/made?style=${style}`).then(async (r) => (r.ok ? ((await r.json()) as { ideas: string[] }).ideas : []));

export const startCartoonBatch = (body: {
  style?: FilmStyle;
  look?: LessonLook;
  ideas: CartoonIdea[];
  seconds: number;
  language: string;
  languages?: string[];
  /** Whose way the story is told: this channel's character, or the skill's own. */
  formula?: Formula;
  /** The formula itself, when somebody wrote it. */
  own?: OwnFormula;
  /** Something to promote in the story, with any formula. */
  promo?: Promo;
  /** What type of script to write, when one was chosen. */
  scriptTypes?: ScriptType[];
  /** A voice for each person who talks. Only the `test` formula has any. */
  voices?: RoleVoices;
  character?: string;
  appearance?: string;
  /** One particular drawing from the list of them, by id. */
  cast?: string;
  music?: MusicLevel;
  captions?: boolean;
  captionsAt?: "bottom" | "middle";
  /** 9:16, 16:9 or both. With both it is drawn tall, then again wide. */
  shapes?: Shape[];
  saveTo?: string;
  voice: { key: string; style?: string; energy?: number; pace?: string; mastering?: string };
}) => post<{ jobId: string }>("/api/cartoons/batch", body);

/** Carry a list on from where it stopped. Nothing is sent; see the API. */
export const resumeCartoonBatch = (id: string) =>
  post<{ jobId: string }>(`/api/cartoons/batch/${encodeURIComponent(id)}/resume`, {});

/** Throw the rest of a list away. Films that finished stay finished. */
export async function discardCartoonBatch(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/cartoons/batch/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

/**
 * Carry one on. Nothing is sent: every choice the film was made from is
 * already on disk, and a half-drawn film must be finished to the voice it was
 * drawn to rather than to whatever the form happens to say now.
 */
export const resumeCartoon = (id: string) =>
  post<{ jobId: string }>(`/api/cartoon/${encodeURIComponent(id)}/resume`, {});

/** Draw a finished one again in 16:9. Its script, voice and sound are kept, and no tokens are spent. */
export const makeCartoonWide = (id: string) =>
  post<{ jobId: string }>(`/api/cartoon/${encodeURIComponent(id)}/wide`, {});

/** New covers for a finished film, in every language and shape it has. Claude writes the few words on them. */
export const makeCartoonCover = (id: string) =>
  post<{ jobId: string }>(`/api/cartoon/${encodeURIComponent(id)}/cover`, {});

/** Who speaks in a finished film now. `people` are the ones besides the narrator. */
export interface CartoonVoices {
  versions: { id: string; language?: string; voice: string }[];
  people: { key: string; name: string; voice: string }[];
}
export const cartoonVoices = async (id: string): Promise<CartoonVoices> => {
  const res = await fetch(`${BASE}/api/cartoon/${encodeURIComponent(id)}/voice`);
  const got = (await res.json().catch(() => ({}))) as CartoonVoices & { error?: string };
  if (!res.ok) throw new Error(got.error || `The engine answered ${res.status}.`);
  return got;
};

export interface Revoice {
  voice: { key: string };
  /** By person. */
  voices: Record<string, string>;
  /** The languages to change, by id. */
  versions: string[];
}
/** Speak a finished one again with another voice. Nothing is drawn or written, and no tokens are spent. */
export const revoiceCartoon = (id: string, ask: Revoice) =>
  post<{ jobId: string }>(`/api/cartoon/${encodeURIComponent(id)}/voice`, ask);

/** Throw an unfinished one away, frames and all. */
export async function discardCartoon(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/cartoon/${encodeURIComponent(id)}/unfinished`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

export async function deleteCartoon(id: string): Promise<void> {
  const res = await fetch(`${BASE}/api/cartoon/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error || `The engine answered ${res.status}.`);
  }
}

export const cartoonPath = (file: string) =>
  fetch(`${BASE}/api/cartoons/${encodeURIComponent(file)}/path`).then(async (r) => {
    if (!r.ok) throw new Error(`The engine could not find ${file}.`);
    return (await r.json()) as { path: string };
  });
