/**
 * What a rendered video looks like, as lists the pages can show.
 *
 * Shorts and Batch make the same kind of video with the same engine, and
 * each kept its own copy of these — two identical picture lists and two
 * caption lists that had already drifted apart on the transitions, where
 * Batch offered six of the engine's eleven because its options were typed
 * out by hand in the markup.
 */

export const IMAGE_STYLES = [
  { key: "cinematic documentary photography, warm light", label: "Documentary" },
  { key: "cinematic film still, shallow depth of field, dramatic light", label: "Cinematic" },
  { key: "anime illustration, vivid colours, detailed background", label: "Anime" },
  { key: "3D render, soft studio light, octane", label: "3D" },
  { key: "photorealistic photograph, natural light, 50mm", label: "Photo" },
  { key: "minimal flat illustration, two colours, lots of negative space", label: "Minimal" },
];
export const CAPTION_STYLES = [
  { key: "pop", label: "Pop + highlight" },
  { key: "minimal", label: "Minimal" },
  { key: "boxed", label: "Boxed" },
] as const;
/**
 * What happens between one scene and the next.
 *
 * The same names the engine knows; it checks them again and falls back to a
 * cut, so a stale page cannot ask for something that is not there.
 */
export const TRANSITIONS = [
  { key: "cut", label: "Cut" },
  { key: "dissolve", label: "Dissolve" },
  { key: "black", label: "Dip to black" },
  { key: "flash", label: "Flash" },
  { key: "zoomin", label: "Zoom in" },
  { key: "zoomout", label: "Zoom out" },
  { key: "slide", label: "Slide up" },
  { key: "across", label: "Slide across" },
  { key: "wipe", label: "Soft wipe" },
  { key: "iris", label: "Iris" },
  { key: "whip", label: "Whip" },
] as const;

/** How long one transition takes. */
export const TRANSITION_SPEEDS = [
  { seconds: 0.25, label: "Quick" },
  { seconds: 0.4, label: "Normal" },
  { seconds: 0.7, label: "Slow" },
] as const;

/** Ready-made highlight colours; the first is the one funshort uses. */
export const HIGHLIGHTS = [
  { hex: "#FCE401", label: "Funshort yellow" },
  { hex: "#FF8A00", label: "Orange" },
  { hex: "#00E5A0", label: "Mint" },
  { hex: "#4FC3FF", label: "Sky" },
  { hex: "#FF4FD8", label: "Pink" },
  { hex: "#FFFFFF", label: "White" },
];

/**
 * Roughly how long this Mac needs, in minutes.
 *
 * Shown before the render rather than discovered during it: a picture is
 * about forty seconds on this machine — measured, not assumed — so a long
 * video is mostly spent drawing, and that is worth knowing before pressing
 * the button rather than twenty minutes in.
 */
export function renderMinutes(scenes: number, seconds: number, khmer: boolean): number {
  const drawing = (scenes * 40) / 60;
  const speaking = seconds / (khmer ? 60 : 75);
  return Math.round((drawing + speaking + 0.4 + seconds / 180) * 10) / 10;
}
