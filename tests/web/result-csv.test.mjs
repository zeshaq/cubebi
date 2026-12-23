// toCsv and csvName of web/client/src/components/result/csv.js (plan 2.7 package 9, task 2.7.6): the CSV text a
// spreadsheet must not run, and its file name. Node's built-in test runner, no dependency:
//   node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { toCsv, csvName } = await import(new URL('../../web/client/src/components/result/csv.js', import.meta.url).href);
const D = '2026-12-23';

/** The one row line of a one-column table, without the BOM, the header and the final CRLF. */
const cell = (value, column = {}) => {
  const out = toCsv({ columns: [{ key: 'v', title: 'V', kind: 'dimension', ...column }], rows: [{ v: value }] });
  return out.slice(out.indexOf('\r\n') + 2, -2);
};
const name = (s) => csvName(s, D);
const wantName = (s) => `${s} ${D}.csv`;

test('form: BOM, one header line, CRLF after every line, every text quoted', () => {
  const cols = [{ key: 'name', title: 'Name', kind: 'dimension' }, { key: 'rev', title: 'Revenue', kind: 'measure' }];
  assert.equal(toCsv({ columns: cols, rows: [{ name: 'Alpha', rev: 10 }, { name: 'Beta, Inc.', rev: 20 }] }),
    '\uFEFF"Name","Revenue"\r\n"Alpha",10\r\n"Beta, Inc.",20\r\n');
  assert.equal(toCsv({ columns: cols, rows: [] }), '\uFEFF"Name","Revenue"\r\n');
  assert.equal(toCsv({ columns: [], rows: [{ a: 1 }] }), '\uFEFF\r\n\r\n');
  assert.equal(cell('plain'), '"plain"');
  assert.equal(cell('a"b'), '"a""b"');
  assert.equal(cell('a\nb'), '"a\nb"');
  assert.equal(cell('a\rb'), '"a\rb"');
  assert.equal(cell('a,b'), '"a,b"');
});

test('numbers: a number, or a plain-number text as a whole, unquoted as it is', () => {
  for (const [value, field] of [
    [0, '0'], [-5, '-5'], [42.5, '42.5'], [1e21, '1e+21'], ['007', '007'], ['1e3', '1e3'], ['-1.5E+2', '-1.5E+2'],
    ['1.', '"1."'], ['.5', '".5"'], [' 42', '" 42"'], ['42 ', '"42 "'], ['1,000', '"1,000"'], ['+5', `"'+5"`],
  ]) assert.equal(cell(value), field, String(value));
  // The value decides, not the column: a number column holding text is text, a text column holding a number is a number.
  assert.equal(cell('=1+1', { kind: 'measure', type: 'number' }), `"'=1+1"`);
  assert.equal(cell(5, { kind: 'dimension', type: 'string' }), '5');
});

test('other values: null and undefined empty, empty text quoted, words, JSON as text', () => {
  assert.equal(cell(null), '');
  assert.equal(cell(undefined), '');
  assert.equal(toCsv({ columns: [{ key: 'v', title: 'V' }], rows: [{}] }), '\uFEFF"V"\r\n\r\n');
  assert.equal(cell(''), '""');
  assert.equal(cell(true), 'true');
  assert.equal(cell(false), 'false');
  assert.equal(cell(NaN), '"NaN"');
  assert.equal(cell(Infinity), '"Infinity"');
  assert.equal(cell({ a: 1 }), '"{""a"":1}"');
  assert.equal(cell([1, 'x']), '"[1,""x""]"');
});

test('a time column grouped by day or longer: the date only; finer grains keep the time', () => {
  const time = (granularity) => ({ kind: 'time', granularity });
  assert.equal(cell('2026-01-02T00:00:00.000', time('day')), '"2026-01-02"');
  assert.equal(cell('2026-01-01T00:00:00.000', time('week')), '"2026-01-01"');
  assert.equal(cell('2026-01-01T00:00:00.000', time('month')), '"2026-01-01"');
  assert.equal(cell('2026-01-01T00:00:00.000', time('quarter')), '"2026-01-01"');
  assert.equal(cell('2026-01-01T00:00:00.000', time('year')), '"2026-01-01"');
  assert.equal(cell('2026-01-02T05:00:00.000', time('hour')), '"2026-01-02T05:00:00.000"');
  assert.equal(cell('2026-01-02T05:30:00.000', time('minute')), '"2026-01-02T05:30:00.000"');
  assert.equal(cell('2026-01-02T05:30:00.000', { kind: 'time' }), '"2026-01-02T05:30:00.000"');
});

test('valueOf is used when given; without it only the row\'s own property is read', () => {
  const cols = [{ key: 'a', title: 'A' }];
  assert.equal(toCsv({ columns: cols, rows: [{ a: 1 }] }, (row, column) => {
    assert.equal(column, cols[0]);
    return row.a + 100;
  }), '\uFEFF"A"\r\n101\r\n');
  assert.equal(toCsv({ columns: cols, rows: [{ a: 'x' }] }, () => '=1+1'), '\uFEFF"A"\r\n"\'=1+1"\r\n');
  const row = Object.create({ inherited: 'no' });
  row.own = 'yes';
  assert.equal(toCsv({
    columns: [{ key: 'inherited', title: 'I' }, { key: 'own', title: 'O' }, { key: 'constructor', title: 'C' }],
    rows: [row],
  }), '\uFEFF"I","O","C"\r\n,"yes",\r\n');
  assert.equal(toCsv({ columns: [{ key: '__proto__', title: 'P' }], rows: [JSON.parse('{"__proto__":"mine"}')] }),
    '\uFEFF"P"\r\n"mine"\r\n');
});

test('spreadsheet signs get a leading apostrophe, at every cell start, through skipped characters', () => {
  for (const [value, field] of [
    ['=1+1', `"'=1+1"`], ['+1+1', `"' +1+1"`.replace(' ', '')], ['-1+1', `"' -1+1"`.replace(' ', '')],
    ['@SUM(1)', `"'@SUM(1)"`], ['＝1+1', `"'＝1+1"`], ['＋1', `"'＋1"`], ['－1', `"'－1"`], ['＠x', `"'＠x"`],
    ['\uFE621+1', `"'\uFE621+1"`], ['½', '"½"'], ['ﬁ', '"ﬁ"'], ['−5', '"−5"'], ['a=1', '"a=1"'], ['a =1', '"a =1"'],
    ['-10 to 0', `"' -10 to 0"`.replace(' ', '')], [' =1', `" '=1"`], ['\t=1', `"\t'=1"`], ['\n=1', `"\n'=1"`],
    ['\r=1', `"\r'=1"`], ['\u200B=1', `"\u200B'=1"`], ['\uFEFF=1', `"\uFEFF'=1"`], ['\u00A0=1', `"\u00A0'=1"`],
    ['\u0001=1', `"\u0001'=1"`], ['a;=1+1', `"a;'=1+1"`], ['a; =1', `"a; '=1"`], ['a\n=1+1', `"a\n'=1+1"`],
    ['a\t+2', `"a\t'+2"`], ['a;=1;+2', `"a;'=1;'+2"`], ['a;\u200B@x', `"a;\u200B'@x"`],
  ]) assert.equal(cell(value), field, JSON.stringify(value));
  assert.equal(cell('"=1'), '"' + '""' + "'=1" + '"');
  assert.equal(cell('a;"=1+1'), '"a;""\'=1+1"');
  // Titles too, and a plain number is never touched.
  assert.equal(toCsv({ columns: [{ key: 'v', title: '=Revenue' }], rows: [] }), '\uFEFF"\'=Revenue"\r\n');
  assert.equal(toCsv({ columns: [{ key: 'v', title: 'a;=x' }], rows: [] }), '\uFEFF"a;\'=x"\r\n');
  assert.equal(cell('-5'), '-5');
});

test('csvName: scripts and marks stay, the rest becomes one space, ends are trimmed', () => {
  assert.equal(name('Sales report'), wantName('Sales report'));
  assert.equal(name('my_report-2026'), wantName('my_report-2026'));
  assert.equal(name('-- Report --'), wantName('Report'));
  assert.equal(name('a/b\\c'), wantName('a b c'));
  assert.equal(name('a///b'), wantName('a b'));
  assert.equal(name('../../etc/passwd'), wantName('etc passwd'));
  assert.equal(name('report.exe'), wantName('report exe'));
  assert.equal(name('CON'), wantName('CON'));
  assert.equal(name('a\u202Eb'), wantName('a b'));
  assert.equal(name('a\tb'), wantName('a b'));
  assert.equal(name('a\u200Bb'), wantName('a b'));
  assert.equal(name('e\u0301'), wantName('e\u0301'));
  assert.equal(name('1\u0301'), wantName('1\u0301'));
  assert.equal(name('\u0301abc'), wantName('abc'));
  assert.equal(name('a\u200Cb'), wantName('ab'));
  assert.equal(name('a\u200Db'), wantName('ab'));
  assert.equal(name('\u200Ca'), wantName('a'));
  assert.equal(name('a\u200C!b'), wantName('a b'));
  assert.equal(name('বিক্রয় প্রতিবেদন'), wantName('বিক্রয় প্রতিবেদন'));
  assert.equal(name('रिपोर्ट'), wantName('रिपोर्ट'));
  assert.equal(name('รายงานที่'), wantName('รายงานที่'));
  assert.equal(name('报表 2026'), wantName('报表 2026'));
  assert.equal(name('٣٤'), wantName('٣٤'));
  assert.equal(name(''), wantName('report'));
  assert.equal(name('!!!'), wantName('report'));
  assert.equal(name('   '), wantName('report'));
});

test('csvName: at most 80 code points, never parting a mark from its letter', () => {
  assert.equal(name('a'.repeat(300)), wantName('a'.repeat(80)));
  assert.equal(name('a'.repeat(79) + 'কি'), wantName('a'.repeat(79)));
  assert.equal(name('a'.repeat(80) + '😀'), wantName('a'.repeat(80)));
  assert.equal(name('a'.repeat(79) + '😀b'), wantName('a'.repeat(79)));
});

test('header titles use the same quoting as cells', () => {
  assert.equal(toCsv({ columns: [{ key: 'v', title: 'A, "B"' }], rows: [] }), '\uFEFF"A, ""B"""\r\n');
  assert.equal(toCsv({ columns: [{ key: 'v', title: 'a\nb' }], rows: [{ v: 1 }] }), '\uFEFF"a\nb"\r\n1\r\n');
});
