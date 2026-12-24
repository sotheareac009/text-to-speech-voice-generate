/**
 * Which ideas are shorts already, for the Shorts and Batch pages.
 *
 * Both fill the same library, so what one page made is marked on the other.
 */

import { useCallback, useEffect, useState } from "react";
import { allHad, readHistory } from "./ideaHistory.ts";
import { alike, noteChange, plainIdea, withMade, type Changed } from "./madeIdeas.ts";
import { getShortIdeasMade } from "./shortsApi";

const SLOT = "shorts.madeIdeas";
const HISTORIES = ["shorts.ideaHistory", "batch.ideaHistory"];

interface Known {
  made: string[];
  changed: Changed;
}
const read = (): Known => {
  try {
    return { made: [], changed: {}, ...(JSON.parse(localStorage.getItem(SLOT) ?? "{}") as Partial<Known>) };
  } catch {
    return { made: [], changed: {} };
  }
};
const write = (next: Known) => {
  try {
    localStorage.setItem(SLOT, JSON.stringify(next));
  } catch {
    /* a private window: it just will not last */
  }
};

export function useMadeIdeas() {
  const [made, setMade] = useState(() => read().made);

  const refresh = useCallback(() => {
    getShortIdeasMade()
      .then((films) => {
        // Read again: the other page may have written since.
        const known = read();
        const next = withMade(known.made, films, known.changed);
        write({ ...known, made: next });
        setMade(next);
      })
      .catch(() => {});
  }, []);
  // The other page may have made some since this one was looked at.
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  /** These are being made. One from AI that was changed first is still that idea. */
  const sent = (ideas: string[]) => {
    const known = read();
    const found = HISTORIES.flatMap((slot) => readHistory(slot)).flatMap((one) => one.ideas.map((idea) => idea.idea));
    write({ ...known, changed: ideas.reduce((all, one) => noteChange(all, one, found.find((from) => alike(one, from))), known.changed) });
  };

  const all = new Set(made);
  return {
    isMade: (idea: string) => all.has(plainIdea(idea)),
    refresh,
    sent,
    /** Every idea there has been on either page, for the engine not to give again. */
    had: () => [...made, ...HISTORIES.flatMap((slot) => allHad(readHistory(slot)))],
  };
}
