/**
 * A formula's story as steps to move about, and as the words the engine keeps.
 *
 * Kept as one numbered text, "1. … 2. …", because that is what the script
 * writer reads. Apart from the page so it can be checked without a browser.
 */

/** The words into steps. Without numbers, each line is one. */
export function stepsOf(story: string): string[] {
  const rows = story.split("\n");
  const numbered = rows.some((row) => /^\s*\d+[.)]\s+/.test(row));
  const out: string[] = [];
  for (const row of rows) {
    const starts = !numbered || /^\s*\d+[.)]\s+/.test(row);
    const words = numbered ? row.replace(/^\s*\d+[.)]\s+/, "").trim() : row.trim();
    if (!words) continue;
    if (starts || !out.length) out.push(words);
    else out[out.length - 1] += `\n${words}`;
  }
  return out;
}

/** And back. Empty ones are left out. */
export const storyOf = (steps: string[]): string =>
  steps
    .map((step) => step.split("\n").map((row) => row.trim()).filter(Boolean).join("\n"))
    .filter(Boolean)
    .map((step, n) => `${n + 1}. ${step}`)
    .join("\n");

/** One taken out and put in at another place, counted without it. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [one] = out.splice(from, 1);
  out.splice(to, 0, one);
  return out;
}
