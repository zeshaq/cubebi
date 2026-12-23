// A print route: #/print/reports/123 or #/print/dashboards/123, with a dashboard's query suffix kept for its
// back link. Plain JavaScript with no imports, so that Node's test runner loads it as it is
// (tests/web/print-route.test.mjs).

const PRINT = /^#\/print\/(reports|dashboards)\/([1-9]\d*)(?:\?(.*))?$/s;

export function printRoute(hash) {
  if (typeof hash !== 'string') return null;
  const match = PRINT.exec(hash);
  if (!match) return null;
  const [, kind, id, query] = match;
  const value = Number(id);
  if (!Number.isSafeInteger(value) || String(value) !== id) return null;
  if (kind === 'reports' && query !== undefined) return null;
  if (query !== undefined && (!query || /[\s#\u0000-\u001f\u007f]/.test(query))) return null;
  return { kind, id, back: `#/${kind}/${id}${query === undefined ? '' : `?${query}`}` };
}
