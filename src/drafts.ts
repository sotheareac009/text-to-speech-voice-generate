/**
 * The scripts of a batch, before it is made.
 *
 * One draft an idea: its script in each language, the pictures those share,
 * and the lines already spoken. Kept by the idea's own words, so a draft
 * follows its idea up and down the list, and an idea that is changed has none.
 */

import type { Scene, SceneShot, SceneTake, Script, ShortVideo } from "./shortsApi.ts";

export interface Draft {
  /** What it was written in; the other languages are that said again. */
  spokenIn: string;
  byLang: Record<string, Script>;
  shots: SceneShot[];
  /** Where its pictures are kept, once one is drawn. */
  project?: string;
  /** Spoken lines, and where they are kept, by language. */
  takes: Record<string, SceneTake[]>;
  voices: Record<string, string>;
}
export type Drafts = Record<string, Draft>;

export const newDraft = (spokenIn: string, script: Script): Draft => ({
  spokenIn, byLang: { [spokenIn]: script }, shots: [], takes: {}, voices: {},
});

/** Change every language the same way: they share one set of pictures, matched by scene number. */
const every = (draft: Draft, change: (one: Script) => Script): Draft["byLang"] =>
  Object.fromEntries(Object.entries(draft.byLang).map(([name, one]) => [name, change(one)]));

/** What belongs to a scene goes where the scene goes, and away with it. */
const follow = (draft: Draft, to: (index: number) => number | null) => {
  const move = <T extends { index: number }>(list: T[]) =>
    list.flatMap((one) => {
      const index = to(one.index);
      return index === null ? [] : [{ ...one, index }];
    });
  return { shots: move(draft.shots), takes: Object.fromEntries(Object.entries(draft.takes).map(([name, list]) => [name, move(list)])) };
};

/** The words are one language's own; what is drawn is shared by all of them. */
export function patchScene(draft: Draft, lang: string, index: number, patch: Partial<Scene>): Draft {
  const { imagePrompt, ...words } = patch;
  const change = (part: Partial<Scene>) => (one: Script) => ({ ...one, scenes: one.scenes.map((s, i) => (i === index ? { ...s, ...part } : s)) });
  let byLang = draft.byLang;
  if (Object.keys(words).length) byLang = { ...byLang, [lang]: change(words)(byLang[lang]) };
  if (imagePrompt !== undefined) byLang = every({ ...draft, byLang }, change({ imagePrompt }));
  return { ...draft, byLang };
}

export function moveScene(draft: Draft, index: number, by: number): Draft {
  const target = index + by;
  if (target < 0 || target >= draft.byLang[draft.spokenIn].scenes.length) return draft;
  const byLang = every(draft, (one) => {
    const scenes = [...one.scenes];
    [scenes[index], scenes[target]] = [scenes[target], scenes[index]];
    return { ...one, scenes };
  });
  return { ...draft, byLang, ...follow(draft, (at) => (at === index ? target : at === target ? index : at)) };
}

export function dropScene(draft: Draft, index: number): Draft {
  if (draft.byLang[draft.spokenIn].scenes.length <= 1) return draft;
  const byLang = every(draft, (one) => ({ ...one, scenes: one.scenes.filter((_, i) => i !== index) }));
  return { ...draft, byLang, ...follow(draft, (at) => (at === index ? null : at > index ? at - 1 : at)) };
}

export const addScene = (draft: Draft): Draft => ({
  ...draft,
  byLang: every(draft, (one) => ({ ...one, scenes: [...one.scenes, { text: "", imagePrompt: "", chunks: [] }] })),
});

export const withShot = (draft: Draft, shot: SceneShot): Draft => ({
  ...draft, shots: [...draft.shots.filter((one) => one.index !== shot.index), shot],
});

export const withTake = (draft: Draft, lang: string, take: SceneTake): Draft => ({
  ...draft, takes: { ...draft.takes, [lang]: [...(draft.takes[lang] ?? []).filter((one) => one.index !== take.index), take] },
});

/** What the engine is sent of it: see `Prepared` in its batch.ts. */
export function prepared(draft: Draft | undefined) {
  if (!draft) return null;
  const names = new Map(draft.shots.map((one) => [one.index, one.name]));
  return {
    spokenIn: draft.spokenIn,
    scripts: draft.byLang,
    shots: draft.shots.length ? draft.byLang[draft.spokenIn].scenes.map((_, i) => names.get(i) ?? "") : [],
    projects: draft.voices,
  };
}

/** One left by the last visit, or nothing when it is not whole. */
export function readDrafts(kept: string | null): Drafts {
  try {
    const all = JSON.parse(kept ?? "{}") as Drafts;
    return Object.fromEntries(
      Object.entries(all).filter(([, one]) => one?.byLang?.[one.spokenIn]?.scenes?.length && Array.isArray(one.shots) && one.takes && one.voices),
    );
  } catch {
    return {};
  }
}

/** The language of one from before that was written down. */
const guess = (script: Script) => (/[\u1780-\u17ff]/.test(script.scenes.map((one) => one.text).join("")) ? "Khmer" : "English");

/** A batch that was made, back as its ideas and their scripts. `videos` are in the order of its ideas. */
export function madeBatch(videos: ShortVideo[]): { ideas: string[]; languages: string[]; drafts: Drafts } {
  const sets = new Map<string, ShortVideo[]>();
  // `<run>-<idea>-<language>`: everything up to the idea is one of them.
  for (const one of videos) {
    const key = one.id.split("-").slice(0, 2).join("-");
    sets.set(key, [...(sets.get(key) ?? []), one]);
  }
  const drafts: Drafts = {};
  const ideas: string[] = [];
  const languages: string[] = [];
  for (const [first, ...rest] of sets.values()) {
    // An old one kept no idea; its title says as much. No two may be the same.
    const words = (first.request?.idea || first.title).replace(/\s+/g, " ").trim();
    let idea = words;
    for (let n = 2; ideas.includes(idea); n++) idea = `${words} (${n})`;
    ideas.push(idea);
    for (const one of [first, ...rest]) {
      const script = one.request?.script;
      if (!script?.scenes?.length) continue;
      const lang = one.language ?? one.request?.language ?? guess(script);
      if (!languages.includes(lang)) languages.push(lang);
      const draft = (drafts[idea] ??= { ...newDraft(lang, script), shots: one.shots ?? [], project: one.project });
      // They share their pictures scene by scene, so one cut differently cannot join them.
      if (script.scenes.length !== draft.byLang[draft.spokenIn].scenes.length) continue;
      draft.byLang[lang] = script;
      draft.takes[lang] = one.takes ?? [];
      if (one.project) draft.voices[lang] = one.project;
    }
  }
  return { ideas, languages, drafts };
}
