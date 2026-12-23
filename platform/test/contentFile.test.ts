// Parser tests for the content file (plan 2.8, F1/F2, task 2.9.1): parseContent takes raw bytes and either returns a
// ContentFile or throws HttpError 400. The dashboard document inside a file is judged as dashboardFormat.ts judges it.
// Every value is made up; no marker planted in a file may reach an error message.
import { describe, expect, it } from 'vitest';
import { parseContent, type ContentFile } from '../src/contentFile.js';
import { HttpError } from '../src/errors.js';

type Json = Record<string, unknown>;

const DASHBOARD_UID = '0b9f0000-0000-4000-8000-000000000001';
const REPORT_UID = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a01';
const SECOND_UID = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a02';
const MARKER = 'zzmarker-secret';
const SQL = 'SELECT country, MEASURE(revenue) FROM sales GROUP BY 1';

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const parse = (value: unknown): ContentFile => parseContent(encode(value));

const position = (x: number, y: number, w: number, h: number): Json => ({ x, y, w, h });
const chart = (id: string, report: string, x = 0, y = 0, w = 6, h = 4): Json => ({
  id,
  type: 'chart',
  position: position(x, y, w, h),
  report,
});
const textWidget = (id: string, x = 0, y = 0, w = 6, h = 4): Json => ({
  id,
  type: 'text',
  position: position(x, y, w, h),
  markdown: '',
});

const document = (widgets: unknown[] = [], own: Json = {}): Json => ({
  formatVersion: 1,
  title: 'Sales overview',
  description: '',
  settings: { dateRange: null, timeZone: null, crossFilter: false },
  widgets,
  ...own,
});
const jsonReport = (own: Json = {}): Json => ({
  uid: REPORT_UID,
  name: 'Top products',
  description: '',
  queryKind: 'json',
  query: { measures: ['sales.revenue'] },
  viz: { type: 'table' },
  ...own,
});
const sqlReport = (own: Json = {}): Json => ({
  uid: REPORT_UID,
  name: 'Top products',
  description: '',
  queryKind: 'sql',
  query: { sql: SQL },
  viz: { type: 'table' },
  ...own,
});
const file = (own: Json = {}): Json => ({
  format: 'cubebi-dashboard',
  formatVersion: 1,
  dashboard: { uid: DASHBOARD_UID, document: document() },
  reports: [],
  ...own,
});
const withDocument = (doc: unknown, own: Json = {}): Json =>
  file({ ...own, dashboard: { uid: DASHBOARD_UID, document: doc } });
const withReports = (reports: unknown[], widgets: unknown[] = [chart('tile-1', REPORT_UID)]): Json =>
  withDocument(document(widgets), { reports });
const single = (report: Json, widgets?: unknown[]): Json =>
  withReports([report], widgets ?? [chart('tile-1', typeof report.uid === 'string' ? report.uid : REPORT_UID)]);

const without = (key: string, from: Json): Json => Object.fromEntries(Object.entries(from).filter(([k]) => k !== key));
const withOwnKey = (from: Json, key: string, value: unknown): Json =>
  Object.fromEntries([...Object.entries(from), [key, value]]);

function refusal(fn: () => unknown): HttpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    const error = e as HttpError;
    expect(error.status).toBe(400);
    expect(error.message.length).toBeLessThanOrEqual(200);
    expect(error.message).toMatch(/^[\x20-\x7e]*$/);
    return error;
  }
  throw new Error('the file was accepted');
}
function refuses(value: unknown, ...markers: string[]): HttpError {
  const error = refusal(() => parse(value));
  for (const marker of markers) expect(error.message).not.toContain(marker);
  return error;
}
function refusesBytes(value: Uint8Array, ...markers: string[]): HttpError {
  const error = refusal(() => parseContent(value));
  for (const marker of markers) expect(error.message).not.toContain(marker);
  return error;
}

/** A file whose UTF-8 text is exactly `bytes` long, padded in a report description. */
function ofBytes(bytes: number): Json {
  const base = withReports([jsonReport()]);
  const deficit = bytes - new TextEncoder().encode(JSON.stringify(base)).length;
  expect(deficit).toBeGreaterThan(0);
  return withReports([jsonReport({ description: 'a'.repeat(deficit) })]);
}

/** `arrays` nested lists around a number, inside a json query object. */
function nestedQuery(arrays: number): Json {
  let value: unknown = 1;
  for (let i = 0; i < arrays; i++) value = [value];
  return { nested: value };
}

const uidFor = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

describe('parseContent accepts', () => {
  it('returns the smallest file: an empty document and no reports', () => {
    const input = file();
    const parsed: ContentFile = parse(input);
    expect(parsed).toEqual(input);
    expect(parsed.format).toBe('cubebi-dashboard');
    expect(parsed.formatVersion).toBe(1);
    expect(parsed.dashboard.uid).toBe(DASHBOARD_UID);
    expect(parsed.reports).toEqual([]);
  });

  it('accepts a json report named by a chart widget, and returns it as given', () => {
    const input = withReports([jsonReport()]);
    expect(parse(input)).toEqual(input);
  });

  it('accepts an sql report', () => {
    expect(parse(single(sqlReport()))).toEqual(single(sqlReport()));
  });

  it('accepts an sql query of exactly 8192 characters', () => {
    expect(parse(single(sqlReport({ query: { sql: 'x'.repeat(8192) } })))).toEqual(
      single(sqlReport({ query: { sql: 'x'.repeat(8192) } })),
    );
  });

  it('sorts reports by uid, whatever the order in the file', () => {
    const input = withReports(
      [jsonReport({ uid: SECOND_UID, name: 'Second' }), jsonReport({ name: 'First' })],
      [chart('tile-1', REPORT_UID), chart('tile-2', SECOND_UID, 6, 0, 6, 4)],
    );
    const parsed = parse(input);
    expect(parsed.reports.map((r) => r.uid)).toEqual([REPORT_UID, SECOND_UID]);
    expect(parsed.reports.map((r) => r.name)).toEqual(['First', 'Second']);
  });

  it('accepts two widgets naming the same report', () => {
    const input = withReports([jsonReport()], [chart('tile-1', REPORT_UID), chart('tile-2', REPORT_UID, 6, 0, 6, 4)]);
    expect(parse(input)).toEqual(input);
  });

  it('accepts a chart named inside a grid and inside tabs', () => {
    const grid = {
      id: 'grid-1',
      type: 'grid',
      position: position(0, 0, 12, 5),
      widgets: [{ ...chart('tile-1', REPORT_UID) }],
    };
    const tabs = {
      id: 'tabs-1',
      type: 'tabs',
      position: position(0, 5, 12, 5),
      tabs: [{ id: 'tab-1', title: 'Tab', widgets: [{ ...chart('tile-2', SECOND_UID) }] }],
    };
    const input = withReports([jsonReport(), jsonReport({ uid: SECOND_UID })], [grid, tabs]);
    expect(parse(input)).toEqual(input);
  });

  it('accepts arbitrary json queries, nested filters, and viz keys besides type', () => {
    const input = single(
      jsonReport({
        query: {
          measures: [],
          filters: [{ and: [{ member: 'sales.country', operator: 'equals', values: ['UK'] }] }],
          extra: { deep: [1, 'two', true, null] },
        },
        viz: { type: 'pivot', nested: { anything: [1, 2] } },
      }),
    );
    expect(parse(input)).toEqual(input);
  });

  it('accepts long keys inside query, where free JSON begins', () => {
    const input = single(jsonReport({ query: { ['k'.repeat(300)]: 1 } }));
    expect(parse(input)).toEqual(input);
  });

  it('accepts a file of exactly 1,000,000 bytes', () => {
    expect(new TextEncoder().encode(JSON.stringify(ofBytes(1_000_000))).length).toBe(1_000_000);
    expect(parse(ofBytes(1_000_000)).reports).toHaveLength(1);
  });

  it('accepts a file of depth exactly 32', () => {
    // file 1, reports 2, report 3, query 4, then 28 nested lists.
    expect(parse(single(jsonReport({ query: nestedQuery(28) })))).toEqual(
      single(jsonReport({ query: nestedQuery(28) })),
    );
  });

  it('accepts exactly 500 reports, each named by a chart', () => {
    const reports = Array.from({ length: 500 }, (_, i) => jsonReport({ uid: uidFor(i + 1), name: `Report ${i + 1}` }));
    const widgets = reports.map((_, i) =>
      chart(`tile-${i + 1}`, uidFor(i + 1), (i % 4) * 3, Math.floor(i / 4) * 3, 3, 3),
    );
    const parsed = parse(withReports(reports, widgets));
    expect(parsed.reports).toHaveLength(500);
  });

  it('accepts bytes held in a view at an offset', () => {
    const text = JSON.stringify(file());
    const padded = new Uint8Array(text.length + 4);
    padded.set(bytes(text), 2);
    expect(parseContent(padded.subarray(2, 2 + text.length))).toEqual(file());
  });
});

describe('parseContent refuses bytes and JSON (F2 step 1)', () => {
  it.each([
    ['empty bytes', new Uint8Array([])],
    ['a byte that is not UTF-8', new Uint8Array([0xff])],
    ['a byte order mark before a valid file', new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(JSON.stringify(file()))])],
    ['broken JSON', bytes('{"format":')],
    ['a list in place of the object', bytes('[1,2]')],
    ['null', bytes('null')],
    ['a text', bytes('"hello"')],
    ['a number', bytes('42')],
    ['an infinite number', bytes('[1e400]')],
  ])('refuses %s', (_name, value) => {
    refusesBytes(value);
  });

  it('refuses a file of 1,000,001 bytes', () => {
    expect(new TextEncoder().encode(JSON.stringify(ofBytes(1_000_001))).length).toBe(1_000_001);
    refusesBytes(encode(ofBytes(1_000_001)));
  });

  it('refuses 400,000 nested arrays with a 400, not a RangeError', () => {
    refusesBytes(bytes('['.repeat(400_000) + ']'.repeat(400_000)));
  });

  it('refuses depth 33', () => {
    refuses(single(jsonReport({ query: nestedQuery(29) })));
  });

  it('refuses an infinite number and unsafe integers anywhere', () => {
    refuses(single(jsonReport({ query: { value: 2 ** 53 } })));
    refuses(single(jsonReport({ query: { value: -(2 ** 53) } })));
    const text = JSON.stringify(single(jsonReport({ query: { value: 1 } }))).replace('"value":1', '"value":1e400');
    refusesBytes(bytes(text));
  });

  it('refuses a __proto__ key at the top, in a query, in viz and in the document', () => {
    refuses(withOwnKey(file(), '__proto__', 1));
    refuses(single(jsonReport({ query: JSON.parse('{"__proto__": 1}') as Json })));
    refuses(single(jsonReport({ viz: withOwnKey({ type: 'table' }, '__proto__', 1) })));
    refuses(withDocument(withOwnKey(document(), '__proto__', 1)));
  });

  it('refuses NUL and lone surrogates in values and keys', () => {
    refuses(single(jsonReport({ name: 'a\u0000b' })));
    refuses(single(jsonReport({ name: 'a\ud800b' })));
    refuses(single(jsonReport({ query: { filters: [{ member: 'sales.country', values: ['a\ud800'] }] } })));
    refuses(single(jsonReport({ query: Object.fromEntries([['\ud800', 1]]) })));
    refuses(single(jsonReport({ query: Object.fromEntries([['\u0000', 1]]) })));
  });
});

describe('parseContent refuses the outer shape (F2 steps 4 to 5)', () => {
  it.each([
    ['format', 'cubebi-workbook'],
    ['format', 1],
    ['formatVersion', 0],
    ['formatVersion', 2],
    ['formatVersion', '1'],
    ['formatVersion', null],
  ])('refuses %s = %j', (key, value) => {
    refuses(file({ [key]: value }));
  });

  it.each(['format', 'formatVersion', 'dashboard', 'reports'])('refuses a file missing %s', (key) => {
    refuses(without(key, file()));
  });

  it.each([
    ['a top-level owner', withOwnKey(file(), 'owner', 'someone')],
    ['a top-level grants key', withOwnKey(file(), 'grants', [])],
    ['a top-level folder_id', withOwnKey(file(), 'folder_id', 3)],
    ['a top-level extra key', withOwnKey(file(), 'extra', 1)],
    ['a dashboard id', file({ dashboard: { id: 3, uid: DASHBOARD_UID, document: document() } })],
    ['a dashboard extra key', file({ dashboard: { uid: DASHBOARD_UID, document: document(), extra: 1 } })],
    ['a report owner', single(withOwnKey(jsonReport(), 'owner_sub', 'someone'))],
    ['a report version', single(withOwnKey(jsonReport(), 'version', 2))],
    ['a report folder_id', single(withOwnKey(jsonReport(), 'folder_id', 3))],
    ['a report id', single(withOwnKey(jsonReport(), 'id', 3))],
    ['dashboard not an object', file({ dashboard: [] })],
    ['reports not a list', file({ reports: {} })],
    ['dashboard uid missing', file({ dashboard: { document: document() } })],
    ['dashboard document missing', file({ dashboard: { uid: DASHBOARD_UID } })],
    ['report not an object', withReports([null])],
    ['report not an object', withReports([7])],
  ])('refuses %s', (_name, value) => {
    refuses(value);
  });

  it.each(['uid', 'name', 'description', 'queryKind', 'query', 'viz'])('refuses a report missing %s', (key) => {
    refuses(single(without(key, jsonReport())));
  });

  it('refuses uid values that are not lower-case uuids, and duplicates', () => {
    refuses(single(jsonReport({ uid: REPORT_UID.toUpperCase() })));
    refuses(single(jsonReport({ uid: 'not-a-uuid' })));
    refuses(single(jsonReport({ uid: 7 })));
    refuses(file({ dashboard: { uid: DASHBOARD_UID.toUpperCase(), document: document() } }));
    refuses(
      withReports(
        [jsonReport(), jsonReport({ name: 'Copy' })],
        [chart('tile-1', REPORT_UID), chart('tile-2', REPORT_UID, 6, 0, 6, 4)],
      ),
    );
  });

  it('refuses more than 500 reports', () => {
    const reports = Array.from({ length: 501 }, (_, i) => jsonReport({ uid: uidFor(i + 1), name: `Report ${i + 1}` }));
    const widgets = reports
      .slice(0, 500)
      .map((_, i) => chart(`tile-${i + 1}`, uidFor(i + 1), (i % 4) * 3, Math.floor(i / 4) * 3, 3, 3));
    refuses(withReports(reports, widgets));
  });
});

describe('parseContent refuses reports (F2 step 5)', () => {
  it.each([
    ['an empty name', jsonReport({ name: '' })],
    ['a numeric name', jsonReport({ name: 5 })],
    ['a numeric description', jsonReport({ description: 5 })],
    ['a null description', jsonReport({ description: null })],
    ['queryKind graphql', jsonReport({ queryKind: 'graphql' })],
    ['queryKind SQL', jsonReport({ queryKind: 'SQL' })],
    ['a json query that is a list', jsonReport({ query: [] })],
    ['a json query that is null', jsonReport({ query: null })],
    ['a json query that is a text', jsonReport({ query: 'select' })],
    ['null in filters', jsonReport({ query: { filters: [null] } })],
    ['null inside an and group', jsonReport({ query: { filters: [{ and: [null] }] } })],
    ['viz without a type', jsonReport({ viz: {} })],
    ['viz with a numeric type', jsonReport({ viz: { type: 5 } })],
    ['viz with an object type', jsonReport({ viz: { type: {} } })],
    ['viz not an object', jsonReport({ viz: 'table' })],
    ['viz null', jsonReport({ viz: null })],
  ])('refuses %s', (_name, report) => {
    refuses(single(report));
  });

  it.each([
    ['a second key beside sql', { sql: SQL, extra: 1 }],
    ['invalid params beside sql', { sql: SQL, params: {} }],
    ['an empty sql text', { sql: '' }],
    ['a sql text of spaces only', { sql: ' \n\t' }],
    ['a sql text of 8193 characters', { sql: 'x'.repeat(8193) }],
    ['a numeric sql text', { sql: 5 }],
    ['no sql key', { measures: [] }],
    ['an sql query that is a list', [SQL]],
  ])('refuses an sql query: %s', (_name, query) => {
    refuses(single(sqlReport({ query })));
  });
});

describe('parseContent refuses documents (F2 step 6, dashboardFormat.ts)', () => {
  it.each([
    ['a document that is not an object', withDocument([])],
    ['formatVersion 2', withDocument(document([], { formatVersion: 2 }))],
    ['an empty title', withDocument(document([], { title: '' }))],
    ['an unknown document key', withDocument(withOwnKey(document(), 'extra', 1))],
    ['settings missing', withDocument(without('settings', document()))],
    [
      'crossFilter not a boolean',
      withDocument(document([], { settings: { dateRange: null, timeZone: null, crossFilter: 'yes' } })),
    ],
    ['widgets not a list', withDocument(document([], { widgets: {} }))],
    ['an unknown widget type', withDocument(document([{ id: 'a', type: 'pie', position: position(0, 0, 6, 4) }]))],
    [
      'a widget without an id',
      withDocument(document([{ type: 'text', position: position(0, 0, 6, 4), markdown: '' }])),
    ],
    [
      'a text widget without markdown',
      withDocument(document([{ id: 'a', type: 'text', position: position(0, 0, 6, 4) }])),
    ],
    ['duplicate widget ids', withDocument(document([textWidget('a'), textWidget('a', 6, 0, 6, 4)]))],
    ['overlapping widgets', withDocument(document([textWidget('a'), textWidget('b')]))],
    ['a chart narrower than 3', single(jsonReport(), [chart('a', REPORT_UID, 0, 0, 2, 4)])],
    ['a chart naming an upper-case uid', withDocument(document([chart('a', REPORT_UID.toUpperCase())]))],
  ])('refuses %s', (_name, value) => {
    refuses(value);
  });

  it('refuses an unknown time zone as dashboardFormat does', () => {
    refuses(withDocument(document([], { settings: { dateRange: null, timeZone: 'Not/AZone', crossFilter: false } })));
  });

  it('refuses a file that is not closed (F1)', () => {
    refuses(withReports([], [chart('tile-1', REPORT_UID)]));
    refuses(withReports([jsonReport()], []));
    refuses(withReports([jsonReport({ uid: SECOND_UID })], [chart('tile-1', REPORT_UID)]));
    refuses(withReports([jsonReport()], [chart('tile-1', SECOND_UID)]));
  });
});

describe('error messages hold no file text (F2)', () => {
  it('does not echo an unknown top-level key', () => {
    refuses(withOwnKey(file(), MARKER, 1), MARKER);
  });

  it('does not echo an unknown key in the document or in a report', () => {
    refuses(withDocument(withOwnKey(document(), MARKER, 1)), MARKER);
    refuses(single(withOwnKey(jsonReport(), MARKER, 1)), MARKER);
  });

  it('does not echo a marker value beside the fault, or a long unknown key', () => {
    refuses(single(jsonReport({ description: MARKER, viz: { type: 5 } })), MARKER);
    refuses(withDocument(withOwnKey(document(), 'k'.repeat(300), 1)));
  });

  it('does not echo the broken JSON', () => {
    refusesBytes(bytes(`{"format": "${MARKER}"`), MARKER);
  });
});

describe('parseContent ends in an answer for arbitrary input', () => {
  it.each([
    ['null', null],
    ['a boolean', true],
    ['a number', 42],
    ['a text', 'x'],
    ['an empty list', []],
    ['an empty object', {}],
    ['a partial file', { format: 'cubebi-dashboard' }],
    ['deep nesting', JSON.parse('['.repeat(40) + '1' + ']'.repeat(40)) as unknown],
    ['a file with wrong types everywhere', { format: 1, formatVersion: 'x', dashboard: 'd', reports: 'r' }],
  ])('refuses %s with HttpError 400 only', (_name, value) => {
    refuses(value);
  });

  it('refuses truncations of a valid file with HttpError 400 only', () => {
    const valid = bytes(JSON.stringify(withReports([jsonReport()])));
    for (const length of [0, 1, 5, Math.floor(valid.length / 2), valid.length - 1]) {
      refusesBytes(valid.subarray(0, length));
    }
  });

  it('refuses byte-level corruptions with HttpError 400 only', () => {
    const text = JSON.stringify(withReports([jsonReport()]));
    refusesBytes(bytes(text.replace('cubebi-dashboard', 'cubebX-dashboard')));
    refusesBytes(bytes(text.replace('"format"', '"formax"')));
  });
});
