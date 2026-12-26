import { useState, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { clock, stillOf } from "./panelBits";
import { cartoonPath, filePath } from "./shortsApi";
import { byFilm, type Publishable } from "./youtube";

/** How one video looks in the list, told by the panel it is in. */
export interface Send {
  picked: boolean;
  title: string;
  /** It is up already: nothing left to choose or to change. */
  done?: boolean;
  /** Where it has got to, in a word or two, on the line itself. */
  state?: ReactNode;
  /** What needs more room than the line has. Shown whether it is open or not. */
  below?: ReactNode;
}

/**
 * Several videos to publish, one line each.
 *
 * A list of ideas in two languages is six videos or more, and as open forms
 * they ran for pages. So the languages of one film sit together beside one
 * picture, and the words of a video open under its line when asked for, one
 * at a time.
 */
export function SendList({
  videos,
  busy,
  send,
  fields,
  onPick,
}: {
  videos: Publishable[];
  busy: boolean;
  send: (video: Publishable) => Send | undefined;
  fields: (video: Publishable) => ReactNode;
  onPick: (video: Publishable, picked: boolean) => void;
}) {
  const [open, setOpen] = useState("");
  /** The one whose file could not be shown, and why. */
  const [lost, setLost] = useState({ file: "", why: "" });

  async function reveal(video: Publishable) {
    setLost({ file: "", why: "" });
    try {
      await revealItemInDir(video.from === "cartoons" ? (await cartoonPath(video.file)).path : await filePath(video.file));
    } catch (e) {
      setLost({ file: video.file, why: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <div className="yt-list">
      {byFilm(videos).map((film) => (
        <div key={film[0].file} className="send-film">
          <div className="send-still">
            <video src={stillOf(film[0].file, film[0].from)} muted playsInline preload="metadata" />
          </div>
          <div className="send-rows">
            {film.map((video) => {
              const one = send(video);
              if (!one) return null;
              const shown = open === video.file && !one.done;
              const toggle = () => setOpen(shown ? "" : video.file);
              const named = [video.language, one.title].filter(Boolean).join(", ");
              return (
                <div key={video.file} className={one.picked || one.done ? "send-row" : "send-row off"}>
                  <div className="send-line">
                    {one.done ? (
                      <span className="yt-badge">✓</span>
                    ) : (
                      <label className="switch" title={one.picked ? "Sending this one" : "Skipping this one"}>
                        <input
                          type="checkbox"
                          aria-label={`Send ${named}`}
                          checked={one.picked}
                          disabled={busy}
                          onChange={(e) => onPick(video, e.target.checked)}
                        />
                      </label>
                    )}
                    {video.language && <i className="yt-lang">{video.language}</i>}
                    <span className="send-title" title={one.title} onClick={one.done ? undefined : toggle}>
                      {one.title.trim() || "No title yet"}
                    </span>
                    <span className="take-meta">{clock(video.seconds)}</span>
                    {one.state}
                    {isTauri() && (
                      <button
                        type="button"
                        className="btn ghost tiny"
                        title="Show the MP4 in Finder"
                        aria-label={`Show the MP4 in Finder: ${named}`}
                        onClick={() => void reveal(video)}
                      >
                        Show MP4
                      </button>
                    )}
                    {!one.done && (
                      <button
                        type="button"
                        className="btn ghost tiny"
                        aria-expanded={shown}
                        aria-label={`${shown ? "Close" : "Edit"} ${named}`}
                        onClick={toggle}
                      >
                        {shown ? "Close" : "Edit"}
                      </button>
                    )}
                  </div>
                  {shown && <div className="send-open">{fields(video)}</div>}
                  {lost.file === video.file && <p className="note bad yt-said">{lost.why}</p>}
                  {one.below}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
