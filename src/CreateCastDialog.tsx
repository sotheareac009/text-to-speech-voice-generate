/**
 * A new character: a name, how they look, and then the drawing itself.
 *
 * What is typed lives with the page rather than in here, so closing this
 * while somebody is being drawn, or by accident, loses nothing.
 *
 * The chrome is the voice dialog's, as in Sheet.tsx.
 */

import { useEffect, useRef, useState } from "react";
import { FullIcon } from "./CastFull";
import { useKind } from "./filmKind.ts";
import type { CastEntry } from "./shortsApi";
import { shrink } from "./shrink.ts";

const LOOK_MAX = 4000;

/** As the engine keeps them, so a line break is not a different description. */
const plain = (words: string) => words.replace(/[`\s]+/g, " ").trim();

export interface CreateCastDialogProps {
  name: string;
  words: string;
  onName: (name: string) => void;
  onWords: (words: string) => void;
  /** A picture to draw them from, as a data URL. Empty for none. */
  picture: string;
  onPicture: (picture: string) => void;
  /** What a character without a name is called. */
  usual: string;
  drawing: boolean;
  /** The one just created here, once there is one. */
  made: CastEntry | undefined;
  error: string;
  onCreate: () => void;
  /** Another design from the same words. */
  onAgain: () => void;
  /** Only the name was changed since it was drawn. */
  onRename: () => void;
  onFull: () => void;
  /** The full screen picture is up, and Escape is for that. */
  hold: boolean;
  onClose: () => void;
}

export function CreateCastDialog({
  name, words, onName, onWords, picture, onPicture, usual, drawing, made, error, onCreate, onAgain, onRename, onFull, hold, onClose,
}: CreateCastDialogProps) {
  const kind = useKind();
  const preview = useRef<HTMLDivElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [unread, setUnread] = useState("");

  async function look(file: File | undefined) {
    if (!file || drawing) return;
    setUnread("");
    try {
      onPicture(await shrink(file));
    } catch (e) {
      setUnread((e as Error).message);
    }
  }

  useEffect(() => {
    if (hold) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, hold]);

  // A long description pushes the drawing, or what went wrong, out of sight.
  useEffect(() => {
    if (drawing || made || error) preview.current?.scrollIntoView({ block: "nearest" });
  }, [drawing, made?.id, error]);

  const newWords = !made || plain(words) !== plain(made.appearance);
  const newName = !!made && !!name.trim() && name.trim() !== made.name;

  return (
    <div className="vd-shade" onMouseDown={onClose}>
      <div
        className="vd-box"
        role="dialog"
        aria-modal="true"
        aria-label="Create character"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vd-head">
          <div>
            <strong>Create character</strong>
            <p>Add a picture or say how they look. The drawing appears here, and your next {kind.one} will use it.</p>
          </div>
          <button type="button" className="pick-x" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="sheet-body">
          <div
            className="cast-set"
            onPaste={(e) => {
              const file = [...e.clipboardData.files].find((one) => one.type.startsWith("image/"));
              if (!file) return;
              e.preventDefault();
              void look(file);
            }}
          >
            <div className="cast-from">
              {picture && (
                <span>
                  <img src={picture} alt="The picture to draw from" />
                  <button type="button" disabled={drawing} aria-label="Remove the picture" onClick={() => onPicture("")}>
                    ✕
                  </button>
                </span>
              )}
              <button type="button" className="own-look" disabled={drawing} onClick={() => chooser.current?.click()}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.5h.01" />
                </svg>
                <span>
                  <b>{picture ? "Use another picture" : "Draw from a picture"}</b>
                  <small>
                    {picture
                      ? `AI draws this one as a ${kind.style === "cutout" ? "2D" : kind.style === "toon3d" ? "3D" : "cartoon"} character, with the same hair, clothes and colours`
                      : `Choose or paste a photo or drawing, and AI makes it a ${kind.style === "cutout" ? "2D" : kind.style === "toon3d" ? "3D" : "cartoon"} character`}
                  </small>
                </span>
              </button>
              <input
                ref={chooser}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void look(file);
                }}
              />
            </div>
            {unread && <div className="alert">{unread}</div>}
            <label className="field">
              <span>Main character</span>
              <input
                type="text"
                autoFocus
                maxLength={80}
                value={name}
                disabled={drawing}
                onChange={(e) => onName(e.target.value)}
                placeholder="Reach (រាជ្យ)"
              />
            </label>
            <p className="hint muted">
              Put both spellings, like <code>{usual}</code>, and each language uses its own. Empty means {usual}.
            </p>
            <label className="field">
              <span>{picture ? "Appearance (optional)" : "Appearance"}</span>
              <textarea
                className="look"
                rows={Math.min(9, Math.max(3, Math.ceil(words.length / 72)))}
                maxLength={LOOK_MAX}
                value={words}
                disabled={drawing}
                onChange={(e) => onWords(e.target.value)}
                placeholder={
                  picture
                    ? "Anything to change or add. For example: make the shirt red"
                    : "A girl of ten with two black plaits, a yellow dress and red sandals"
                }
              />
            </label>
            <p className="hint muted">
              {words.length >= LOOK_MAX
                ? "That is the most it can read, 4,000 letters. Anything after that was left out."
                : !picture
                  ? "Say the age, hair, clothes and colours."
                  : made
                    ? "This is what AI saw in the picture. Change it and create again if something is wrong."
                    : "Leave this empty to follow the picture. What you write here wins over it."}
            </p>
            <div className="cast" ref={preview}>
              {error && !drawing && <div className="alert">{error}</div>}
              {drawing && (
                <div className="cast-card" aria-busy="true">
                  <div className="cast-wait" />
                  <div className="cast-side" role="status">
                    <strong>{name.trim() || usual}</strong>
                    <p className="hint muted">
                      Drawing the character. It takes about a minute. You can close this and it will carry on.
                    </p>
                  </div>
                </div>
              )}
              {!drawing && made && (
                <div className="cast-card">
                  <button type="button" className="cast-look" title="See full screen" onClick={onFull}>
                    <img
                      src={kind.picture(made.id)}
                      alt={`${made.name || usual}, drawn as in the film. See full screen`}
                    />
                    <span>
                      <FullIcon />
                    </span>
                  </button>
                  <div className="cast-side">
                    <strong>{made.name || usual}</strong>
                    <p className="hint muted">Created. Your next {kind.one} will use this character.</p>
                    {!newWords && (
                      <button
                        type="button"
                        className="btn ghost tiny"
                        onClick={onAgain}
                        title="Design another from the same description. This one stays in your list."
                      >
                        Draw a different one
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="vd-foot cast-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            {made && !newWords && !newName ? "Done" : "Close"}
          </button>
          {newWords ? (
            <button type="button" className="btn primary" onClick={onCreate} disabled={drawing || (!words.trim() && !picture)}>
              {drawing ? "Drawing…" : "Create character"}
            </button>
          ) : (
            newName && (
              <button type="button" className="btn primary" onClick={onRename} disabled={drawing}>
                Save name
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
