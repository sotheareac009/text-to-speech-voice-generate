/**
 * Where your own copy of each finished video goes.
 *
 * The engine's library is flat and named for the machine: a title is slugged
 * to ASCII, so every Khmer title becomes the same word and a batch of three
 * lands as `short_<id>-1`, `-2` and `-3`. Nobody can tell those apart without
 * opening all three.
 *
 * Give it a folder and the engine puts a copy of each video in a folder of its
 * own inside it, named after that video — three videos, three folders you can
 * read. Leave it empty and nothing is copied, which is what the app did before
 * this existed.
 *
 * **Browse is the system's own panel**, not a list drawn in here. A webview
 * cannot produce a path at all — `showDirectoryPicker` gives the page a handle
 * with no name anything else can open, and a file input gives a name with no
 * folder — so the panel is opened in Rust, where the answer *is* a path, and
 * handed back as one. See `pick_folder` in src-tauri/src/lib.rs.
 *
 * In a plain browser (`npm run dev` without the app) there is no panel to
 * open, so the field is typed into instead and says so.
 */

import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export function SaveFolder({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (folder: string) => void;
  disabled?: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState("");
  const native = isTauri();

  async function browse() {
    setProblem("");
    setOpening(true);
    try {
      // A cancel comes back as null, which is an answer and not a failure:
      // whatever was in the field stays in it.
      const picked = await invoke<string | null>("pick_folder", { start: value || null });
      if (picked) onChange(picked);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <div className="shorts-row">
        <label className="field grow" style={{ marginTop: 0 }}>
          <span>
            Save a copy to — each video gets its own folder in here, with its own
            title on it
          </span>
          <input
            type="text"
            value={value}
            disabled={disabled}
            placeholder={
              native
                ? "Leave empty to keep them in the library only"
                : "Type a full path, e.g. /Users/you/Movies/Shorts"
            }
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        {native && (
          <button
            className="btn ghost"
            disabled={disabled || opening}
            style={{ marginTop: 0 }}
            onClick={browse}
          >
            {opening ? "Choosing…" : "Browse…"}
          </button>
        )}
        {value && !disabled && (
          <button className="btn ghost" style={{ marginTop: 0 }} onClick={() => onChange("")}>
            Clear
          </button>
        )}
      </div>
      {problem && <p className="note bad">{problem}</p>}
    </>
  );
}
