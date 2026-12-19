/**
 * Where the burnt-in captions sit — and what to do about the switch that,
 * until now, did nothing.
 *
 * The Position control on Shorts and Batch has always offered Middle and
 * Bottom, and the Pop style — the one both pages ship with — ignored it
 * completely: it pinned its own line, measured off a reference video, near
 * the bottom of the frame. So the sheet has been reporting "Middle" over
 * videos whose captions are at the bottom, for every Pop video ever made
 * here.
 *
 * The style honours the setting now. That leaves one problem: the saved
 * value is "middle" for anybody who never touched it, so switching it on
 * would move the captions of the next video into the middle of the picture
 * without anyone asking for it. A saved "middle" is therefore read once as
 * "bottom" while the style is Pop, and written back — the switch starts out
 * saying what that person's videos actually look like, and from then on it
 * does what it says.
 *
 * The cost is somebody who chose Middle for the Minimal style and then moved
 * to Pop: they get Bottom and have to choose again. The alternative is moving
 * captions on people without telling them, which is worse.
 */

export type CaptionPlace = "middle" | "bottom";

const read = (key: string): unknown => {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? undefined : JSON.parse(stored);
  } catch {
    return undefined;
  }
};

export function keptPlace(page: "shorts" | "batch"): CaptionPlace {
  const saved = read(`${page}.capPosition`);
  if (saved !== "middle" && saved !== "bottom") return "bottom";
  if (saved === "bottom") return "bottom";
  // "middle", which did nothing under the style that ignored it.
  if (read(`${page}.capStyle`) !== "pop") return "middle";
  try {
    localStorage.setItem(`${page}.capPosition`, JSON.stringify("bottom"));
  } catch {
    /* storage off: the value below still holds for this session */
  }
  return "bottom";
}
