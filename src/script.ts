/**
 * A screenplay, read as scenes.
 *
 * A film script is not one block of narration. It is headed sections — in
 * Khmer, `ឈុតទី១៖ ផ្ទះស្លឹក ខេត្តតាកែវ យប់ភ្លៀង` — and those headings are
 * directions to whoever is making the film. They are not lines. Pasted in
 * whole and read start to finish, the voice announces "Scene one, colon, leaf
 * house, Takeo province, rainy night" before every single scene, and the take
 * is useless.
 *
 * So the headings are found, kept for showing, and left out of what is spoken.
 * What is spoken is the body of each scene, and each scene is read on its own:
 * a half-hour screenplay is far past what one read holds, and one clip per
 * scene is what you want anyway when the voice has to sit against picture.
 *
 * Two levels are recognised, because scripts have two: `ភាគទី` is a part,
 * which heads a group of scenes and has no words of its own, and `ឈុតទី` is a
 * scene, which has them.
 */

/** Khmer digits are digits. ០ is U+17E0. */
const DIGITS = "0-9០-៩";

/**
 * A heading: a keyword, a number, then a colon.
 *
 * The colon is required, and that is what makes the test safe to run over a
 * whole script — `ចប់រដូវកាលទី១` ("end of season one") begins like a heading
 * and is a line of the film, so a looser rule would silently drop it from the
 * read. Khmer's own colon `៖` and the Latin one are both accepted, because a
 * script typed on a phone keyboard has whichever came to hand.
 */
const HEADING = new RegExp(
  `^[\\s\\u200b]*(ឈុតទី|ឈុត|ភាគទី|ភាគ|scene|part|episode|sequence)` +
    `\\s*([${DIGITS}]*)\\s*[៖:：]\\s*(.*)$`,
  "i",
);

export interface Scene {
  /** A part heads a group of scenes and has no words of its own. */
  kind: "part" | "scene";
  /** The number as the script wrote it — "១៥" stays "១៥". */
  number: string;
  /** The heading without its keyword or number: "ផ្ទះខេង យប់ ឈុតចុងក្រោយ". */
  title: string;
  /** The heading line as it appeared, or "" for words before the first one. */
  heading: string;
  /** Only the words to be spoken. Line breaks are kept: the engine reads one
   *  as a paragraph, which is the pause the script asked for. */
  body: string;
}

const isPart = (keyword: string) =>
  /^(ភាគទី|ភាគ|part|episode)$/i.test(keyword.trim()) ? "part" : "scene";

/**
 * Split a script into its scenes.
 *
 * Anything before the first heading becomes a scene of its own with no title,
 * so a script that opens straight into narration does not lose its opening.
 */
export function readScript(text: string): Scene[] {
  const scenes: Scene[] = [];
  let current: Scene | null = null;
  const lines: string[] = [];

  const close = () => {
    if (!current) return;
    scenes.push({ ...current, body: lines.join("\n").trim() });
    lines.length = 0;
  };

  for (const line of text.split(/\r?\n/)) {
    const found = HEADING.exec(line);
    if (found) {
      close();
      const [, keyword, number, title] = found;
      current = {
        kind: isPart(keyword),
        number: number.trim(),
        title: title.trim(),
        heading: line.trim(),
        body: "",
      };
      continue;
    }
    if (!current) {
      if (!line.trim()) continue;
      current = { kind: "scene", number: "", title: "", heading: "", body: "" };
    }
    lines.push(line);
  }
  close();
  return scenes;
}

/** Whether this looks like a script rather than a passage. One heading could
 *  be a coincidence in ordinary prose; two is a script. */
export function looksLikeScript(text: string): boolean {
  return readScript(text).filter((scene) => scene.heading).length >= 2;
}

/** The scenes that have words. Parts are headings over other scenes, so they
 *  have none, and a scene can be left empty while it is being written. */
export function spokenScenes(scenes: Scene[]): Scene[] {
  return scenes.filter((scene) => scene.body.trim().length > 0);
}

/** What a scene is called, for a list and for a file name. */
export function sceneLabel(scene: Scene, index: number): string {
  const kind = scene.kind === "part" ? "Part" : "Scene";
  const number = scene.number || String(index + 1);
  return scene.title ? `${kind} ${number} — ${scene.title}` : `${kind} ${number}`;
}
