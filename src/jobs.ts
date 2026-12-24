/**
 * What is being made, wherever in the app the person happens to be.
 *
 * Each page follows its own job. This only keeps count of them for the
 * sidebar, and says so in the corner when one ends.
 */

import { eventsUrl } from "./shortsApi.ts";

export interface Toast {
  id: number;
  page: string;
  kind: "done" | "failed" | "paused";
  title: string;
  body: string;
}

export interface Jobs {
  /** How many jobs each page has going. */
  running: Record<string, number>;
  /** Newest last. */
  toasts: Toast[];
}

let now: Jobs = { running: {}, toasts: [] };
let showing = "";
let count = 0;
const heard = new Set<() => void>();
const set = (next: Partial<Jobs>) => {
  now = { ...now, ...next };
  for (const tell of heard) tell();
};

export const getJobs = () => now;
export const onJobs = (tell: () => void) => {
  heard.add(tell);
  return () => void heard.delete(tell);
};

/** The page on screen. Going to one is having seen its news. */
export function atPage(page: string) {
  showing = page;
  if (now.toasts.some((t) => t.page === page)) set({ toasts: now.toasts.filter((t) => t.page !== page) });
}

export const dismiss = (id: number) => set({ toasts: now.toasts.filter((t) => t.id !== id) });

/** Stopped by hand: they know. */
const BY_HAND = /cancel|abort|stopped by you/i;

export interface Work {
  done: (body?: string) => void;
  failed: (why: string) => void;
  paused: (why: string) => void;
  /** Not counted as going while it is paused on its own page. */
  rest: (on: boolean) => void;
  /** Over, with nothing to say about it. */
  drop: () => void;
}

/**
 * Something started on a page. Ends once, whichever way is called first.
 *
 * `small` work, a line spoken again or a script written, is only worth an
 * alert to somebody who has gone elsewhere.
 */
export function begin(page: string, name: string, small = false): Work {
  let open = true;
  let resting = false;
  const step = (by: number) => set({ running: { ...now.running, [page]: Math.max(0, (now.running[page] ?? 0) + by) } });
  step(1);
  const end = (kind?: Toast["kind"], title = "", body = "") => {
    if (!open) return;
    open = false;
    if (!resting) step(-1);
    if (!kind || (showing === page && (small || kind === "paused"))) return;
    set({ toasts: [...now.toasts, { id: ++count, page, kind, title, body }].slice(-4) });
  };
  return {
    done: (body) => end("done", `${name} is ready`, body),
    failed: (why) => (BY_HAND.test(why) ? end() : end("failed", `${name} did not finish`, why)),
    paused: (why) => end("paused", `${name} is paused`, why),
    rest: (on) => {
      if (!open || on === resting) return;
      resting = on;
      step(on ? -1 : 1);
    },
    drop: () => end(),
  };
}

/** What was made, from a job's answer: its title, or how many there are. */
export function madeIn(result: unknown): string {
  const got = (result ?? {}) as {
    title?: string;
    videos?: { title?: string }[];
    films?: { title?: string }[];
    failed?: unknown[];
  };
  const all = got.videos ?? got.films;
  const missed = got.failed?.length ? `${got.failed.length} did not come out.` : "";
  if (!all) return got.title ?? "";
  const made = all.length === 1 ? (all[0].title ?? "") : `${all.length} videos.`;
  return [made, missed].filter(Boolean).join(" ");
}

const LOST =
  "The engine stopped or was restarted, so this can no longer be followed. Anything it finished is in the library.";

/**
 * A job's event stream, for a page to listen to as it always has.
 *
 * `keeps` is for a page that carries on by itself when the stream is gone for
 * good. For the others that is reported as an error, or they would go on
 * saying "working" about a job nobody is doing.
 */
export function follow(
  jobId: string,
  page: string,
  name: string,
  { small = false, keeps }: { small?: boolean; keeps?: (work: Work) => void } = {},
): EventSource {
  const source = new EventSource(eventsUrl(jobId));
  const work = begin(page, name, small);
  let closed = false;
  const close = source.close.bind(source);
  source.close = () => {
    closed = true;
    close();
    // After the page's own handler, so an ending it reports comes first.
    setTimeout(work.drop);
  };
  const read = (e: Event) => {
    const raw = (e as MessageEvent).data;
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as { error?: string };
    } catch {
      return { error: String(raw) };
    }
  };
  source.addEventListener("done", (e) => work.done(madeIn(read(e))));
  source.addEventListener("paused", (e) => work.paused(read(e)?.error ?? ""));
  source.addEventListener("error", (e) => {
    const said = read(e);
    if (said) return work.failed(said.error ?? "");
    const gone = source.readyState === EventSource.CLOSED;
    // Once the page has had its turn: some give up at the first dropped
    // connection, some wait for it to come back.
    queueMicrotask(() => {
      if (closed) work.failed(LOST);
      else if (gone && keeps) keeps(work);
      else if (gone) source.dispatchEvent(new MessageEvent("error", { data: JSON.stringify({ error: LOST }) }));
    });
  });
  return source;
}
