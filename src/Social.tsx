import { useCallback, useEffect, useRef, useState } from "react";

import { Block } from "./Block";
import WhenPick from "./When";
import { GAPS, gapHours, tomorrowMorning, whenReads } from "./clock";
import { type ShortVideo } from "./shortsApi";
import { clock, grow, stillOf } from "./panelBits";
import { draftFor, DESCRIPTION_MAX, TITLE_MAX } from "./youtube";
import {
  shotUrl,
  socialClose,
  socialForget,
  socialOpen,
  socialPublish,
  socialRun,
  socialState,
  socialStop,
  type Platform,
  type SocialPlatform,
  type SocialRun,
  type Target,
} from "./socialApi";

/**
 * Posting the same shorts to Facebook and TikTok.
 *
 * Kept apart from the YouTube panel on purpose, because the two work in
 * genuinely different ways and pretending otherwise would be a lie told by a
 * user interface. YouTube is an API call: it happens silently, in the
 * background, and it either worked or it did not. These two have no API an
 * individual can reach — both gate uploading behind an app review with a
 * business verification behind it — so the engine opens a real browser
 * window and uses the page a person would use.
 *
 * That window being visible is the design, not a limitation. It is the
 * person's own account; they can watch it, stop it, and above all it is where
 * they choose which Page or which account this is going out as. This app
 * never touches that choice.
 */

interface Row {
  picked: boolean;
  title: string;
  description: string;
}

/** The mark beside each platform, and what it means. */
const STATE_WORD: Record<Target["state"], string> = {
  waiting: "waiting",
  going: "going",
  done: "done",
  unsure: "check it",
  failed: "stopped",
  stopped: "stopped",
};

export function Social({ videos }: { videos: ShortVideo[] }) {
  const [where, setWhere] = useState<SocialPlatform[]>([]);
  const [going, setGoing] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState("");
  /* Which card has asked "really?" — see the Forget button below. */
  const [forgetting, setForgetting] = useState("");
  const [problem, setProblem] = useState("");
  const [run, setRun] = useState<SocialRun | null>(null);

  const [later, setLater] = useState(false);
  const [first, setFirst] = useState(tomorrowMorning);
  const [gap, setGap] = useState(GAPS[0].key);
  const [ai, setAi] = useState(true);

  const load = useCallback(async () => {
    try {
      const now = await socialState();
      setWhere(now.platforms);
      // A run that was already going when this panel appeared — the page was
      // re-opened, or another part of the app started it. Watching it is the
      // whole point of the panel, so it picks it up rather than sitting idle
      // in front of a browser that is clearly doing something.
      if (now.busy) setBusy(true);
    } catch {
      // The engine not being up is the Shorts page's news to break, not this
      // panel's: it has already said so at the top of the page.
      setWhere([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* While a window is open, somebody is probably signing in to it. Ask every
     few seconds so "not signed in" turns into "signed in" by itself, rather
     than only after the panel happens to be refreshed. */
  const anyOpen = where.some((one) => one.open);
  useEffect(() => {
    if (!anyOpen || busy) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [anyOpen, busy, load]);

  /* A draft per video, made once and then left alone — it is editable, and
     rebuilding it on every render would undo what was typed. */
  useEffect(() => {
    setRows((was) => {
      const next: Record<string, Row> = {};
      for (const video of videos) {
        const draft = draftFor(video);
        next[video.file] = was[video.file] ?? {
          picked: true,
          title: draft.title,
          description: draft.description,
        };
      }
      return next;
    });
  }, [videos]);

  /* While a run is on, ask how it is going. A browser posting a video is
     slower than anything else here, so once a second is plenty. */
  const watching = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!busy) return;
    const tick = async () => {
      try {
        const now = await socialRun();
        setRun(now.status === "none" ? null : now);
        if (now.status === "done" || now.status === "stopped") {
          setBusy(false);
          void load();
        }
      } catch {
        /* one missed poll is not a failure */
      }
    };
    void tick();
    watching.current = window.setInterval(tick, 1000);
    return () => window.clearInterval(watching.current);
  }, [busy, load]);

  const edit = (file: string, patch: Partial<Row>) =>
    setRows((was) => ({ ...was, [file]: { ...was[file], ...patch } }));

  async function open(platform: Platform) {
    setProblem("");
    setOpening(platform);
    try {
      await socialOpen(platform);
      await load();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening("");
    }
  }

  /**
   * Forget an account, but not on one click.
   *
   * This is the one button here that undoes the only thing somebody is asked
   * to do by hand. Signing in means a browser window, a password and probably
   * a code from a phone; a stray click on a small ✕ should not spend that
   * again. So the first click asks, and the ask gives up by itself.
   */
  async function forget(platform: Platform) {
    if (forgetting !== platform) {
      setForgetting(platform);
      window.setTimeout(() => setForgetting((was) => (was === platform ? "" : was)), 4000);
      return;
    }
    setForgetting("");
    setProblem("");
    try {
      await socialForget(platform);
      await load();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  async function send() {
    setProblem("");
    const posts = videos
      .filter((video) => rows[video.file]?.picked)
      .map((video) => ({
        file: video.file,
        title: rows[video.file].title,
        description: rows[video.file].description,
      }));
    const platforms = where.filter((one) => going[one.key]).map((one) => one.key);
    const times = later
      ? posts.map((_, i) => Date.parse(first) + i * gapHours(gap) * 3_600_000)
      : undefined;

    try {
      await socialPublish({ posts, platforms, times, aiLabel: ai });
      setBusy(true);
      setRun(null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  if (videos.length === 0) return null;

  const chosen = videos.filter((video) => rows[video.file]?.picked);
  const sending = where.filter((one) => going[one.key]);
  const many = videos.length > 1;
  const unsigned = sending.filter((one) => !one.signedIn);

  /* The same guard the YouTube panel has: a time that has gone would not be
     refused by either of these, it would simply post now. */
  const startsAt = later ? Date.parse(first) : NaN;
  const tooLate = !later
    ? ""
    : !first || Number.isNaN(startsAt)
      ? "Pick a date and time for it to go out."
      : startsAt <= Date.now()
        ? "That time has already passed — pick one in the future."
        : "";
  const lastAt =
    later && !tooLate && chosen.length > 1
      ? startsAt + (chosen.length - 1) * gapHours(gap) * 3_600_000
      : 0;
  /* Really spread out, as opposed to a run of ten all set to one moment. */
  const spread = lastAt > startsAt;

  /*
   * A schedule one of these will not take.
   *
   * Each has its own window — TikTok is generally ten days, Facebook about a
   * month, and both refuse anything in the next quarter of an hour — and the
   * engine checks again before it opens a browser. Checked here too, because
   * the alternative is filling in a date, pressing the button and being told
   * no. Both ends matter: a run spread a day apart can start inside the
   * window and finish outside it.
   */
  const outside = (() => {
    if (!later || tooLate) return "";
    const now = Date.now();
    for (const one of sending) {
      const ends = lastAt || startsAt;
      if (startsAt - now < one.soonest) {
        return `${one.label} will not usually schedule anything less than ${Math.round(one.soonest / 60_000)} minutes ahead.`;
      }
      if (ends - now > one.furthest) {
        const days = Math.round(one.furthest / 86_400_000);
        return `${one.label} will not usually schedule more than about ${days} days ahead${spread ? " — the last of these is past that" : ""}.`;
      }
    }
    return "";
  })();

  const wrong = tooLate || outside;
  const ready = chosen.length > 0 && sending.length > 0 && !wrong && !busy;

  return (
    <Block
      fold
      title="Publish to Facebook and TikTok"
      note="Posted in a browser window you can watch — and where you pick the account."
      aside={busy ? <span className="count">posting…</span> : undefined}
    >
      {/* ── where it goes ─────────────────────────────────────────────── */}
      <div className="soc-where">
        {where.map((one) => (
          <div
            key={one.key}
            className={going[one.key] ? "soc-card on" : "soc-card"}
          >
            <button
              className="soc-pick"
              disabled={busy}
              onClick={() => setGoing((was) => ({ ...was, [one.key]: !was[one.key] }))}
            >
              {/* Ticked or not, the box is there — an affordance that only
                  appears once used is one nobody finds. */}
              <span className="soc-dot">{going[one.key] ? "✓" : ""}</span>
              <span className="soc-name">{one.label}</span>
              <span className={one.signedIn ? "soc-said in" : "soc-said out"}>
                {one.signedIn ? "signed in" : "not signed in"}
              </span>
            </button>
            <div className="soc-acts">
              <button
                className="btn ghost tiny"
                disabled={busy || opening === one.key}
                onClick={() => void open(one.key)}
              >
                {opening === one.key
                  ? "Opening…"
                  : one.signedIn
                    ? "Open to switch account"
                    : `Sign in to ${one.label}`}
              </button>
              {one.open && (
                <button
                  className="btn ghost tiny"
                  disabled={busy}
                  onClick={() => void socialClose(one.key).then(load)}
                >
                  Close window
                </button>
              )}
              {one.signedIn &&
                (forgetting === one.key ? (
                  <button
                    className="btn danger tiny"
                    disabled={busy}
                    onClick={() => void forget(one.key)}
                  >
                    Really sign out?
                  </button>
                ) : (
                  <button
                    className="icon-btn"
                    title={`Forget this ${one.label} sign-in`}
                    disabled={busy}
                    onClick={() => void forget(one.key)}
                  >
                    ✕
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>

      <p className="hint muted soc-how">
        Sign in once in the window that opens, and switch to the Page or account you want to
        post as — this app never changes that for you. The sign-in is kept for good after
        that; nothing but ✕ undoes it.
      </p>

      {problem && <p className="note bad">{problem}</p>}

      {/* ── what goes ─────────────────────────────────────────────────── */}
      <div className="yt-list">
        {videos.map((video) => {
          const row = rows[video.file];
          if (!row) return null;
          const mine = run?.targets.filter((one) => one.file === video.file) ?? [];
          return (
            <div key={video.file} className="yt-item">
              <div className="yt-thumb">
                <video src={stillOf(video.file)} muted playsInline preload="metadata" />
                <span className="yt-dur">{clock(video.seconds)}</span>
              </div>
              <div className="yt-fields">
                {many && (
                  <label className="switch yt-pick">
                    <input
                      type="checkbox"
                      checked={row.picked}
                      disabled={busy}
                      onChange={(e) => edit(video.file, { picked: e.target.checked })}
                    />
                    <span>{row.picked ? "Sending this one" : "Skipping this one"}</span>
                    {video.language && <i className="yt-lang">{video.language}</i>}
                  </label>
                )}

                <label className="field" style={{ marginTop: 0 }}>
                  <span className="yt-label">First line</span>
                  <input
                    type="text"
                    value={row.title}
                    maxLength={TITLE_MAX}
                    disabled={busy}
                    onChange={(e) => edit(video.file, { title: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="yt-label">The rest of the caption</span>
                  <textarea
                    ref={grow}
                    className="yt-text"
                    value={row.description}
                    maxLength={DESCRIPTION_MAX}
                    disabled={busy}
                    onChange={(e) => {
                      grow(e.target);
                      edit(video.file, { description: e.target.value });
                    }}
                  />
                </label>

                {/* Where this one got to, once a run is on. */}
                {mine.length > 0 && (
                  <div className="soc-states">
                    {mine.map((target) => (
                      <Mark key={target.platform} target={target} />
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── when ──────────────────────────────────────────────────────── */}
      <div className="yt-foot">
        <div className="yt-set">
          <div className="field" style={{ marginTop: 0 }}>
            <span>When</span>
            <div className="segmented small">
              <button
                className={later ? "seg" : "seg active"}
                disabled={busy}
                onClick={() => setLater(false)}
              >
                Now
              </button>
              <button
                className={later ? "seg active" : "seg"}
                disabled={busy}
                onClick={() => setLater(true)}
              >
                Schedule
              </button>
            </div>
          </div>

          {later && (
            <WhenPick
              label={chosen.length > 1 ? "First one goes out" : "Goes out"}
              value={first}
              disabled={busy}
              onChange={setFirst}
            />
          )}

          {later && chosen.length > 1 && (
            <div className="field" style={{ marginTop: 0 }}>
              <span>Then</span>
              <span className="select-wrap">
                <select value={gap} disabled={busy} onChange={(e) => setGap(e.target.value)}>
                  {GAPS.map((one) => (
                    <option key={one.key} value={one.key}>
                      {one.label}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          )}

          <div className="field" style={{ marginTop: 0 }}>
            <span>Made with AI</span>
            <label className="switch">
              <input
                type="checkbox"
                checked={ai}
                disabled={busy}
                onChange={(e) => setAi(e.target.checked)}
              />
              <span>{ai ? "Yes" : "No"}</span>
            </label>
          </div>

          <div className="yt-go">
            {busy ? (
              <button className="btn ghost" onClick={() => void socialStop()}>
                Stop
              </button>
            ) : (
              <button className="btn primary" disabled={!ready} onClick={() => void send()}>
                {sending.length === 0
                  ? "Pick where it goes"
                  : chosen.length === 0
                    ? "Nothing chosen"
                    : later
                      ? `Schedule ${chosen.length * sending.length}`
                      : `Post ${chosen.length * sending.length}`}
              </button>
            )}
          </div>
        </div>

        <div className="yt-act">
          <span className={wrong ? "yt-mean bad" : "yt-mean"}>
            {wrong ? (
              wrong
            ) : sending.length === 0 ? (
              "Choose Facebook, TikTok or both above."
            ) : (
              <>
                {`A browser window opens and posts ${chosen.length === 1 ? "it" : `each of the ${chosen.length}`} to ${names(sending)}`}
                {later
                  ? `, set to go public ${spread ? "from" : "on"} ${whenReads(startsAt)}`
                  : ", straight away"}
                {spread ? `, the last on ${whenReads(lastAt)}` : ""}
                {". Anything it asks on the way is answered for you. Leave the window " +
                  "alone while it works — you can stop it at any point."}
                {unsigned.length > 0 && (
                  <strong className="soc-warn">
                    {" "}
                    Sign in to {names(unsigned)} first, or it will stop at the sign-in page.
                  </strong>
                )}
              </>
            )}
          </span>
        </div>
      </div>

      {/* ── what it is doing ──────────────────────────────────────────── */}
      {run && run.lines.length > 0 && (
        <div className="soc-log">
          {run.lines.map((line, i) => (
            <div key={i} className={line.startsWith("──") ? "soc-line head" : "soc-line"}>
              {line}
            </div>
          ))}
        </div>
      )}
    </Block>
  );
}

/** One platform's outcome for one video. */
function Mark({ target }: { target: Target }) {
  const label = target.platform === "tiktok" ? "TikTok" : "Facebook";
  return (
    <span className={`soc-state ${target.state}`}>
      <b>{label}</b>
      <i>
        {target.state === "going" && target.step ? target.step : STATE_WORD[target.state]}
        {target.at && target.state === "done" ? ` · ${whenReads(target.at)}` : ""}
      </i>
      {target.why && (target.state === "failed" || target.state === "unsure") && (
        <span className="soc-why">{target.why}</span>
      )}
      {target.shot && (
        <a className="soc-shot" href={shotUrl(target.shot)} target="_blank" rel="noreferrer">
          see the page
        </a>
      )}
    </span>
  );
}

/** "Facebook and TikTok", or just the one. */
const names = (list: SocialPlatform[]) =>
  list.length === 2 ? `${list[0].label} and ${list[1].label}` : (list[0]?.label ?? "nowhere");
