// Marks and picks as Cube filters (plan 2.4 package 1, C2 and C8). A filter is checked by what it chooses: it is applied to
// a small table of rows, by an evaluator that follows Cube's rules. The shapes are held by the shared cases in
// tests/api/fixtures/drill-cases.json.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FOLDER = new URL('../../web/client/src/components/interaction/', import.meta.url);
const { crossExtra, filtersOfPicks, isPart, notPart, partProblem, periodOf, pickOf, splitByKind } = await import(new URL('filters.js', FOLDER).href);

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

// The places that the shared picks name. One that is missing here stays as "$…", and the test says so.
const PLACES = {
  $yearFirstDay: '2026-01-01', $yearLastDay: '2026-12-31', $quarterFirstDay: '2026-07-01', $quarterLastDay: '2026-09-30',
  $monthFirstDay: '2026-10-01', $monthLastDay: '2026-10-31', $weekFirstDay: '2026-10-12', $weekLastDay: '2026-10-18', $day: '2026-10-14',
  $hourPick: '2026-10-14T13:00', $hour: '2026-10-14T13:00:00.000', $hourEnd: '2026-10-14T13:59:59.999',
  $minutePick: '2026-10-14T13:07', $minute: '2026-10-14T13:07:00.000', $minuteEnd: '2026-10-14T13:07:59.999',
  $channel: 'Web', $channel2: 'a, "b" 100 %', $country: 'Germany',
};
const SHARED = JSON.parse(readFileSync(new URL('../api/fixtures/drill-cases.json', import.meta.url), 'utf8'),
  (key, value) => (typeof value === 'string' && Object.hasOwn(PLACES, value) ? PLACES[value] : value)).picks;

// ---- Cube's rules, written for rows in memory ------------------------------------------------------------------------

const from = (end) => (end.length === 10 ? `${end}T00:00:00.000` : end);
const to = (end) => (end.length === 10 ? `${end}T23:59:59.999` : end);

/** Whether Cube keeps the row. A comparison with a null finds nothing, but `notEquals` asks for the nulls as well. */
function keeps(filter, row) {
  if (filter.and) return filter.and.every((f) => keeps(f, row));
  if (filter.or) return filter.or.some((f) => keeps(f, row));
  const value = row[filter.member] ?? null;
  const inside = () => value >= from(filter.values[0]) && value <= to(filter.values[1]);
  switch (filter.operator) {
    case 'set': return value !== null;
    case 'notSet': return value === null;
    case 'equals': return value !== null && filter.values.some((v) => v !== null && v === String(value));
    case 'notEquals': return value === null || !filter.values.includes(String(value));
    case 'inDateRange': return value !== null && inside();
    case 'notInDateRange': return value !== null && !inside();
    default: throw new Error(`the evaluator does not know ${filter.operator}`);
  }
}
const chosen = (filters, rows) => rows.filter((row) => filters.every((f) => keeps(f, row)));

const part = (member, value, grain = null) => ({ member, grain, value });
const is = (...parts) => ({ not: false, parts });
const not = (...parts) => ({ not: true, parts });
const markOf = (...parts) => ({ view: 'v', parts, measure: null, value: null });

// ---- One value -------------------------------------------------------------------------------------------------------

const VALUES = [null, '', '0', 'false', 'null', 'Web', 'a, b', 'O\'Brien "x"', '100 %', '%', ' Web'];

test('"is" and "is not" a value split the rows in two, for every odd value', () => {
  const rows = frozen(VALUES.map((v) => ({ 'v.a': v })));
  for (const value of [...VALUES, 0, false]) {
    const p = frozen(part('v.a', value));
    const wanted = value === null ? null : String(value);
    assert.deepEqual(chosen([isPart(p)], rows).map((r) => r['v.a']), [wanted], `is ${JSON.stringify(value)}`);
    assert.deepEqual(chosen([notPart(p)], rows).map((r) => r['v.a']), VALUES.filter((v) => v !== wanted), `is not ${JSON.stringify(value)}`);
  }
  assert.deepEqual(isPart(part('v.a', undefined)), { member: 'v.a', operator: 'notSet' });
  assert.deepEqual(isPart(part('v.a', '')), { member: 'v.a', operator: 'equals', values: [''] });
});

test('control: "equals" with a null finds no row, which is why a null is asked for with "notSet"', () => {
  assert.deepEqual(chosen([{ member: 'v.a', operator: 'equals', values: [null] }], VALUES.map((v) => ({ 'v.a': v }))), []);
});

const MOMENTS = [null, '2026-10-31T23:59:59.999', '2026-11-01T00:00:00.000', '2026-11-30T23:59:59.999', '2026-12-01T00:00:00.000'];

test('a period: its first and last moment are in, a row without a date stays when it is excluded', () => {
  const rows = frozen(MOMENTS.map((v) => ({ 'v.at': v })));
  for (const value of ['2026-11-01', '2026-11-01T00:00:00.000']) {
    const p = part('v.at', value, 'month');
    assert.deepEqual(chosen([isPart(p)], rows).map((r) => r['v.at']), MOMENTS.slice(2, 4));
    assert.deepEqual(chosen([notPart(p)], rows).map((r) => r['v.at']), [null, MOMENTS[1], MOMENTS[4]]);
  }
  assert.deepEqual(chosen([isPart(part('v.at', null, 'month'))], rows), [{ 'v.at': null }], 'no date');
  assert.equal(chosen([notPart(part('v.at', null, 'month'))], rows).length, 4);
  for (const make of [isPart, notPart]) {
    assert.equal(make(part('v.at', '2026-11-02', 'month')), null, 'no start of a month');
    assert.equal(make(part('v.at', '2026-11-01', 'fiscal_month')), null, 'a grouping of the model');
  }
});

// ---- From a mark -----------------------------------------------------------------------------------------------------

test('a pick from a mark: values as text, a period in the form of an address', () => {
  const pick = pickOf(frozen(markOf(part('v.at', '2026-11-01T00:00:00.000', 'month'), part('v.rate', 10), part('v.a', null), part('v.b', ''))));
  assert.deepEqual(pick, is(part('v.at', '2026-11-01', 'month'), part('v.rate', '10'), part('v.a', null), part('v.b', '')));
  const periods = [['week', '2026-10-12', '2026-10-12'], ['day', '2026-10-14', '2026-10-14'], ['hour', '2026-10-14T13:00', '2026-10-14T13:00'], ['minute', '2026-10-14T13:07', '2026-10-14T13:07']];
  for (const [grain, value, wanted] of periods) {
    const answered = value.length === 10 ? `${value}T00:00:00.000` : `${value}:00.000`;
    const made = pickOf(markOf(part('v.at', answered, grain)), true);
    assert.deepEqual(made, not(part('v.at', wanted, grain)));
    assert.deepEqual(pickOf({ ...markOf(), parts: made.parts }, true), made, 'its own form is read again');
    // The pick asks for the same rows as the mark it came from.
    assert.deepEqual(isPart(made.parts[0]), isPart(part('v.at', answered, grain)));
  }
  assert.deepEqual(pickOf(markOf(part('v.at', null, 'day'))), is(part('v.at', null, 'day')));
  assert.equal(pickOf(markOf(part('v.a', 'x'.repeat(200)))).parts.length, 1, '200 characters are allowed');
  assert.equal(pickOf(markOf(...Array.from({ length: 6 }, (_, i) => part(`v.f${i}`, 'x')))).parts.length, 6, 'and so are 6 parts');
});

test('a mark that gives no pick says why', () => {
  const none = [
    [null, 'not-a-value'],
    [{ ...markOf(), copyOnly: true }, 'not-a-value'],
    [markOf(), 'no-part'],
    [markOf(...Array.from({ length: 7 }, (_, i) => part(`v.f${i}`, 'x'))), 'too-many'],
    [markOf(part('v.at', '2026-10-14T13:07:21.000')), 'time-not-grouped'],
    [markOf(part('v.at', '2026-11-01T00:00:00.000', 'fiscal_month')), 'unknown-grain'],
    [markOf(part('v.at', '2026-11-02T00:00:00.000', 'month')), 'bad-period'],
    [markOf(part('v.a', 'x'.repeat(201))), 'too-long'],
    [markOf(part('v.b', 'fine'), part('v.a', 'x'.repeat(201))), 'too-long'],
  ];
  for (const [mark, reason] of none) assert.deepEqual(pickOf(frozen(mark)), { reason });
  assert.equal(partProblem(part('v.at', '2026-10-14'), true), 'time-not-grouped', 'the model says it is a time field');
  assert.equal(partProblem(part('v.a', '2026-10-14')), null);
});

test('the clicked period, cut to the range of the report', () => {
  const at = (value, grain) => part('v.at', value, grain);
  const month = at('2026-10-01T00:00:00.000', 'month');
  const week = at('2026-09-28T00:00:00.000', 'week');
  const of = (parts, range = null) => periodOf(frozen(markOf(...parts)), 'v.at', frozen(range));
  assert.deepEqual(of([month]), { range: ['2026-10-01', '2026-10-31'] });
  assert.deepEqual(of([month], ['2026-10-05', '2026-12-31']), { range: ['2026-10-05', '2026-10-31'] });
  assert.deepEqual(of([month], ['2026-11-01', '2026-12-31']), { reason: 'outside-range' });
  assert.deepEqual(of([month, week]), { range: ['2026-10-01', '2026-10-04'] }, 'a month and a week of one field: both apply');
  assert.deepEqual(of([month, at('2026-11-02T00:00:00.000', 'week')]), { reason: 'outside-range' });
  assert.deepEqual(of([at(null, 'month')]), { noDate: true });
  assert.deepEqual(of([at(null, 'month')], ['2026-10-01', '2026-10-31']), { reason: 'outside-range' });
  assert.deepEqual(of([month, at(null, 'week')]), { reason: 'outside-range' });
  assert.deepEqual(of([at('2026-10-01', 'fiscal_month')]), { reason: 'unknown-grain' });
  assert.deepEqual(of([at('2026-10-02', 'month')]), { reason: 'bad-period' });
  assert.equal(of([part('v.a', 'x'), part('v.other', '2026-10-01', 'month')]), null, 'another field\'s period');
  assert.equal(of([at('2026-10-02T10:00:00.000', null)]), null, 'no grouping, no period');
});

test('what a drill keeps of the filters, and the names of what it leaves out', () => {
  const dim = { member: 'v.a', operator: 'set' };
  const old = { dimension: 'v.m', operator: 'gt', values: ['1'] };
  const big = { member: 'v.m', operator: 'gt', values: ['1'] };
  const deep = { and: [dim, { or: [{ member: 'v.b', operator: 'set' }, big] }] };
  const plain = { or: [dim, { member: 'v.b', operator: 'set' }] };
  const split = (filters) => splitByKind(frozen(filters), (name) => name === 'v.m');
  assert.deepEqual(split([dim, big, deep, plain]), { kept: [dim, plain], leftOut: ['v.m', 'v.a', 'v.b'] });
  assert.deepEqual(split([old]), { kept: [], leftOut: ['v.m'] }, 'Cube\'s older name for the same key');
  assert.deepEqual(split(undefined), { kept: [], leftOut: [] });
});

// ---- Lists of picks --------------------------------------------------------------------------------------------------

test('the shared cases: these filters, and no other', () => {
  assert.ok(SHARED.length > 0);
  assert.deepEqual(JSON.stringify(SHARED).match(/"\$\w+"/g), null, 'every place is filled');
  for (const { name, picks, expected } of frozen(SHARED)) assert.deepEqual(filtersOfPicks(picks), expected, name);
});

test('a pick that cannot be read is named by its place and not applied', () => {
  const good = is(part('v.a', 'Web'));
  const bad = [is(part('v.at', '2026-11-02', 'month')), not(part('v.a', 'x'), part('v.at', '2026-11-01', 'fiscal_month')), is(), null];
  assert.deepEqual(filtersOfPicks(frozen([bad[0], good, ...bad.slice(1)])), { filters: [isPart(good.parts[0])], refused: [0, 2, 3, 4] });
  assert.deepEqual(filtersOfPicks(undefined), { filters: [], refused: [] });
});

test('"not" with two parts takes only the rows that have both', () => {
  const rows = frozen([['Web', 'B'], ['Web', 'A'], ['Mail', 'B'], ['Web', null], [null, 'B'], [null, null]].map(([a, b]) => ({ 'v.a': a, 'v.b': b })));
  const { filters } = filtersOfPicks([not(part('v.a', 'Web'), part('v.b', 'B'))]);
  assert.deepEqual(chosen(filters, rows), rows.slice(1));
});

// ---- Generated: the filters choose what the sentence of C8 says ------------------------------------------------------

/** A small generator with a fixed seed, so that a failure can be run again. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The start of the period a moment lies in, as a pick holds it. Written here on its own, not with the client's code. */
function startOf(moment, grain) {
  const [y, m] = [moment.slice(0, 4), Number(moment.slice(5, 7))];
  if (grain === 'year') return `${y}-01-01`;
  if (grain === 'quarter') return `${y}-${String(m - ((m - 1) % 3)).padStart(2, '0')}-01`;
  if (grain === 'month') return `${moment.slice(0, 7)}-01`;
  if (grain === 'day') return moment.slice(0, 10);
  if (grain === 'hour') return `${moment.slice(0, 13)}:00`;
  if (grain === 'minute') return moment.slice(0, 16);
  const d = new Date(`${moment.slice(0, 10)}T00:00:00Z`);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const has = (row, { member, grain, value }) => {
  const own = row[member] ?? null;
  if (own === null || value === null) return own === value;
  return (grain ? startOf(own, grain) : String(own)) === value;
};
/** C8's sentence: any of the "is" picks, and none of the "not" picks; a pick is all of its parts. */
const wantedBy = (picks, row) => {
  const matches = (pick) => pick.parts.every((p) => has(row, p));
  const wanted = picks.filter((p) => !p.not);
  return (wanted.length === 0 || wanted.some(matches)) && !picks.some((p) => p.not && matches(p));
};

const GRAINS = ['year', 'quarter', 'month', 'week', 'day', 'hour', 'minute'];

/** Rows, and up to four picks of up to three parts whose values mostly occur in them. */
function generate(next) {
  const one = (list) => list[Math.floor(next() * list.length)];
  const moment = () => (next() < 0.15 ? null
    : new Date(Date.UTC(2026, 9 + Math.floor(next() * 5), 1 + Math.floor(next() * 3), Math.floor(next() * 3), Math.floor(next() * 2), 0, one([0, 1]))).toISOString().slice(0, 23));
  const rows = Array.from({ length: 24 }, () => ({ 'v.a': one([null, '', 'Web', 'a, b']), 'v.b': one([null, '0', '%']), 'v.at': moment() }));
  const picks = Array.from({ length: Math.floor(next() * 5) }, () => {
    const row = one(rows);
    const members = ['v.a', 'v.b', 'v.at'].filter(() => next() < 0.5);
    const parts = (members.length > 0 ? members : [one(['v.a', 'v.b', 'v.at'])]).map((member) => {
      const grain = member === 'v.at' ? one(GRAINS) : null;
      return part(member, grain && row[member] ? startOf(row[member], grain) : row[member], grain);
    });
    return { not: next() < 0.4, parts };
  });
  return { rows, picks };
}

/** How many of 2,000 generated lists choose other rows than the sentence says: `make` turns a list into filters, and a control hands in a wrong one. */
function wrongLists(seed, make) {
  const next = random(seed);
  const wrong = [];
  let some = 0;
  for (let n = 0; n < 2000; n += 1) {
    const { rows, picks } = frozen(generate(next));
    const wanted = rows.filter((row) => wantedBy(picks, row));
    if (wanted.length > 0 && wanted.length < rows.length) some += 1;
    if (JSON.stringify(chosen(make(picks), rows)) !== JSON.stringify(wanted)) wrong.push(picks);
  }
  return { wrong, some };
}

const SEED = 20261223;

test('2,000 generated lists choose exactly the rows that the sentence chooses', (t) => {
  t.diagnostic(`seed ${SEED}`);
  const { wrong, some } = wrongLists(SEED, (picks) => {
    const { filters, refused } = filtersOfPicks(picks);
    assert.deepEqual(refused, []);
    return filters;
  });
  assert.deepEqual(wrong, []);
  assert.ok(some > 1000, `only ${some} lists choose some rows and leave others`);
});

test('control: with the "not" picks joined by "or" the same comparison fails', () => {
  const { wrong } = wrongLists(SEED, (picks) => {
    const nots = picks.filter((p) => p.not).map((p) => filtersOfPicks([p]).filters[0]);
    const { filters } = filtersOfPicks(picks.filter((p) => !p.not));
    return nots.length > 0 ? [...filters, { or: nots }] : filters;
  });
  assert.ok(wrong.length > 100, `${wrong.length} of 2000`);
  assert.ok(wrong.every((picks) => picks.filter((p) => p.not).length > 1), 'and only for lists with several of them');
});

// ---- What the other tiles' picks add ---------------------------------------------------------------------------------

test('a tile gets the picks of the others, one entry for each, and never its own', () => {
  const web = is(part('v.a', 'Web'));
  const notB = not(part('v.b', 'B'));
  const cross = new Map([['one', [web]], ['two', [notB]], ['empty', []], ['spoiled', [is(part('v.at', 'x', 'day'))]]]);
  const entry = (id, pick) => ({ key: `x.${id}`, filters: filtersOfPicks([pick]).filters });
  assert.deepEqual(crossExtra(frozen(cross), 'one'), [entry('two', notB)]);
  assert.deepEqual(crossExtra(cross, 'two'), [entry('one', web)]);
  assert.deepEqual(crossExtra(cross, 'three'), [entry('one', web), entry('two', notB)]);
  assert.equal(cross.size, 4);
  assert.deepEqual(crossExtra(undefined, 'one'), []);
});

test('an id such as "__proto__" is an id like any other', () => {
  const ids = ['__proto__', 'constructor', 'toString'];
  const cross = new Map(ids.map((id) => [id, [is(part('v.a', id))]]));
  assert.deepEqual(crossExtra(cross, '__proto__').map((e) => e.key), ['x.constructor', 'x.toString']);
  assert.deepEqual(crossExtra(cross, 'other').map((e) => e.filters[0].values), ids.map((id) => [id]));
});

test('a week: Monday and Sunday are in, the days either side are out', () => {
  const rows = frozen(['2026-10-11T12:00:00.000', '2026-10-12T00:00:00.000', '2026-10-18T23:59:59.999', '2026-10-19T00:00:00.000', null].map((v) => ({ 'v.at': v })));
  const p = part('v.at', '2026-10-12', 'week');
  assert.deepEqual(chosen([isPart(p)], rows).map((r) => r['v.at']), ['2026-10-12T00:00:00.000', '2026-10-18T23:59:59.999']);
  assert.deepEqual(chosen([notPart(p)], rows).map((r) => r['v.at']), ['2026-10-11T12:00:00.000', '2026-10-19T00:00:00.000', null]);
});
