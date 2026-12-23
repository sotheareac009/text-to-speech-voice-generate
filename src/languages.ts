/** The languages a video can be spoken in, Khmer first: it is what this studio is for. */
export const LANGUAGES = ["Khmer", "English", "Vietnamese", "French", "Chinese"];

/**
 * A remembered choice without the languages that are no longer offered.
 *
 * One of those would stay switched on with nothing on the page to turn it off.
 */
export function offered(kept: string[], from: string[] = LANGUAGES): string[] {
  const got = kept.filter((one) => from.includes(one));
  return got.length ? got : [from[0]];
}
