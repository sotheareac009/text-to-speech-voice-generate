/**
 * Ideas from AI, to choose from: some words, a feeling, and maybe a video.
 *
 * It sits over the idea box and never in its way. Somebody with an idea of
 * their own types it there and does not need this. What was found is kept
 * with the page's settings, since finding it was paid for.
 */

import { useCallback, useRef, useState } from "react";
import { useKind } from "./filmKind.ts";
import { Spark } from "./FormulaDialog";
import { allHad, keepHistory, noted, readHistory, videoStillThere, type Asked } from "./ideaHistory.ts";
import { IdeaHistoryDialog } from "./IdeaHistoryDialog";
import { begin } from "./jobs.ts";
import { sendIdeaVideo, type FoundIdeas, type Idea } from "./shortsApi";

const FEELINGS = ["Funny", "Sad", "Horror", "Heart-warming", "Exciting", "Surprising", "Teaches something"];

/** As the engine reads. */
const MOST_FEELINGS = 4;

export interface IdeasWanted {
  wanted: string;
  moods: string[];
  video?: string;
  /** Every idea there has been before. */
  not: string[];
}

interface Kept {
  /** Folded until somebody opens it. */
  unfolded: boolean;
  wanted: string;
  moods: string[];
  ideas: Idea[];
  /** The formula they were found for. */
  from: string;
  /** Which one in the history this is. */
  entry: string;
}

const NOTHING: Kept = { unfolded: false, wanted: "", moods: [], ideas: [], from: "", entry: "" };

interface IdeaFinderProps {
  /** What the chosen formula is called. For a short, which has none, its length and tone. */
  formula: string;
  /** Whose settings these are, when it is not one of the cartoon pages. Shorts follow no formula. */
  page?: string;
  /** The page makes one at a time, so choosing another takes the place of the first. */
  pickOne?: boolean;
  /** The page shows no scripts: straight from an idea to a video. */
  noScripts?: boolean;
  /** A list is being filled, so one chosen idea goes on it too. */
  several: boolean;
  /** How many more films a list has room for. */
  room: number;
  /** Whether an idea is a film already. */
  isMade: (idea: string) => boolean;
  /** What these are called, one and more. */
  one: string;
  many: string;
  /** There is a script already, which a new one would take the place of. */
  written: boolean;
  disabled: boolean;
  onFind: (ask: IdeasWanted) => Promise<FoundIdeas>;
  /** The ones chosen, and how far to take them. */
  onUse: (ideas: Idea[], how: Use) => void;
}

/** Only put on the page, or on to the script, or all the way to a film. */
export type Use = "put" | "write" | "make";

export function IdeaFinder({ formula, page: other, pickOne, noScripts, several, room, isMade, one: single, many: plural, written, disabled, onFind, onUse }: IdeaFinderProps) {
  const kind = useKind();
  const page = other ?? kind.page;
  const lesson = kind.style === "explain3d";
  const slot = `${page}.ideaFinder`;
  const [kept, setKept] = useState<Kept>(() => {
    try {
      return { ...NOTHING, ...(JSON.parse(localStorage.getItem(slot) ?? "{}") as Partial<Kept>) };
    } catch {
      return NOTHING;
    }
  });
  const keep = (part: Partial<Kept>) =>
    setKept((old) => {
      const next = { ...old, ...part };
      try {
        localStorage.setItem(slot, JSON.stringify(next));
      } catch {
        /* a private window: it just will not last */
      }
      return next;
    });
  const { unfolded: open, wanted, moods, ideas, from, entry } = kept;

  const historySlot = `${page}.ideaHistory`;
  const [history, setHistory] = useState(() => readHistory(historySlot));
  const [looking, setLooking] = useState(false);
  const closeHistory = useCallback(() => setLooking(false), []);
  const changeHistory = (change: (old: Asked[]) => Asked[]) =>
    setHistory((old) => {
      const next = change(old);
      keepHistory(historySlot, next);
      return next;
    });

  const [video, setVideo] = useState<{ id: string; name: string } | null>(null);
  const [sending, setSending] = useState("");
  const [finding, setFinding] = useState<"" | "new" | "more">("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const chooser = useRef<HTMLInputElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  // One alone never needs room on a list.
  const most = pickOne ? 1 : several ? room : Math.max(1, room);
  const picked = chosen.slice(0, most);
  const madeCount = ideas.filter((one) => isMade(one.idea)).length;
  const locked = disabled || !!finding || !!sending;

  async function addVideo(file: File) {
    setError("");
    setSending(file.name);
    try {
      setVideo({ id: await sendIdeaVideo(file), name: file.name });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending("");
    }
  }

  async function find(more: boolean) {
    if (locked) return;
    setFinding(more ? "more" : "new");
    setError("");
    setNote("");
    // Kept as it was asked, so it can be found again even if nothing comes back.
    const before = more
      ? history.find((one) => one.id === entry && one.wanted === wanted.trim() && one.moods.join() === moods.join() && one.video?.id === video?.id)
      : undefined;
    const asking: Asked = before ?? {
      id: crypto.randomUUID(),
      at: Date.now(),
      wanted: wanted.trim(),
      moods,
      from: formula,
      ...(video && { video }),
      ideas: more ? ideas : [],
    };
    if (!before) changeHistory((old) => noted(old, asking));
    const work = begin(page, "Ideas", true);
    try {
      const got = await onFind({
        wanted: wanted.trim(),
        moods,
        video: video?.id,
        not: allHad(history, ideas),
      });
      if (!more) setChosen([]);
      const found = more ? [...ideas, ...got.ideas] : got.ideas;
      keep({ ideas: found, from: formula, entry: asking.id });
      changeHistory((old) => noted(old, { ...asking, ideas: found, from: formula }));
      if (video && got.heard === false) setNote("No clear speech was heard in the video, so these come from its pictures.");
      work.done(`${got.ideas.length} ideas to choose from`);
    } catch (e) {
      setError((e as Error).message);
      work.failed((e as Error).message);
    } finally {
      setFinding("");
    }
  }

  const pick = (at: number) => {
    const on = picked.includes(at);
    setChosen(on ? picked.filter((one) => one !== at) : pickOne ? [at] : [...picked, at]);
  };

  function use(how: Use) {
    onUse(picked.map((at) => ideas[at]), how);
    setChosen([]);
  }

  /** An empty box again. What was asked for stays in the history. */
  function clear() {
    keep({ wanted: "", moods: [], ideas: [], from: "", entry: "" });
    setVideo(null);
    setChosen([]);
    setError("");
    setNote("");
    words.current?.focus();
  }

  /** Back to one from before: the words, the feelings, and what was found. */
  function bringBack(one: Asked) {
    const there = videoStillThere(one);
    keep({ unfolded: true, wanted: one.wanted, moods: one.moods, ideas: one.ideas, from: one.from, entry: one.id });
    setVideo(there ? (one.video ?? null) : null);
    setNote(one.video && !there ? `The video ${one.video.name} is no longer kept. Add it again to get more ideas from it.` : "");
    setChosen([]);
    setError("");
    setLooking(false);
  }

  return (
    <section className={open ? "own-ai idea-ai" : "own-ai idea-ai folded"} aria-label="Get ideas from AI" aria-busy={!!finding}>
      <div className="idea-head">
        <button type="button" className="idea-fold" aria-expanded={open} onClick={() => keep({ unfolded: !open })}>
          <svg className="idea-turn" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5l8 7-8 7" />
          </svg>
          <Spark />
          <strong>Get ideas from AI</strong>
          {!open && <small>{finding ? "Thinking…" : ideas.length ? `${ideas.length} ideas to choose from` : ""}</small>}
        </button>
        <button type="button" className="idea-past" title="Ideas history" aria-label="Ideas history" aria-haspopup="dialog" onClick={() => setLooking(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5v5h5M4.6 14.5A8 8 0 1 0 5.6 7.2L4 10M12 8v4.5l3 1.8" />
          </svg>
        </button>
      </div>
      {open && (
        <>
          <textarea
            ref={words} rows={2} value={wanted} disabled={locked} aria-label="What the ideas should be about"
            placeholder="What should it be about? In Khmer or English, a few words is enough. Leave it empty for a surprise."
            onChange={(e) => keep({ wanted: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void find(false);
            }}
          />
          <div className="own-moods" role="group" aria-label="How it should feel">
            {FEELINGS.map((one) => {
              const on = moods.includes(one);
              const full = !on && moods.length >= MOST_FEELINGS;
              return (
                <button
                  key={one} type="button" className={on ? "steps-block on" : "steps-block"} aria-pressed={on}
                  disabled={locked || full} title={full ? `At most ${MOST_FEELINGS} feelings` : undefined}
                  onClick={() => keep({ moods: on ? moods.filter((other) => other !== one) : [...moods, one] })}
                >
                  {one}
                </button>
              );
            })}
          </div>
          {video ? (
            <div className="idea-video">
              <Film />
              <span title={video.name}>{video.name}</span>
              <button type="button" className="btn ghost tiny" disabled={locked} onClick={() => setVideo(null)}>
                Remove
              </button>
            </div>
          ) : (
            <button type="button" className="own-look" disabled={locked} onClick={() => chooser.current?.click()}>
              <Film />
              <span>
                <b>{sending ? "Adding the video…" : "Add a video"}</b>
                <small>{sending || "Optional. AI looks at it, listens to it, and gives new ideas like it"}</small>
              </span>
            </button>
          )}
          <input
            ref={chooser} type="file" accept="video/*,.mkv" hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void addVideo(file);
            }}
          />
          <div className="own-ai-go">
            <span role="status">
              {finding
                ? video
                  ? "Watching the video and thinking. This can take a minute or two."
                  : "Thinking. This can take a minute."
                : other ? `The ideas suit your video: ${formula}.` : lesson ? `The ideas suit the look you chose: ${formula}.` : `The ideas follow your story formula, ${formula}.`}
            </span>
            {(ideas.length > 0 || !!wanted || moods.length > 0 || !!video) && (
              <button
                type="button" className="btn ghost" disabled={locked} onClick={clear}
                title="Empty the words, feelings, video and ideas. Ideas history keeps what you asked for."
              >
                Clear
              </button>
            )}
            <button
              type="button" className={ideas.length ? "btn ghost" : "btn primary"} disabled={locked} onClick={() => find(false)}
              title={ideas.length ? "Take these ideas away and get new ones for the same words" : undefined}
            >
              {finding === "new" ? "Thinking…" : ideas.length ? "Generate new" : "Give me ideas"}
            </button>
          </div>
          {error && <div className="alert">{error}</div>}
          {note && <p className="hint muted">{note}</p>}

          {ideas.length > 0 && (
            <>
              <div className="idea-cards" role="group" aria-label={pickOne ? "Ideas: choose one" : "Ideas: choose one or more"}>
                {ideas.map((one, at) => {
                  const on = picked.includes(at);
                  const made = isMade(one.idea);
                  return (
                    <button
                      key={`${at}-${one.title}`} type="button" aria-pressed={on}
                      className={["idea-card", on && "on", made && "made"].filter(Boolean).join(" ")}
                      disabled={disabled || (!on && !pickOne && picked.length >= most)} onClick={() => pick(at)}
                    >
                      {made && <em className="idea-made">✓ Already made</em>}
                      <b>{one.title}</b>
                      <span>{one.idea}</span>
                    </button>
                  );
                })}
              </div>
              {from !== formula && (
                <p className="hint muted">
                  {other
                    ? `These were found for ${from}. Press Generate new for ideas that suit ${formula}.`
                    : `These were found for ${lesson ? "the look" : "the formula"} ${from}. Press Generate new for ideas that ${lesson ? "suit" : "follow"} ${formula}.`}
                </p>
              )}
              <div className="own-ai-go idea-foot">
                <button type="button" className="btn ghost" disabled={locked} onClick={() => find(true)}>
                  {finding === "more" ? "Thinking…" : "More ideas"}
                </button>
                <span role="status">
                  {!most
                    ? "Your list is full."
                    : !picked.length
                      ? `${pickOne ? "Choose one. To make several, use the Batch page." : "Choose one or more."}${madeCount ? ` ${madeCount} of ${ideas.length} already made.` : ""}`
                      : picked.some((at) => isMade(ideas[at].idea))
                        ? "You chose one that is already made. It will be made again."
                        : picked.length >= most && most > 1
                          ? `${picked.length} is the most your list has room for.`
                          : picked.length === 1 && !several && written
                            ? "A new script takes the place of the one below."
                            : ""}
                </span>
                {several || picked.length > 1 ? (
                  <>
                    <button type="button" className="btn ghost" disabled={disabled || !picked.length} onClick={() => use("put")}>
                      {picked.length ? `Add ${picked.length} to the list` : "Add to the list"}
                    </button>
                    {!noScripts && (
                      <button type="button" className="btn ghost" disabled={disabled || !picked.length} onClick={() => use("write")}>
                        {picked.length > 1 ? `Write ${picked.length} scripts` : "Write the script"}
                      </button>
                    )}
                    <button type="button" className="btn primary" disabled={disabled || !picked.length} onClick={() => use("make")}>
                      {picked.length > 1 ? `Make ${picked.length} ${plural}` : `Make the ${single}`}
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn ghost" disabled={disabled || !picked.length} onClick={() => use("put")}>
                      Edit it first
                    </button>
                    <button type="button" className="btn primary" disabled={disabled || !picked.length} onClick={() => use("write")}>
                      Write the script
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
      {looking && (
        <IdeaHistoryDialog
          items={history} isMade={isMade} current={entry} busy={locked} onPick={bringBack} onClose={closeHistory}
          onDelete={(one) => changeHistory((old) => old.filter((other) => other.id !== one.id))}
        />
      )}
    </section>
  );
}

const Film = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 6h11v12H4zM15 10.5l5-3v9l-5-3" />
  </svg>
);
