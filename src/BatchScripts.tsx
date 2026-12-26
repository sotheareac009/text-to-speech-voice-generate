/**
 * Every script of a batch, to read and change before any of it is made.
 *
 * A tab for each video, and inside it a tab for each language it is made in.
 * What is under them is the Shorts page's own editor. Going through them is
 * a choice: the batch writes whatever has no script yet by itself.
 */

import { useEffect, useRef, useState } from "react";
import { Block } from "./Block";
import { addScene, dropScene, moveScene, newDraft, patchScene, readDrafts, withShot, withTake, type Draft, type Drafts } from "./drafts.ts";
import { begin, follow } from "./jobs.ts";
import { useWriting, WritingButtons } from "./PauseWriting";
import { Preview } from "./Preview";
import { renderMinutes } from "./renderLook.ts";
import { PostWords, ScriptScenes, Stop } from "./ScriptScenes";
import {
  cancelJob, estimateSeconds, sayAgain, startSceneImage, startSceneImages, startSceneVoice, Stopped, writeScript,
  type SceneShot, type SceneTake,
} from "./shortsApi";

const KEPT = "batch.drafts";
const kept = () => {
  try {
    return readDrafts(localStorage.getItem(KEPT));
  } catch {
    return {};
  }
};

export interface DraftStore {
  drafts: Drafts;
  /** As they are this moment, for something that began a while ago. */
  now: () => Drafts;
  /** Change one. Nothing happens when it has gone, unless `change` makes it. */
  change: (idea: string, change: (was: Draft | undefined) => Draft | undefined) => void;
  /** Only these ideas are still on the list. */
  keepOnly: (ideas: string[]) => void;
  /** Others in their place. */
  replace: (drafts: Drafts) => void;
}

/** The drafts, which outlast the window: ten scripts are a lot of writing to lose. */
export function useDrafts(): DraftStore {
  const [drafts, setDrafts] = useState<Drafts>(kept);
  const latest = useRef(drafts);
  const set = (next: Drafts) => {
    latest.current = next;
    setDrafts(next);
  };
  useEffect(() => {
    // Not on every letter typed: it is all of them each time.
    const save = () => {
      try {
        localStorage.setItem(KEPT, JSON.stringify(drafts));
      } catch {
        /* storage off or full: they last as long as the window */
      }
    };
    const later = setTimeout(save, 400);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(later);
      window.removeEventListener("pagehide", save);
    };
  }, [drafts]);
  return {
    drafts,
    now: () => latest.current,
    change: (idea, change) => {
      const next = change(latest.current[idea]);
      if (next) set({ ...latest.current, [idea]: next });
    },
    keepOnly: (ideas) => set(Object.fromEntries(Object.entries(latest.current).filter(([idea]) => ideas.includes(idea)))),
    replace: set,
  };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface BatchScriptsProps {
  /** The ideas on the list, in order. */
  ideas: string[];
  store: DraftStore;
  /** Every language wanted, the one to write in first. */
  languages: string[];
  seconds: number;
  tone: string;
  imageStyle: string;
  voice: Parameters<typeof startSceneVoice>[0]["voice"];
  /** The batch is being made: they can be read, and nothing changed. */
  running: boolean;
  /** The idea being made now. */
  making: string;
  blocked: boolean;
  /** Something is being written, drawn or spoken here. */
  onBusy: (busy: boolean) => void;
}

export function BatchScripts({ ideas: listed, store, languages, seconds, tone, imageStyle, voice, running, making, blocked, onBusy }: BatchScriptsProps) {
  const ideas = [...new Set(listed)];
  const { drafts, change } = store;
  const [open, setOpen] = useState("");
  const [lang, setLang] = useState("");
  /** What is being written now. `lang` is the language. */
  const [writing, setWriting] = useState<{ idea: string; lang: string; at: number; of: number } | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const pen = useWriting();
  const [drawing, setDrawing] = useState<{ idea: string; progress: number } | null>(null);
  const drawJob = useRef("");
  const stopDrawing = useRef(false);
  const [redrawing, setRedrawing] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [voiceJob, setVoiceJob] = useState("");
  const [preview, setPreview] = useState<{ src: string; caption: string } | null>(null);

  const busy = !!writing || !!drawing || redrawing !== null || speaking !== null;
  useEffect(() => onBusy(busy), [busy, onBusy]);

  /** The languages still to write for an idea. */
  const missing = (idea: string) => languages.filter((one) => !drafts[idea]?.byLang[one]);
  const toWrite = ideas.filter((idea) => missing(idea).length);
  const scriptsToWrite = toWrite.reduce((n, idea) => n + missing(idea).length, 0);

  // A video's tab is there from the moment there is something to say about it.
  const tabs = ideas.filter((idea) => drafts[idea] || failed[idea] || writing?.idea === idea);
  const shown = tabs.includes(open) ? open : (tabs[0] ?? "");
  const draft = drafts[shown] as Draft | undefined;
  const written = draft ? languages.filter((one) => draft.byLang[one]) : [];
  const spoken = written.includes(lang) ? lang : (written[0] ?? "");
  const script = draft?.byLang[spoken];
  const runtime = script ? estimateSeconds(script) : 0;
  /** Being written or drawn, so its scenes have to stay where they are. */
  const locked = running || writing?.idea === shown || drawing?.idea === shown || redrawing !== null || speaking !== null;

  const byIndex = <T extends { index: number }>(list: T[] | undefined) => new Map((list ?? []).map((one) => [one.index, one]));
  const edit = (how: (was: Draft) => Draft) => change(shown, (was) => was && how(was));
  const drawn = (idea: string) => drafts[idea]?.shots.length ?? 0;
  const scenesOf = (idea: string) => {
    const one = drafts[idea];
    return one ? one.byLang[one.spokenIn].scenes.length : 0;
  };
  const undrawn = ideas.filter((idea) => drafts[idea] && drawn(idea) < scenesOf(idea));

  /** Whatever these ideas have no script for yet. `again` writes them anew, over what they had. */
  async function write(which: string[], again = false) {
    if (!which.length || busy || running) return;
    setError("");
    setFailed({});
    store.keepOnly(ideas);
    const work = begin("batch", which.length > 1 ? "The scripts" : "The script", true);
    const hold = pen.start(work);
    const missed: Record<string, string> = {};
    try {
      for (const [n, idea] of which.entries()) {
        const at = { idea, at: n + 1, of: which.length };
        try {
          let had = store.now()[idea];
          if (!had || again) {
            const first = languages[0];
            setWriting({ ...at, lang: first });
            had = newDraft(first, await writeScript(idea, seconds, tone, first, hold));
            const fresh = had;
            change(idea, () => fresh);
          }
          for (const also of languages.filter((one) => !had.byLang[one])) {
            setWriting({ ...at, lang: also });
            const said = await sayAgain(had.byLang[had.spokenIn], had.spokenIn, also, hold);
            change(idea, (was) => was && { ...was, byLang: { ...was.byLang, [also]: said } });
          }
        } catch (e) {
          if (e instanceof Stopped) throw e;
          // One not coming out is its own: the others are still worth having.
          missed[idea] = messageOf(e);
          setFailed({ ...missed });
        }
      }
      const lost = Object.values(missed);
      if (lost.length === which.length) work.failed(lost[0]);
      else work.done(lost.length ? `${lost.length} did not come out.` : undefined);
    } catch {
      work.drop();
    } finally {
      setWriting(null);
    }
  }

  /** Every picture of one video. Answers when they are drawn, or it was stopped. */
  function drawOne(idea: string): Promise<void> {
    return new Promise((done, fail) => {
      const was = store.now()[idea];
      if (!was) return done();
      setDrawing({ idea, progress: 0 });
      change(idea, (one) => one && { ...one, shots: [] });
      startSceneImages(was.byLang[was.spokenIn], imageStyle, was.project).then(({ jobId, project }) => {
        drawJob.current = jobId;
        change(idea, (one) => one && { ...one, project });
        // Pressed before there was anything to stop.
        if (stopDrawing.current) void cancelJob(jobId);
        const source = follow(jobId, "batch", "Your pictures", { small: true });
        source.addEventListener("log", (e) => {
          const { progress } = JSON.parse((e as MessageEvent).data) as { progress: number };
          setDrawing({ idea, progress });
        });
        source.addEventListener("step", (e) => {
          const shot = JSON.parse((e as MessageEvent).data) as SceneShot;
          if (shot.name) change(idea, (one) => one && withShot(one, shot));
        });
        source.addEventListener("done", (e) => {
          const { shots } = JSON.parse((e as MessageEvent).data) as { shots: SceneShot[] };
          change(idea, (one) => one && { ...one, shots });
          source.close();
          done();
        });
        source.addEventListener("error", (e) => {
          const raw = (e as MessageEvent).data;
          // Nothing in it is the connection blinking; it comes back by itself.
          if (!raw) return;
          source.close();
          if (stopDrawing.current) done();
          else fail(new Error((JSON.parse(raw) as { error: string }).error));
        });
      }, fail);
    });
  }

  async function draw(which: string[]) {
    if (busy || running) return;
    setError("");
    stopDrawing.current = false;
    try {
      for (const idea of which) {
        if (stopDrawing.current) break;
        await drawOne(idea);
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      drawJob.current = "";
      setDrawing(null);
    }
  }

  /** A small job of one scene: its answer goes to `take`. */
  function listen(jobId: string, name: string, take: (got: string) => void, end: () => void) {
    const source = follow(jobId, "batch", name, { small: true });
    source.addEventListener("done", (e) => {
      take((e as MessageEvent).data);
      end();
      source.close();
    });
    source.addEventListener("error", (e) => {
      const raw = (e as MessageEvent).data;
      if (!raw) return;
      const why = (JSON.parse(raw) as { error: string }).error;
      if (!/cancel/i.test(why)) setError(why);
      end();
      source.close();
    });
  }

  async function redraw(index: number) {
    const idea = shown;
    if (!draft?.project || !script) return;
    setError("");
    setRedrawing(index);
    try {
      const { jobId } = await startSceneImage({ project: draft.project, index, prompt: script.scenes[index].imagePrompt, style: imageStyle });
      listen(jobId, "The new picture", (got) => change(idea, (was) => was && withShot(was, JSON.parse(got) as SceneShot)), () => setRedrawing(null));
    } catch (e) {
      setError(messageOf(e));
      setRedrawing(null);
    }
  }

  async function speak(index: number) {
    const [idea, name] = [shown, spoken];
    if (!draft || !script) return;
    setError("");
    setSpeaking(index);
    try {
      const { jobId, project } = await startSceneVoice({ project: draft.voices[name], index, text: script.scenes[index].text, voice });
      change(idea, (was) => was && { ...was, voices: { ...was.voices, [name]: project } });
      setVoiceJob(jobId);
      listen(
        jobId,
        "The spoken line",
        (got) => change(idea, (was) => was && withTake(was, name, JSON.parse(got) as SceneTake)),
        () => {
          setSpeaking(null);
          setVoiceJob("");
        },
      );
    } catch (e) {
      setError(messageOf(e));
      setSpeaking(null);
    }
  }

  /** What a video's tab says after its title. */
  const stateOf = (idea: string) => {
    if (writing?.idea === idea) return pen.paused ? "paused" : "writing…";
    if (drawing?.idea === idea) return "drawing…";
    if (running && making === idea) return "making…";
    if (failed[idea]) return "did not come out";
    return "";
  };
  const many = languages.length > 1;

  return (
    <Block
      fold
      title="Scripts"
      note="Read them before anything is made: a tab for each video, with every scene to change, draw and hear. You can also skip this, and each script is written when its turn comes."
      aside={tabs.length ? <span className="count">{ideas.length - toWrite.length} of {ideas.length} ready</span> : undefined}
    >
      {preview && <Preview src={preview.src} caption={preview.caption} onClose={() => setPreview(null)} />}

      <div className="setup-row batch-scripts" style={{ marginTop: 0 }}>
        <button className="btn primary" disabled={!toWrite.length || busy || running || blocked} onClick={() => void write(toWrite)}>
          {writing
            ? `${pen.paused ? "Paused at" : "Writing"} ${writing.at} of ${writing.of}${many ? ` · ${writing.lang}` : ""}${pen.paused ? "" : "…"}`
            : ideas.length && !toWrite.length
              ? "All the scripts are written"
              : `Write ${scriptsToWrite || ""} script${scriptsToWrite === 1 ? "" : "s"}`}
        </button>
        {writing && <WritingButtons writing={pen}>{Object.keys(drafts).length ? "The scripts already written are kept." : ""}</WritingButtons>}
        {undrawn.length > 1 && !drawing && (
          <button className="btn ghost" disabled={busy || running || blocked} onClick={() => void draw(undrawn)}>
            Draw the pictures of all {undrawn.length}
          </button>
        )}
      </div>

      {error && <p className="hint batch-bad" role="alert">{error}</p>}

      {tabs.length > 1 && (
        <div className="lang-tabs video-tabs" role="tablist" aria-label="Videos">
          {tabs.map((idea) => (
            <button
              key={idea}
              role="tab"
              aria-selected={idea === shown}
              className={idea === shown ? "lang-tab on" : "lang-tab"}
              title={idea}
              onClick={() => setOpen(idea)}
            >
              <b>{ideas.indexOf(idea) + 1}</b>
              <span>{drafts[idea]?.byLang[drafts[idea].spokenIn].title || idea}</span>
              {stateOf(idea) && <i>{stateOf(idea)}</i>}
            </button>
          ))}
        </div>
      )}

      {failed[shown] && <p className="hint batch-bad" role="alert">{failed[shown]}</p>}

      {!script && writing?.idea === shown && shown && <p className="hint muted">Writing the script…</p>}

      {draft && script && (
        <>
          {(written.length > 1 || (many && writing?.idea === shown)) && (
            <div className="lang-tabs sub-tabs" role="tablist" aria-label="Languages">
              {written.map((one) => (
                <button key={one} role="tab" aria-selected={one === spoken} className={one === spoken ? "lang-tab on" : "lang-tab"} onClick={() => setLang(one)}>
                  {one}
                  {one === draft.spokenIn && <i>written</i>}
                </button>
              ))}
              {writing?.idea === shown && !written.includes(writing.lang) && (
                <span className="lang-tab waiting">
                  {writing.lang}
                  <i>{pen.paused ? "paused" : "writing…"}</i>
                </span>
              )}
            </div>
          )}

          <p className="hint muted">
            This one runs <strong>~{runtime.toFixed(0)}s</strong> over {script.scenes.length} scenes, and takes roughly{" "}
            <strong>{renderMinutes(script.scenes.length - drawn(shown), runtime, /khmer/i.test(spoken))} minutes</strong> to make.
            {written.length > 1 && " Its languages share the pictures and the order of the scenes; the words are each one's own."}
          </p>

          <ScriptScenes
            script={script}
            shots={byIndex(draft.shots)}
            takes={byIndex(draft.takes[spoken])}
            busy={busy || running || blocked}
            drawing={drawing?.idea === shown}
            redrawing={redrawing}
            speaking={speaking}
            locked={locked}
            onTitle={(title) => edit((was) => ({ ...was, byLang: { ...was.byLang, [spoken]: { ...was.byLang[spoken], title } } }))}
            onPatch={(i, patch) => edit((was) => patchScene(was, spoken, i, patch))}
            onMove={(i, by) => edit((was) => moveScene(was, i, by))}
            onDrop={(i) => edit((was) => dropScene(was, i))}
            onAdd={() => edit(addScene)}
            onRedraw={(i) => void redraw(i)}
            onSpeak={(i) => void speak(i)}
            onStopSpeaking={voiceJob ? () => void cancelJob(voiceJob) : undefined}
            onOpen={setPreview}
          />

          <div className="setup-row">
            <button className="btn ghost" disabled={busy || running || blocked} onClick={() => void draw([shown])}>
              {drawing?.idea === shown
                ? "Drawing…"
                : drawn(shown) === script.scenes.length
                  ? "Draw them all again"
                  : `Generate ${script.scenes.length} images`}
            </button>
            {drawing && (
              <>
                <Stop
                  what="drawing"
                  onClick={() => {
                    stopDrawing.current = true;
                    if (drawJob.current) void cancelJob(drawJob.current);
                  }}
                />
                <div className="progress">
                  <i style={{ width: `${Math.round(drawing.progress * 100)}%` }} />
                </div>
              </>
            )}
            <span className="hint muted" style={{ margin: 0 }}>
              {drawn(shown)
                ? `${drawn(shown)} of ${script.scenes.length} drawn`
                : "Or leave it: they are drawn when the video is made."}
            </span>
            <button className="btn ghost" disabled={busy || running || blocked} onClick={() => void write([shown], true)}>
              Write this one again
            </button>
          </div>

          <PostWords
            script={script}
            locked={locked}
            onChange={(next) => edit((was) => ({ ...was, byLang: { ...was.byLang, [spoken]: next } }))}
          />
        </>
      )}
    </Block>
  );
}
