/**
 * The engine that makes the videos: install it and start it with one button.
 *
 * It is a folder of its own and used to be started from a terminal. The work
 * is done on the Rust side, see src-tauri/src/shorts.rs. This is the card in
 * Settings, and the notice the video pages show when the engine is not there.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Block } from "./Block";

interface State {
  folder: string | null;
  installed: boolean;
  running: boolean;
  /** Started from here, and so stopped from here. */
  ours: boolean;
  busy: boolean;
  node: boolean;
  claude: boolean;
}

/** Sent to the window to be taken to Settings. */
export const OPEN_SETTINGS = "open-settings";

const said = (e: unknown) => {
  const why = e instanceof Error ? e.message : String(e);
  // The window is newer than the app around it.
  return /command .*not found/i.test(why) ? "This is not in the app yet: it needs an update first." : why;
};

export function ShortsEngine() {
  const native = isTauri();
  const [state, setState] = useState<State | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState("");
  /** What has been pressed once and waits for a yes. */
  const [sure, setSure] = useState<"" | "update" | "stop">("");
  const log = useRef<HTMLPreElement>(null);

  const look = useCallback(async () => {
    if (!native) return;
    try {
      setState(await invoke<State>("shorts_engine_state"));
    } catch (e) {
      setError(said(e));
    }
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void look();
    const line = listen<string>("shorts-engine", (e) => setLines((was) => [...was.slice(-199), e.payload]));
    const done = listen<{ ok: boolean; error: string }>("shorts-engine-done", (e) => {
      setError(e.payload.error);
      if (e.payload.ok) setLines([]);
      void look();
    });
    // It can also be started or closed in a terminal.
    const again = window.setInterval(look, 5000);
    return () => {
      window.clearInterval(again);
      void line.then((off) => off());
      void done.then((off) => off());
    };
  }, [native, look]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines]);

  async function ask(command: string, args?: Record<string, unknown>) {
    setError("");
    setSure("");
    try {
      await invoke(command, args);
    } catch (e) {
      setError(said(e));
    }
    await look();
  }

  function begin(newest: boolean) {
    setLines([]);
    setState((was) => was && { ...was, busy: true });
    void ask("shorts_engine_start", { newest });
  }

  const busy = !!state?.busy;
  const running = !!state?.running && !busy;
  const badge = busy ? "Working…" : running ? "Running" : state?.installed ? "Not running" : "Not installed";

  return (
    <Block
      title="Video engine"
      note="Makes the shorts, cartoons and pictures. Once you have started it here, it starts with the app."
      aside={
        state && (
          <div className={`badge ${busy ? "loading" : running ? "ready" : "error"}`} role="status">
            <span className="dot" />
            {badge}
          </div>
        )
      }
    >
      {!native && <p className="hint">Open the Throughline app to install or start it.</p>}

      {state && !state.folder && !running && !busy && (
        <>
          <p className="hint">Choose the <strong>shorts-studio</strong> folder on this computer.</p>
          <div className="setup-row">
            <button type="button" className="btn primary" onClick={() => void ask("shorts_engine_folder")}>Choose folder…</button>
          </div>
        </>
      )}

      {state?.folder && !running && (
        <>
          {!busy && !state.installed && (
            <p className="hint">
              One click gets the newest version, installs what is missing and starts it. The first time takes a few
              minutes and needs the internet.
            </p>
          )}
          {busy && <p className="hint">Keep the app open. The first time takes a few minutes.</p>}
          <div className="setup-row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => begin(!state.installed)}>
              {busy ? "Working…" : state.installed ? "Start" : "Install"}
            </button>
            {!busy && state.installed && (
              <button type="button" className="btn ghost" onClick={() => begin(true)}>Update and start</button>
            )}
            {!busy && (
              <button type="button" className="btn ghost" onClick={() => void ask("shorts_engine_folder")}>Change folder…</button>
            )}
          </div>
        </>
      )}

      {running && !state.ours && (
        <p className="hint">It was started in another window. To update it from here, close that window first.</p>
      )}

      {running && state.ours && (
        <>
          {sure && <p className="hint">A video that is being made now will stop. You can continue it later.</p>}
          <div className="setup-row">
            {sure ? (
              <>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => (sure === "update" ? (setSure(""), begin(true)) : void ask("shorts_engine_stop"))}
                >
                  {sure === "update" ? "Yes, update" : "Yes, stop"}
                </button>
                <button type="button" className="btn ghost" onClick={() => setSure("")}>Cancel</button>
              </>
            ) : (
              <>
                <button type="button" className="btn ghost" onClick={() => setSure("update")}>Update</button>
                <button type="button" className="btn ghost" onClick={() => setSure("stop")}>Stop</button>
              </>
            )}
          </div>
        </>
      )}

      {state && !state.claude && (
        <div className="setup-row">
          <p className="hint">Claude Code is missing. It writes the scripts and draws the cartoons. Install it and sign in.</p>
          <button
            type="button"
            className="btn ghost"
            onClick={() => void openUrl("https://claude.com/claude-code").catch((e) => setError(said(e)))}
          >
            Get Claude Code
          </button>
        </div>
      )}

      {error && <p className="note bad shorts-engine-why" role="alert">{error}</p>}
      {error.includes("nodejs.org") && (
        <div className="setup-row">
          <button type="button" className="btn ghost" onClick={() => void openUrl("https://nodejs.org").catch((e) => setError(said(e)))}>
            Get Node
          </button>
        </div>
      )}
      {(busy || error) && lines.length > 0 && <pre className="setup-log" ref={log}>{lines.join("\n")}</pre>}
    </Block>
  );
}

/** What a video page shows in place of itself while there is no engine. */
export function ShortsEngineOff({ onAgain }: { onAgain: () => void }) {
  return (
    <Block title="The video engine isn't running" note="It makes the shorts, cartoons and pictures. Install or start it in Settings.">
      <div className="setup-row" style={{ marginTop: 0 }}>
        <button type="button" className="btn primary" onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS))}>Open Settings</button>
        <button type="button" className="btn ghost" onClick={onAgain}>Look again</button>
      </div>
    </Block>
  );
}
