/**
 * The lesson style's five colours.
 *
 * Every other explainer style takes its palette from the words in the Brand
 * box, because a skill is writing the page and reads them. The lesson style
 * is drawn by the engine from a fixed template, so its colours are real
 * values rather than a description — which means they can be picked here and
 * seen before the video is made.
 *
 * Five pickers is four too many to start from, so the presets come first: one
 * click dresses the whole lesson, and the pickers are there for the channel
 * that already knows its own hex codes.
 */

export interface LessonTheme {
  background: string;
  accent: string;
  second: string;
  good: string;
  text: string;
}

/** The default dress — the near-black and amber the style was designed in. */
export const DEFAULT_THEME: LessonTheme = {
  background: "#0B0B0D",
  accent: "#F0A830",
  second: "#4FC9D9",
  good: "#5BD6A0",
  text: "#ECEFF4",
};

const PRESETS: { name: string; theme: LessonTheme }[] = [
  { name: "Amber", theme: DEFAULT_THEME },
  {
    name: "Ocean",
    theme: { background: "#070B12", accent: "#4CA8FF", second: "#7FE3C0", good: "#5BD6A0", text: "#E8EEF8" },
  },
  {
    name: "Violet",
    theme: { background: "#0B0813", accent: "#A98BFF", second: "#F2A0C8", good: "#67D79B", text: "#EFEAFB" },
  },
  {
    name: "Forest",
    theme: { background: "#070D0A", accent: "#6FD98F", second: "#E2C878", good: "#6FD98F", text: "#E9F3EC" },
  },
  {
    name: "Paper",
    theme: { background: "#141414", accent: "#FFFFFF", second: "#9A9A9A", good: "#8BD4A4", text: "#F4F4F4" },
  },
];

/** What each colour is actually for, said in the words a viewer would use. */
const PARTS: { key: keyof LessonTheme; label: string; hint: string }[] = [
  { key: "accent", label: "Main", hint: "The step you are on, and what is being pointed at" },
  { key: "second", label: "Contrast", hint: "The other side of a comparison" },
  { key: "good", label: "Right answer", hint: "The tick and the answer panel" },
  { key: "background", label: "Background", hint: "Keep it dark: the cards sit on it" },
  { key: "text", label: "Words", hint: "Headlines and board text" },
];

/** Which preset this is, or "Custom" once a colour has been changed by hand. */
export function paletteName(theme: LessonTheme): string {
  return PRESETS.find((preset) => same(preset.theme, theme))?.name ?? "Custom";
}

const same = (a: LessonTheme, b: LessonTheme) =>
  (Object.keys(a) as (keyof LessonTheme)[]).every(
    (k) => a[k].toLowerCase() === b[k].toLowerCase(),
  );

export function LessonColours({
  value,
  onChange,
  disabled,
}: {
  value: LessonTheme;
  onChange: (theme: LessonTheme) => void;
  disabled?: boolean;
}) {
  /*
   * Two rows of the grid it is dropped into, not a box of its own.
   *
   * It used to render its own wrapper, so the presets and the five pickers
   * floated under the style chips with nothing naming either of them. As a
   * fragment it inherits the parent's label column and lines up with every
   * other setting on the page.
   */
  return (
    <>
      <span className="set-label">Palette</span>
      <div className="set-ctl">
        <div className="chips">
          {PRESETS.map((preset) => (
            <button
              key={preset.name}
              className={same(preset.theme, value) ? "chip active" : "chip"}
              onClick={() => onChange(preset.theme)}
              disabled={disabled}
              type="button"
            >
              <i className="dab" style={{ background: preset.theme.accent }} />
              <i className="dab" style={{ background: preset.theme.second }} />
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      <span className="set-label">Colours</span>
      <div className="set-ctl swatches">
        {PARTS.map((part) => (
          <label key={part.key} className="swatch" title={part.hint}>
            <input
              type="color"
              value={value[part.key]}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, [part.key]: e.target.value })}
            />
            <span>{part.label}</span>
          </label>
        ))}
      </div>
    </>
  );
}
