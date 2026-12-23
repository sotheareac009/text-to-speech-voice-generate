/** The corner of the window: what has just finished, on whichever page. */

import { useEffect, useSyncExternalStore } from "react";
import { dismiss, getJobs, onJobs, type Toast } from "./jobs.ts";

export const useJobs = () => useSyncExternalStore(onJobs, getJobs);

function One({ toast, here, onOpen }: { toast: Toast; here: boolean; onOpen: () => void }) {
  // On its own page the result is already in view, so this one can go by
  // itself. Anywhere else it waits: the person may be away from the desk.
  useEffect(() => {
    if (!here) return;
    const gone = setTimeout(() => dismiss(toast.id), 8000);
    return () => clearTimeout(gone);
  }, [here, toast.id]);
  return (
    <li className={`toast ${toast.kind}`} data-page={toast.page}>
      <span className="toast-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d={toast.kind === "done" ? "M5 12.5l4.5 4.5L19 7.5" : toast.kind === "paused" ? "M9 6v12M15 6v12" : "M12 5v8M12 18.5v.1"} />
        </svg>
      </span>
      <div className="toast-text">
        <strong>{toast.title}</strong>
        {toast.body && <p>{toast.body}</p>}
        {!here && (
          <button type="button" className="linkish" onClick={onOpen}>
            Show me
          </button>
        )}
      </div>
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
        ×
      </button>
    </li>
  );
}

export function Toasts({ page, onOpen }: { page: string; onOpen: (page: string) => void }) {
  const { toasts } = useJobs();
  return (
    <ul className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <One key={t.id} toast={t} here={t.page === page} onOpen={() => onOpen(t.page)} />
      ))}
    </ul>
  );
}
