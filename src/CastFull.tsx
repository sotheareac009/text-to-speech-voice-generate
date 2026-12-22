/** One character as large as the window allows. Any click, or Escape, closes it. */

import { useEffect, useRef } from "react";

export function CastFull({ image, name, onClose }: { image: string; name: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Back to what opened it afterwards, so the keyboard does not lose its place.
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="cast-full" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <img src={image} alt={`${name}, drawn as in the cartoon`} />
      <strong>{name}</strong>
      <button ref={close} type="button" className="cast-full-x" aria-label="Close full screen">
        ✕
      </button>
    </div>
  );
}

/** Four corners pointing out: the usual sign for full screen. */
export const FullIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6" />
  </svg>
);

export const EditIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19z" />
  </svg>
);
