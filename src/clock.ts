/**
 * Local wall-clock arithmetic, with no UTC anywhere in it.
 *
 * A publish time is a time of day in the place the person is sitting: nine
 * tomorrow morning means nine on their clock. The value is carried as
 * `YYYY-MM-DDTHH:mm` — the shape `Date.parse` reads as local — and only
 * becomes an instant at the edge, on its way to YouTube. `toISOString` has no
 * business here: it would be wrong by exactly the offset from UTC.
 *
 * Kept apart from the component that draws it so it can be tested on its own,
 * which is where the awkward cases live: midnight and noon on a twelve-hour
 * clock, and the blank days at the head of a month.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** The date half and the time half of a local `YYYY-MM-DDTHH:mm`. */
export function splitWhen(value: string): { day: string; hour: number; minute: number } {
  const [day = "", clock = ""] = value.split("T");
  const [h = "0", m = "0"] = clock.split(":");
  return { day, hour: Number(h) || 0, minute: Number(m) || 0 };
}

/** Put one back together. */
export function joinWhen(day: string, hour: number, minute: number): string {
  return `${day}T${pad(hour)}:${pad(minute)}`;
}

/** A `Date` as `YYYY-MM-DD`, in local time rather than UTC. */
export function dayOf(when: Date): string {
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

/** Midnight at the start of a `YYYY-MM-DD`, in local time. */
export function midnight(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * A 24-hour hour as a twelve-hour clock reads it.
 *
 * The two ends are what catch people out: midnight is 12 AM, not 0 AM, and
 * noon is 12 PM, not 0 PM. Both come out of `hour % 12` as zero, so both have
 * to be named rather than calculated.
 */
export function twelveHour(hour: number): { shown: number; pm: boolean } {
  return { shown: hour % 12 === 0 ? 12 : hour % 12, pm: hour >= 12 };
}

/** And back again. */
export function twentyFourHour(shown: number, pm: boolean): number {
  return (shown % 12) + (pm ? 12 : 0);
}

/**
 * Every cell of one month's grid, Sunday first.
 *
 * `null` is a blank before the 1st or after the last, so the month always
 * fills whole rows of seven.
 */
export function gridFor(month: Date): (string | null)[] {
  const year = month.getFullYear();
  const index = month.getMonth();
  const days = new Date(year, index + 1, 0).getDate();
  const cells: (string | null)[] = Array(new Date(year, index, 1).getDay()).fill(null);
  for (let d = 1; d <= days; d += 1) cells.push(dayOf(new Date(year, index, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/**
 * How far apart a run of videos goes out.
 *
 * The Batch page exists to fill a week's posting schedule, and posting ten
 * videos in the same minute is the one thing that guarantees nobody sees
 * nine of them. So a schedule is a first time and a gap, not ten dates typed
 * by hand. Shared by every panel that schedules, so YouTube and the others
 * cannot drift into offering different answers to the same question.
 */
export const GAPS: { key: string; label: string; hours: number }[] = [
  { key: "0", label: "All at once", hours: 0 },
  { key: "1", label: "1 hour apart", hours: 1 },
  { key: "4", label: "4 hours apart", hours: 4 },
  { key: "12", label: "12 hours apart", hours: 12 },
  { key: "24", label: "A day apart", hours: 24 },
  { key: "48", label: "Two days apart", hours: 48 },
  { key: "168", label: "A week apart", hours: 168 },
];

/** The hours of a gap, by its key. */
export const gapHours = (key: string) => Number(GAPS.find((one) => one.key === key)?.hours ?? 0);

/** Nine tomorrow morning — a sensible first offer, and never in the past. */
export function tomorrowMorning(): string {
  const when = new Date();
  when.setDate(when.getDate() + 1);
  return joinWhen(dayOf(when), 9, 0);
}

/** How a scheduled moment reads to a person. */
export const whenReads = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
