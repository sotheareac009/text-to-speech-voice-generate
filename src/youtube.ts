/**
 * Publishing a finished short to YouTube.
 *
 * Everything secret stays in Rust: this file asks for an upload by account id
 * and file path and gets back a video id. No token ever reaches this window —
 * see src-tauri/src/youtube/.
 */

import { withoutNames } from "./castVoices.ts";
import { invoke } from "@tauri-apps/api/core";

import type { CartoonItem, ShortVideo } from "./shortsApi";

/** A connected account, as the account card shows it. Never carries a token. */
export interface YoutubeAccount {
  id: string;
  name: string;
  email: string | null;
  avatar: string | null;
  /** The channel this login uploads to, resolved when it was connected. */
  channel: string | null;
  channel_avatar: string | null;
}

export interface YoutubeDesk {
  /**
   * False when there is no Google client id, typed in Settings or built in,
   * which means signing in is impossible rather than merely not done yet. The
   * panel says so instead of showing a button that cannot work.
   */
  configured: boolean;
  accounts: YoutubeAccount[];
}

export type Privacy = "public" | "unlisted" | "private";

export interface Posted {
  id: string;
  url: string;
  /**
   * Who can see it, as YouTube reported it back — not as it was asked for.
   *
   * These differ while the Google Cloud project behind the sign-in has not
   * passed YouTube's API audit: until then YouTube forces every upload made
   * through the API to `private`, whatever the request said. The panel shows
   * the difference rather than letting anyone believe a video went out public.
   */
  privacy: Privacy | string;
  /**
   * When YouTube will make it public, when it was scheduled — the ISO 8601
   * time that was actually sent. Absent on an ordinary upload.
   *
   * A scheduled video is `private` until its moment arrives, so without this
   * the row could only say "published as private", which is true and tells
   * nobody what is going to happen.
   */
  publishAt?: string;
}

export const youtubeDesk = () => invoke<YoutubeDesk>("youtube_desk");

/** Opens Google's own account chooser in the real browser. */
export const youtubeConnect = () => invoke<YoutubeAccount>("youtube_connect");

export const youtubeForget = (accountId: string) =>
  invoke<void>("youtube_forget", { accountId });

export const youtubeUpload = (body: {
  accountId: string;
  filePath: string;
  title: string;
  description: string;
  privacy: Privacy;
  /**
   * The answer to YouTube's "Is this video made for kids?".
   *
   * YouTube asks on every upload and will not take one without an answer, so
   * this is always sent rather than left to the channel's default. It is a
   * declaration under COPPA, not a display setting — which is why the panel
   * shows it as a control rather than deciding on its own.
   */
  madeForKids: boolean;
  /**
   * YouTube's altered-or-synthetic-content disclosure — the one that puts an
   * "Altered or synthetic content" label under the video.
   *
   * `status.containsSyntheticMedia`, documented from 30 October 2024. It is
   * not reliably read back by `videos.list`, so what the panel sent is the
   * only record of it this app has; the finished row shows it for that reason.
   */
  madeWithAi: boolean;
  /**
   * When YouTube should make it public, in epoch milliseconds.
   *
   * Left out, the video goes up at `privacy` straight away. Given, it goes
   * up private and YouTube publishes it at that instant — and `privacy` is
   * ignored, because YouTube honours a publish time only on a private video.
   *
   * Milliseconds rather than a written date on purpose: the page has the
   * clock and the time zone, so it is the only side that can turn "nine on
   * Tuesday morning" into an instant without guessing whose Tuesday.
   */
  publishAt?: number;
  /** Named back in each progress event, so a batch can tell its rows apart. */
  tag: string;
}) => invoke<Posted>("youtube_upload", body);

/** How far one upload has got. Arrives on the `youtube://progress` event. */
export interface Climb {
  tag: string;
  sent: number;
  total: number;
}

/* ── what to publish it as ──────────────────────────────────────────────── */

export interface Draft {
  title: string;
  description: string;
}

/**
 * What the panel needs to know of a video, whichever page made it.
 *
 * A short brings the caption and hashtags its script writer saved with it; a
 * cartoon has neither, so it brings a draft of its own.
 */
export type Publishable = Pick<ShortVideo, "file" | "title" | "seconds" | "bytes" | "language" | "set"> & {
  request?: ShortVideo["request"];
  draft?: Draft;
  /** Which of the engine's folders the file is in. A short's, unless said. */
  from?: "cartoons";
  /** The film this is one language or shape of. A short says it with `set`. */
  film?: string;
};

/** The videos put together by film, in the order they came. */
export function byFilm(videos: Publishable[]): Publishable[][] {
  const films = new Map<string, Publishable[]>();
  for (const video of videos) {
    const key = video.film ?? video.set ?? video.file;
    films.set(key, [...(films.get(key) ?? []), video]);
  }
  return [...films.values()];
}

/** YouTube's own limits, so the fields can count down to them honestly. */
export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 5000;

/**
 * More than fifteen and YouTube ignores every hashtag in the description, so
 * the cap is not cosmetic — going over throws away the ones that mattered.
 */
const MOST_TAGS = 15;

/**
 * Turn whatever a hashtag was written as into one YouTube accepts.
 *
 * The script writer returns them in several shapes — `"#saving"`, `"saving"`,
 * sometimes `"save money"` — and a hashtag with a space in it ends at the
 * space, which silently turns one tag into a tag plus a loose word.
 */
function hashtag(raw: string): string {
  const body = raw
    .replace(/^#+/, "")
    // Khmer is written with invisible breaks between words; a tag has none.
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    // Keep letters and digits in any script, so Khmer tags survive. Everything
    // that would end the tag early goes.
    .replace(/[\s#.,/\\'"!?;:()[\]{}<>|@&%$^*+=~`]+/gu, "");
  return body ? `#${body}` : "";
}

/**
 * The title and description to publish a short as, worked out from what it was
 * made of.
 *
 * Nothing here is invented: the engine's script writer already produced a
 * title, a caption and hashtags for this exact video and saved them beside it,
 * so this reads them back rather than asking a model again. When a video was
 * made before that was saved, its own title is all there is and the
 * description comes out as the `#Shorts` tag alone, for the person to write
 * over — a tag that is always true is a better starting point than an empty
 * box that looks like something failed.
 *
 * `#Shorts` goes last. YouTube decides what is a Short from the shape and
 * length of the film — these are 1080×1920 and under a minute, so they
 * qualify on their own — which leaves the tag as a hint to people rather than
 * to YouTube, and the script's own tags are the ones worth showing first.
 */
export function draftFor(video: Publishable): Draft {
  if (video.draft) return video.draft;
  const script = video.request?.script;
  const title = (script?.title || video.title || "").trim();

  const tags: string[] = [];
  for (const raw of script?.hashtags ?? []) {
    const tag = hashtag(raw);
    if (tag && !tags.some((had) => had.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  if (!tags.some((tag) => tag.toLowerCase() === "#shorts")) tags.push("#Shorts");

  const caption = (script?.caption || "").trim();
  const line = tags.slice(0, MOST_TAGS).join(" ");
  const description = [caption, line].filter(Boolean).join("\n\n");

  return {
    title: title.slice(0, TITLE_MAX),
    description: description.slice(0, DESCRIPTION_MAX),
  };
}

/** The name in the spelling a language uses: "Pu Mao (ពូម៉ៅ)" is two. */
function nameIn(name: string, language?: string): string {
  const both = /^(.*?)\s*\((.+)\)\s*$/.exec(name.trim());
  if (!both) return name.trim();
  const khmer = /[\u1780-\u17ff]/;
  const [, one, two] = both;
  return language === "Khmer" ? (khmer.test(two) ? two : one) : khmer.test(two) ? one : two;
}

/**
 * What to publish a cartoon as.
 *
 * Its script is a story and nothing else, with no caption or hashtags beside
 * it, so the description is the story's own opening: it is written to make
 * somebody watch, and it is already in the language of the film. Two sentences
 * at most, because further in is where the ending is.
 */
export function cartoonForYoutube(item: CartoonItem, usual: string, kind = "Cartoon"): Publishable {
  const lines = withoutNames(item.script ?? "").match(/[^។៕.!?]+[។៕.!?]+["”’»]?/g) ?? [];
  const opening = lines.slice(0, 2).map((line) => line.trim()).join(" ");
  const tags = [
    nameIn(item.request?.character?.trim() || usual, item.language),
    item.language ?? "",
    kind,
    "Animation",
    // YouTube counts only upright and square videos as Shorts.
    item.shape === "wide" ? "" : "Shorts",
  ]
    .map(hashtag)
    .filter((tag, at, all) => tag && all.indexOf(tag) === at);
  return {
    file: item.file,
    title: item.title,
    seconds: item.seconds,
    bytes: item.bytes,
    language: item.shape === "wide" ? [item.language, "16:9"].filter(Boolean).join(" · ") : item.language,
    from: "cartoons",
    draft: {
      title: item.title.trim().slice(0, TITLE_MAX),
      description: [opening, tags.join(" ")].filter(Boolean).join("\n\n").slice(0, DESCRIPTION_MAX),
    },
  };
}

/** The list a cartoon was made in, and where it stood in it. Nothing for one made alone. */
const inList = (id: string) => {
  const [, list, nth] = /^([0-9a-f]{16})-(\d+)$/.exec(id) ?? [];
  return list ? { list, nth: Number(nth) } : undefined;
};

/**
 * Every cartoon from the same list of ideas, in the order they were asked for.
 *
 * A list numbers its films after its own id, "a012…-1", "a012…-2". The other
 * languages of a film are numbered too, but they are inside it, in `also`.
 */
export function sameList(item: CartoonItem, all: CartoonItem[]): CartoonItem[] {
  const list = inList(item.id)?.list;
  if (!list) return [item];
  return all.filter((one) => inList(one.id)?.list === list).sort((a, b) => inList(a.id)!.nth - inList(b.id)!.nth);
}

/** A page of the library with the films of one list put together, where the newest of them is. */
export function byList(items: CartoonItem[]): CartoonItem[][] {
  const seen = new Set<string>();
  return items.flatMap((item) => {
    if (seen.has(item.id)) return [];
    const together = sameList(item, items);
    for (const one of together) seen.add(one.id);
    return [together];
  });
}
