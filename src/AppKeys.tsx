/**
 * The keys of the Google and Facebook apps this app publishes as.
 *
 * They are kept by the Rust side, in a file only this person can read. A
 * secret goes there and never comes back: the page is only told that there
 * is one. See src-tauri/src/keys.rs.
 */

import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Block } from "./Block";

type Service = "google" | "facebook";

interface Keys {
  id: string;
  hasSecret: boolean;
  redirect: string;
  from: "saved" | "built" | "none";
}
type AllKeys = Record<Service, Keys>;

/** Sent to the window when they change, for a page that asked before. */
export const KEYS_CHANGED = "app-keys-changed";

const SERVICES: { key: Service; name: string; idHint: string; redirect: boolean; note: string }[] = [
  {
    key: "google",
    name: "Google (YouTube)",
    idHint: "123456-abc.apps.googleusercontent.com",
    redirect: false,
    note: "From Google Cloud, Credentials, a client of the type Desktop app. It needs no redirect address.",
  },
  {
    key: "facebook",
    name: "Facebook",
    idHint: "1234567890",
    redirect: true,
    note: "From Meta for Developers, your app, App settings, Basic. They are used to list your Pages below and to post to them.",
  },
];

const said = (e: unknown) => {
  const why = e instanceof Error ? e.message : String(e);
  // The window is newer than the app around it.
  return /command .*not found/i.test(why) ? "This is not in the app yet: it needs an update first." : why;
};

function EyeButton({ open, what, onClick }: { open: boolean; what: string; onClick: () => void }) {
  const label = `${open ? "Hide" : "Show"} the ${what}`;
  return (
    <button type="button" className="app-keys-eye" aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="2.8" />
        {!open && <path d="M4 4l16 16" />}
      </svg>
    </button>
  );
}

function ServiceKeys({ service, now, onKeys }: { service: (typeof SERVICES)[number]; now: Keys; onKeys: (all: AllKeys) => void }) {
  const [id, setId] = useState(now.id);
  const [secret, setSecret] = useState("");
  const [redirect, setRedirect] = useState(now.redirect);
  // With no ID yet there is nothing to hide, and it is easier to paste in sight.
  const [showId, setShowId] = useState(!now.id);
  /** The secret's eye only explains: a secret is never put on the screen. */
  const [askedSecret, setAskedSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const env = service.key.toUpperCase();
  const touched = id.trim() !== now.id || !!secret.trim() || redirect.trim() !== now.redirect;
  const sameApp = id.trim() === now.id;

  async function run(command: string, args: Record<string, string>, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    setSure(false);
    try {
      const all = await invoke<AllKeys>(command, { service: service.key, ...args });
      const next = all[service.key];
      const another = !!now.id && next.id !== now.id;
      setId(next.id);
      setSecret("");
      setShowId(!next.id);
      setAskedSecret(false);
      setRedirect(next.redirect);
      setNote(another && service.key === "google" ? `${done} Your YouTube accounts were connected with the old keys: connect them again.` : done);
      onKeys(all);
      window.dispatchEvent(new Event(KEYS_CHANGED));
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="app-keys"
      aria-label={service.name}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (touched && !busy) void run("save_app_keys", { id, secret, redirect }, "Saved.");
      }}
    >
      <div className="app-keys-head">
        <h3>{service.name}</h3>
        <span className={now.from === "none" ? "app-keys-is" : "app-keys-is on"}>
          {now.from === "saved" ? "Saved" : now.from === "built" ? "Built into the app" : "Not set"}
        </span>
      </div>
      <p className="hint muted">{service.note}</p>
      <label className="field">
        <span>Client ID <code>{env}_CLIENT_ID</code></span>
        <span className="app-keys-box">
          <input
            type={showId ? "text" : "password"} aria-label="Client ID" value={id} placeholder={service.idHint} spellCheck={false}
            autoComplete="new-password" autoCapitalize="off" autoCorrect="off" disabled={busy} onChange={(e) => setId(e.target.value)}
          />
          <EyeButton open={showId} what="client ID" onClick={() => setShowId(!showId)} />
        </span>
      </label>
      <label className="field">
        <span>Client secret <code>{env}_CLIENT_SECRET</code></span>
        <span className="app-keys-box">
          <input
            type="password" aria-label="Client secret" value={secret} spellCheck={false} autoComplete="new-password" autoCapitalize="off" autoCorrect="off" disabled={busy}
            placeholder={now.hasSecret && sameApp ? "Hidden. Leave empty to keep it" : "Paste the secret"}
            onChange={(e) => setSecret(e.target.value)}
          />
          <EyeButton open={askedSecret} what="client secret" onClick={() => setAskedSecret(!askedSecret)} />
        </span>
      </label>
      {askedSecret && <p className="hint muted" role="status">The secret always stays hidden. To change it, paste a new one.</p>}
      {service.redirect && (
        <label className="field">
          <span>Redirect address <code>{env}_REDIRECT_URI</code></span>
          <input type="text" value={redirect} placeholder="https://your-site.com/facebook/callback" spellCheck={false} autoCapitalize="off" autoCorrect="off" disabled={busy} onChange={(e) => setRedirect(e.target.value)} />
        </label>
      )}
      <div className="setup-row">
        <button type="submit" className="btn primary" disabled={busy || !touched}>
          {busy ? "Saving…" : "Save"}
        </button>
        {now.from === "saved" &&
          (sure ? (
            <>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run("forget_app_keys", {}, "Removed.")}>
                Yes, remove them
              </button>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => setSure(false)}>
                Keep them
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setSure(true)}>
              Remove
            </button>
          ))}
        {note && <span className="hint" role="status">{note}</span>}
      </div>
      {error && <p className="note bad" role="alert">{error}</p>}
    </form>
  );
}

export function AppKeys() {
  const native = isTauri();
  const [all, setAll] = useState<AllKeys | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (native) invoke<AllKeys>("app_keys").then(setAll, (e) => setError(said(e)));
  }, [native]);

  return (
    <Block
      title="Publishing keys"
      note="The client ID and secret this app uses to publish for you. They are kept on this computer, and used at once: no rebuild and no .env file."
    >
      {!native ? (
        <p className="note">Open this page in the app: a browser tab cannot keep keys.</p>
      ) : error ? (
        <p className="note bad" role="alert">{error}</p>
      ) : (
        all && SERVICES.map((one) => <ServiceKeys key={one.key} service={one} now={all[one.key]} onKeys={setAll} />)
      )}
    </Block>
  );
}
