/**
 * The batches made before, to look back at and to open again.
 *
 * Opening one puts it back as it was made: its ideas, a tab for each video
 * with its script, pictures and spoken lines, and the finished videos.
 */

import { useEffect, useState } from "react";
import { Block } from "./Block";
import { Pager } from "./Pager";
import { getBatch, getBatchesPage, videoUrl, type MadeBatch, type ShortVideo } from "./shortsApi";
import { useEnginePages } from "./usePaged";

const SIZE = 5;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

interface BatchHistoryProps {
  /** Goes up when a video was made, so that the list is asked for again. */
  made: number;
  busy: boolean;
  /** The one on the page. */
  open: string;
  /** What opening one would write over, or nothing. */
  replaces: string;
  onOpen: (id: string, videos: ShortVideo[]) => void;
  onShow: (file: string) => void;
  onError: (why: string) => void;
}

export function BatchHistory({ made, busy, open, replaces, onOpen, onShow, onError }: BatchHistoryProps) {
  // An engine from before there was a history has none to show.
  const pages = useEnginePages((page) => getBatchesPage(page, SIZE));
  const { refresh } = pages;
  const [unfolded, setUnfolded] = useState("");
  const [sure, setSure] = useState("");
  const [opening, setOpening] = useState("");
  useEffect(() => void refresh(), [refresh, made]);

  const items = pages.got?.items ?? [];
  if (!items.length) return null;

  async function take(batch: MadeBatch) {
    if (replaces && sure !== batch.id) return setSure(batch.id);
    setSure("");
    setOpening(batch.id);
    try {
      onOpen(batch.id, (await getBatch(batch.id)).videos);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening("");
    }
  }

  return (
    <Block
      fold
      title="History"
      note="The batches you have made, newest first. Open one and it comes back with its ideas, scripts, pictures and voices, so changing one thing and making it again only costs that one thing."
      aside={<span className="count">{plural(pages.got!.total, "batch").replace("batchs", "batches")}</span>}
    >
      <div className="takes">
        {items.map((batch) => {
          const on = unfolded === batch.id;
          const languages = [...new Set(batch.videos.flatMap((one) => one.language ?? []))];
          return (
            <div key={batch.id} className={batch.id === open ? "take-batch on" : "take-batch"}>
              <div className="take-batch-head">
                <button type="button" className="take-batch-fold" aria-expanded={on} title={on ? "Hide its videos" : "Show its videos"} onClick={() => setUnfolded(on ? "" : batch.id)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true" width="13" height="13">
                    <path d="M8 5l8 7-8 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <strong>{new Date(batch.created).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</strong>
                  <span className="take-meta">
                    {[plural(batch.videos.length, "video"), languages.join(", "), on ? "" : [...new Set(batch.videos.map((one) => one.title))].join(" · ")].filter(Boolean).join(" · ")}
                  </span>
                </button>
                <button className={sure === batch.id ? "btn primary tiny" : "btn ghost tiny"} disabled={busy || !!opening} onClick={() => void take(batch)}>
                  {opening === batch.id ? "Opening…" : sure === batch.id ? `Replace ${replaces}?` : "Open"}
                </button>
              </div>
              {on && (
                <div className="batch-videos">
                  {batch.videos.map((one) => (
                    <div className="batch-video" key={one.id}>
                      <video src={videoUrl(one.file)} controls playsInline preload="metadata" />
                      {languages.length > 1 && one.language && <span className="lang-tag">{one.language}</span>}
                      <strong>{one.title}</strong>
                      <span className="hint muted" style={{ margin: 0 }}>{one.seconds.toFixed(0)}s</span>
                      <button className="btn ghost tiny" onClick={() => onShow(one.file)}>Show the file</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <Pager {...pages.turn} of="batches" />
    </Block>
  );
}
