/**
 * The play button beside a voice, to hear it before choosing it.
 *
 * One player for the whole app: pressing another stops the first, and closing
 * the list it was pressed in stops it too. The first time, the engine has to
 * make the clip, which takes up to a minute.
 */
import { useEffect, useSyncExternalStore } from "react";
import { voiceDemo } from "./engine.ts";

interface Now {
  voice: string;
  state: "" | "making" | "playing" | "failed";
  why?: string;
  /** How long the clip is, in seconds, for the ring round the button. */
  length?: number;
}
const NOTHING: Now = { voice: "", state: "" };
let now = NOTHING;
let turn = 0;
let player: HTMLAudioElement | undefined;
let clip = "";
const watchers = new Set<() => void>();
const put = (next: Now) => {
  now = next;
  for (const tell of watchers) tell();
};

export function hushVoice(): void {
  turn += 1;
  player?.pause();
  if (clip) URL.revokeObjectURL(clip);
  clip = "";
  if (now !== NOTHING) put(NOTHING);
}

export async function hearVoice(voice: string): Promise<void> {
  const again = now.voice === voice && (now.state === "playing" || now.state === "making");
  hushVoice();
  if (again) return;
  const mine = turn;
  put({ voice, state: "making" });
  try {
    const sound = await voiceDemo(voice);
    if (mine !== turn) return;
    clip = URL.createObjectURL(sound);
    player ??= new Audio();
    player.src = clip;
    player.onended = () => mine === turn && hushVoice();
    await player.play();
    if (mine === turn) put({ voice, state: "playing", length: Number.isFinite(player.duration) ? player.duration : undefined });
  } catch (e) {
    if (mine === turn) put({ voice, state: "failed", why: (e as Error).message });
  }
}

const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};
const read = () => now;

/** What is happening with one voice. */
function useHearing(voice: string): Now {
  const all = useSyncExternalStore(watch, read, read);
  return all.voice === voice ? all : NOTHING;
}

/** The line under a voice's name, which says how its demo is coming along while there is one. */
export function HearNote({ voice, children }: { voice?: string; children?: string }) {
  const { state, why } = useHearing(voice ?? "");
  if (!voice || !state) return children ? <small>{children}</small> : null;
  return (
    <small className={`hear-note ${state}`} role={state === "failed" ? "alert" : "status"}>
      {state === "making" ? "Making the demo, up to a minute…" : state === "playing" ? "Playing demo" : why}
    </small>
  );
}

/** The ring's way round. */
const ROUND = 2 * Math.PI * 17;

export function HearVoice({ voice, name, skipTab }: { voice: string; name: string; /** In a list the arrows move through. */ skipTab?: boolean }) {
  const { state, length } = useHearing(voice);
  useEffect(() => () => void (now.voice === voice && hushVoice()), [voice]);
  const says = state === "making" ? `Making a demo of ${name}. Press to cancel.` : state === "playing" ? `Stop ${name}` : `Listen to ${name}`;
  return (
    <button
      type="button"
      className={`hear${state ? ` ${state}` : ""}`}
      tabIndex={skipTab ? -1 : undefined}
      title={says}
      aria-label={says}
      // The keyboard stays with the list.
      onMouseDown={(e) => e.preventDefault()}
      // Enter here is for the button, and not for the row the list is on.
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation()}
      onClick={() => void hearVoice(voice)}
    >
      {(state === "making" || (state === "playing" && length)) && (
        <svg className="hear-ring" viewBox="0 0 38 38" aria-hidden="true">
          <circle cx="19" cy="19" r="17" />
          <circle
            className="hear-gone" cx="19" cy="19" r="17"
            style={state === "playing" ? { strokeDasharray: ROUND, animationDuration: `${length}s` } : { strokeDasharray: `${ROUND * 0.28} ${ROUND}` }}
          />
        </svg>
      )}
      {state === "playing" ? (
        <>
          <span className="hear-bars" aria-hidden="true"><i /><i /><i /><i /></span>
          <svg className="hear-stop" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.8" /></svg>
        </>
      ) : (
        <svg className="hear-play" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.4 3.6c0-.6.7-1 1.2-.7l6 4.3c.5.4.5 1.1 0 1.5l-6 4.4c-.5.3-1.2 0-1.2-.7z" /></svg>
      )}
    </button>
  );
}
