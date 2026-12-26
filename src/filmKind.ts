/**
 * The kinds of animated film the engine makes, which share one page.
 *
 * Everything the person does is the same for all: an idea, a formula, the
 * characters, their voices, a script to read, and a film. What differs is how
 * it is drawn, how long that takes, and what it is called, and that is here.
 */

import { createContext, useContext } from "react";
import { castImage, type FilmStyle } from "./shortsApi.ts";

export interface FilmKind {
  style: FilmStyle;
  /** Its page in the sidebar, and what its settings are kept under. */
  page: string;
  one: string;
  many: string;
  /** With a capital, to start a heading. */
  Many: string;
  /** The lengths worth offering. Under fifteen there is no room for a twist. */
  lengths: number[];
  /** What one film of this length takes, in minutes. */
  minutes: (seconds: number) => number;
  /** The address of a character's picture. */
  picture: (id: string) => string;
}

/**
 * Measured across six finished films on this machine: the frames came out at
 * between 36 and 54 a minute, and everything that is not a frame came to
 * roughly half an hour whatever the length. Films land a little longer than
 * they were asked for, 1.08x to 1.13x.
 */
export const OVERSHOOT = 1.1;

export const TOON: FilmKind = {
  style: "toon",
  page: "cartoon",
  one: "cartoon",
  many: "cartoons",
  Many: "Cartoons",
  lengths: [15, 20, 25, 30, 45, 60, 75, 90],
  minutes: (seconds) => (seconds * OVERSHOOT * 30) / 45 + 25,
  picture: (id) => castImage(id),
};

export const FLAT: FilmKind = {
  style: "cutout",
  page: "cutout",
  one: "2D animation",
  many: "2D animations",
  Many: "2D animations",
  lengths: [15, 30, 45, 60, 90, 120, 180, 300, 600],
  minutes: (seconds) => (seconds * OVERSHOOT) / 12 + 5,
  picture: (id) => castImage(id, "cutout"),
};

/** Drawn on the graphics chip, so the length hardly matters: planning and building it is most of the wait. */
export const LESSON: FilmKind = {
  style: "explain3d",
  page: "explain3d",
  one: "3D explainer",
  many: "3D explainers",
  Many: "3D explainers",
  lengths: [15, 20, 30, 45, 60, 90],
  minutes: (seconds) => 14 + seconds / 6,
  picture: (id) => castImage(id),
};

/** A cartoon's story, acted by people in the round. Drawn on the graphics chip, like an explainer. */
export const ROUND: FilmKind = {
  style: "toon3d",
  page: "toon3d",
  one: "3D cartoon",
  many: "3D cartoons",
  Many: "3D cartoons",
  lengths: TOON.lengths,
  minutes: (seconds) => 18 + seconds / 5,
  picture: (id) => castImage(id, "toon3d"),
};

export const KindContext = createContext<FilmKind>(TOON);
export const useKind = () => useContext(KindContext);

/** "45 seconds", "2 minutes". */
export const lengthSaid = (seconds: number) =>
  seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds} seconds`;

export function inWords(minutes: number): string {
  const rounded = minutes < 10 ? Math.max(2, Math.round(minutes)) : Math.round(minutes / 5) * 5;
  if (rounded < 60) return `about ${rounded} minutes`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  const name = hours === 1 ? "an hour" : `${hours} hours`;
  return rest ? `about ${name} and ${rest} minutes` : `about ${name}`;
}

/** What the other pages start from when they have no setting of their own: the Cartoon page's. */
const SHARED = new Set(["castVoices", "ownFormulas", "formula", "langs", "language", "music", "captions", "captionsAt"]);

/** A page's own setting, as text, or null. */
export function keptIn(kind: FilmKind, key: string): string | null {
  return localStorage.getItem(`${kind.page}.${key}`) ?? (kind !== TOON && SHARED.has(key) ? localStorage.getItem(`${TOON.page}.${key}`) : null);
}
