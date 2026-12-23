import { parseDashboard, reportUids, type DashboardDocument } from './dashboardFormat.js';
import { HttpError } from './errors.js';
import { reportFields } from './routes/reports.js';

type Fields = Record<string, unknown>;
type ContentReport = {
  uid: string;
  name: string;
  description: string;
  queryKind: 'json' | 'sql';
  query: Fields;
  viz: Fields;
};
export interface ContentFile {
  format: 'cubebi-dashboard';
  formatVersion: 1;
  dashboard: { uid: string; document: DashboardDocument };
  reports: ContentReport[];
}
function check(pass: unknown, message: string): asserts pass {
  if (!pass) throw new HttpError(400, message);
}
const object = (x: unknown): x is Fields => typeof x === 'object' && x !== null && !Array.isArray(x);
function exact(value: unknown, keys: string[], path: string): asserts value is Fields {
  check(
    object(value) && keys.every((k) => Object.hasOwn(value, k)) && Object.keys(value).length === keys.length,
    path + ' must contain exactly ' + keys.join(', '),
  );
}
function uid(value: unknown, path: string): asserts value is string {
  check(
    typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value),
    path + '/uid must be a lower-case UUID',
  );
}
// Bound depth before schema checks, storage or recursive formatting.
function safe(root: unknown) {
  const pending = [{ value: root, depth: 1 }];
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    if (typeof value === 'string')
      check(!value.includes('\0') && !/\p{Surrogate}/u.test(value), 'Invalid text in file');
    if (typeof value === 'number')
      check(
        Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)),
        'Unsafe number in file',
      );
    if (value === null || typeof value !== 'object') continue;
    check(depth <= 32, 'File exceeds maximum depth 32');
    for (const key of Object.keys(value)) {
      check(key !== '__proto__' && !key.includes('\0') && !/\p{Surrogate}/u.test(key), 'Forbidden key in file');
      pending.push({ value: (value as Fields)[key], depth: depth + 1 });
    }
  }
}
function invalidFilter(filter: unknown): boolean {
  return (
    filter === null ||
    (object(filter) && [filter.and, filter.or].some((group) => Array.isArray(group) && group.some(invalidFilter)))
  );
}
function report(value: unknown, i: number): ContentReport {
  const path = '/reports/' + i;
  exact(value, ['uid', 'name', 'description', 'queryKind', 'query', 'viz'], path);
  uid(value.uid, path);
  check(typeof value.name === 'string' && value.name.trim(), path + '/name must be nonempty');
  check(typeof value.description === 'string', path + '/description must be text');
  check(value.queryKind === 'json' || value.queryKind === 'sql', path + '/queryKind must be json or sql');
  check(
    object(value.query) && !(Array.isArray(value.query.filters) && value.query.filters.some(invalidFilter)),
    path + '/query must be an object with no null filters',
  );
  try {
    reportFields({ ...value, query_kind: value.queryKind }, { kindRequired: true });
  } catch {
    throw new HttpError(400, path + '/query invalid report');
  }
  check(object(value.viz) && typeof value.viz.type === 'string', path + '/viz must have a text type');
  return value as ContentReport;
}
export function parseContent(bytes: Uint8Array): ContentFile {
  check(bytes.byteLength <= 1000000, 'File exceeds 1000000 bytes');
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new HttpError(400, 'Expected UTF-8 JSON without a byte order mark');
  }
  safe(value);
  exact(value, ['format', 'formatVersion', 'dashboard', 'reports'], '/');
  check(value.format === 'cubebi-dashboard', 'Invalid /format');
  check(value.formatVersion === 1, 'Unsupported /formatVersion');
  exact(value.dashboard, ['uid', 'document'], '/dashboard');
  uid(value.dashboard.uid, '/dashboard');
  check(Array.isArray(value.reports) && value.reports.length <= 500, '/reports must contain at most 500 reports');
  const reports = value.reports.map(report).sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  const ids = new Set(reports.map((r) => r.uid));
  check(ids.size === reports.length, '/reports contains duplicate UUIDs');
  const document = parseDashboard(value.dashboard.document);
  const wanted = reportUids(document);
  check(
    ids.size === wanted.length && wanted.every((id) => ids.has(id)),
    '/reports must match the referenced reports exactly',
  );
  return { format: 'cubebi-dashboard', formatVersion: 1, dashboard: { uid: value.dashboard.uid, document }, reports };
}
