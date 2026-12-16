/**
 * The date maths behind the publish time.
 *
 * Run by `npm test`. Node strips the types itself, so there is nothing to
 * build — but that also means this file cannot import a `.tsx`, which is why
 * the arithmetic lives in `clock.ts` apart from the component that draws it.
 */
import assert from "node:assert/strict";
import process from "node:process";

import {
  dayOf,
  gridFor,
  joinWhen,
  midnight,
  splitWhen,
  twelveHour,
  twentyFourHour,
} from "./clock.ts";

let ok = 0;
function check(what: string, run: () => void) {
  try {
    run();
    ok += 1;
    console.log(`  ok   ${what}`);
  } catch (e) {
    console.error(`  FAIL ${what}\n       ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  }
}

check("a moment splits into a day and a time, and goes back together", () => {
  assert.deepEqual(splitWhen("2026-12-16T09:05"), { day: "2026-12-16", hour: 9, minute: 5 });
  assert.equal(joinWhen("2026-12-16", 9, 5), "2026-12-16T09:05");
  // Round trip, including the single digits that need padding back.
  for (const value of ["2026-01-02T00:00", "2026-12-31T23:55", "2027-06-05T13:30"]) {
    const { day, hour, minute } = splitWhen(value);
    assert.equal(joinWhen(day, hour, minute), value);
  }
});

check("a half-written moment does not throw", () => {
  assert.deepEqual(splitWhen(""), { day: "", hour: 0, minute: 0 });
  assert.deepEqual(splitWhen("2026-12-16"), { day: "2026-12-16", hour: 0, minute: 0 });
});

check("the value is read as local time, not UTC", () => {
  // The whole point of the `YYYY-MM-DDTHH:mm` shape: parsed back, it is the
  // same wall-clock moment, whatever time zone this machine is in.
  const when = new Date(2026, 11, 16, 9, 0);
  const value = joinWhen(dayOf(when), 9, 0);
  assert.equal(Date.parse(value), when.getTime());
  // An hour either side of midnight is where a UTC slip would show first.
  const late = new Date(2026, 11, 16, 23, 30);
  assert.equal(dayOf(late), "2026-12-16");
  const early = new Date(2026, 11, 16, 0, 30);
  assert.equal(dayOf(early), "2026-12-16");
});

check("midnight and noon read the way a twelve-hour clock reads them", () => {
  // Both come out of `hour % 12` as zero, which is the trap.
  assert.deepEqual(twelveHour(0), { shown: 12, pm: false }, "midnight is 12 AM");
  assert.deepEqual(twelveHour(12), { shown: 12, pm: true }, "noon is 12 PM");
  assert.deepEqual(twelveHour(9), { shown: 9, pm: false });
  assert.deepEqual(twelveHour(13), { shown: 1, pm: true });
  assert.deepEqual(twelveHour(23), { shown: 11, pm: true });

  assert.equal(twentyFourHour(12, false), 0, "12 AM is hour 0");
  assert.equal(twentyFourHour(12, true), 12, "12 PM is hour 12");
  assert.equal(twentyFourHour(1, true), 13);

  // Every hour of the day survives the round trip.
  for (let h = 0; h < 24; h += 1) {
    const { shown, pm } = twelveHour(h);
    assert.equal(twentyFourHour(shown, pm), h, `hour ${h}`);
    assert.ok(shown >= 1 && shown <= 12, `hour ${h} shows as ${shown}`);
  }
});

check("a month grid starts on the right weekday and fills whole rows", () => {
  // December 2026 begins on a Tuesday, so two blanks come first.
  const dec = gridFor(new Date(2026, 11, 1));
  assert.equal(dec.length % 7, 0);
  assert.deepEqual(dec.slice(0, 2), [null, null]);
  assert.equal(dec[2], "2026-12-01");
  assert.equal(dec.filter(Boolean).length, 31);
  assert.equal(dec.filter(Boolean).at(-1), "2026-12-31");

  // A month that begins on a Sunday has no blanks at all in front of it.
  const feb = gridFor(new Date(2026, 1, 1));
  assert.equal(feb[0], "2026-02-01");
  assert.equal(feb.filter(Boolean).length, 28);

  // And a leap February really has 29.
  assert.equal(gridFor(new Date(2028, 1, 1)).filter(Boolean).length, 29);
});

check("a day string comes back as the start of that day", () => {
  const at = midnight("2026-12-16");
  assert.equal(at.getFullYear(), 2026);
  assert.equal(at.getMonth(), 11);
  assert.equal(at.getDate(), 16);
  assert.equal(at.getHours(), 0);
  assert.equal(dayOf(at), "2026-12-16");
});

check("days sort as text, which is what the calendar relies on", () => {
  // The calendar greys out a day with `cell < today` — a string compare. It
  // only tells the truth because the parts are zero-padded.
  assert.ok("2026-01-02" < "2026-01-10");
  assert.ok("2026-09-30" < "2026-10-01");
  assert.ok("2026-12-31" < "2027-01-01");
  assert.equal(dayOf(new Date(2026, 0, 2)), "2026-01-02");
});

console.log(process.exitCode ? "\nsomething failed" : `\nall ok (${ok})`);
