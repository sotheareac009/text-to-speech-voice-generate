/**
 * Facebook and TikTok, posted through a browser the engine drives.
 *
 * YouTube is an API away: Google lets somebody upload to their own channel on
 * the strength of their own sign-in. Neither of these does — both gate
 * uploading behind an app review with a business verification behind it,
 * which is a project rather than a button. So the engine opens a real browser
 * window, signed in as whoever is signed in, and uses the page a person would
 * use. The window stays visible: it is the person's own account, and it is
 * where they choose which Page or account to post as.
 *
 * Everything here is a thin client for `server/social` in the engine.
 */

const BASE = "http://127.0.0.1:8787";

export type Platform = "facebook" | "tiktok";

export interface SocialPlatform {
  key: Platform;
  label: string;
  /** How much caption the platform keeps. */
  captionMax: number;
  /** The scheduling window it is generally said to allow, in milliseconds. */
  soonest: number;
  furthest: number;
  /** Whether a signed-in browser profile exists on this machine. */
  signedIn: boolean;
  /** Whether its window is open right now. */
  open: boolean;
}

export interface SocialState {
  platforms: SocialPlatform[];
  busy: boolean;
}

/** `unsure` means the button was pressed and the site never confirmed it. */
export type TargetState = "waiting" | "going" | "done" | "unsure" | "failed" | "stopped";

/** One video on its way to one platform. */
export interface Target {
  file: string;
  platform: Platform;
  caption: string;
  at?: number;
  state: TargetState;
  /** Where it has got to, in a few words. */
  step: string;
  /** Why it failed, or what it said when it worked. */
  why?: string;
  /** A picture of the page at the moment it stopped. */
  shot?: string;
  /** Every way the missing thing was looked for — for fixing the selector. */
  tried?: string[];
}

export interface SocialRun {
  id: string;
  started: number;
  status: "running" | "done" | "stopped" | "none";
  lines: string[];
  targets: Target[];
}

async function ask<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `The engine answered ${res.status}.`);
  return data as T;
}

export const socialState = () => ask<SocialState>("/api/social/state");

/**
 * Open a platform's window.
 *
 * Nothing is typed or clicked in it — it goes to the platform's home page and
 * stops. Signing in, and switching to the right Page or account, happen there
 * by hand. The session is kept, so this is a once-in-a-while thing.
 */
export const socialOpen = (platform: Platform) =>
  ask<{ ok: true }>("/api/social/open", { platform });

/** Shut the window. The session stays signed in. */
export const socialClose = (platform: Platform) =>
  ask<{ ok: true }>("/api/social/close", { platform });

/** Forget the account entirely: the browser profile is deleted. */
export const socialForget = (platform: Platform) =>
  ask<{ ok: true }>("/api/social/forget", { platform });

/**
 * Start a posting run.
 *
 * `times` is one epoch-millisecond moment per post, in the same order, or
 * left out to post them now. The page has the clock and the time zone; the
 * engine turns each moment into the date and time boxes the platform wants.
 */
export const socialPublish = (body: {
  posts: { file: string; title: string; description: string }[];
  platforms: Platform[];
  times?: number[];
  aiLabel?: boolean;
}) => ask<{ runId: string }>("/api/social/publish", body);

/** How the run is going. Asked for about once a second while one is on. */
export const socialRun = () => ask<SocialRun>("/api/social/run");

export const socialStop = () => ask<{ stopping: boolean }>("/api/social/stop");

/** The picture of a page where a run stopped. */
export const shotUrl = (file: string) => `${BASE}/social-shots/${file}`;
