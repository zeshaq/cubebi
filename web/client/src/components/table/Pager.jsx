import Button from '../../ui/Button.jsx';

export default function Pager({ page, pageSize, count, onPage }) {
  const pageCount = Number.isFinite(pageSize) && pageSize > 0 && Number.isFinite(count) && count > 0
    ? Math.ceil(count / pageSize)
    : 0;
  if (pageCount <= 1) return null;
  const current = Math.min(Math.max(page || 0, 0), pageCount - 1);
  const start = current * pageSize + 1;
  const end = Math.min(count, (current + 1) * pageSize);
  const go = index => { if (index >= 0 && index < pageCount && index !== current) onPage(index); };
  return (
    <nav aria-label="Pagination">
      <Button aria-disabled={current === 0} onClick={() => go(0)} aria-label="First page">First</Button>
      <Button aria-disabled={current === 0} onClick={() => go(current - 1)} aria-label="Previous page">Previous</Button>
      <span aria-live="polite">Showing {start}–{end} of {count}</span>
      <Button aria-disabled={current === pageCount - 1} onClick={() => go(current + 1)} aria-label="Next page">Next</Button>
      <Button aria-disabled={current === pageCount - 1} onClick={() => go(pageCount - 1)} aria-label="Last page">Last</Button>
    </nav>
  );
}
