/**
 * A script laid out scene by scene: each picture beside its words.
 *
 * Shared by the Shorts page, which has one script, and the Batch page, which
 * has one for every idea, so that both read and work the same.
 */

import { sceneUrl, type Scene, type SceneShot, type SceneTake, type Script } from "./shortsApi";

const MOODS = ["upbeat", "calm", "dramatic", "mysterious", "inspiring"] as const;

/** The stop button: an icon, next to whatever is running. */
export function Stop({ onClick, what }: { onClick: () => void; what: string }) {
  return (
    <button className="stop" onClick={onClick} title={`Stop ${what}`} aria-label={`Stop ${what}`}>
      <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
      </svg>
    </button>
  );
}

interface ScriptScenesProps {
  script: Script;
  /** By scene number. */
  shots: Map<number, SceneShot>;
  takes: Map<number, SceneTake>;
  /** Something slow is going on, so nothing else slow may start. */
  busy: boolean;
  drawing: boolean;
  redrawing: number | null;
  speaking: number | null;
  /** To be read and not changed, while it is being made. */
  locked?: boolean;
  onTitle: (title: string) => void;
  onPatch: (index: number, patch: Partial<Scene>) => void;
  onMove: (index: number, by: number) => void;
  onDrop: (index: number) => void;
  onAdd: () => void;
  onRedraw: (index: number) => void;
  onSpeak: (index: number) => void;
  /** Absent until there is something to stop. */
  onStopSpeaking?: () => void;
  onOpen: (picture: { src: string; caption: string }) => void;
}

export function ScriptScenes({
  script, shots, takes, busy, drawing, redrawing, speaking, locked = false,
  onTitle, onPatch, onMove, onDrop, onAdd, onRedraw, onSpeak, onStopSpeaking, onOpen,
}: ScriptScenesProps) {
  return (
    <>
      <label className="field">
        <span>Title</span>
        <input
          type="text"
          value={script.title}
          readOnly={locked}
          onChange={(e) => onTitle(e.target.value)}
        />
      </label>

      <div className="scenes">
        {script.scenes.map((scene, i) => (
          <div className="scene" key={i}>
            {/*
              * The picture for this scene, beside the words it was
              * drawn from. Apart, in a grid of their own, you could see
              * that a picture was wrong but not which line it belonged
              * to — which is the thing you need in order to fix it.
              */}
            <div className="scene-shot">
              {shots.has(i) ? (
                <>
                  <button
                    className="scene-shot-open"
                    title="Click to see it full size"
                    onClick={() =>
                      onOpen({
                        src: sceneUrl(shots.get(i)!.name),
                        caption: `Scene ${i + 1} — ${scene.imagePrompt}`,
                      })
                    }
                  >
                    <img
                      src={sceneUrl(shots.get(i)!.name)}
                      alt={scene.imagePrompt}
                      loading="lazy"
                    />
                  </button>
                  <button
                    className="btn ghost tiny"
                    disabled={redrawing !== null || busy}
                    onClick={() => onRedraw(i)}
                  >
                    {redrawing === i ? "Drawing…" : "Redraw"}
                  </button>
                </>
              ) : (
                <div className="scene-shot-empty">
                  {drawing ? "drawing…" : "no picture yet"}
                </div>
              )}
            </div>
            <div className="scene-words">
            <div className="scene-head">
              <strong>Scene {i + 1}</strong>
              <div className="scene-tools">
                <button onClick={() => onMove(i, -1)} disabled={locked || i === 0} title="Move up">
                  ↑
                </button>
                <button
                  onClick={() => onMove(i, 1)}
                  disabled={locked || i === script.scenes.length - 1}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  onClick={() => onDrop(i)}
                  disabled={locked || script.scenes.length <= 1}
                  title="Delete scene"
                >
                  ✕
                </button>
              </div>
            </div>
            <textarea
              className="script"
              style={{ minHeight: 58 }}
              value={scene.text}
              readOnly={locked}
              // The chunks belonged to the old wording, so they are
              // dropped; the renderer re-cuts the line by itself.
              onChange={(e) => onPatch(i, { text: e.target.value, chunks: [] })}
            />
            <input
              type="text"
              className="prompt"
              value={scene.imagePrompt}
              readOnly={locked}
              onChange={(e) => onPatch(i, { imagePrompt: e.target.value })}
            />
            {/*
              * Hearing one line costs about ten seconds; hearing it for
              * the first time in a finished video costs the render. A
              * scene with no take here is simply spoken during the
              * render, exactly as before.
              */}
            <div className="scene-voice">
              <button
                className="btn ghost tiny"
                disabled={speaking !== null || busy || !scene.text.trim()}
                onClick={() => onSpeak(i)}
              >
                {speaking === i
                  ? "Speaking…"
                  : takes.has(i)
                    ? "Speak again"
                    : "Generate voice"}
              </button>
              {speaking === i && onStopSpeaking && <Stop what="speaking" onClick={onStopSpeaking} />}
              {takes.has(i) && (
                <>
                  <audio controls preload="none" src={sceneUrl(takes.get(i)!.name)} />
                  <span className="hint muted" style={{ margin: 0 }}>
                    {takes.get(i)!.seconds.toFixed(1)}s
                  </span>
                </>
              )}
            </div>
            </div>
          </div>
        ))}
      </div>

      <div className="setup-row">
        <button className="btn ghost tiny" disabled={locked} onClick={onAdd}>
          Add scene
        </button>
      </div>
    </>
  );
}

/** What goes with the video when it is posted, and the mood of its music. */
export function PostWords({ script, locked = false, onChange }: { script: Script; locked?: boolean; onChange: (next: Script) => void }) {
  return (
    <>
      <div className="shorts-row">
        <label className="field grow" style={{ marginTop: 0 }}>
          <span>Post caption</span>
          <textarea
            className="script"
            style={{ minHeight: 58 }}
            value={script.caption}
            readOnly={locked}
            onChange={(e) => onChange({ ...script, caption: e.target.value })}
          />
        </label>
        <label className="field" style={{ marginTop: 0 }}>
          <span>Music mood</span>
          <span className="select-wrap">
            <select
              value={script.musicMood}
              disabled={locked}
              onChange={(e) =>
                onChange({ ...script, musicMood: e.target.value as Script["musicMood"] })
              }
            >
              {MOODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </span>
        </label>
      </div>
      <div className="setup-row">
        <span className="hint muted" style={{ margin: 0, flex: "1 1 auto" }}>
          {script.hashtags.join(" ")}
        </span>
        <button
          className="btn ghost tiny"
          onClick={() =>
            navigator.clipboard.writeText(`${script.caption}\n\n${script.hashtags.join(" ")}`)
          }
        >
          Copy caption + tags
        </button>
      </div>
    </>
  );
}
