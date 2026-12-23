/** What was asked for in "Get ideas from AI", and what came back. Newest first. */

import type { Idea } from "./shortsApi.ts";

export interface Asked {
  id: string;
  at: number;
  wanted: string;
  moods: string[];
  /** The formula they were found for. */
  from: string;
  video?: { id: string; name: string };
  /** Empty when it failed, or was never answered. */
  ideas: Idea[];
}

/** Each holds its ideas, and the window's storage is small. */
export const MOST_KEPT = 100;

/** With this one in it: in its own place if it is there already, and otherwise first. */
export const noted = (all: Asked[], one: Asked): Asked[] =>
  all.some((old) => old.id === one.id) ? all.map((old) => (old.id === one.id ? one : old)) : [one, ...all].slice(0, MOST_KEPT);

/** Every idea there has been, oldest first, for the engine not to think of again. */
export const allHad = (all: Asked[], shown: Idea[] = []): string[] =>
  [...new Set([...[...all].reverse().flatMap((one) => one.ideas), ...shown].map((one) => `${one.title}: ${one.idea}`))].slice(-600);

/** The engine keeps what it saw in a video for a day. */
export const videoStillThere = (one: Asked, now = Date.now()): boolean => !!one.video && now - one.at < 23 * 60 * 60_000;

export function readHistory(slot: string): Asked[] {
  try {
    const kept = JSON.parse(localStorage.getItem(slot) ?? "[]") as unknown;
    return Array.isArray(kept) ? (kept as Asked[]).filter((one) => one?.id && Array.isArray(one.ideas) && Array.isArray(one.moods)) : [];
  } catch {
    return [];
  }
}

export function keepHistory(slot: string, all: Asked[]): void {
  try {
    localStorage.setItem(slot, JSON.stringify(all));
  } catch {
    /* no room, or a private window: it lasts until the window is closed */
  }
}
