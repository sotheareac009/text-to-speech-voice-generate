/**
 * The choosing, apart from the drawing.
 *
 * `Picker.tsx` is the dialog; everything here is what it would otherwise do
 * inline and nobody could test. The split is the same one `clock.ts` makes
 * for `When.tsx`, and for the same reason: `npm test` runs on plain Node,
 * which strips types but cannot import a `.tsx`.
 *
 * All of it is pure. Given the same choices and the same key it returns the
 * same answer, which is what makes the keyboard behaviour checkable without
 * a browser.
 */

/**
 * One thing that can be picked.
 *
 * `blurb` is the reason this exists as a dialog rather than a dropdown. The
 * voice engine has always described every voice, read and master in a
 * sentence — "Retail-ad energy. Launches, discounts, limited offers." — and
 * a `<select>` has nowhere to put a sentence, so the app threw them away and
 * showed a bare word instead. Picking a read called "promo" over one called
 * "premium" is guesswork; picking between those two sentences is a decision.
 */
export interface Choice {
  key: string;
  label: string;
  blurb?: string;
  /** Choices sharing a group are variants of one idea, shown under a heading. */
  group?: string;
  /** The short name inside a group, when the group name is the headline. */
  variant?: string;
  /** Shown on the right of the row: a target loudness, a pace, a length. */
  note?: string;
  /** The voice it is, for one that can be listened to first. */
  hear?: string;
  /** Made by the person using the app, so it can be renamed and deleted. */
  mine?: boolean;
}

/** The groups, in the order the choices first mention them. */
export function groupsOf(choices: Choice[]): string[] {
  const seen: string[] = [];
  for (const one of choices) {
    const group = one.group ?? "";
    if (!seen.includes(group)) seen.push(group);
  }
  return seen;
}

/** The choices in one group, in their own order. */
export function inGroup(choices: Choice[], group: string): Choice[] {
  return choices.filter((one) => (one.group ?? "") === group);
}

/**
 * The chosen one, or nothing.
 *
 * Nothing is a real answer and not a bug: a saved brief can name a voice that
 * has since been deleted, and the engine can be mid-restart with an empty
 * list. The button says so in words rather than showing a blank, which is
 * what a `<select>` with no matching option does.
 */
export function chosen(choices: Choice[], key: string): Choice | undefined {
  return choices.find((one) => one.key === key);
}

/**
 * What the button reads when nothing matches.
 *
 * The key itself, if there is one — a brief that names a voice this machine
 * no longer has should say which, so it can be fixed — and otherwise the
 * caller's own wording for "not set".
 */
export function buttonText(choices: Choice[], key: string, empty: string): string {
  const one = chosen(choices, key);
  if (one) return one.group && one.variant ? `${one.group} — ${one.variant}` : one.label;
  return key ? key : empty;
}

/** Whether a choice matches what has been typed into the dialog's filter. */
export function matches(one: Choice, query: string): boolean {
  const want = query.trim().toLowerCase();
  if (!want) return true;
  return [one.label, one.blurb, one.group, one.variant, one.key]
    .filter((part): part is string => typeof part === "string")
    .some((part) => part.toLowerCase().includes(want));
}

/** The choices left after filtering, which is what the arrows move through. */
export function filtered(choices: Choice[], query: string): Choice[] {
  return choices.filter((one) => matches(one, query));
}

/**
 * Where an arrow key lands.
 *
 * Wraps at both ends, because a list in a dialog has no scrollbar to tell you
 * it has finished and pressing down twice more at the bottom feeling like a
 * broken key is worse than looping. A key that is not in the list — filtered
 * out by what was typed, or deleted from the engine — starts from the top, so
 * the first press always lands somewhere.
 */
export function moveBy(choices: Choice[], key: string, step: number): string {
  if (choices.length === 0) return key;
  const at = choices.findIndex((one) => one.key === key);
  if (at < 0) return choices[step > 0 ? 0 : choices.length - 1].key;
  const next = (at + step + choices.length) % choices.length;
  return choices[next].key;
}

/** Turning the engine's loudness target into something a person reads. */
export function loudness(target: number | undefined): string | undefined {
  return typeof target === "number" && Number.isFinite(target)
    ? `${target.toFixed(1)} LUFS`
    : undefined;
}
