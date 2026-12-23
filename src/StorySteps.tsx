/**
 * How a story goes, as cards to write in and drag into order.
 *
 * Dragged with the pointer rather than the browser's own drag and drop,
 * which the desktop window takes for files being dropped on it. The handle
 * also moves its card with the arrow keys.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Press } from "react";
import { moved } from "./storyText.ts";

export interface Step {
  id: number;
  text: string;
}

let last = 0;
export const newStep = (text = ""): Step => ({ id: ++last, text });

const MOST = 12;
/** Between two cards, as in the styles. */
const GAP = 8;

/** Ready to use, and to change. */
const BLOCKS: { name: string; text: string }[] = [
  { name: "Hook", text: "Hook: one surprising sentence." },
  { name: "Setting", text: "Setting: where we are, and who wants what." },
  { name: "Problem", text: "Problem: somebody wants something and cannot get it." },
  { name: "Gets worse", text: "Gets worse: every answer makes the trouble bigger." },
  { name: "Surprise", text: "Surprise: something happens that changes everything." },
  { name: "Lesson", text: "Lesson: what we learn, said in a few simple words." },
  { name: "Twist", text: "Twist: a short, funny last line." },
];

interface Drag {
  /** The card being moved, or -1 for a block on its way in. */
  from: number;
  /** Where it would land, or -1 for nowhere. */
  to: number;
  dy: number;
  height: number;
  /** How far down the list that is. */
  slot: number;
  /** For a block: which, and where the pointer is. */
  block?: { name: string; text: string };
  x: number;
  y: number;
}

/** A box as tall as what is in it. */
function Words({ step, n, disabled, wants, onText, onEnter, onEmpty }: {
  step: Step; n: number; disabled: boolean; wants: boolean;
  onText: (text: string) => void; onEnter: () => void; onEmpty: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    at.style.height = "auto";
    at.style.height = `${at.scrollHeight}px`;
  }, [step.text]);
  useEffect(() => {
    if (wants) box.current?.focus();
  }, [wants]);
  return (
    <textarea
      ref={box}
      rows={1}
      value={step.text}
      disabled={disabled}
      aria-label={`Step ${n + 1}`}
      placeholder="What happens in this step?"
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onEnter();
        } else if (e.key === "Backspace" && !step.text) {
          e.preventDefault();
          onEmpty();
        }
      }}
    />
  );
}

export function StorySteps({ steps, disabled, onSteps }: {
  steps: Step[];
  disabled: boolean;
  onSteps: (steps: Step[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The box to type in next. */
  const [wants, setWants] = useState(0);
  const [said, setSaid] = useState("");
  /** Stops a drag that is under way, if the dialog goes. */
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const full = steps.length >= MOST;

  const put = useCallback((at: number, text = "") => {
    if (steps.length >= MOST) return;
    const one = newStep(text);
    onSteps([...steps.slice(0, at), one, ...steps.slice(at)]);
    if (!text) setWants(one.id);
  }, [steps, onSteps]);

  function begin(event: Press<HTMLElement>, from: number, block?: Drag["block"]) {
    if (event.button || disabled || stop.current) return;
    const scroller = list.current?.closest<HTMLElement>(".sheet-body");
    if (!list.current || !scroller) return;
    event.preventDefault();
    event.currentTarget.focus();
    // Measured once, against the scrolled content, so scrolling moves nothing.
    const rows = [...list.current.children].map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return { middle: top + scroller.scrollTop + height / 2, height };
    });
    const start = { x: event.clientX, y: event.clientY, scrolled: scroller.scrollTop };
    const height = from >= 0 ? rows[from].height : 48;
    let pointer = { x: start.x, y: start.y };
    let now: Drag | null = null;
    let frame = 0;

    const place = () => {
      const dy = pointer.y - start.y + scroller.scrollTop - start.scrolled;
      let to: number;
      if (from >= 0) {
        const middle = rows[from].middle + dy;
        to = rows.filter((row, i) => i !== from && row.middle < middle).length;
      } else {
        const box = list.current!.getBoundingClientRect();
        const over = pointer.x > box.left - 20 && pointer.x < box.right + 20 && pointer.y > box.top - 30 && pointer.y < box.bottom + 30;
        to = over ? rows.filter((row) => row.middle < pointer.y + scroller.scrollTop).length : -1;
      }
      const slot = rows.filter((_, i) => i !== from).slice(0, Math.max(0, to)).reduce((sum, row) => sum + row.height + GAP, 0);
      now = { from, to, dy, height, slot, block, x: pointer.x, y: pointer.y };
      setDrag(now);
    };
    const move = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      // A click that shook a little is still a click.
      if (!now && Math.hypot(pointer.x - start.x, pointer.y - start.y) < 5) return;
      place();
    };
    /** Near an edge, the list comes along. */
    const roll = () => {
      if (now) {
        const box = scroller.getBoundingClientRect();
        const by = pointer.y < box.top + 36 ? -7 : pointer.y > box.bottom - 36 ? 7 : 0;
        const before = scroller.scrollTop;
        if (by) scroller.scrollTop += by;
        if (scroller.scrollTop !== before) place();
      }
      frame = requestAnimationFrame(roll);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      setDrag(null);
    };
    const drop = () => {
      const at = now;
      end();
      if (!at) {
        if (block) put(steps.length, block.text);
      } else if (at.to >= 0) {
        if (block) put(at.to, block.text);
        else if (at.to !== from) onSteps(moved(steps, from, at.to));
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
    frame = requestAnimationFrame(roll);
    stop.current = end;
  }

  /** How far a card stands aside to show where the dragged one would land. */
  const aside = (n: number): number => {
    if (!drag || drag.to < 0) return 0;
    const room = drag.height + GAP;
    if (drag.from < 0) return n >= drag.to ? room : 0;
    if (n < drag.from && n >= drag.to) return room;
    if (n > drag.from && n <= drag.to) return -room;
    return 0;
  };

  return (
    <div className="steps">
      <div className="steps-blocks">
        <span>Click a block to add it, or drag it where you want it. Drag the dots on a step to move it.</span>
        <div>
          {BLOCKS.map((block) => (
            <button
              key={block.name}
              type="button"
              className="steps-block"
              disabled={disabled || full}
              title={block.text}
              onPointerDown={(e) => begin(e, -1, block)}
              // The pointer's own click is dealt with above; this is Enter or Space.
              onClick={(e) => e.detail === 0 && put(steps.length, block.text)}
            >
              + {block.name}
            </button>
          ))}
        </div>
      </div>

      <ol
        ref={list}
        className={drag ? "steps-list sorting" : "steps-list"}
        style={drag && drag.from < 0 && drag.to >= 0 ? { paddingBottom: drag.height + GAP } : undefined}
      >
        {steps.map((step, n) => {
          const held = drag?.from === n;
          const by = held ? drag.dy : aside(n);
          return (
            <li key={step.id} className={held ? "step held" : "step"} style={by ? { transform: `translateY(${by}px)` } : undefined}>
              <button
                type="button"
                className="step-grip"
                disabled={disabled}
                title="Drag to move"
                aria-label={`Move step ${n + 1}. Use the arrow keys.`}
                onPointerDown={(e) => begin(e, n)}
                onKeyDown={(e) => {
                  const to = n + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0);
                  if (to === n || to < 0 || to >= steps.length) return;
                  e.preventDefault();
                  const grip = e.currentTarget;
                  onSteps(moved(steps, n, to));
                  setSaid(`Step ${n + 1} is now step ${to + 1}.`);
                  requestAnimationFrame(() => grip.focus());
                }}
              >
                <svg viewBox="0 0 10 16" aria-hidden="true">
                  {[3, 8, 13].flatMap((y) => [2.5, 7.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" />))}
                </svg>
              </button>
              <b aria-hidden="true">{n + 1}</b>
              <Words
                step={step}
                n={n}
                disabled={disabled}
                wants={wants === step.id}
                onText={(text) => onSteps(steps.map((one) => (one.id === step.id ? { ...one, text } : one)))}
                onEnter={() => put(n + 1)}
                onEmpty={() => {
                  if (steps.length < 2) return;
                  setWants(steps[n - 1]?.id ?? steps[1].id);
                  onSteps(steps.filter((one) => one.id !== step.id));
                }}
              />
              <button
                type="button"
                className="take-drop step-drop"
                disabled={disabled}
                title="Remove this step"
                aria-label={`Remove step ${n + 1}`}
                onClick={() => onSteps(steps.filter((one) => one.id !== step.id))}
              >
                ✕
              </button>
            </li>
          );
        })}
        {drag && drag.to >= 0 && (
          <li className="steps-slot" aria-hidden="true" style={{ top: drag.slot, height: drag.height }} />
        )}
      </ol>
      {!steps.length && !drag && <p className="steps-none">No steps yet. Drag a block here, or write your own.</p>}
      <button type="button" className="steps-add" disabled={disabled || full} onClick={() => put(steps.length)}>
        {full ? `That is the most, ${MOST} steps` : "+ Write your own step"}
      </button>
      {drag?.block && (
        <span className="steps-ghost" style={{ left: drag.x, top: drag.y }}>
          {drag.block.name}
        </span>
      )}
      <span className="steps-said" role="status">{said}</span>
    </div>
  );
}
