// The queries behind a clicked figure (plan 2.4 package 1, C4 and C5): the shared cases of
// tests/api/fixtures/drill-cases.json, whose queries package 4 sends to Cube, and the rules those cases do not reach, among
// them that the person's own access filter never comes along.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FOLDER = new URL('../../web/client/src/components/interaction/', import.meta.url);
const { DETAIL_LIMIT, detailQuery, timeQuery } = await import(new URL('drill.js', FOLDER).href);

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

// The places that the shared drills name. One that is missing here stays as "$…", and the test says so.
const PLACES = {
  $figure: '12345.60', $rangeStart: '2025-11-01T00:00:00.000', $rangeEnd: '2026-10-31T23:59:59.999', $rangeFirstDay: '2025-11-01', $rangeLastDay: '2026-10-31',
  $quarter: '2026-07-01T00:00:00.000', $quarterFirstDay: '2026-07-01', $quarterLastDay: '2026-09-30',
  $month: '2026-10-01T00:00:00.000', $monthFirstDay: '2026-10-01', $monthLastDay: '2026-10-31',
  $cutWeek: '2025-10-27T00:00:00.000', $cutWeekLastDay: '2025-11-02',
  $day: '2026-10-14', $dayStart: '2026-10-14T00:00:00.000', $dayEnd: '2026-10-14T23:59:59.999',
  $hour: '2026-10-14T13:00:00.000', $hourEnd: '2026-10-14T13:59:59.999', $moment: '2026-10-14T13:07:21.000',
  $channel: 'Web', $country: 'Germany', $category: 'Toys, "games"', $product: '100 % wool', $status: 'completed', $segment: 'Business', $discountRate: '10.00',
};
const { meta: META, drills: DRILLS } = frozen(JSON.parse(readFileSync(new URL('../api/fixtures/drill-cases.json', import.meta.url), 'utf8'),
  (key, value) => (typeof value === 'string' && Object.hasOwn(PLACES, value) ? PLACES[value] : value)));

test('the shared cases: this query, or this reason and no query', () => {
  assert.ok(DRILLS.length > 0);
  assert.deepEqual(JSON.stringify(DRILLS).match(/"\$\w+"/g), null, 'every place is filled');
  for (const { name, measure, asks, grain, meta, query, answered, mark, expected } of DRILLS) {
    assert.equal(measure, mark.measure, `${name}: the case names its clicked measure`);
    const args = { query, answered, mark, meta: META[meta] };
    assert.deepEqual(asks === 'split' ? timeQuery({ ...args, grain }) : detailQuery(args), expected, name);
  }
});

test('the shared cases name every measure of both views', () => {
  const clicked = new Set(DRILLS.filter((c) => c.asks === 'rows').map((c) => c.measure));
  for (const [view] of Object.values(META)) for (const m of view.measures) assert.ok(clicked.has(m.name), m.name);
});

// ---- A small model of its own ----------------------------------------------------------------------------------------

const ROWS = { measures: ['v.sum'], dimensions: ['v.id', 'v.at'] };
const field = (name, type = 'string') => ({ name, type });
const MODEL = frozen([{
  name: 'v',
  measures: [{ name: 'v.sum', drillMembersGrouped: ROWS }, { name: 'v.none', drillMembersGrouped: { measures: [], dimensions: [] } }, { name: 'v.bare' },
    { name: 'v.hidden', drillMembersGrouped: { measures: ['v.gone'], dimensions: ['v.secret'] } },
    { name: 'v.partly', drillMembersGrouped: { measures: ['v.gone', 'v.sum'], dimensions: ['v.secret', 'v.id'] } }],
  dimensions: [field('v.id', 'number'), field('v.at', 'time'), field('v.sent', 'time'), field('v.a')],
}]);
const part = (member, value, grain = null) => ({ member, grain, value });
const markOf = (measure, ...parts) => ({ view: 'v', parts, measure, value: '5' });
const OCT = part('v.at', '2026-10-01T00:00:00.000', 'month');
const WEB = part('v.a', 'Web');
const YEAR = ['2025-11-01T00:00:00.000', '2026-10-31T23:59:59.999'];
const is = (member, value) => ({ member, operator: 'equals', values: [value] });
const behind = (measure) => ({ member: measure, operator: 'measureFilter' });
const by = (dimension, granularity, dateRange) => ({ dimension, ...(granularity ? { granularity } : {}), ...(dateRange ? { dateRange } : {}) });

/** Both queries, asked with frozen input. */
const rows = (query, answered, mark, meta = MODEL) => detailQuery(frozen({ query, answered, mark, meta }));
const split = (query, answered, mark, grain, meta = MODEL) => timeQuery(frozen({ query, answered, mark, meta, grain }));

test('a mark without a period on a report of the last 12 months: the answer\'s dates', () => {
  const query = { measures: ['v.sum'], dimensions: ['v.a'], timeDimensions: [by('v.at', null, 'last 12 months')] };
  assert.deepEqual(rows(query, [by('v.at', null, YEAR)], markOf('v.sum', WEB)), {
    query: {
      measures: ['v.sum'], dimensions: ['v.id', 'v.at'], timeDimensions: [by('v.at', null, ['2025-11-01', '2026-10-31'])],
      filters: [is('v.a', 'Web'), behind('v.sum')], limit: DETAIL_LIMIT,
    },
    leftOut: [],
  });
  assert.equal(DETAIL_LIMIT, 501);
});

test('two time fields: both ranges stay, whichever period was clicked', () => {
  const query = { measures: ['v.sum'], timeDimensions: [by('v.at', 'month', 'last 12 months'), by('v.sent', null, 'this year')] };
  const answered = [by('v.at', 'month', YEAR), by('v.sent', null, ['2026-01-01T00:00:00.000', '2026-12-31T23:59:59.999'])];
  const wanted = [by('v.at', null, ['2026-10-01', '2026-10-31']), by('v.sent', null, ['2026-01-01', '2026-12-31'])];
  assert.deepEqual(rows(query, answered, markOf('v.sum', OCT)).query.timeDimensions, wanted);
  assert.deepEqual(rows(query, answered, markOf('v.sum')).query.timeDimensions, [by('v.at', null, ['2025-11-01', '2026-10-31']), wanted[1]]);
  assert.deepEqual(split(query, answered, markOf('v.sum', OCT), 'day').query.timeDimensions, [by('v.at', 'day', ['2026-10-01', '2026-10-31']), wanted[1]]);
  // Control: a rule that keeps only the clicked period loses a range each time.
  const onlyClicked = (mark) => mark.parts.filter((p) => p.grain).map(() => wanted[0]);
  assert.notDeepEqual(onlyClicked(markOf('v.sum', OCT)), wanted);
  assert.deepEqual(onlyClicked(markOf('v.sum', WEB)), [], 'the bar "Web" would show the rows of all years');
});

test('one field by month and by week: both clicked periods apply', () => {
  const query = { measures: ['v.sum'], timeDimensions: [by('v.at', 'month', 'last 12 months'), by('v.at', 'week')] };
  const mark = markOf('v.sum', OCT, part('v.at', '2026-09-28T00:00:00.000', 'week'));
  const answered = [by('v.at', 'month', YEAR), by('v.at', 'week')];
  assert.deepEqual(rows(query, answered, mark).query.timeDimensions, [by('v.at', null, ['2026-10-01', '2026-10-04'])]);
  assert.deepEqual(split(query, answered, mark, 'day').query.timeDimensions, [by('v.at', 'day', ['2026-10-01', '2026-10-04'])]);
});

test('two ranges on one time field are cut with each other, whichever comes first', () => {
  const first = by('v.at', 'month', ['2026-01-01T00:00:00.000', '2026-06-30T23:59:59.999']);
  const second = by('v.at', 'week', ['2026-04-01T00:00:00.000', '2026-09-30T23:59:59.999']);
  const both = ['2026-04-01', '2026-06-30'];
  const april = part('v.at', '2026-04-01T00:00:00.000', 'month');
  for (const timeDimensions of [[first, second], [second, first]]) {
    const query = { measures: ['v.sum'], dimensions: ['v.a'], timeDimensions };
    assert.deepEqual(rows(query, timeDimensions, markOf('v.sum', WEB)).query.timeDimensions, [by('v.at', null, both)]);
    assert.deepEqual(split(query, timeDimensions, markOf('v.sum', april), 'day').query.timeDimensions, [by('v.at', 'day', ['2026-04-01', '2026-04-30'])]);
    // Inside one of the two ranges only.
    assert.deepEqual(rows(query, timeDimensions, markOf('v.sum', { ...april, value: '2026-02-01T00:00:00.000' })), { reason: 'outside-range' });
    assert.deepEqual(rows(query, timeDimensions, markOf('v.sum', { ...april, value: '2026-08-01T00:00:00.000' })), { reason: 'outside-range' });
  }
  const apart = [first, { ...second, dateRange: ['2026-07-01T00:00:00.000', '2026-09-30T23:59:59.999'] }];
  assert.deepEqual(rows({ measures: ['v.sum'], timeDimensions: apart }, apart, markOf('v.sum')), { reason: 'outside-range' }, 'they do not meet');
});

test('a clicked period of a field the query does not have still counts', () => {
  const sent = part('v.sent', '2026-10-01T00:00:00.000', 'month');
  const query = { measures: ['v.sum'], timeDimensions: [by('v.at', null, YEAR)] };
  const answered = [by('v.at', null, YEAR)];
  const year = by('v.at', null, ['2025-11-01', '2026-10-31']);
  const october = ['2026-10-01', '2026-10-31'];
  assert.deepEqual(rows(query, answered, markOf('v.sum', sent)).query.timeDimensions, [year, by('v.sent', null, october)]);
  assert.deepEqual(split(query, answered, markOf('v.sum', sent), 'day').query.timeDimensions, [year, by('v.sent', 'day', october)]);
  assert.deepEqual(rows({ measures: ['v.sum'] }, [], markOf('v.sum', { ...sent, value: null })).query.filters,
    [{ member: 'v.sent', operator: 'notSet' }, behind('v.sum')], 'the rows without that date');
});

test('without a range: the clicked period alone, and none where none was clicked', () => {
  const query = { measures: ['v.sum'], dimensions: ['v.a'], timeDimensions: [by('v.at', 'month')] };
  assert.deepEqual(rows(query, [by('v.at', 'month')], markOf('v.sum', OCT, WEB)).query.timeDimensions, [by('v.at', null, ['2026-10-01', '2026-10-31'])]);
  assert.deepEqual(rows(query, undefined, markOf('v.sum', WEB)).query.timeDimensions, [], 'a grouping alone goes');
});

test('the rows without a date are asked for with "notSet" and cannot be split', () => {
  const query = { measures: ['v.sum'], timeDimensions: [by('v.at', 'month')] };
  const mark = markOf('v.sum', { ...OCT, value: null });
  const { query: made } = rows(query, [], mark);
  assert.deepEqual([made.timeDimensions, made.filters], [[], [{ member: 'v.at', operator: 'notSet' }, behind('v.sum')]]);
  assert.deepEqual(split(query, [], mark, 'day'), { reason: 'no-period' });
});

test('segments, the time zone and filters on dimensions stay; all else goes without a word', () => {
  const query = {
    measures: ['v.sum'], dimensions: ['v.a'], filters: [is('v.id', '7'), { or: [is('v.a', 'Web'), { member: 'v.sum', operator: 'gt', values: ['1'] }] }],
    segments: ['v.big'], timezone: 'Asia/Dhaka', limit: 10, offset: 5, order: { 'v.sum': 'desc' }, total: true, ungrouped: true, made_up: 1,
    timeDimensions: [by('v.at', 'month', YEAR)],
  };
  const kept = { segments: ['v.big'], timezone: 'Asia/Dhaka' };
  const answered = [by('v.at', 'month', YEAR)];
  const mark = markOf('v.sum', OCT, part('v.a', null));
  const filters = [is('v.id', '7'), { member: 'v.a', operator: 'notSet' }];
  const october = ['2026-10-01', '2026-10-31'];
  assert.deepEqual(rows(query, answered, mark), {
    query: { ...ROWS, timeDimensions: [by('v.at', null, october)], filters: [...filters, behind('v.sum')], ...kept, limit: 501 }, leftOut: ['v.a', 'v.sum'],
  });
  assert.deepEqual(split(query, answered, mark, 'day'), {
    query: { measures: ['v.sum'], dimensions: [], timeDimensions: [by('v.at', 'day', october)], filters, ...kept }, leftOut: ['v.a', 'v.sum'],
  });
});

test('the fields are cut to the person\'s own model', () => {
  const { query } = rows({ measures: ['v.partly'] }, [], markOf('v.partly'));
  assert.deepEqual([query.measures, query.dimensions], [['v.sum'], ['v.id']]);
});

test('a refusal gives its reason and no query', () => {
  const query = { measures: ['v.sum'], dimensions: ['v.a'], timeDimensions: [by('v.at', 'month', 'last 12 months')] };
  const answered = [by('v.at', 'month', YEAR)];
  const own = part('v.at', '2026-10-01T00:00:00.000', 'fiscal_month');
  const both = [
    ['no-measure', query, answered, markOf(null, WEB)],
    ['not-a-value', query, answered, { ...markOf('v.sum'), copyOnly: true }],
    ['not-a-value', query, answered, null],
    ['unknown-measure', query, answered, markOf('v.gone', OCT)],
    ['unknown-measure', query, answered, markOf('v.sum', OCT), []],
    ['unknown-measure', query, answered, markOf('v.sum', OCT), null],
    ['unknown-grain', { ...query, timeDimensions: [by('v.at', 'fiscal_month')] }, [], markOf('v.sum', own)],
    ['bad-period', query, answered, markOf('v.sum', { ...OCT, value: '2026-10-02T00:00:00.000' })],
    ['outside-range', query, answered, markOf('v.sum', { ...OCT, value: '2026-11-01T00:00:00.000' })],
    ['range-unknown', query, undefined, markOf('v.sum', OCT)],
    ['range-unknown', query, [by('v.at', 'month', 'last 12 months')], markOf('v.sum', OCT)],
    ['range-unknown', query, [by('v.sent', 'month', YEAR)], markOf('v.sum', OCT)],
    ['compares-periods', { ...query, timeDimensions: [{ dimension: 'v.at', granularity: 'month', compareDateRange: ['this month', 'last month'] }] }, [], markOf('v.sum', OCT)],
    // The model says that it is a time field, also where the value does not have the form of a moment.
    ['time-not-grouped', query, answered, markOf('v.sum', OCT, part('v.sent', '2026-10-14'))],
  ];
  for (const [reason, q, a, mark, meta] of both) {
    assert.deepEqual(rows(q, a, mark, meta === undefined ? MODEL : meta), { reason }, `the rows: ${reason}`);
    assert.deepEqual(split(q, a, mark, 'day', meta === undefined ? MODEL : meta), { reason }, `a split: ${reason}`);
  }
  assert.deepEqual(rows(query, answered, markOf('v.none', OCT)), { reason: 'no-drill-members' });
  assert.deepEqual(rows(query, answered, markOf('v.bare', OCT)), { reason: 'no-drill-members' });
  assert.deepEqual(rows(query, answered, markOf('v.hidden', OCT)), { reason: 'drill-members-hidden' });
  assert.deepEqual(split(query, answered, markOf('v.sum', WEB), 'day'), { reason: 'no-period' });
  for (const grain of ['week', 'month', 'year', 'hour', 'fiscal_month', undefined]) {
    assert.deepEqual(split(query, answered, markOf('v.sum', OCT), grain), { reason: 'not-finer' }, String(grain));
  }
  assert.ok(split(query, answered, markOf('v.none', OCT), 'day').query, 'a split needs no drill members');
});

test('the person\'s own access filter never comes along', () => {
  // The answer's query is the one after Cube added the access filter: here on the country, which the report did not have.
  const sent = { measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] };
  const answer = frozen({ ...sent, timeDimensions: [by('sales.ordered_at', 'month', YEAR)], filters: [is('sales.country', 'Germany')], limit: 500 });
  const mark = { view: 'sales', parts: [{ ...OCT, member: 'sales.ordered_at' }, part('sales.channel', 'Web')], measure: 'sales.revenue', value: '5' };
  // One that hands in the whole answer by mistake gets no filter out of it either.
  const args = frozen({ query: sent, answered: answer.timeDimensions, mark, meta: META.sales, answer, filters: answer.filters });
  for (const { query } of [detailQuery(args), timeQuery({ ...args, grain: 'day' })]) {
    assert.ok(query);
    assert.doesNotMatch(JSON.stringify({ ...query, dimensions: [] }), /sales\.country/); // the country is a field to show, not a filter
  }
  // Control: the rule of the client library's ResultSet.drillDown(), which copies the filters of the answer's query.
  const library = { ...detailQuery(args).query, dimensions: [], filters: [behind('sales.revenue'), ...answer.filters] };
  assert.match(JSON.stringify(library), /sales\.country/);
});

test('a clicked week alone: its days, split by day', () => {
  const week = part('v.at', '2026-09-28T00:00:00.000', 'week');
  const query = { measures: ['v.sum'], timeDimensions: [by('v.at', 'week')] };
  assert.deepEqual(rows(query, [by('v.at', 'week')], markOf('v.sum', week)).query.timeDimensions, [by('v.at', null, ['2026-09-28', '2026-10-04'])]);
  assert.deepEqual(split(query, [by('v.at', 'week')], markOf('v.sum', week), 'day').query.timeDimensions, [by('v.at', 'day', ['2026-09-28', '2026-10-04'])]);
});
