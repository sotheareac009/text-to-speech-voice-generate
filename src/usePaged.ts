import { useCallback, useRef, useState } from "react";

/** How many rows a library shows at a time. */
export const PAGE_ROWS = 10;
/** And how many tiles: twelve fills whole rows of two, three or four. */
export const PAGE_TILES = 12;

/**
 * One page of a list, and what <Pager> needs to turn it.
 *
 * The page asked for is kept apart from the page shown, so deleting the last
 * thing on the last page steps back a page rather than showing an empty one.
 */
export function usePaged<T>(items: T[], size = PAGE_ROWS) {
  const [wanted, onTurn] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(wanted, pages - 1);
  return { shown: items.slice(page * size, (page + 1) * size), turn: { page, pages, onTurn } };
}

/** One page as the engine gives it. See `onePage` in shortsApi.ts. */
export interface Paged<T> {
  items: T[];
  page: number;
  pages: number;
  total: number;
}

/**
 * A library the engine holds, one page at a time.
 *
 * `ask` fetches a page. The answer may carry more than the page (sizes,
 * styles, a cost), and all of it is in `got`. The page shown is the one the
 * engine says it gave, so deleting the last thing on the last page steps back
 * by itself.
 */
export function useEnginePages<T, R extends Paged<T>>(
  ask: (page: number) => Promise<R>,
  onFail?: (error: Error) => void,
) {
  const [got, setGot] = useState<R | null>(null);
  const wanted = useRef(0);
  /** Only the newest question's answer counts; an older one can land later. */
  const asked = useRef(0);
  const latest = useRef({ ask, onFail });
  latest.current = { ask, onFail };

  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const page = await latest.current.ask(wanted.current);
      if (mine !== asked.current) return;
      wanted.current = page.page;
      setGot(page);
    } catch (e) {
      if (mine === asked.current) latest.current.onFail?.(e as Error);
    }
  }, []);

  const onTurn = useCallback(
    (to: number) => {
      wanted.current = to;
      void refresh();
    },
    [refresh],
  );

  return { got, refresh, turn: { page: got?.page ?? 0, pages: got?.pages ?? 1, onTurn } };
}
