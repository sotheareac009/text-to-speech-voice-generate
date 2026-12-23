/** Previous, where you are, Next. Nothing at all when everything fits on one page. */
export function Pager({
  page,
  pages,
  of,
  onTurn,
}: {
  /** Counted from nought. */
  page: number;
  pages: number;
  /** What is being paged, for a screen reader: "characters". */
  of: string;
  onTurn: (to: number) => void;
}) {
  if (pages < 2) return null;
  return (
    <nav className="cast-pages" aria-label={`Pages of ${of}`}>
      <button type="button" className="btn ghost" disabled={page === 0} onClick={() => onTurn(page - 1)}>
        Previous
      </button>
      <span aria-live="polite">
        Page {page + 1} of {pages}
      </span>
      <button type="button" className="btn ghost" disabled={page === pages - 1} onClick={() => onTurn(page + 1)}>
        Next
      </button>
    </nav>
  );
}
