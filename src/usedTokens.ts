/**
 * Every token this app is known to have used, sorted by the page that used it.
 *
 * Added up from what each video already carries, so it costs nothing to ask.
 * What was never attached to a video (ideas, drafts nobody used) and what
 * went with a deleted one is not in it, and the window says so.
 */

import {
  getAllCartoons,
  getShorts,
  getUnfinishedCartoons,
  sameShort,
  type CartoonItem,
  type ShortVideo,
  type Spent,
  type UnfinishedCartoon,
} from "./shortsApi.ts";

export type UseKind = "shorts" | "batch" | "cartoon" | "toon3d" | "cutout" | "explain3d";

export interface Used {
  id: string;
  kind: UseKind;
  title: string;
  at: number;
  /** Absent when no record of it was kept. */
  spent?: Spent;
  unfinished?: boolean;
}

export const tokensOf = (spent: Spent | undefined) => (spent ? spent.inTokens + spent.outTokens : 0);

/**
 * Whether the Batch page made it. Both pages number their videos: a short in
 * two languages is `<job>-1` and `-2` under the set `<job>`, an idea of a
 * batch is `<job>-1` by itself, or the set `<job>-1` in several languages.
 */
export function fromBatch(item: ShortVideo, library: ShortVideo[]): boolean {
  if (item.set) return /-\d+$/.test(item.set);
  return /-\d+$/.test(item.id) && sameShort(item, library).length < 2;
}

const films = (kind: UseKind, made: CartoonItem[], unfinished: UnfinishedCartoon[]): Used[] => {
  const done = new Set(made.map((one) => one.id));
  return [
    ...made.map((one) => ({ id: one.id, kind, title: one.title, at: one.created, spent: one.spent })),
    // Drawn, but still waiting for a language: already counted as a film.
    ...unfinished
      .filter((one) => !done.has(one.id) && one.spent)
      .map((one) => ({ id: one.id, kind, title: one.title, at: one.updated, spent: one.spent, unfinished: true })),
  ];
};

export function sorted(
  shorts: ShortVideo[],
  toon: { made: CartoonItem[]; unfinished: UnfinishedCartoon[] },
  flat: { made: CartoonItem[]; unfinished: UnfinishedCartoon[] },
  lessons: { made: CartoonItem[]; unfinished: UnfinishedCartoon[] } = { made: [], unfinished: [] },
  round: { made: CartoonItem[]; unfinished: UnfinishedCartoon[] } = { made: [], unfinished: [] },
): Used[] {
  return [
    ...shorts.map((one) => ({
      id: one.id,
      kind: fromBatch(one, shorts) ? ("batch" as const) : ("shorts" as const),
      title: one.title,
      at: one.created,
      spent: one.spent,
    })),
    ...films("cartoon", toon.made, toon.unfinished),
    ...films("toon3d", round.made, round.unfinished),
    ...films("cutout", flat.made, flat.unfinished),
    ...films("explain3d", lessons.made, lessons.unfinished),
  ].sort((a, b) => b.at - a.at);
}

export async function getTokenUse(): Promise<Used[]> {
  const [shorts, toon, flat, lessons, round, toonLeft, flatLeft, lessonsLeft, roundLeft] = await Promise.all([
    getShorts(),
    getAllCartoons("toon"),
    getAllCartoons("cutout"),
    getAllCartoons("explain3d"),
    getAllCartoons("toon3d"),
    getUnfinishedCartoons("toon"),
    getUnfinishedCartoons("cutout"),
    getUnfinishedCartoons("explain3d"),
    getUnfinishedCartoons("toon3d"),
  ]);
  return sorted(shorts, { made: toon, unfinished: toonLeft.items }, { made: flat, unfinished: flatLeft.items }, {
    made: lessons,
    unfinished: lessonsLeft.items,
  }, { made: round, unfinished: roundLeft.items });
}
