/**
 * Which ideas are films already, so nobody makes the same one twice.
 *
 * The engine says which ideas its films came from. They are kept here as
 * well, so an idea stays marked after its film is deleted.
 */

/** As the engine reads one: no bullet, and spaces do not matter. */
export const plainIdea = (idea: string): string =>
  idea.replace(/^\s*(?:[-*\u2022\u2013]|\d+[.)])\s+/, "").replace(/[\s\u200b]+/g, " ").trim().toLowerCase();

/** An idea from AI that was changed before it was made: what was sent, and what it was. */
export type Changed = Record<string, string>;

const MOST = 500;

const threes = (text: string) => {
  const all = [...plainIdea(text).replace(/[\s\p{P}]+/gu, "")];
  return new Set(all.slice(2).map((_, n) => all.slice(n, n + 3).join("")));
};

/** Whether one is the other with some changes. In threes of letters, since Khmer has no spaces between words. */
export function alike(a: string, b: string): boolean {
  const [one, two] = [threes(a), threes(b)];
  if (!one.size || !two.size) return false;
  const both = [...one].filter((three) => two.has(three)).length;
  return both / Math.min(one.size, two.size) >= 0.5;
}

/** What was sent and what it was, when it was changed and is still that idea. */
export function noteChange(all: Changed, sent: string, from: string | undefined): Changed {
  if (!from || plainIdea(sent) === plainIdea(from) || !alike(sent, from)) return all;
  return Object.fromEntries([...Object.entries(all), [plainIdea(sent), plainIdea(from)]].slice(-MOST));
}

/** The ones known before, and the ones the engine has films of now. */
export function withMade(known: string[], films: string[], changed: Changed): string[] {
  const now = films.map(plainIdea).filter(Boolean);
  const all = [...known, ...now, ...now.flatMap((one) => changed[one] ?? [])];
  return [...new Set(all)].slice(-MOST);
}
