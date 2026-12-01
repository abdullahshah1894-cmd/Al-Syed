import { Button } from "./ui";

export default function Pagination({ page, pageCount, setPage }) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label="Results pages" className="flex items-center justify-between gap-3 px-4 py-3 print:hidden">
      <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span className="text-xs text-muted" aria-live="polite">Page {page} of {pageCount}</span>
      <Button variant="secondary" disabled={page === pageCount} onClick={() => setPage(page + 1)}>Next</Button>
    </nav>
  );
}
