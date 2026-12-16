import { useEffect, useMemo, useRef, useState } from "react";

import { dayOf, gridFor, joinWhen, midnight, splitWhen, twelveHour, twentyFourHour } from "./clock";

/**
 * Picking a moment, without the browser's own date control.
 *
 * `<input type="datetime-local">` is one field that draws itself differently
 * on every platform, shows the date in whatever order the machine's locale
 * says, and offers a 24-hour clock here however the rest of the app reads.
 * This is the same job done in the app's own furniture: a calendar that opens
 * over the panel, and the time as an hour, a minute and AM or PM — three
 * answers, each one a short list, none of them typed.
 *
 * The value passed in and out stays `YYYY-MM-DDTHH:mm` in local wall-clock
 * time — the shape `Date.parse` reads as local, which is what the panel hands
 * to YouTube. Nothing here ever works in UTC.
 */

const headingOf = (when: Date) =>
  when.toLocaleDateString(undefined, { month: "long", year: "numeric" });

/**
 * The seven column headings, in the viewer's own language.
 *
 * Built from a week that really happened — 1 September 2024 was a Sunday — so
 * the names come from `Intl` rather than from a hard-coded English list that
 * would be wrong for a Khmer reader.
 */
const WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  new Date(2024, 8, 1 + i).toLocaleDateString(undefined, { weekday: "narrow" }),
);

/** Roughly how tall the calendar is, for deciding which way it opens. */
const CAL_TALL = 290;

function Calendar({
  day,
  down,
  onPick,
  onClose,
}: {
  day: string;
  down: boolean;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  const today = dayOf(new Date());
  const [month, setMonth] = useState(() => {
    const at = midnight(day || today);
    return new Date(at.getFullYear(), at.getMonth(), 1);
  });

  /* The month the clock is in: there is nothing to pick before it. */
  const floor = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, []);

  const cells = gridFor(month);
  const back = month > floor;

  return (
    <div className={down ? "cal down" : "cal"} role="dialog" aria-label="Pick a date">
      <div className="cal-head">
        <button
          type="button"
          className="cal-step"
          disabled={!back}
          aria-label="Previous month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        >
          ‹
        </button>
        <strong>{headingOf(month)}</strong>
        <button
          type="button"
          className="cal-step"
          aria-label="Next month"
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        >
          ›
        </button>
      </div>

      <div className="cal-days">
        {WEEKDAYS.map((name, i) => (
          <span key={i} className="cal-dow">
            {name}
          </span>
        ))}
        {cells.map((cell, i) =>
          cell === null ? (
            <span key={i} />
          ) : (
            <button
              key={cell}
              type="button"
              /* A day that has gone cannot be scheduled, so it is not offered. */
              disabled={cell < today}
              className={
                "cal-day" +
                (cell === day ? " on" : "") +
                (cell === today ? " today" : "")
              }
              onClick={() => {
                onPick(cell);
                onClose();
              }}
            >
              {Number(cell.slice(8))}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

/**
 * The date and the time of day, as three cells of the row they sit in.
 *
 * Returned as a fragment rather than a wrapper, so each cell wraps on its own
 * when the window is narrow — the same way every other control in that footer
 * behaves.
 */
export default function WhenPick({
  value,
  label,
  disabled,
  onChange,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  /* Upwards normally — this row sits at the foot of a tall card — but down
     when the panel has been scrolled near the top of the window and there is
     nothing above it to open into. */
  const [down, setDown] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { day, hour, minute } = splitWhen(value);

  /* Click anywhere else, or press Escape, and the calendar goes away. */
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const today = dayOf(new Date());
  const now = new Date();
  /* On today only, a time that has already gone is not worth offering. */
  const gone = (h: number, m: number) =>
    day === today && (h < now.getHours() || (h === now.getHours() && m <= now.getMinutes()));

  const { shown, pm } = twelveHour(hour);
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);

  const setHour = (h12: number, afternoon: boolean) =>
    onChange(joinWhen(day, twentyFourHour(h12, afternoon), minute));

  const reads = day
    ? midnight(day).toLocaleDateString(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Pick a day";

  return (
    <>
      <div className="field when-cell" style={{ marginTop: 0 }} ref={box}>
        <span>{label}</span>
        <button
          type="button"
          className={open ? "when-day open" : "when-day"}
          disabled={disabled}
          aria-expanded={open}
          onClick={() => {
            const top = box.current?.getBoundingClientRect().top ?? 0;
            setDown(top < CAL_TALL);
            setOpen((was) => !was);
          }}
        >
          <span>{reads}</span>
          {/* A calendar, drawn rather than borrowed: the platform's own glyph
              is a different shape and weight in every browser. */}
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1.5" y="3" width="13" height="11.5" rx="2.2" />
            <path d="M1.5 6.6h13M5.2 1.6v2.6M10.8 1.6v2.6" />
          </svg>
        </button>
        {open && (
          <Calendar
            down={down}
            day={day}
            onPick={(next) => onChange(joinWhen(next, hour, minute))}
            onClose={() => setOpen(false)}
          />
        )}
      </div>

      <div className="field" style={{ marginTop: 0 }}>
        <span>At</span>
        <div className="when-time">
          <span className="select-wrap">
            <select
              aria-label="Hour"
              value={shown}
              disabled={disabled}
              onChange={(e) => setHour(Number(e.target.value), pm)}
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((h12) => (
                <option
                  key={h12}
                  value={h12}
                  /* Dead only if every minute inside it has gone. */
                  disabled={gone(twentyFourHour(h12, pm), 55)}
                >
                  {h12}
                </option>
              ))}
            </select>
          </span>
          <i className="when-colon">:</i>
          <span className="select-wrap">
            <select
              aria-label="Minute"
              value={minute}
              disabled={disabled}
              onChange={(e) => onChange(joinWhen(day, hour, Number(e.target.value)))}
            >
              {minutes.map((m) => (
                <option key={m} value={m} disabled={gone(hour, m)}>
                  {String(m).padStart(2, "0")}
                </option>
              ))}
            </select>
          </span>
          {/* Morning or afternoon is two answers, so it is two buttons you can
              see rather than a third list you have to open. */}
          <div className="segmented small">
            <button
              type="button"
              className={pm ? "seg" : "seg active"}
              /* By the afternoon there is no morning left to schedule into.
                 Never the half that is showing, though: a segmented control
                 with neither side active reads as broken. */
              disabled={disabled || (pm && gone(11, 55))}
              onClick={() => setHour(shown, false)}
            >
              AM
            </button>
            <button
              type="button"
              className={pm ? "seg active" : "seg"}
              disabled={disabled || (!pm && gone(23, 55))}
              onClick={() => setHour(shown, true)}
            >
              PM
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
