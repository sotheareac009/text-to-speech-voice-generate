import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

import { Block } from "./Block";
import WhenPick from "./When";
import { GAPS, gapHours, tomorrowMorning, whenReads } from "./clock";
import { Dropdown } from "./Dropdown";
import { everyPage, facebookDesk, facebookPages, facebookPublish, type FacebookPage } from "./facebookApi";
import { cartoonPath, filePath } from "./shortsApi";
import { clock, grow, stillOf } from "./panelBits";
import { SendList } from "./SendList";
import { draftFor, DESCRIPTION_MAX, TITLE_MAX, type Publishable } from "./youtube";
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
 * Posting what was made to Facebook: shorts, cartoons and 2D animations.
 *
 * With an account connected in Settings, the Pages are chosen here from a
 * list and posted to directly, through Facebook's own API.
 *
 * Without one, a short can still go through a real browser window that the
 * engine opens, using the page a person would use. That window being visible
 * is the design: it is the person's own account, and it is where they choose
 * which Page this is going out as. The engine only finds shorts that way, so
 * for the others the panel says where to connect instead.
 */

interface Row {
  picked: boolean;
  title: string;
  description: string;
}

/** The mark beside each post, and what it means. */
const STATE_WORD: Record<Target["state"], string> = {
  waiting: "waiting",
  going: "going",
  done: "done",
  unsure: "check it",
  failed: "stopped",
  stopped: "stopped",
};

/** One video on its way to one Page, without a browser. */
interface PagePost {
  page: string;
  name: string;
  state: "waiting" | "going" | "done" | "processing" | "unsure" | "failed" | "stopped";
  url?: string;
  at?: number;
  why?: string;
  /** Sent as private. */
  draft?: boolean;
}
/** Not to be sent again by the same button: it is up, or may be. A private
    one does not stand in the way of posting it in public. */
const isUp = (post: PagePost | undefined, draft: boolean) =>
  !!post && (draft || !post.draft) && ["done", "processing", "unsure"].includes(post.state);

const PAGES_KEPT = "facebook.pages";
function keptPages(): string[] {
  try {
    const got = JSON.parse(localStorage.getItem(PAGES_KEPT) ?? "[]") as unknown;
    return Array.isArray(got) ? got.filter((one) => typeof one === "string") : [];
  } catch {
    return [];
  }
}

export function Social({ videos }: { videos: Publishable[] }) {
  const [where, setWhere] = useState<SocialPlatform[]>([]);
  const [going, setGoing] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState("");
  /* Which card has asked "really?" — see the Forget button below. */
  const [forgetting, setForgetting] = useState("");
  const [problem, setProblem] = useState("");
  const [run, setRun] = useState<SocialRun | null>(null);

  /* Facebook without the browser: the Pages there are, the ones chosen, and
     how each post is doing, by the video's file. */
  const [pages, setPages] = useState<FacebookPage[]>([]);
  /** Whether it is known yet if there are any. */
  const [looked, setLooked] = useState(false);
  const [pageIds, setPageIds] = useState(keptPages);
  const [pagePosts, setPagePosts] = useState<Record<string, PagePost[]>>({});
  const [paging, setPaging] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopPages = useRef(false);
  const direct = pages.length > 0;
  /** Of the one being sent now, 0 to 100. */
  const [upTo, setUpTo] = useState(0);
  useEffect(() => {
    if (!paging) return;
    const off = listen<{ sent: number; total: number }>("facebook://progress", ({ payload }) =>
      setUpTo(Math.round((100 * payload.sent) / Math.max(1, payload.total))),
    );
    return () => void off.then((stop) => stop());
  }, [paging]);
  const chosenPages = pages.filter((one) => pageIds.includes(one.id));

  const [later, setLater] = useState(false);
  /** Whether this app can keep a video private, and whether that is wanted. */
  const [canHide, setCanHide] = useState(false);
  const [hide, setHide] = useState(false);
  /** With a time to go public at, Facebook keeps it hidden until then by itself. */
  const hidden = direct && canHide && hide;
  const draft = hidden && !later;
  const [first, setFirst] = useState(tomorrowMorning);
  const [gap, setGap] = useState(GAPS[0].key);

  const load = useCallback(async () => {
    try {
      const now = await socialState();
      setWhere(now.platforms.filter((one) => one.key === "facebook"));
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

  // Again each time this page is come back to: Settings is where they change.
  useEffect(() => {
    if (!isTauri()) return setLooked(true);
    // Chosen on another page of the app, perhaps.
    setPageIds(keptPages());
    let gone = false;
    void (async () => {
      try {
        const { accounts, drafts } = await facebookDesk();
        if (gone) return;
        setCanHide(!!drafts);
        setPages(everyPage(accounts));
        setLooked(true);
        // What was kept will do if Facebook does not answer.
        const now = await Promise.all(accounts.map((one) => facebookPages(one.id).catch(() => one)));
        if (!gone) setPages(everyPage(now));
      } catch {
        // An app from before this: the browser way is still there.
        setLooked(true);
      }
    })();
    return () => {
      gone = true;
    };
  }, []);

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
      if (videos.every((video) => was[video.file])) return was;
      // Those no longer handed over are kept: on the Cartoon page that is
      // somebody looking at another film for a moment.
      const next = { ...was };
      for (const video of videos) {
        if (was[video.file]) continue;
        const { title, description } = draftFor(video);
        next[video.file] = { picked: true, title, description };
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

  function pickPage(id: string) {
    const next = pageIds.includes(id) ? pageIds.filter((one) => one !== id) : [...pageIds, id];
    setPageIds(next);
    try {
      localStorage.setItem(PAGES_KEPT, JSON.stringify(next));
    } catch {
      /* storage off: chosen for this time only */
    }
  }

  /** One video to one Page at a time. What went wrong with one stops no other. */
  async function sendToPages(posts: { file: string; from?: "cartoons"; title: string; description: string; at?: number }[]) {
    const to = chosenPages;
    const put = (file: string, page: string, over: Partial<PagePost>) =>
      setPagePosts((was) => ({
        ...was,
        [file]: (was[file] ?? []).map((one) => (one.page === page ? { ...one, ...over } : one)),
      }));
    const left = posts.flatMap((post) =>
      to.filter((page) => !isUp(pagePosts[post.file]?.find((one) => one.page === page.id), draft)).map((page) => ({ post, page })),
    );
    if (!left.length) return;
    stopPages.current = false;
    setStopping(false);
    setPaging(true);
    setPagePosts((was) => {
      const next = { ...was };
      for (const { post, page } of left) {
        next[post.file] = [
          ...(next[post.file] ?? []).filter((one) => one.page !== page.id),
          { page: page.id, name: page.name, state: "waiting", at: post.at, draft },
        ];
      }
      return next;
    });
    try {
      for (const { post, page } of left) {
        if (stopPages.current) {
          put(post.file, page.id, { state: "stopped" });
          continue;
        }
        setUpTo(0);
        put(post.file, page.id, { state: "going" });
        try {
          const caption = [post.title.trim(), post.description.trim()].filter(Boolean).join("\n\n");
          const path = post.from === "cartoons" ? (await cartoonPath(post.file)).path : await filePath(post.file);
          const got = await facebookPublish({
            pageId: page.id, filePath: path, title: post.title, caption, publishAt: post.at, draft,
          });
          put(post.file, page.id, { state: got.state, url: got.url ?? undefined, why: got.why ?? undefined });
        } catch (e) {
          put(post.file, page.id, { state: "failed", why: e instanceof Error ? e.message : String(e) });
        }
      }
    } finally {
      setPaging(false);
    }
  }

  /** Facebook, once somewhere on it is chosen: a Page, or the browser way. */
  const sending = direct ? where.filter(() => chosenPages.length > 0) : where.filter((one) => going[one.key]);

  const aimed = direct ? chosenPages.length > 0 : sending.length > 0;

  async function send() {
    setProblem("");
    const posts = videos
      .filter((video) => rows[video.file]?.picked)
      .map((video) => ({
        file: video.file,
        from: video.from,
        title: rows[video.file].title,
        description: rows[video.file].description,
      }));
    const times = later
      ? posts.map((_, i) => Date.parse(first) + i * gapHours(gap) * 3_600_000)
      : undefined;

    if (direct) return sendToPages(posts.map((post, i) => ({ ...post, at: times?.[i] })));
    try {
      await socialPublish({ posts, platforms: sending.map((one) => one.key), times });
      setBusy(true);
      setRun(null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  if (videos.length === 0) return null;
  if (!direct && videos.some((video) => video.from === "cartoons")) {
    if (!looked) return null;
    return (
      <Block fold title="Publish to Facebook" note="Straight to the Pages you pick.">
        <p className="note">Connect your Facebook account in Settings, under Facebook Pages. Then you can pick your Pages here.</p>
      </Block>
    );
  }

  const chosen = videos.filter((video) => rows[video.file]?.picked);
  const many = videos.length > 1;
  const unsigned = !direct && sending.some((one) => !one.signedIn);
  const active = busy || paging;
  /** Where one video got to, once a run is on. */
  const gotTo = (file: string) => {
    const mine = run?.targets.filter((one) => one.file === file) ?? [];
    if (!mine.length && !pagePosts[file]?.length) return null;
    return (
      <div className="soc-states">
        {pagePosts[file]?.map((post) => <PageMark key={post.page} post={post} upTo={upTo} />)}
        {mine.map((target) => (
          <Mark key={target.platform} target={target} />
        ))}
      </div>
    );
  };
  /* How many posts the button makes. Those that are up already are not made again. */
  const count = direct
    ? chosen.reduce((n, video) => n + chosenPages.filter((page) => !isUp(pagePosts[video.file]?.find((one) => one.page === page.id), draft)).length, 0)
    : chosen.length * sending.length;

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
   * A schedule Facebook will not take: more than about a month ahead, or
   * almost at once. It is checked again before anything is sent, and here
   * because the alternative is filling in a date, pressing the button and being told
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
  const ready = count > 0 && !wrong && !active;

  return (
    <Block
      fold
      title="Publish to Facebook"
      note={direct ? "Straight to the Pages you pick." : "Posted in a browser window you can watch — and where you pick the account."}
      aside={active ? <span className="count">posting…</span> : undefined}
    >
      {/* ── where it goes ─────────────────────────────────────────────── */}
      {direct ? (
        <>
          <div className="field" style={{ marginTop: 0 }}>
            <span>Pages</span>
            <Dropdown
              label="Facebook Pages to post to" many empty="Choose Pages" disabled={active}
              options={pages.map((page) => ({ key: page.id, label: page.name, note: page.category ?? undefined, face: page.picture }))}
              value={chosenPages.map((page) => page.id)}
              onPick={pickPage}
            />
          </div>
          <p className="hint muted soc-how">Your Pages come from Settings, where you can connect more.</p>
        </>
      ) : (
        <>
          <div className="soc-where">
            {where.map((one) => (
              <div
                key={one.key}
                className={going[one.key] ? "soc-card on" : "soc-card"}
              >
                <button
                  className="soc-pick"
                  disabled={active}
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
            Sign in once in the window that opens, and switch to the Page you want to post as — this app never changes
            that for you. Or connect your account in Settings, and pick your Pages here instead.
          </p>
        </>
      )}

      {problem && <p className="note bad">{problem}</p>}

      {/* ── what goes ─────────────────────────────────────────────────── */}
      {many ? (
        <SendList
          videos={videos}
          busy={active}
          onPick={(video, picked) => edit(video.file, { picked })}
          fields={(video) => (
            <Words row={rows[video.file]} busy={active} onEdit={(patch) => edit(video.file, patch)} />
          )}
          send={(video) => {
            const row = rows[video.file];
            return row && { picked: row.picked, title: row.title, below: gotTo(video.file) };
          }}
        />
      ) : (
        <div className="yt-list">
          {videos.map((video) => {
            const row = rows[video.file];
            if (!row) return null;
            return (
              <div key={video.file} className="yt-item">
                <div className="yt-thumb">
                  <video src={stillOf(video.file, video.from)} muted playsInline preload="metadata" />
                  <span className="yt-dur">{clock(video.seconds)}</span>
                </div>
                <div className="yt-fields">
                  <Words row={row} busy={active} onEdit={(patch) => edit(video.file, patch)} />
                  {gotTo(video.file)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── when ──────────────────────────────────────────────────────── */}
      <div className="yt-foot">
        <div className="yt-set">
          {direct && canHide && (
            <div className="field" style={{ marginTop: 0 }}>
              <span>Who can see it</span>
              <div className="segmented small">
                <button className={hidden ? "seg" : "seg active"} disabled={active} onClick={() => setHide(false)}>
                  Public
                </button>
                <button className={hidden ? "seg active" : "seg"} disabled={active} onClick={() => setHide(true)}>
                  Private
                </button>
              </div>
            </div>
          )}

          <div className="field" style={{ marginTop: 0 }}>
            <span>When</span>
            <div className="segmented small">
              <button
                className={later ? "seg" : "seg active"}
                disabled={active}
                onClick={() => setLater(false)}
              >
                Now
              </button>
              <button
                className={later ? "seg active" : "seg"}
                disabled={active}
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
              disabled={active}
              onChange={setFirst}
            />
          )}

          {later && chosen.length > 1 && (
            <div className="field" style={{ marginTop: 0 }}>
              <span>Then</span>
              <span className="select-wrap">
                <select value={gap} disabled={active} onChange={(e) => setGap(e.target.value)}>
                  {GAPS.map((one) => (
                    <option key={one.key} value={one.key}>
                      {one.label}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          )}

          <div className="yt-go">
            {active ? (
              <button
                className="btn ghost"
                disabled={stopping && !busy}
                onClick={() => {
                  if (busy) void socialStop();
                  stopPages.current = true;
                  if (paging) setStopping(true);
                }}
              >
                {stopping ? "Stopping…" : "Stop"}
              </button>
            ) : (
              <button className="btn primary" disabled={!ready} onClick={() => void send()}>
                {!aimed
                  ? direct ? "Choose Pages" : "Pick where it goes"
                  : chosen.length === 0
                    ? "Nothing chosen"
                    : !count
                      ? draft ? "Sent" : "Posted"
                      : later
                        ? `Schedule ${count}`
                        : draft
                          ? `Send ${count} as private`
                          : `Post ${count}`}
              </button>
            )}
          </div>
        </div>

        <div className="yt-act">
          <span className={wrong ? "yt-mean bad" : "yt-mean"}>
            {wrong ? (
              wrong
            ) : !aimed ? (
              direct ? "Choose one Page or more above." : "Choose Facebook above."
            ) : direct ? (
              !chosen.length
                ? "Tick a video to send."
                : !count
                  ? "Already on the Pages you chose."
                  : draft
                    ? `Goes to ${chosenPages.length === 1 ? chosenPages[0].name : `${chosenPages.length} Facebook Pages`} as a draft. Only people who manage the Page can see it, until you publish it from Meta Business Suite. Keep the app open until it is sent.`
                    : `Goes to ${chosenPages.length === 1 ? chosenPages[0].name : `${chosenPages.length} Facebook Pages`}${
                      later ? `${hidden ? ", private at first, then" : ","} public ${spread ? "from" : "on"} ${whenReads(startsAt)}${spread ? ` to ${whenReads(lastAt)}` : ""}` : " straight away"
                    }. Keep the app open until it is sent.`
            ) : (
              <>
                {`A browser window opens and posts ${chosen.length === 1 ? "it" : `each of the ${chosen.length}`} to Facebook`}
                {later
                  ? `, set to go public ${spread ? "from" : "on"} ${whenReads(startsAt)}`
                  : ", straight away"}
                {spread ? `, the last on ${whenReads(lastAt)}` : ""}
                {". Anything it asks on the way is answered for you. Leave the window " +
                  "alone while it works — you can stop it at any point."}
                {unsigned && (
                  <strong className="soc-warn"> Sign in to Facebook first, or it will stop at the sign-in page.</strong>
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

/** One Page's outcome for one video. */
function PageMark({ post, upTo }: { post: PagePost; upTo: number }) {
  const word = {
    waiting: "waiting", going: upTo < 100 ? `sending ${upTo}%` : "Facebook is preparing it", done: post.draft ? "private draft" : post.at ? "scheduled" : "posted",
    processing: post.draft ? "private draft, Facebook is preparing it" : post.at ? "scheduled" : "sent, Facebook is preparing it", unsure: "check it", failed: "not posted", stopped: "stopped",
  }[post.state];
  const { url } = post;
  return (
    <span className={`soc-state ${post.state === "processing" ? "done" : post.state}`} role="status">
      <b>{post.name}</b>
      <i>
        {word}
        {post.at && (post.state === "done" || post.state === "processing") ? ` · ${whenReads(post.at)}` : ""}
      </i>
      {post.why && <span className="soc-why">{post.why}</span>}
      {url && !post.at && !post.draft && (
        <button type="button" className="soc-shot" onClick={() => void openUrl(url)}>
          see it
        </button>
      )}
    </span>
  );
}

/** One platform's outcome for one video. */
function Mark({ target }: { target: Target }) {
  return (
    <span className={`soc-state ${target.state}`}>
      <b>Facebook</b>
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

/** The words one video is posted with. */
function Words({ row, busy, onEdit }: { row: Row; busy: boolean; onEdit: (patch: Partial<Row>) => void }) {
  return (
    <>
      <label className="field" style={{ marginTop: 0 }}>
        <span className="yt-label">First line</span>
        <input
          type="text"
          value={row.title}
          maxLength={TITLE_MAX}
          disabled={busy}
          onChange={(e) => onEdit({ title: e.target.value })}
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
            onEdit({ description: e.target.value });
          }}
        />
      </label>
    </>
  );
}
