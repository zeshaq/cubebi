// Pure virtual window for a fixed-height row list. No imports: nothing here
// touches the DOM, the network or state. Given the scroll position, the
// viewport and the row height, it picks the rows to render plus the spacer
// heights that stand in for the rows above and below them.
//
// virtualWindow({ count, scrollTop, viewportHeight, rowHeight, overscan })
//   count           total number of rows
//   scrollTop       pixels scrolled from the top of the list
//   viewportHeight  pixels of list visible at once
//   rowHeight       pixels per row
//   overscan        extra rows rendered beyond the visible range, each side
// Returns { start, end, before, after }: the half-open range [start, end)
// to render, and the spacer heights in pixels before and after it. Missing
// or non-finite values fall back to defaults (0 rows, no scroll, no
// viewport, a 32px row, 5 rows of overscan) and finite values are clamped
// to their valid ranges, so start <= end, both stay within [0, count], and
// before + (end - start) * rowHeight + after always equals count * rowHeight.

const DEFAULT_ROW_HEIGHT = 32;
const DEFAULT_OVERSCAN = 5;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function virtualWindow(input) {
  const options = isRecord(input) ? input : {};

  const countValue = finite(options.count);
  const count = countValue === null ? 0 : Math.max(0, Math.floor(countValue));

  const rowValue = finite(options.rowHeight);
  const rowHeight = rowValue === null || rowValue <= 0 ? DEFAULT_ROW_HEIGHT : rowValue;

  const scrollValue = finite(options.scrollTop);
  const scrollTop = scrollValue === null ? 0 : Math.max(0, scrollValue);

  const viewportValue = finite(options.viewportHeight);
  const viewportHeight = viewportValue === null ? 0 : Math.max(0, viewportValue);

  const overscanValue = finite(options.overscan);
  const overscan = overscanValue === null ? DEFAULT_OVERSCAN : Math.max(0, Math.floor(overscanValue));

  if (count === 0) return { start: 0, end: 0, before: 0, after: 0 };

  const top = Math.min(scrollTop, Math.max(0, count * rowHeight - viewportHeight));
  const first = Math.floor(top / rowHeight);
  const lastExclusive = Math.ceil((top + viewportHeight) / rowHeight);
  const start = Math.min(count, Math.max(0, first - overscan));
  const end = Math.min(count, Math.max(start, lastExclusive + overscan));

  return { start, end, before: start * rowHeight, after: (count - end) * rowHeight };
}
