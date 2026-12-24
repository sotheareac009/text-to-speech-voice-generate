/**
 * A dropdown in the app's own style, as wide as whatever it is put in.
 *
 * For one choice, or for several with `many`: then the list stays open while
 * things are ticked, and closes on Escape or a click elsewhere.
 *
 * With `search` it has a box to type in, and what is typed is asked of the
 * engine: the list in the window may not be all there is.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { CastFull, FullIcon } from "./CastFull";
import { Face } from "./Face";
import { HearNote, HearVoice } from "./HearVoice";

export interface Option {
  key: string;
  label: string;
  /** What it means, under its name in the list. */
  note?: string;
  /** What it looks like, for one that is easier seen than said. */
  picture?: string;
  /** A small round picture, for one with a face. The first letter stands in for `null`. */
  face?: string | null;
  /** The voice it is, for one that can be listened to first. */
  hear?: string;
}

export function Dropdown({
  label,
  options,
  value,
  many,
  empty,
  disabled,
  search,
  onPick,
}: {
  label: string;
  options: Option[];
  /** The chosen keys: one of them, or more with `many`. */
  value: string[];
  many?: boolean;
  /** What it says while nothing is chosen. */
  empty?: string;
  disabled?: boolean;
  /** Asks the engine for the ones with these words. */
  search?: (text: string) => Promise<Option[]>;
  /** The one that was pressed. With `many` it is for the caller to turn on or off. */
  onPick: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  /** The one being looked at before choosing. The list waits under it. */
  const [look, setLook] = useState<Option | null>(null);
  /** Where the list goes on the window. */
  const [spot, setSpot] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState("");
  /** What the engine found, for which words. */
  const [found, setFound] = useState<{ text: string; options: Option[]; why?: string } | null>(null);
  const wanted = search ? text.trim() : "";
  /** Asked and not answered. The last answer stays up meanwhile, but cannot be picked by Enter. */
  const waiting = !!wanted && found?.text !== wanted;
  const rows = wanted ? (found?.options ?? []) : options;
  const id = useId();
  const shown = open && !disabled;
  const searches = !!search;

  /*
   * Placed on the window, under the field or over it, whichever has room.
   *
   * Inside the dialog it was cut off by the dialog's own scrolling part, and
   * the shorter the dialog, the more of it was gone.
   */
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const at = box.current?.getBoundingClientRect();
      if (!at) return;
      const under = window.innerHeight - at.bottom - 18;
      const over = at.top - 18;
      const up = under < 200 && over > under;
      setSpot({
        left: at.left,
        width: at.width,
        // One height while searching, so the list does not jump as it is typed in.
        [searches ? "height" : "maxHeight"]: Math.min(searches ? 320 : 264, up ? over : under),
        ...(up ? { bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 }),
      });
    };
    place();
    window.addEventListener("resize", place);
    // Capture, because it is the dialog's inside that scrolls.
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [shown, searches]);

  useEffect(() => {
    if (shown) find.current?.focus({ preventScroll: true });
  }, [shown]);

  // A moment after the last letter, and only the last question's answer counts.
  const ask = useRef(search);
  ask.current = search;
  useEffect(() => {
    if (!shown || !wanted) return;
    let over = false;
    const soon = setTimeout(() => {
      const answer = (options: Option[], why?: string) => {
        if (over) return;
        setFound({ text: wanted, options, why });
        setAt(0);
      };
      ask.current?.(wanted).then(
        (got) => answer(got),
        (e: Error) => answer([], e.message === "Failed to fetch" || e.message === "Load failed" ? "The shorts engine is not answering." : e.message),
      );
    }, 200);
    return () => {
      over = true;
      clearTimeout(soon);
    };
  }, [shown, wanted]);

  // The one the keys are on, in view, in a list longer than its box.
  useEffect(() => {
    if (shown) list.current?.querySelectorAll("[role=option]")[at]?.scrollIntoView({ block: "nearest" });
  }, [shown, at]);

  useEffect(() => {
    if (!shown) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // On the window, ahead of the dialog this sits in: the first Escape is
    // for the list and only the next one closes the dialog.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (look) setLook(null);
      else {
        setOpen(false);
        field.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [shown, look]);

  const show = () => {
    setText("");
    setFound(null);
    setAt(Math.max(0, options.findIndex((one) => value.includes(one.key))));
    setOpen(true);
  };
  const pick = (key: string) => {
    onPick(key);
    if (many) return;
    setOpen(false);
    field.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // The keys are the picture's while it is up.
    if (look) return;
    if (e.key === "Tab") return setOpen(false);
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (by) {
      e.preventDefault();
      if (!shown) show();
      else if (rows.length) setAt((was) => (was + by + rows.length) % rows.length);
    } else if (shown && (e.key === "Enter" || (e.key === " " && !searches))) {
      // Enter while a word is still being composed belongs to the keyboard.
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (!waiting && rows[at]) pick(rows[at].key);
    }
  };

  return (
    <div className="dd" ref={box} onKeyDown={onKeyDown}>
      <button
        ref={field}
        type="button"
        className={shown ? "when-day open" : "when-day"}
        disabled={disabled}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={shown}
        aria-controls={id}
        aria-activedescendant={shown ? `${id}-${at}` : undefined}
        onClick={() => (shown ? setOpen(false) : show())}
      >
        {value.some((key) => options.find((one) => one.key === key)?.face !== undefined) && (
          <span className="dd-faces">
            {options.filter((one) => value.includes(one.key)).slice(0, 4).map((one) => <Face key={one.key} src={one.face} name={one.label} />)}
          </span>
        )}
        <span>{value.map((key) => options.find((one) => one.key === key)?.label ?? key).join(", ") || empty}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 6.2l4 4 4-4" />
        </svg>
      </button>
      {shown && (
        <div className="dd-list" style={spot} ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={many}>
          {searches && (
            <div className="dd-find" role="presentation">
              <input
                ref={find}
                type="text"
                value={text}
                placeholder="Search"
                aria-label={`Search: ${label}`}
                aria-controls={id}
                aria-activedescendant={rows[at] ? `${id}-${at}` : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setText(e.target.value);
                  if (!e.target.value.trim()) {
                    setFound(null);
                    setAt(0);
                  }
                }}
              />
            </div>
          )}
          {searches && wanted && !rows.length && (
            <p className="dd-none" role="status">
              {waiting ? "Searching…" : (found?.why ?? `Nobody found for “${wanted}”.`)}
            </p>
          )}
          {rows.map((one, i) => {
            const on = value.includes(one.key);
            const row = (
              <button
                id={`${id}-${i}`}
                type="button"
                role="option"
                aria-selected={on}
                tabIndex={-1}
                className={`pick-row${on ? " chosen" : ""}${i === at ? " at" : ""}`}
                onMouseEnter={() => setAt(i)}
                // The keyboard stays with the field.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(one.key)}
              >
                {one.picture && <img src={one.picture} alt="" />}
                {one.face !== undefined && <Face src={one.face} name={one.label} />}
                <span className="pick-row-main">
                  <strong>{one.label}</strong>
                  <HearNote voice={one.hear}>{one.note}</HearNote>
                </span>
                {on && <em className="pick-tick">✓</em>}
              </button>
            );
            // Beside the row and not in it: a button cannot hold another.
            return (
              <div key={one.key} role="presentation" className={`dd-row${one.picture ? " pictured" : ""}${one.hear ? " heard" : ""}`}>
                {row}
                {one.picture && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className="dd-look"
                    title="See full screen"
                    aria-label={`See ${one.label} full screen`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setLook(one)}
                  >
                    <FullIcon />
                  </button>
                )}
                {one.hear && <HearVoice voice={one.hear} name={one.label} skipTab />}
              </div>
            );
          })}
        </div>
      )}
      {shown && look?.picture && <CastFull image={look.picture} name={look.label} onClose={() => setLook(null)} />}
    </div>
  );
}
