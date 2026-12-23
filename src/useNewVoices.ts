/**
 * Voices made for people in a picture, one after another.
 *
 * A new voice is only a clip until it is kept. Closing the form leaves
 * nothing behind among the saved voices.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { designVoice, getHealth, registerVoice, type DesignedVoice } from "./engine.ts";
import { refreshVoices } from "./Picker";
import type { Sound } from "./shortsApi";

export interface NewVoice {
  sound: Sound;
  state: "waiting" | "making" | "ready" | "failed";
  /** The latest that came out. Still there while another is being made. */
  made?: DesignedVoice;
  /** What it was saved as, once it was. */
  id?: string;
  /** Why there is not one, or what it is waiting for. */
  why?: string;
}
export type NewVoices = Record<string, NewVoice>;

const OLD = "To make new voices, close Throughline and open it again.";
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** `onReady` hears of the first voice made for somebody. */
export function useNewVoices(onReady: (who: string) => void) {
  const [all, setAll] = useState<NewVoices>({});
  /** As it is now, for the work between two draws. */
  const now = useRef<NewVoices>({});
  /** Raised to leave whatever is being made. */
  const turn = useRef(0);
  const busy = useRef(-1);
  const ready = useRef(onReady);
  ready.current = onReady;

  const put = useCallback((next: NewVoices) => {
    now.current = next;
    setAll(next);
  }, []);
  const change = useCallback(
    (who: string, part: Partial<NewVoice>) => {
      const was = now.current[who];
      if (was) put({ ...now.current, [who]: { ...was, ...part } });
    },
    [put],
  );

  const work = useCallback(async () => {
    const mine = turn.current;
    if (busy.current === mine) return;
    busy.current = mine;
    for (;;) {
      const who = Object.keys(now.current).find((key) => now.current[key].state === "waiting");
      if (!who || turn.current !== mine) break;
      change(who, { state: "making", why: "" });
      const { sound } = now.current[who];
      for (;;) {
        let part: Partial<NewVoice> | null = null;
        let first = false;
        try {
          const health = await getHealth().catch(() => {
            throw new Error("The voice engine is not running.");
          });
          if (health.status !== "loading" && !health.features.includes("design")) throw new Error(OLD);
          const made = health.status === "loading" ? null : await designVoice(sound.describe, sound.kind);
          first = !!made && !now.current[who]?.made;
          if (made) part = { state: "ready", made, id: undefined, why: "" };
        } catch (e) {
          part = { state: "failed", why: (e as Error).message };
        }
        if (turn.current !== mine) return;
        if (part) {
          change(who, part);
          // Gone meanwhile, with the person it was for.
          if (first && now.current[who]) ready.current(who);
          break;
        }
        // Loading, or reading something else, which can be a whole film.
        change(who, { why: "Waiting for the voice engine to be free…" });
        await pause(4000);
        if (turn.current !== mine) return;
        if (!now.current[who]) break;
      }
    }
    busy.current = -1;
  }, [change]);

  /** These instead of whatever was there. */
  const start = useCallback(
    (sounds: Record<string, Sound>) => {
      turn.current++;
      put(Object.fromEntries(Object.entries(sounds).map(([who, sound]) => [who, { sound, state: "waiting" as const }])));
      void work();
    },
    [put, work],
  );
  const again = useCallback(
    (who: string) => {
      change(who, { state: "waiting", why: "" });
      void work();
    },
    [change, work],
  );
  /** Back to how it was, with what was not finished then made now. */
  const restore = useCallback(
    (was: NewVoices) => {
      turn.current++;
      put(Object.fromEntries(Object.entries(was).map(([who, one]) => [who, one.state === "making" ? { ...one, state: "waiting" } : one])));
      void work();
    },
    [put, work],
  );
  const drop = useCallback(
    (who: string) => {
      const { [who]: _, ...rest } = now.current;
      put(rest);
    },
    [put],
  );
  /** Save one among the person's own voices. Its key, the same one if asked twice. */
  const keep = useCallback(
    async (who: string, name: string): Promise<string | undefined> => {
      const one = now.current[who];
      if (!one?.made || one.id) return one?.id;
      const { voiceId } = await registerVoice(new File([one.made.sample], "voice.wav", { type: "audio/wav" }), one.made.text, false, name);
      change(who, { id: voiceId });
      await refreshVoices();
      return voiceId;
    },
    [change],
  );

  useEffect(
    () => () => {
      turn.current++;
    },
    [],
  );
  return { all, start, again, restore, drop, keep };
}
