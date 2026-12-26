/**
 * Which voice each person in a cartoon has.
 *
 * Kept apart from the page so it can be checked without a browser.
 */

import type { OwnFormula } from "./shortsApi.ts";

/** `main`, or the key of somebody in the formula. */
export type Role = string;

/** Each person's voice, and which drawing plays them if one was picked. */
export type RoleVoices = { [who: Role]: { key: string; sex?: "man" | "woman"; cast?: string } | undefined } & {
  /** This formula's own narrator. Absent is the app's voice. */
  narrator?: { key: string };
};

/** A voice as the engine lists it. */
interface Voice {
  key: string;
  label: string;
  group?: string;
}

/** Somebody who can talk, how they do in the formula, and the built-in voice that suits them. */
export interface Part {
  key: Role;
  label: string;
  what: string;
  part: string;
  usual: string;
}

/** Everybody in the Test formula. */
export const ROLES: Part[] = [
  { key: "main", label: "Main character", what: "Main character", part: "Calm, says little", usual: "male_elder" },
  { key: "nephew", label: "ក្មួយ", what: "Nephew from Phnom Penh", part: "Doubts, likes new things", usual: "male_young" },
  { key: "chief", label: "មេភូមិ", what: "Village chief", part: "Worries about the village", usual: "male_authority" },
  { key: "villager", label: "អ្នកស្រុក", what: "Villager", part: "Laughs and jokes", usual: "male" },
];

/** Voices to start with that are easy to tell apart, the main character's first. */
const APART = ["male_elder", "male_young", "male_authority", "male", "male_bright", "male_rough", "female"];
export const usualVoice = (nth: number): string => APART[nth % APART.length];

/** The Khmer spelling of a name given in two, or the name. */
export const nameFor = (name: string): string =>
  name.split(/[()]/).map((part) => part.trim()).find((part) => /[\u1780-\u17ff]/.test(part)) ?? name;

/** The name of the main character: the formula's own, or whoever the page has. */
export const leadOf = (own: OwnFormula | null | undefined, page: string): string => own?.mainName || page;

/** Everybody in a formula: the ones written in it, or the Test formula's. */
export const partsOf = (own?: OwnFormula): Part[] =>
  own
    ? [
        { key: "main", label: "Main character", what: "Main character", part: own.main, usual: usualVoice(0) },
        ...own.people.map((one, n) => ({
          key: one.key, label: nameFor(one.name), what: one.about, part: "", usual: usualVoice(n + 1),
        })),
      ]
    : ROLES;

/**
 * Where a choice is kept. The main character's is kept under their name, so
 * that somebody who changes who the story is about gets that one's voice back.
 * In a formula somebody wrote, everybody's is kept under that formula.
 */
export const slotFor = (role: Role, called: string, own?: OwnFormula): string =>
  own ? `${own.id}:${role}` : role === "main" ? `main:${called}` : role;

/**
 * The chosen voice for each, or the usual one.
 *
 * A cloned voice can be deleted after it was chosen here. That person goes
 * back to their usual voice instead of failing the film.
 */
export function castVoices(
  kept: Record<string, string>, voices: Voice[], called: string, own?: OwnFormula,
): Record<Role, string> {
  const there = (key: string | undefined) => !!key && (!voices.length || voices.some((one) => one.key === key));
  return Object.fromEntries(
    partsOf(own).map(({ key, usual }) => {
      const mine = kept[slotFor(key, called, own)] ?? (own ? undefined : kept[key]);
      return [key, there(mine) ? mine : usual];
    }),
  ) as Record<Role, string>;
}

/**
 * Which drawing plays each person: its id, `usual`, or empty for somebody
 * made for the story. The main character is only in it when the formula has
 * its own; otherwise that is the film's.
 *
 * One deleted from the list since is made for the story again.
 */
export function castPlayers(
  kept: Record<string, string>, there: { id: string }[] | null, own?: OwnFormula,
): Record<string, string> {
  return Object.fromEntries(
    partsOf(own).filter(({ key }) => key !== "main" || own?.mainName).map(({ key }) => {
      const id = kept[slotFor(key, "", own)] ?? "";
      return [key, id === "usual" || !there || there.some((one) => one.id === id) ? id : ""];
    }),
  );
}

/** The same for the engine, with what each voice sounds like, so the person drawn matches. */
export function voicesToSend(
  chosen: Record<Role, string>, voices: Voice[], players: Record<string, string> = {}, own?: OwnFormula,
) {
  return Object.fromEntries(
    partsOf(own).map(({ key }) => {
      const group = voices.find((one) => one.key === chosen[key])?.group;
      const sex = group === "Female" ? "woman" : group === "Male" ? "man" : undefined;
      return [key, { key: chosen[key], ...(sex && { sex }), ...(players[key] && { cast: players[key] }) }];
    }),
  ) as RoleVoices;
}

/**
 * The narrator's voice in one formula, or empty to follow the Voice setting.
 *
 * Kept under the formula's name: choosing one here is for these stories and
 * must not change the voice every other page speaks with, nor the reverse
 * once somebody has chosen.
 */
export function ownNarrator(kept: Record<string, string>, voices: Voice[], formula: string): string {
  const key = kept[`narrator:${formula}`] ?? "";
  return !voices.length || voices.some((one) => one.key === key) ? key : "";
}

/** Where a voice picked in the Main character formula is kept: apart, so it is that formula's only. */
export const pickedSlot = (role: Role): string => `character:${role}`;

/**
 * The voices picked in the Main character formula. Nobody has one until it is
 * picked: the narrator reads for them. One deleted since goes back to that.
 */
export const pickedVoices = (kept: Record<string, string>, voices: Voice[]): Record<Role, string> =>
  Object.fromEntries(
    ROLES.map(({ key }) => [key, kept[pickedSlot(key)] ?? ""] as const).filter(
      ([, key]) => key && (!voices.length || voices.some((one) => one.key === key)),
    ),
  );

/** The people who share a voice with somebody, so the page can say so. */
export function sharing(chosen: Record<Role, string>, narrator: string, called: string, own?: OwnFormula): string[][] {
  const by = new Map<string, string[]>([[narrator, ["Narrator"]]]);
  for (const { key, label } of partsOf(own))
    by.set(chosen[key], [...(by.get(chosen[key]) ?? []), key === "main" ? called : label]);
  return [...by.values()].filter((all) => all.length > 1);
}

/** A script without the names in brackets that say who is talking. */
export const withoutNames = (script: string): string => script.replace(/\[[^\]\n]{1,60}\]\s*[:\u17d6]?\s*/g, "");
