/**
 * How to write a script so that each person speaks in their own voice.
 *
 * The rules are the engine's (`cartoonHeard.ts` and `cartoonRoles.ts`). Kept
 * apart from the dialog so the examples can be checked without a browser.
 */

import { nameFor, ROLES, type Role } from "./castVoices.ts";
import type { OwnFormula } from "./shortsApi.ts";

/** What the Test formula's people are called in a script that is not in Khmer. */
const IN_ENGLISH: Record<Role, string> = { nephew: "Nephew", chief: "Village chief", villager: "Villager" };

/** How a name given in two spellings is written in this language. */
const spelled = (name: string, khmer: boolean): string =>
  khmer
    ? nameFor(name)
    : name.split(/[()]/).map((part) => part.trim()).find((part) => part && !/[\u1780-\u17ff]/.test(part)) ?? name;

/** Everybody with a voice of their own, as the script has to spell them. */
export function speakersOf(lead: string, khmer: boolean, own?: OwnFormula, only?: Role[]): string[] {
  const people = own
    ? own.people.map(({ key, name }) => ({ key, name: spelled(name, khmer) }))
    : ROLES.slice(1).map(({ key, label }) => ({ key, name: khmer ? label : IN_ENGLISH[key] ?? label }));
  return [{ key: "main", name: spelled(lead, khmer) }, ...people]
    .filter(({ key }) => !only || only.includes(key))
    .map(({ name }) => name);
}

/** Plain narration: the storyteller leads each person in. */
export function plainExample([a, b]: string[], khmer: boolean): string {
  return (
    khmer
      ? [
          "ព្រឹកនេះ ផ្សារមានមនុស្សច្រើនណាស់។",
          `${a}សើច ហើយសួរថា ត្រីនេះម៉េចក៏ថ្លៃម្ល៉េះ។`,
          b && `${b}ឆ្លើយថា ថ្លៃមែន ប៉ុន្តែឆ្ងាញ់ណាស់។`,
          "មនុស្សនៅជុំវិញនាំគ្នាសើច។",
        ]
      : [
          "The market was full this morning.",
          `${a} laughed and asked, "Why is this fish so expensive?"`,
          b && `${b} answered, "It costs more, but it tastes so good."`,
          "Everyone around them laughed.",
        ]
  ).filter(Boolean).join("\n\n");
}

/** A name in brackets at the start of each person's line. */
export function taggedExample([a, b]: string[], khmer: boolean): string {
  return (
    khmer
      ? [
          "ព្រឹកនេះ ផ្សារមានមនុស្សច្រើនណាស់។",
          `[${a}] ត្រីនេះម៉េចក៏ថ្លៃម្ល៉េះ។`,
          b && `[${b}] ថ្លៃមែន ប៉ុន្តែឆ្ងាញ់ណាស់។`,
          "មនុស្សនៅជុំវិញនាំគ្នាសើច។",
        ]
      : [
          "The market was full this morning.",
          `[${a}] Why is this fish so expensive?`,
          b && `[${b}] It costs more, but it tastes so good.`,
          "Everyone around them laughed.",
        ]
  ).filter(Boolean).join("\n");
}
