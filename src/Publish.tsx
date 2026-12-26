/**
 * Publish finished shorts to YouTube, after a look at what they will say.
 *
 * One panel serves both pages. The Shorts page hands it the one video it has
 * just rendered; the Batch page hands it the whole run; the Cartoon page hands
 * it either, from another folder. The difference is only
 * how many rows appear, so there is one set of behaviour to get right rather
 * than two.
 *
 * The title and description are filled in already, from the script the engine
 * wrote for that exact video — `draftFor` reads them back rather than asking a
 * model again. They are ordinary editable fields: the point is to read them,
 * change what is wrong, and press one button.
 *
 * Nothing secret is in this file. The credential lives in Rust and the upload
 * happens there; this asks by account id and file path. See
 * src-tauri/src/youtube/.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

import { Block } from "./Block";
import WhenPick from "./When";
import { GAPS, gapHours, tomorrowMorning, whenReads } from "./clock";
import { cartoonPath, filePath } from "./shortsApi";
import { clock, grow, stillOf } from "./panelBits";
import { SendList } from "./SendList";
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
  draftFor,
  youtubeConnect,
  youtubeDesk,
  youtubeForget,
  youtubeUpload,
  type Climb,
  type Privacy,
  type Publishable,
  type YoutubeAccount,
  type YoutubeDesk,
} from "./youtube";
import { KEYS_CHANGED } from "./AppKeys";

/** One video's row: what it will be published as, and where it has got to. */
interface Row {
  picked: boolean;
  title: string;
  description: string;
  state: "ready" | "going" | "done" | "failed";
  sent: number;
  total: number;
  id?: string;
  url?: string;
  /** What was declared for this one, so the settled row can say it. */
  kids?: boolean;
  ai?: boolean;
  /** What YouTube made it, when that is not what was asked for. */
  became?: string;
  /** When YouTube will make it public, when it was scheduled. */
  goesAt?: number;
  why?: string;
}

const PRIVACIES: { key: Privacy; label: string; blurb: string }[] = [
  { key: "public", label: "Public", blurb: "Anyone can find it on YouTube." },
  { key: "unlisted", label: "Unlisted", blurb: "Only people you send the link to." },
  { key: "private", label: "Private", blurb: "Only you, until you change it." },
];

export function Publish({ videos }: { videos: Publishable[] }) {
  const native = isTauri();
  const [desk, setDesk] = useState<YoutubeDesk | null>(null);
  const [account, setAccount] = useState("");
  const [privacy, setPrivacy] = useState<Privacy>("public");
  /*
   * YouTube asks this on every upload and takes none without an answer. It
   * starts on, because that is what this channel publishes — but it stays a
   * control: declaring a video made for children turns off its comments, its
   * notifications and its personalised ads, and it is an answer to a
   * regulator, so it should never be something the app quietly decided.
   */
  const [kids, setKids] = useState(true);
  /*
   * The altered-or-synthetic-content disclosure. On, because every video this
   * app makes has a synthetic voice over pictures a model drew — but still a
   * control, because it is a statement about the film and because YouTube
   * only asks it of content that could be taken for something real.
   */
  const [ai, setAi] = useState(true);
  /*
   * Scheduling: YouTube's own, not a timer in this app.
   *
   * The video goes up `private` with a publish time attached, and YouTube
   * makes it public at that moment — so it happens whether or not this app,
   * or this Mac, is still running. A timer here would be a promise it could
   * not keep.
   */
  const [later, setLater] = useState(false);
  const [first, setFirst] = useState(tomorrowMorning);
  const [gap, setGap] = useState(GAPS[0].key);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const load = useCallback(async () => {
    if (!native) return;
    try {
      const next = await youtubeDesk();
      setDesk(next);
      // Keep whatever was chosen, unless that account has gone.
      setAccount((was) =>
        next.accounts.some((one) => one.id === was) ? was : (next.accounts[0]?.id ?? ""),
      );
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }, [native]);

  useEffect(() => {
    void load();
    const again = () => void load();
    window.addEventListener(KEYS_CHANGED, again);
    return () => window.removeEventListener(KEYS_CHANGED, again);
  }, [load]);

  /*
   * Seed a row for each video, and leave the ones already there alone: a title
   * someone has rewritten must survive the list being handed over again, which
   * happens on every render of the page above.
   *
   * Returning `was` unchanged when the set of videos is the same is not an
   * optimisation — it is what stops this spinning. The Shorts page passes
   * `[video]`, a fresh array every render, so this effect runs every render;
   * handing back a newly built object each time would re-render the page,
   * which would run the effect again, for ever.
   */
  useEffect(() => {
    setRows((was) => {
      const files = videos.map((video) => video.file);
      if (files.every((file) => was[file])) return was;

      // Rows for videos no longer handed over are kept: on the Cartoon page
      // that is somebody looking at another film for a moment, and coming back
      // to one marked unsent would be asking for it to go up twice.
      const next: Record<string, Row> = { ...was };
      for (const video of videos) {
        if (was[video.file]) continue;
        const draft = draftFor(video);
        next[video.file] = {
          picked: true,
          title: draft.title,
          description: draft.description,
          state: "ready",
          sent: 0,
          total: 0,
        };
      }
      return next;
    });
  }, [videos]);

  /* How far each upload has got, told by Rust as the bytes go. */
  useEffect(() => {
    if (!native) return;
    const stop = listen<Climb>("youtube://progress", (event) => {
      const { tag, sent, total } = event.payload;
      setRows((was) => (was[tag] ? { ...was, [tag]: { ...was[tag], sent, total } } : was));
    });
    return () => {
      void stop.then((off) => off());
    };
  }, [native]);

  const edit = (file: string, patch: Partial<Row>) =>
    setRows((was) => (was[file] ? { ...was, [file]: { ...was[file], ...patch } } : was));

  /*
   * The latest rows, for the upload loop. A loop that read `rows` would read
   * the snapshot it started with and publish the title as it was several
   * seconds ago.
   */
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  }, [rows]);

  async function connect() {
    setProblem("");
    setConnecting(true);
    try {
      await youtubeConnect();
      await load();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }

  async function forget(id: string) {
    setProblem("");
    try {
      await youtubeForget(id);
      await load();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * The moment each picked video goes public, in order.
   *
   * Counted over the picked ones only, so unticking the third video closes
   * the gap rather than leaving a hole in the schedule. Returned keyed by
   * file so every row can show its own time.
   */
  function timesFor(): Record<string, number> {
    const start = Date.parse(first);
    const hours = gapHours(gap);
    const at: Record<string, number> = {};
    let n = 0;
    for (const video of videos) {
      const row = rows[video.file];
      if (!row?.picked || row.state === "done") continue;
      at[video.file] = start + n * hours * 3_600_000;
      n += 1;
    }
    return at;
  }

  /** Upload every picked video that is not already up, one after another. */
  async function publish() {
    setProblem("");
    setBusy(true);
    // Worked out once, before the first byte: an upload of ten videos takes
    // minutes, and recomputing per video would walk the whole schedule
    // forward as it went.
    const at = later ? timesFor() : {};
    try {
      for (const video of videos) {
        const row = latest.current[video.file];
        if (!row || !row.picked || row.state === "done") continue;

        edit(video.file, { state: "going", sent: 0, total: video.bytes, why: undefined });
        try {
          // The engine knows where it put the file; a webview cannot.
          const path =
            video.from === "cartoons" ? (await cartoonPath(video.file)).path : await filePath(video.file);
          const posted = await youtubeUpload({
            accountId: account,
            filePath: path,
            title: row.title,
            description: row.description,
            privacy,
            madeForKids: kids,
            madeWithAi: ai,
            publishAt: at[video.file],
            tag: video.file,
          });
          edit(video.file, {
            state: "done",
            id: posted.id,
            url: posted.url,
            kids,
            ai,
            // The time YouTube was actually given, read back off the answer
            // rather than off what this page asked for.
            goesAt: posted.publishAt ? Date.parse(posted.publishAt) : undefined,
            // A scheduled video is private on purpose, so "it came back
            // private" is not the surprise it would otherwise be.
            became:
              posted.publishAt || posted.privacy === privacy
                ? undefined
                : posted.privacy,
          });
        } catch (e) {
          edit(video.file, {
            state: "failed",
            why: e instanceof Error ? e.message : String(e),
          });
        }
      }
    } finally {
      setBusy(false);
    }
  }

  if (videos.length === 0) return null;

  const accounts = desk?.accounts ?? [];
  const chosen = accounts.find((one) => one.id === account);
  const waiting = videos.filter(
    (video) => rows[video.file]?.picked && rows[video.file]?.state !== "done",
  );
  const uploaded = videos.filter((video) => rows[video.file]?.state === "done").length;
  const many = videos.length > 1;
  /** What YouTube made of them, when that is not what was asked for. */
  const changed = videos.map((video) => rows[video.file]?.became).find(Boolean);
  const left = videos.filter((video) => rows[video.file]?.state !== "done");
  const allPicked = left.length > 0 && left.every((video) => rows[video.file]?.picked);

  /*
   * A schedule that has already gone, caught here rather than at YouTube.
   *
   * YouTube's rule is that "scheduling a time in the past publishes the
   * video immediately" — it does not refuse, it posts. A panel left open
   * overnight would therefore publish ten videos the moment the button was
   * pressed, which is the opposite of what was asked for. Rust refuses one
   * too; this is so nobody gets as far as pressing the button.
   */
  const startsAt = later ? Date.parse(first) : NaN;
  const tooLate = !later
    ? ""
    : !first || Number.isNaN(startsAt)
      ? "Pick a date and time for it to go out."
      : startsAt <= Date.now()
        ? "That time has already passed — YouTube would publish it straight away. Pick a time in the future."
        : "";
  /*
   * Scheduled so soon that the upload may not beat it. Uploads run one after
   * another and a short is tens of megabytes, so a time ten minutes out and
   * eight videos to send means the last few would reach YouTube with their
   * moment already gone — Rust refuses those rather than publish them, but a
   * word here is better than a row of refusals. A warning, not a block: the
   * person may well know their connection is fast.
   */
  const soon =
    later && !tooLate && startsAt - Date.now() < waiting.length * 3 * 60_000;
  /* The ones already sent that are waiting for their time, earliest first,
     so the finished panel can say when the run actually starts and ends. */
  const booked = videos
    .map((video) => rows[video.file]?.goesAt)
    .filter((when): when is number => typeof when === "number")
    .sort((one, two) => one - two);

  /* When the last of a run goes out, for the sentence under the controls. */
  const lastAt = (() => {
    if (!later || tooLate) return 0;
    const hours = gapHours(gap);
    return waiting.length > 1 ? startsAt + (waiting.length - 1) * hours * 3_600_000 : 0;
  })();

  return (
    <Block
      fold
      title="Publish to YouTube"
      note="Written already — read it, change what you want, then send."
      aside={
        uploaded > 0 ? (
          <span className="count">
            {uploaded} of {videos.length} up
          </span>
        ) : undefined
      }
    >
      {!native ? (
        <p className="note">
          Signing in to Google happens in the app, not in a browser tab — open Throughline
          to publish.
        </p>
      ) : !desk ? (
        <p className="hint muted">Checking which accounts are connected…</p>
      ) : !desk.configured ? (
        <p className="note bad">
          There is no Google client ID yet, so it cannot reach YouTube. Add it in Settings, under
          Publishing keys.
        </p>
      ) : (
        <>
          <div className="yt-accounts">
            {accounts.map((one) => (
              <Card
                key={one.id}
                account={one}
                on={one.id === account}
                busy={busy}
                onPick={() => setAccount(one.id)}
                onDrop={() => void forget(one.id)}
              />
            ))}
            <button className="yt-add" disabled={connecting || busy} onClick={connect}>
              {connecting
                ? "Waiting for Google…"
                : accounts.length === 0
                  ? "Connect a YouTube account"
                  : "Add another"}
            </button>
          </div>

          {accounts.length === 0 ? (
            <p className="hint muted" style={{ marginTop: 12 }}>
              Connect once and it stays connected. Google's own page opens in your browser;
              this app never sees your password.
            </p>
          ) : (
            <>
              {many && (
                <div className="yt-bar">
                  <span className="take-meta">
                    {waiting.length} of {left.length} chosen
                  </span>
                  <button
                    className="btn ghost tiny"
                    disabled={busy || left.length === 0}
                    onClick={() =>
                      setRows((was) => {
                        const next = { ...was };
                        for (const video of left) {
                          next[video.file] = { ...next[video.file], picked: !allPicked };
                        }
                        return next;
                      })
                    }
                  >
                    {allPicked ? "Choose none" : "Choose all"}
                  </button>
                </div>
              )}

              {many ? (
                <SendList
                  videos={videos}
                  busy={busy}
                  onPick={(video, picked) => edit(video.file, { picked })}
                  fields={(video) => (
                    <Words row={rows[video.file]} busy={busy} onEdit={(patch) => edit(video.file, patch)} />
                  )}
                  send={(video) => {
                    const row = rows[video.file];
                    return (
                      row && {
                        picked: row.picked,
                        title: row.title,
                        done: row.state === "done",
                        state: <Standing row={row} privacy={privacy} />,
                        below: row.why && <p className="note bad yt-said">{row.why}</p>,
                      }
                    );
                  }}
                />
              ) : (
                <div className="yt-list">
                  {videos.map((video) => {
                    const row = rows[video.file];
                    if (!row) return null;
                    return (
                      <Item
                        key={video.file}
                        video={video}
                        row={row}
                        busy={busy}
                        privacy={privacy}
                        onEdit={(patch) => edit(video.file, patch)}
                      />
                    );
                  })}
                </div>
              )}
              {/* Once for the lot: it is the same for every one of them. */}
              {many && changed && <Became became={changed} privacy={privacy} some />}

              {waiting.length === 0 && uploaded > 0 ? (
                <div className="yt-foot all-up">
                  <span className="yt-won">
                    <span className="yt-badge">✓</span>
                    <span className="yt-said-up">
                      {booked.length === uploaded
                        ? many
                          ? `All ${uploaded} scheduled`
                          : "Scheduled"
                        : many
                          ? `All ${uploaded} published`
                          : "Published"}
                    </span>
                  </span>
                  {chosen && (
                    <span className="yt-dest">
                      on <strong>{chosen.channel ?? chosen.name}</strong>
                    </span>
                  )}
                  {/* They are on YouTube but nobody can see them yet. Say when
                      that changes, here as well as on each row, because this
                      line is the one a person reads before closing the app. */}
                  {booked.length > 0 && (
                    <span className="yt-dest">
                      {booked.length === 1
                        ? `going public on ${whenReads(booked[0])}`
                        : `going public from ${whenReads(booked[0])} to ${whenReads(booked[booked.length - 1])}`}
                    </span>
                  )}
                </div>
              ) : (
              <div className="yt-foot">
                {/* Every answer YouTube wants and the button that sends them:
                    one row, each answer under its own label, the button kept
                    to the right. Labelled cells are what hold the row
                    together — bare controls in a row came apart at a narrow
                    width, with a switch dangling on a line of its own. */}
                <div className="yt-set">
                  {/* When, before who: scheduling decides the privacy for
                      you — YouTube only honours a publish time on a private
                      video — so the two cannot be read in the other order. */}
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

                  {!later && (
                    <div className="field" style={{ marginTop: 0 }}>
                      <span>Who can see it</span>
                      <div className="segmented small">
                        {PRIVACIES.map((one) => (
                          <button
                            key={one.key}
                            className={privacy === one.key ? "seg active" : "seg"}
                            disabled={busy}
                            onClick={() => setPrivacy(one.key)}
                          >
                            {one.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {later && (
                    <WhenPick
                      label={many ? "First one goes out" : "Goes out"}
                      value={first}
                      disabled={busy}
                      onChange={setFirst}
                    />
                  )}

                  {later && many && (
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
                    <span>Made for kids</span>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={kids}
                        disabled={busy}
                        onChange={(e) => setKids(e.target.checked)}
                      />
                      <span>{kids ? "Yes" : "No"}</span>
                    </label>
                  </div>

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
                    <button
                      className="btn primary"
                      disabled={busy || !account || waiting.length === 0 || !!tooLate}
                      onClick={publish}
                    >
                      {busy
                        ? "Uploading…"
                        : waiting.length === 0
                          ? "Nothing chosen"
                          : later
                            ? many
                              ? `Schedule ${waiting.length}`
                              : "Schedule it"
                            : many
                              ? `Upload ${waiting.length}`
                              : "Upload to YouTube"}
                    </button>
                  </div>
                </div>

                {/* What the answers above will do, in a sentence, with the
                    channel it is all going to. Under the row, not beside it:
                    a sentence this long cannot share a line with the controls
                    without pushing one of them off the end. */}
                <div className="yt-act">
                  <span className={tooLate ? "yt-mean bad" : "yt-mean"}>
                    {tooLate ? (
                      tooLate
                    ) : later ? (
                      <>
                        {many
                          ? `It goes up private now, and YouTube makes the ${waiting.length} of them public from ${whenReads(startsAt)}`
                          : `It goes up private now, and YouTube makes it public on ${whenReads(startsAt)}`}
                        {lastAt && lastAt !== startsAt ? `, the last on ${whenReads(lastAt)}` : ""}
                        . That happens on YouTube, so this app does not have to be
                        running.
                        {soon
                          ? many
                            ? " That is soon — uploading them all may take longer than that, and any that arrive after their time will be refused rather than published early."
                            : " That is soon — if the upload takes longer than that, YouTube will refuse the time rather than publish it early."
                          : ""}
                      </>
                    ) : (
                      PRIVACIES.find((one) => one.key === privacy)?.blurb
                    )}
                    {kids ? " For kids turns off comments, notifications and personalised ads." : ""}
                    {ai ? " The “altered or synthetic content” label shows under the video." : ""}
                  </span>
                  {/* Which channel: a batch sent to the wrong account is ten
                      videos to take down. */}
                  {chosen && (
                    <span className="yt-dest">
                      to <strong>{chosen.channel ?? chosen.name}</strong>
                    </span>
                  )}
                </div>
              </div>
              )}
            </>
          )}
        </>
      )}

      {problem && (
        <p className="note bad" style={{ marginTop: 12 }}>
          {problem}
        </p>
      )}
    </Block>
  );
}

/** One connected account. The ✕ is its own button, so neither one nests. */
function Card({
  account,
  on,
  busy,
  onPick,
  onDrop,
}: {
  account: YoutubeAccount;
  on: boolean;
  busy: boolean;
  onPick: () => void;
  onDrop: () => void;
}) {
  const face = account.channel_avatar ?? account.avatar;
  const name = account.channel ?? account.name;
  return (
    <div className={on ? "yt-account on" : "yt-account"}>
      <button className="yt-main" disabled={busy} onClick={onPick}>
        {face ? (
          <img src={face} alt="" />
        ) : (
          <span className="yt-blank">{name.slice(0, 1).toUpperCase()}</span>
        )}
        <span className="yt-who">
          <strong>{name}</strong>
          <span>{account.email ?? account.name}</span>
        </span>
        {on && <span className="yt-tick">✓</span>}
      </button>
      <button className="yt-drop" title="Disconnect this account" disabled={busy} onClick={onDrop}>
        ✕
      </button>
    </div>
  );
}

/**
 * One video, ready to go up.
 *
 * Once it is published the fields collapse to a single settled line: there is
 * nothing left to edit, and a run of ten finished rows should read as a list,
 * not as ten forms.
 */
function Item({
  video,
  row,
  busy,
  privacy,
  onEdit,
}: {
  video: Publishable;
  row: Row;
  busy: boolean;
  privacy: Privacy;
  onEdit: (patch: Partial<Row>) => void;
}) {
  const done = row.state === "done";
  const climbing = row.state === "going" && row.total > 0;

  return (
    <div className={done ? "yt-item done" : "yt-item"}>
      <div className="yt-thumb">
        <video src={stillOf(video.file, video.from)} muted playsInline preload="metadata" />
        <span className="yt-dur">{clock(video.seconds)}</span>
      </div>

      <div className="yt-fields">
        {done ? (
          <>
            <span className="yt-won">
              {/* A tick either way: the upload is what succeeded here. What
                  is still to come is said in words, not in a glyph nobody
                  can read at 11px. */}
              <span className="yt-badge">✓</span>
              <span className="yt-said-up">{row.goesAt ? "Scheduled" : "Published"}</span>
              {video.language && <span className="yt-tag">{video.language}</span>}
              {/* A scheduled one really is private on YouTube until its time,
                  so saying "private" would be true and useless. Say when it
                  stops being private instead. */}
              {row.goesAt ? (
                <span className="yt-tag when">Public on {whenReads(row.goesAt)}</span>
              ) : (
                <span className="yt-tag">{row.became ?? privacy}</span>
              )}
              {row.kids && <span className="yt-tag">For kids</span>}
              {row.ai && <span className="yt-tag">Made with AI</span>}
            </span>
            <strong className="yt-title">{row.title}</strong>
            {row.url && (
              <span className="yt-link">
                <button className="btn ghost tiny" onClick={() => void openUrl(row.url!)}>
                  Watch on YouTube ↗
                </button>
                {/* The real address, because that is the proof it is up. */}
                <code className="mono">youtu.be/{row.id}</code>
              </span>
            )}
          </>
        ) : (
          <Words row={row} busy={busy} onEdit={onEdit} />
        )}

        {climbing && (
          <div className="yt-climb">
            <div className="progress">
              <i style={{ width: `${Math.round((row.sent / row.total) * 100)}%` }} />
            </div>
            <span className="take-meta">
              {(row.sent / 1e6).toFixed(1)} of {(row.total / 1e6).toFixed(1)} MB
            </span>
          </div>
        )}
        {row.state === "going" && !climbing && <p className="hint muted">Starting the upload…</p>}

        {row.became && <Became became={row.became} privacy={privacy} />}
        {row.why && <p className="note bad yt-said">{row.why}</p>}
      </div>
    </div>
  );
}

/** The title and the description one video goes up with. */
function Words({ row, busy, onEdit }: { row: Row; busy: boolean; onEdit: (patch: Partial<Row>) => void }) {
  const near = (now: number, most: number) => (now > most * 0.9 ? "yt-count near" : "yt-count");
  return (
    <>
      <label className="field" style={{ marginTop: 0 }}>
        <span className="yt-label">
          Title <i className={near(row.title.length, TITLE_MAX)}>{row.title.length}/{TITLE_MAX}</i>
        </span>
        <input
          type="text"
          value={row.title}
          maxLength={TITLE_MAX}
          disabled={busy}
          onChange={(e) => onEdit({ title: e.target.value })}
        />
      </label>

      <label className="field">
        <span className="yt-label">
          Description{" "}
          <i className={near(row.description.length, DESCRIPTION_MAX)}>
            {row.description.length}/{DESCRIPTION_MAX}
          </i>
        </span>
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

/** Where one video of several has got to, in the room a line has. */
function Standing({ row, privacy }: { row: Row; privacy: Privacy }) {
  if (row.state === "going") {
    const up = row.total > 0 ? Math.round((row.sent / row.total) * 100) : 0;
    return <span className="send-word" role="status">{up ? `Uploading ${up}%` : "Starting…"}</span>;
  }
  if (row.state === "failed") return <span className="send-word bad" role="status">Not uploaded</span>;
  if (row.state !== "done") return null;
  return (
    <>
      {row.goesAt ? (
        <span className="yt-tag when">Public on {whenReads(row.goesAt)}</span>
      ) : (
        <span className="yt-tag">{row.became ?? privacy}</span>
      )}
      {row.url && (
        <button className="btn ghost tiny" onClick={() => void openUrl(row.url!)}>
          Watch ↗
        </button>
      )}
    </>
  );
}

function Became({ became, privacy, some }: { became: string; privacy: Privacy; some?: boolean }) {
  return (
    <p className="note yt-said">
      YouTube published {some ? "some of these" : "this"} as <strong>{became}</strong>, not {privacy}. That is what it does with every upload made
      through the API until the Google project behind this sign-in has passed YouTube's API audit. {some ? "The videos are" : "The video is"} really
      there — switch {some ? "them" : "it"} in YouTube Studio, or apply for the audit once.
    </p>
  );
}
