/**
 * Every token the app has used, behind the Claude session card.
 *
 * The card says how much of the plan is gone; this says what this app spent
 * it on: Shorts, Batch, Cartoon, 3D cartoon, 2D animation and 3D explainer, and each video in them.
 */

import { useEffect, useMemo, useState } from "react";
import { CostDetail, CostGauge, CostToggle, inTokens, SHORT_FREE, VOICE_FREE } from "./Cost";
import { Pager } from "./Pager";
import { getTokenUse, tokensOf, type Used, type UseKind } from "./usedTokens.ts";
import { usePaged } from "./usePaged";

const KINDS: { key: UseKind; name: string }[] = [
  { key: "shorts", name: "Shorts" },
  { key: "batch", name: "Batch" },
  { key: "cartoon", name: "Cartoon" },
  { key: "toon3d", name: "3D cartoon" },
  { key: "cutout", name: "2D animation" },
  { key: "explain3d", name: "3D explainer" },
];
const NAME = Object.fromEntries(KINDS.map((k) => [k.key, k.name])) as Record<UseKind, string>;

type Period = "today" | "week" | "all";
const PERIODS: { key: Period; name: string }[] = [
  { key: "today", name: "Today" },
  { key: "week", name: "7 days" },
  { key: "all", name: "All time" },
];

/** Midnight, today or six days before it: "7 days" counts today as one. */
function since(period: Period): number {
  if (period === "all") return 0;
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  if (period === "week") day.setDate(day.getDate() - 6);
  return day.getTime();
}

const total = (list: Used[]) => list.reduce((n, one) => n + tokensOf(one.spent), 0);
const shareSaid = (part: number, whole: number) => {
  const share = whole ? (part / whole) * 100 : 0;
  return share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
};

const SIZES = [10, 25, 50, 100];
const SIZE_KEPT = "tokens.perPage";

function Videos({ list }: { list: Used[] }) {
  const [size, setSize] = useState(() => {
    const kept = Number(localStorage.getItem(SIZE_KEPT));
    return SIZES.includes(kept) ? kept : SIZES[0];
  });
  const { shown, turn } = usePaged(list, size);
  const [open, setOpen] = useState("");
  return (
    <>
      <ul className="tokens-list">
        {shown.map((one) => (
          <li key={`${one.kind}-${one.id}`}>
            <div className="tokens-row">
              <span className="tokens-what">
                <strong title={one.title}>{one.title}</strong>
                <span>
                  {NAME[one.kind]} · {new Date(one.at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}
                  {one.unfinished && " · Not finished"}
                </span>
              </span>
              {one.spent ? <CostGauge spent={one.spent} /> : <span className="tokens-none">No record</span>}
              <span className="tokens-arrow">
                <CostToggle
                  spent={one.spent}
                  id={`use-${one.id}`}
                  title={one.title}
                  open={open === one.id}
                  onToggle={() => setOpen(open === one.id ? "" : one.id)}
                />
              </span>
            </div>
            {open === one.id && one.spent?.steps && (
              <CostDetail
                spent={one.spent}
                id={`use-${one.id}`}
                free={one.kind === "shorts" || one.kind === "batch" ? SHORT_FREE : VOICE_FREE}
                apart={one.kind === "shorts" || one.kind === "batch" ? "Research and drafts that were not used are not counted here." : "Writing the script and translating are not counted here."}
              />
            )}
          </li>
        ))}
      </ul>
      {list.length > SIZES[0] && (
        <div className="tokens-pages">
          <label>
            <select
              value={size}
              onChange={(e) => {
                const next = Number(e.target.value);
                localStorage.setItem(SIZE_KEPT, String(next));
                setSize(next);
                // Stay with the video that was at the top of the page.
                turn.onTurn(Math.floor((turn.page * size) / next));
              }}
            >
              {SIZES.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            per page
          </label>
          <Pager {...turn} of="videos" />
        </div>
      )}
    </>
  );
}

export function TokenUse({ onClose }: { onClose: () => void }) {
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  const [all, setAll] = useState<Used[] | null>(null);
  const [error, setError] = useState(false);
  const [period, setPeriod] = useState<Period>("all");
  const [kind, setKind] = useState<UseKind | "">("");

  useEffect(() => () => from?.focus?.(), [from]);
  useEffect(() => {
    getTokenUse().then(setAll, () => setError(true));
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const mine = useMemo(() => {
    const start = since(period);
    return (all ?? []).filter((one) => one.at >= start);
  }, [all, period]);
  const sum = total(mine);
  const shown = kind ? mine.filter((one) => one.kind === kind) : mine;

  return (
    <div className="vd-shade" onMouseDown={onClose}>
      <div className="vd-box tokens-box" role="dialog" aria-modal="true" aria-label="Token use" onMouseDown={(e) => e.stopPropagation()}>
        <div className="vd-head">
          <div>
            <strong>Token use</strong>
            <p>The Claude tokens this app used to make your videos.</p>
          </div>
          <button type="button" className="pick-x" onClick={onClose} aria-label="Close" autoFocus>
            ✕
          </button>
        </div>
        <div className="sheet-body">
          {error ? (
            <p className="note bad" role="alert">The shorts engine did not answer. Start it, then open this again.</p>
          ) : !all ? (
            <p className="hint" role="status">Adding it up…</p>
          ) : (
            <>
              <div className="tokens-top">
                <span className="tokens-sum" title={`${sum.toLocaleString()} tokens`}>
                  <strong>{inTokens(sum)}</strong> tokens
                </span>
                <div className="segmented small" role="group" aria-label="Period">
                  {PERIODS.map((p) => (
                    <button key={p.key} type="button" className={`seg${period === p.key ? " active" : ""}`} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tokens-kinds" role="group" aria-label="Category">
                {KINDS.map((k) => {
                  const own = mine.filter((one) => one.kind === k.key);
                  const tokens = total(own);
                  return (
                    <button
                      key={k.key}
                      type="button"
                      className={`tokens-kind${kind === k.key ? " active" : ""}`}
                      aria-pressed={kind === k.key}
                      title={kind === k.key ? "Show every category" : `Show only ${k.name}`}
                      onClick={() => setKind(kind === k.key ? "" : k.key)}
                    >
                      <span>{k.name}</span>
                      <strong>{inTokens(tokens)}</strong>
                      <span className="cost-bar" aria-hidden="true">
                        <i style={{ width: `${sum ? (tokens / sum) * 100 : 0}%` }} />
                      </span>
                      <small>
                        {shareSaid(tokens, sum)} · {own.length} {own.length === 1 ? "video" : "videos"}
                      </small>
                    </button>
                  );
                })}
              </div>
              {shown.length ? (
                <Videos key={`${kind}-${period}`} list={shown} />
              ) : (
                <p className="hint tokens-empty">
                  No {kind ? `${NAME[kind]} videos` : "videos"} {period === "today" ? "today" : period === "week" ? "in the last 7 days" : "yet"}.
                </p>
              )}
              <p className="hint tokens-foot">
                Not counted: ideas, unused drafts, cartoon scripts and translations, videos you deleted, and Claude used outside this app, such as in VS Code.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
