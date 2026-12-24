/**
 * The Facebook Pages this app can see, account by account.
 *
 * One Facebook app reaches them all: the person connects each Facebook
 * account once and ticks its Pages. The sign-in and its token are kept by
 * the Rust side, see src-tauri/src/facebook.rs.
 */

import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Block } from "./Block";
import { Face } from "./Face";
import { KEYS_CHANGED } from "./AppKeys";
import { facebookDesk, type FacebookAccount as Account } from "./facebookApi";

const said = (e: unknown) => {
  const why = e instanceof Error ? e.message : String(e);
  return /command .*not found/i.test(why) ? "This is not in the app yet: it needs an update first." : why;
};
/** More than this and looking for one is easier than reading them all. */
const MANY = 8;

export function FacebookPages() {
  const native = isTauri();
  const [ready, setReady] = useState<boolean | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [asking, setAsking] = useState<string[]>([]);
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [sure, setSure] = useState("");
  const [find, setFind] = useState("");

  const put = (one: Account) =>
    setAccounts((was) => (was.some((a) => a.id === one.id) ? was.map((a) => (a.id === one.id ? one : a)) : [...was, one]));

  const refresh = useCallback(async (id: string) => {
    setAsking((was) => [...was, id]);
    try {
      const got = await invoke<Account>("facebook_pages", { accountId: id });
      setAccounts((was) => was.map((a) => (a.id === id ? got : a)));
      setWrong(({ [id]: _, ...rest }) => rest);
    } catch (e) {
      setWrong((was) => ({ ...was, [id]: said(e) }));
    } finally {
      setAsking((was) => was.filter((one) => one !== id));
    }
  }, []);

  useEffect(() => {
    if (!native) return;
    facebookDesk().then(
      (got) => {
        setReady(got.configured);
        setAccounts(got.accounts);
        for (const one of got.accounts) void refresh(one.id);
      },
      (e) => setError(said(e)),
    );
    const again = () => void facebookDesk().then((got) => setReady(got.configured), () => {});
    window.addEventListener(KEYS_CHANGED, again);
    return () => window.removeEventListener(KEYS_CHANGED, again);
  }, [native, refresh]);

  async function connect() {
    setConnecting(true);
    setError("");
    try {
      const one = await invoke<Account>("facebook_connect");
      put(one);
      setWrong(({ [one.id]: _, ...rest }) => rest);
    } catch (e) {
      if (String(e) !== "Cancelled.") setError(said(e));
    } finally {
      setConnecting(false);
    }
  }

  async function forget(id: string) {
    setSure("");
    try {
      await invoke("facebook_forget", { accountId: id });
      setAccounts((was) => was.filter((a) => a.id !== id));
    } catch (e) {
      setError(said(e));
    }
  }

  const total = new Set(accounts.flatMap((a) => a.pages.map((p) => p.id))).size;
  const looked = find.trim().toLowerCase();

  return (
    <Block
      title="Facebook Pages"
      note="Connect a Facebook account to see all the Pages you look after. One Facebook app is enough for all of them."
      aside={total ? <span className="count">{total} {total === 1 ? "Page" : "Pages"}</span> : undefined}
    >
      {!native ? (
        <p className="note">Open this page in the app: a browser tab cannot sign in to Facebook.</p>
      ) : (
        <>
          {ready === false && !accounts.length && (
            <p className="hint muted">Save the three Facebook keys above first.</p>
          )}
          {total > MANY && (
            <input type="text" className="fb-find" aria-label="Find a Page" placeholder="Find a Page" value={find} onChange={(e) => setFind(e.target.value)} />
          )}
          {accounts.map((one) => {
            const busy = asking.includes(one.id);
            const shown = one.pages.filter((p) => p.name.toLowerCase().includes(looked));
            return (
              <section key={one.id} className="fb-account" aria-label={one.name} aria-busy={busy}>
                <div className="fb-head">
                  <Face src={one.picture} name={one.name} />
                  <strong>{one.name}</strong>
                  <span className="count">{one.pages.length} {one.pages.length === 1 ? "Page" : "Pages"}</span>
                  <span className="fb-acts">
                    {sure === one.id ? (
                      <>
                        <button type="button" className="btn danger tiny" onClick={() => void forget(one.id)}>Yes, disconnect</button>
                        <button type="button" className="btn ghost tiny" onClick={() => setSure("")}>Keep</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="btn ghost tiny" disabled={busy} onClick={() => void refresh(one.id)}>{busy ? "Checking…" : "Refresh"}</button>
                        <button type="button" className="btn ghost tiny" onClick={() => setSure(one.id)}>Disconnect</button>
                      </>
                    )}
                  </span>
                </div>
                {wrong[one.id] && <p className="note bad" role="alert">{wrong[one.id]}</p>}
                {one.pages.length === 0 ? (
                  !busy && !wrong[one.id] && <p className="hint muted">Facebook shows no Pages for this account.</p>
                ) : shown.length === 0 ? (
                  <p className="hint muted">No Page here has that name.</p>
                ) : (
                  <ul className="fb-pages">
                    {shown.map((page) => (
                      <li key={page.id}>
                        <Face src={page.picture} name={page.name} />
                        <span className="fb-who">
                          <strong title={page.name}>{page.name}</strong>
                          <span>{page.canPost ? page.category || "Page" : "You cannot post to this one"}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {error && <p className="note bad" role="alert">{error}</p>}
          <div className="setup-row">
            <button type="button" className={accounts.length ? "btn ghost" : "btn primary"} disabled={connecting || !ready} onClick={() => void connect()}>
              {connecting ? "Waiting for Facebook…" : accounts.length ? "Connect another account" : "Connect Facebook"}
            </button>
            {connecting && (
              <button type="button" className="btn ghost" onClick={() => void invoke("facebook_cancel")}>Cancel</button>
            )}
          </div>
          {connecting ? (
            <p className="hint muted" role="status">Sign in in your browser and tick every Page you want here. If Facebook shows an error there, press Cancel.</p>
          ) : (
            accounts.length > 0 && (
              <p className="hint muted">A Page is missing? Connect the same account again and choose “Edit settings” on Facebook, then tick it.</p>
            )
          )}
        </>
      )}
    </Block>
  );
}
