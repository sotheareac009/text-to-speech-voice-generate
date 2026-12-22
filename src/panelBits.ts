/**
 * The small things both publishing panels need.
 *
 * There are two of them — YouTube through its API, Facebook and TikTok
 * through a browser — and they show the same rows: a still, a length, a
 * caption box that fits its text. Shared from here so the two cannot drift
 * into looking like different apps.
 */

import { cartoonUrl, videoUrl } from "./shortsApi";

/**
 * Grow a description box to its text.
 *
 * A caption and its hashtag line are two paragraphs, and Khmer wraps long:
 * any fixed height clips the tags half-way through, which looks like the
 * field is broken. Measuring beats guessing — `max-height` in the stylesheet
 * is what stops a very long one running off the page.
 */
export function grow(box: HTMLTextAreaElement | null) {
  if (!box) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight}px`;
}

/** 165 seconds reads as 2:45, the way a video's length is written everywhere. */
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/**
 * A still from the film, without asking anything to make one.
 *
 * `#t=` is a media fragment: WebKit seeks there while loading metadata and
 * paints that frame, which turns a `<video>` that would otherwise sit black
 * until played into a real thumbnail. Just past the start, so it lands after
 * any fade-in rather than on it.
 */
export const stillOf = (file: string, from?: "cartoons") =>
  `${from === "cartoons" ? cartoonUrl(file) : videoUrl(file)}#t=0.6`;
