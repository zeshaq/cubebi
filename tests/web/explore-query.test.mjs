// Explore's pure parts (plan 2.0 package 4, task 2.0.4): the query the builder stores for fixed choices (the bytes the
// client of commit 68c44f9 sent, taken from the old copy's sequence), "nothing changed" for stored queries of several
// shapes, a save that changes only what the person changed, the suggested name, the search, and the members a select must
// show although the model does not list them.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const eq = await import(new URL('web/client/src/components/exploreQuery.js', root).href);
const {
  emptyQuery, normalize, toCubeQuery, toggleMember, setTime, customRange, addFilter, updateFilter, removeFilter, filterValues,
  sortEntry, setSortMember, setSortDirection, setLimit, sortable, withCurrent, holdsChoices, sameQuery, queryChanged,
  queryToStore, unsavedChanges, saveBody, newBody, saveAction, suggestName, copyName, matchesSearch, memberKind, noValue,
  keptAsStored, limitField, afterSave, resultShown, filterText, commitFilter,
} = eq;

// ---- The same choices, the same bytes -------------------------------------------------------------------------------
// Each OLD_BYTES entry is the `query` of the POST /api/charts the old client (commit 68c44f9; reports were charts then)
// sent for that chart of the stored-shape sequence, as it went over the wire (the driver's network log on the old copy, p24/r2 of the build), with
// the choices made in the same order below. The value of shape 1's filter is the first suggestion the old client offered.
const OLD_BYTES = {
  'apitest-p24-shape-1': '{"measures":["sales.revenue","sales.units"],"dimensions":["sales.country"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month","dateRange":"last 12 months"}],"limit":100,"filters":[{"member":"sales.channel","operator":"equals","values":["Marketplace"]}],"order":{"sales.revenue":"asc"}}',
  'apitest-p24-shape-2': '{"measures":["orders_overview.count"],"dimensions":["orders_overview.status"],"timeDimensions":[{"dimension":"orders_overview.created_at","granularity":"week","dateRange":["2025-01-01","2025-06-30"]}],"limit":500,"filters":[{"member":"orders_overview.country","operator":"set","values":[]}]}',
  type: '{"measures":["sales.revenue"],"dimensions":["sales.channel"],"timeDimensions":[],"limit":500}',
};
const SUGGESTED = 'Marketplace';

/** The choices of the sequence, replayed through the pure functions in the order the driver makes them on the page. */
function shape1() {
  let q = emptyQuery();
  q = toggleMember(q, 'measures', 'sales.revenue');
  q = toggleMember(q, 'measures', 'sales.units');
  q = toggleMember(q, 'dimensions', 'sales.country');
  q = setTime(q, { dimension: 'sales.ordered_at' }, 'sales.ordered_at');
  q = setTime(q, { granularity: 'month' });
  q = setTime(q, { dateRange: 'last 12 months' });
  q = addFilter(q, 'sales.category');
  q = updateFilter(q, 0, { member: 'sales.channel', values: [] });
  q = updateFilter(q, 0, { operator: 'equals' });
  q = updateFilter(q, 0, { values: filterValues(SUGGESTED) });
  q = setSortMember(q, 'sales.revenue');
  q = setSortDirection(q, 'asc');
  q = setLimit(q, '100');
  return q;
}

function shape2() {
  let q = emptyQuery();
  q = toggleMember(q, 'measures', 'orders_overview.count');
  q = toggleMember(q, 'dimensions', 'orders_overview.status');
  q = setTime(q, { dimension: 'orders_overview.created_at' }, 'orders_overview.created_at');
  q = setTime(q, { granularity: 'week' });
  q = setTime(q, { dateRange: customRange(Date.UTC(2026, 11, 18)) });
  q = setTime(q, { dateRange: ['2025-01-01', q.timeDimensions[0].dateRange[1]] });
  q = setTime(q, { dateRange: [q.timeDimensions[0].dateRange[0], '2025-06-30'] });
  q = addFilter(q, 'orders_overview.status');
  q = updateFilter(q, 0, { member: 'orders_overview.country', values: [] });
  q = updateFilter(q, 0, { operator: 'set' });
  return q;
}

function typeReport() {
  let q = emptyQuery();
  q = toggleMember(q, 'measures', 'sales.revenue');
  q = toggleMember(q, 'dimensions', 'sales.channel');
  return q;
}

test('the same choices give the query the client of 68c44f9 sent, byte for byte', () => {
  assert.equal(JSON.stringify(toCubeQuery(shape1())), OLD_BYTES['apitest-p24-shape-1'], 'shape 1: two measures, a dimension, a grouped time field with a preset range, a suggested filter value, a sort, a row limit');
  assert.equal(JSON.stringify(toCubeQuery(shape2())), OLD_BYTES['apitest-p24-shape-2'], 'shape 2: a custom date range typed in, an "is set" filter');
  assert.equal(JSON.stringify(toCubeQuery(typeReport())), OLD_BYTES.type, 'the eight type charts: one measure, one dimension');
  assert.equal(JSON.stringify(newBody('  apitest-p24-type-pie ', typeReport(), 'pie')),
    `{"name":"apitest-p24-type-pie","description":"","query":${OLD_BYTES.type},"viz":{"type":"pie"}}`, 'a new report\'s POST body');
});

test('the builder\'s steps', () => {
  let q = toggleMember(emptyQuery(), 'measures', 'a.x');
  q = setSortMember(q, 'a.x');
  assert.deepEqual(q.order, { 'a.x': 'desc' }, 'a sort starts high to low');
  q = toggleMember(q, 'measures', 'a.x');
  assert.deepEqual(q.order, {}, 'unchoosing a member drops its sort');
  assert.deepEqual(q.measures, []);
  // Time: another field keeps the grouping and the date range; none leaves nothing; an empty grouping is dropped.
  let t = setTime(emptyQuery(), { dimension: 'a.day' }, 'a.day');
  t = setTime(t, { granularity: 'month' });
  t = setTime(t, { dateRange: 'last 12 months' });
  assert.deepEqual(setTime(t, { dimension: 'a.other' }).timeDimensions, [{ dimension: 'a.other', granularity: 'month', dateRange: 'last 12 months' }]);
  assert.deepEqual(setTime(t, { dimension: '' }).timeDimensions, []);
  assert.deepEqual(setTime(t, { granularity: '' }).timeDimensions, [{ dimension: 'a.day', dateRange: 'last 12 months' }]);
  assert.deepEqual(setTime(emptyQuery(), { granularity: 'week' }, 'a.day').timeDimensions, [{ dimension: 'a.day', granularity: 'week' }]);
  assert.deepEqual(customRange(Date.UTC(2026, 11, 18, 23, 30)), ['2026-11-18', '2026-12-18']);
  // Filters
  let f = addFilter(emptyQuery(), 'a.d');
  f = addFilter(f, 'a.e');
  assert.deepEqual(f.filters, [{ member: 'a.d', operator: 'equals', values: [] }, { member: 'a.e', operator: 'equals', values: [] }]);
  assert.deepEqual(removeFilter(f, 0).filters, [{ member: 'a.e', operator: 'equals', values: [] }]);
  assert.deepEqual(filterValues(' x, y ,, z '), ['x', 'y', 'z']);
  assert.deepEqual(toCubeQuery(f).filters, undefined, 'a filter with no value is not sent');
  assert.equal(noValue('set'), true);
  assert.equal(noValue('equals'), false);
  // Sort and limit
  assert.deepEqual(sortEntry(emptyQuery()), ['', 'desc']);
  const s = setSortDirection(setSortMember(toggleMember(emptyQuery(), 'measures', 'a.x'), 'a.x'), 'asc');
  assert.deepEqual(setSortMember(s, '').order, {});
  assert.equal(toCubeQuery(setLimit(emptyQuery(), '')).limit, 500, 'an empty row limit is 500');
  assert.deepEqual(sortable(t), ['a.day'], 'a grouped time field can be sorted');
  assert.deepEqual(sortable(setTime(t, { granularity: '' })), []);
});

// ---- Saving changes only what was changed -----------------------------------------------------------------------------
// Stored queries of several shapes: the seed's (no row limit, no dimensions), with keys the builder does not know, with
// Cube's array order, with a filter without values, and the builder's own.
const SHAPES = {
  seedNoLimit: { measures: ['sales.revenue', 'sales.gross_margin'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 12 months' }] },
  seedSorted: { measures: ['sales.revenue'], dimensions: ['sales.category'], timeDimensions: [{ dimension: 'sales.ordered_at', dateRange: 'last 12 months' }], order: { 'sales.revenue': 'desc' } },
  seedLimited: { measures: ['sales.revenue'], dimensions: ['sales.product'], order: { 'sales.revenue': 'desc' }, limit: 15 },
  unknownKeys: { measures: ['sales.revenue'], timezone: 'UTC', segments: ['sales.big'], offset: 10, total: true, ungrouped: false },
  arrayOrder: { measures: ['sales.revenue'], dimensions: ['sales.channel'], order: [['sales.revenue', 'asc']] },
  emptyFilter: { measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'equals', values: [] }] },
  builder: { measures: ['sales.revenue'], dimensions: [], timeDimensions: [], limit: 500 },
  noFields: {},
};
const report = (query, over = {}) => ({ id: 1, name: 'Revenue', description: 'Kept as it is', query, viz: { type: 'line', note: 'kept' }, ...over });
const screenOf = (saved) => ({ name: saved.name, q: normalize(saved.query), type: saved.viz.type });

test('nothing changed: opening a report of any stored shape marks nothing, and Save sends nothing', () => {
  for (const [shape, query] of Object.entries(SHAPES)) {
    const saved = report(query);
    const screen = screenOf(saved);
    assert.deepEqual(unsavedChanges(saved, screen), { name: false, query: false, type: false, any: false }, shape);
    assert.equal(saveAction(saved, screen), 'nothing', shape);
    assert.equal(queryToStore(saved.query, screen.q), saved.query, `${shape}: the stored query as loaded, the same object`);
  }
  assert.equal(unsavedChanges(report(SHAPES.builder, { name: ' Revenue ' }), { ...screenOf(report(SHAPES.builder)), name: 'Revenue  ' }).name, false,
    'the name is compared trimmed on both sides');
  assert.equal(unsavedChanges(report(SHAPES.builder, { viz: {} }), { ...screenOf(report(SHAPES.builder)), type: 'table' }).type, false,
    'a stored viz without a type is a table, as the page shows it');
});

test('only the name or the type changed: the PUT carries the stored query as loaded, the description and the rest of viz', () => {
  for (const [shape, query] of Object.entries(SHAPES)) {
    const saved = report(query);
    const typed = { ...screenOf(saved), type: 'bar' };
    assert.equal(saveAction(saved, typed), 'save', shape);
    const body = saveBody(saved, typed);
    assert.equal(body.query, saved.query, `${shape}: the same object`);
    assert.equal(JSON.stringify(body.query), JSON.stringify(query), `${shape}: byte for byte`);
    assert.deepEqual(body.viz, { type: 'bar', note: 'kept' });
    assert.equal(body.description, 'Kept as it is');
    assert.equal(body.query_kind, 'json', 'an update names the kind (the server refuses one without it)');
    const renamed = saveBody(saved, { ...screenOf(saved), name: '  New name ' });
    assert.equal(renamed.name, 'New name');
    assert.equal(renamed.query, saved.query, `${shape}: a rename keeps the query`);
    assert.deepEqual(renamed.viz, { type: 'line', note: 'kept' });
  }
  assert.equal(saveBody(report(SHAPES.builder, { description: undefined }), screenOf(report(SHAPES.builder))).description, '',
    'no description loaded: the empty one the server stores');
});

test('a changed field keeps unrelated settings and supplies a missing limit; undoing it by hand marks nothing', () => {
  const saved = report(SHAPES.unknownKeys);
  const screen = screenOf(saved);
  const added = { ...screen, q: toggleMember(screen.q, 'dimensions', 'sales.channel') };
  assert.deepEqual(unsavedChanges(saved, added), { name: false, query: true, type: false, any: true });
  assert.deepEqual(saveBody(saved, added).query, { ...saved.query, dimensions: ['sales.channel'], limit: 500 });
  const undone = { ...added, q: toggleMember(added.q, 'dimensions', 'sales.channel') };
  assert.equal(unsavedChanges(saved, undone).any, false, 'chosen and unchosen again: nothing changed');
  assert.equal(saveBody(saved, undone).query, saved.query, 'and the stored query is sent as it was');
  // A changed row limit, sort, filter or time setting each count.
  const seed = report(SHAPES.seedNoLimit);
  const s = screenOf(seed);
  assert.equal(queryChanged(seed.query, setLimit(s.q, '25')), true, 'row limit');
  assert.equal(queryChanged(seed.query, setLimit(s.q, '500')), true, 'a typed 500 where none was stored is a change (G2 S3)');
  assert.equal(queryChanged(seed.query, setSortMember(s.q, 'sales.revenue')), true, 'sort');
  assert.equal(queryChanged(seed.query, setTime(s.q, { granularity: 'week' })), true, 'grouping');
  assert.equal(queryChanged(seed.query, addFilter(s.q, 'sales.channel')), false, 'a filter row with no value is not part of the query');
  assert.equal(queryChanged(seed.query, updateFilter(addFilter(s.q, 'sales.channel'), 0, { values: ['web'] })), true, 'a filter');
  const arr = report(SHAPES.arrayOrder);
  assert.equal(queryChanged(arr.query, setSortDirection(screenOf(arr).q, 'desc')), true, 'Cube\'s array order is read and changed');
});

test('"last saved" is what the PUT sent: a field changed while it ran keeps the mark', () => {
  const saved = report(SHAPES.seedNoLimit);
  const sent = { ...screenOf(saved), type: 'bar' };
  const lastSaved = { id: saved.id, ...saveBody(saved, sent) };
  assert.equal(unsavedChanges(lastSaved, sent).any, false, 'what was sent is now saved');
  const later = { ...sent, q: toggleMember(sent.q, 'measures', 'sales.units') };
  assert.equal(unsavedChanges(lastSaved, later).any, true, 'the field chosen while the PUT ran is still unsaved');
  assert.equal(saveAction(lastSaved, later), 'save');
});

test('an empty name sends nothing; a new report\'s body', () => {
  const saved = report(SHAPES.builder);
  assert.equal(saveAction(saved, { ...screenOf(saved), name: '   ' }), 'name');
  assert.equal(saveAction(saved, { ...screenOf(saved), name: '', type: 'bar' }), 'name', 'an empty name wins over other changes');
  assert.deepEqual(newBody(' A ', typeReport(), 'kpi'), { name: 'A', description: '', query: toCubeQuery(typeReport()), viz: { type: 'kpi' } });
  assert.equal(copyName(' Revenue by channel '), 'Revenue by channel (copy)');
});

test('normalize reads every stored shape without failing (fails closed to an empty list)', () => {
  assert.deepEqual(normalize(null), { ...emptyQuery(), noLimit: true });
  assert.deepEqual(normalize({ measures: 'x', dimensions: null, filters: {}, order: [['a.x', 'asc'], 'junk'] }),
    { ...emptyQuery(), measures: [], dimensions: [], filters: [], order: { 'a.x': 'asc' }, noLimit: true });
  assert.equal(normalize(SHAPES.unknownKeys).timezone, 'UTC', 'unknown keys stay in the builder\'s state, as before');
  assert.equal(normalize(SHAPES.seedNoLimit).limit, 500);
  assert.equal(sameQuery({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }), true, 'key order does not count');
  assert.equal(sameQuery({ a: [1, 2] }, { a: [2, 1] }), false, 'list order counts');
});

// ---- Names, search, kinds, members the model does not list ---------------------------------------------------------------
const TITLES = { 'sales.revenue': 'Revenue', 'orders_overview.count': 'Orders', 'sales.country': 'Country', 'sales.channel': 'Channel', 'sales.ordered_at': 'Ordered at' };
const titleOf = (n) => TITLES[n];

test('the suggested name: measures, then by dimensions, then per grouping', () => {
  let q = toggleMember(toggleMember(emptyQuery(), 'measures', 'sales.revenue'), 'measures', 'orders_overview.count');
  q = toggleMember(q, 'dimensions', 'sales.country');
  q = setTime(setTime(q, { dimension: 'sales.ordered_at' }), { granularity: 'month' });
  assert.equal(suggestName(q, titleOf), 'Revenue, Orders by Country per month');
  let r = setTime(setTime(toggleMember(emptyQuery(), 'measures', 'sales.revenue'), { dimension: 'sales.ordered_at' }), { granularity: 'month' });
  assert.equal(suggestName(r, titleOf), 'Revenue per month');
  r = setTime(r, { granularity: '' });
  assert.equal(suggestName(r, titleOf), 'Revenue', 'a time field without grouping adds nothing');
  assert.equal(suggestName(toggleMember(toggleMember(emptyQuery(), 'dimensions', 'sales.country'), 'dimensions', 'sales.channel'), titleOf), 'Country, Channel');
  assert.equal(suggestName(emptyQuery(), titleOf), '', 'no field chosen: no suggestion');
  assert.equal(suggestName(toggleMember(emptyQuery(), 'measures', 'x.unknown'), titleOf), 'x.unknown', 'a member with no title by its name');
  assert.equal(suggestName(setTime(emptyQuery(), { dimension: 'sales.ordered_at', granularity: 'week' }), titleOf), 'Ordered at per week');
});

test('the search matches the title, the short title and the name, ignoring case', () => {
  const m = { name: 'sales.gross_margin', title: 'Sales Gross margin', shortTitle: 'Gross margin' };
  for (const text of ['gross', 'GROSS M', 'sales.gross', 'Sales Gross', '  margin  ', '']) assert.equal(matchesSearch(m, text), true, text);
  for (const text of ['revenue', 'margins', 'gross_margin_x']) assert.equal(matchesSearch(m, text), false, text);
  assert.equal(matchesSearch({ name: 'a.b' }, 'B'), true, 'a member with only a name');
});

test('a member the model does not list is an option of its own, never replaced by another', () => {
  assert.deepEqual(withCurrent(['a.x', 'a.y'], 'a.y'), [{ name: 'a.x', known: true }, { name: 'a.y', known: true }]);
  assert.deepEqual(withCurrent(['a.x'], 'b.gone'), [{ name: 'a.x', known: true }, { name: 'b.gone', known: false }]);
  assert.deepEqual(withCurrent(['a.x'], ''), [{ name: 'a.x', known: true }], 'no sort: nothing added');
  assert.deepEqual(withCurrent([], undefined), []);
});

test('switching the view asks only when the query holds a field, a filter or a sort', () => {
  assert.equal(holdsChoices(emptyQuery()), false);
  assert.equal(holdsChoices(setLimit(emptyQuery(), '20')), false, 'a row limit alone is not a choice the switch clears');
  assert.equal(holdsChoices(toggleMember(emptyQuery(), 'measures', 'a.x')), true);
  assert.equal(holdsChoices(toggleMember(emptyQuery(), 'dimensions', 'a.x')), true);
  assert.equal(holdsChoices(setTime(emptyQuery(), { dimension: 'a.t' })), true);
  assert.equal(holdsChoices(addFilter(emptyQuery(), 'a.d')), true);
  assert.equal(holdsChoices({ ...emptyQuery(), order: { 'a.x': 'asc' } }), true);
});

test('the kind of a field', () => {
  assert.equal(memberKind({ type: 'number' }), 'number');
  assert.equal(memberKind({ type: 'count' }), 'number');
  assert.equal(memberKind({ type: 'time' }), 'time');
  assert.equal(memberKind({ type: 'boolean' }), 'boolean');
  assert.equal(memberKind({ type: 'string' }), 'text');
  assert.equal(memberKind(undefined), 'text');
});

// ---- Fix round 1 (G2 pass 1): no row limit, filter groups, the stopped result ---------------------------------------

test('S3: a stored query without a row limit shows none, and a typed 500 is a change that stores limit 500', () => {
  const saved = report(SHAPES.seedNoLimit);
  const screen = screenOf(saved);
  assert.equal(screen.q.noLimit, true);
  assert.deepEqual(limitField(screen.q, true), { value: '', empty: 'none' }, 'the stored query runs: empty, none stored');
  assert.deepEqual(limitField(screen.q, false), { value: 500, empty: 'default' }, 'once a change makes the builder\'s query run, its limit shows');
  assert.deepEqual(limitField(normalize(SHAPES.seedLimited), true), { value: 15, empty: 'default' });
  const typed = { ...screen, q: setLimit(screen.q, '500') };
  assert.deepEqual(limitField(typed.q, true), { value: '500', empty: 'default' });
  assert.equal(unsavedChanges(saved, typed).query, true, 'marked');
  assert.equal(saveAction(saved, typed), 'save');
  assert.equal(saveBody(saved, typed).query.limit, 500, 'Save stores the builder\'s shape with limit 500');
  const after = afterSave(typed.q, saveBody(saved, typed).query);
  assert.equal(unsavedChanges({ ...saved, query: saveBody(saved, typed).query }, { ...typed, q: after }).any, false,
    'after that save nothing is marked');
  // Another change stores the builder's shape, with limit 500: the field then holds that limit, and nothing stays marked.
  const field = { ...screen, q: toggleMember(screen.q, 'dimensions', 'sales.channel') };
  const sent = saveBody(saved, field).query;
  assert.equal(sent.limit, 500);
  const settled = afterSave(field.q, sent);
  assert.equal(settled.noLimit, false);
  assert.equal(unsavedChanges({ ...saved, query: sent }, { ...field, q: settled }).any, false, 'a field saved: nothing left marked');
  assert.equal(normalize(SHAPES.builder).noLimit, undefined, 'a stored limit: no mark');
  assert.equal(afterSave(normalize(SHAPES.seedNoLimit), SHAPES.seedNoLimit).noLimit, true, 'a save of the query as stored keeps it');
});

const GROUP = { or: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }, { member: 'sales.channel', operator: 'equals', values: ['Store'] }] };

test('note 1: a filter group is kept as stored, is not a member row, and removing it is a change', () => {
  assert.equal(keptAsStored(GROUP), true);
  assert.equal(keptAsStored({ and: [] }), true);
  assert.equal(keptAsStored({ member: 'sales.channel', operator: 'set' }), false);
  const saved = report({ measures: ['sales.revenue'], filters: [GROUP], limit: 100 });
  const screen = screenOf(saved);
  assert.equal(unsavedChanges(saved, screen).any, false, 'opened: nothing marked');
  assert.equal(queryToStore(saved.query, screen.q), saved.query, 'the group runs and is stored while nothing changed');
  const removed = { ...screen, q: removeFilter(screen.q, 0) };
  assert.equal(unsavedChanges(saved, removed).query, true, 'removing it marks the report');
  assert.equal(saveBody(saved, removed).query.filters, undefined, 'and Save stores the query without it');
  const other = { ...screen, q: setLimit(screen.q, '20') };
  assert.deepEqual(saveBody(saved, other).query.filters, [GROUP]);
  const settled = afterSave(other.q, saveBody(saved, other).query);
  assert.deepEqual(settled.filters, [GROUP]);
  assert.equal(unsavedChanges({ ...saved, query: saveBody(saved, other).query }, { ...other, q: settled }).any, false);
  assert.equal(afterSave(screen.q, saved.query).filters.length, 1, 'a save of the stored query keeps the group');
});

test('S2: the result the person stopped waiting past is never shown again; a new answer is', () => {
  const a = { id: 'A' };
  const b = { id: 'B' };
  const base = { ready: true, loadedQuery: {}, error: null, stopped: false };
  assert.equal(resultShown({ ...base, resultSet: a, dropped: null }), true);
  assert.equal(resultShown({ ...base, resultSet: a, stopped: true, dropped: a }), false, 'stopped');
  assert.equal(resultShown({ ...base, resultSet: a, dropped: a }), false, 'Try again: the hook still holds A while B loads');
  assert.equal(resultShown({ ...base, resultSet: b, dropped: a }), true, 'the retry\'s own answer');
  assert.equal(resultShown({ ...base, resultSet: a, error: 'x', dropped: null }), false);
  assert.equal(resultShown({ ...base, ready: false, resultSet: a, dropped: null }), false);
});

// ---- Fix round 2 (G2 pass 2): the emptied Row limit, every filter the page cannot draw ------------------------------

test('pass 2, S1: an emptied Row limit says 500, which runs and is saved; "none stored" only while that is true', () => {
  // A new report: the field emptied.
  const fresh = setLimit(emptyQuery(), '');
  assert.deepEqual(limitField(fresh, false), { value: '', empty: 'default' }, 'empty, and it says 500');
  assert.equal(toCubeQuery(fresh).limit, 500, 'and 500 is what runs and what Save report stores');
  // A report stored with limit 15, emptied.
  const fifteen = report(SHAPES.seedLimited);
  const emptied = { ...screenOf(fifteen), q: setLimit(screenOf(fifteen).q, '') };
  assert.deepEqual(limitField(emptied.q, false), { value: '', empty: 'default' });
  assert.equal(unsavedChanges(fifteen, emptied).query, true, 'marked');
  assert.equal(saveBody(fifteen, emptied).query.limit, 500, 'Save stores 500');
  // The report stored without a limit: a digit typed and deleted is a change, and the field says 500, not "none".
  const none = report(SHAPES.seedNoLimit);
  const touched = { ...screenOf(none), q: setLimit(setLimit(screenOf(none).q, '7'), '') };
  const runs = queryToStore(none.query, touched.q) === none.query;
  assert.equal(runs, false, 'the stored query no longer runs');
  assert.deepEqual(limitField(touched.q, runs), { value: '', empty: 'default' });
  assert.equal(unsavedChanges(none, touched).any, true);
  // Reset to saved: the stored query runs again, and the field is empty with "none stored".
  const reset = normalize(none.query);
  assert.deepEqual(limitField(reset, queryToStore(none.query, reset) === none.query), { value: '', empty: 'none' });
});

test('filters without a member name survive unrelated edits and can be explicitly removed', () => {
  for (const f of [{}, { dimension: 'sales.channel', operator: 'equals', values: ['Web'] }, null, 'sales.channel', { member: '' }, { member: 7 }, GROUP]) {
    assert.equal(keptAsStored(f), true, JSON.stringify(f));
  }
  assert.equal(keptAsStored({ member: 'sales.gone', operator: 'equals', values: ['x'] }), false, 'an unknown member is still a member row (its own option)');
  for (const kept of [{}, { dimension: 'sales.channel', operator: 'equals', values: ['Web'] }]) {
    const saved = report({ measures: ['sales.revenue'], filters: [kept], limit: 100 });
    const screen = screenOf(saved);
    assert.equal(unsavedChanges(saved, screen).any, false, `${JSON.stringify(kept)}: opened, nothing marked`);
    assert.equal(queryToStore(saved.query, screen.q), saved.query, 'it runs as stored');
    assert.equal(unsavedChanges(saved, { ...screen, q: removeFilter(screen.q, 0) }).query, true, 'removing it marks the report');
    const other = { ...screen, q: toggleMember(screen.q, 'measures', 'sales.units') };
    const sent = saveBody(saved, other).query;
    assert.deepEqual(sent.filters, [kept]);
    assert.equal(unsavedChanges({ ...saved, query: sent }, { ...other, q: afterSave(other.q, sent) }).any, false, 'and leaves nothing marked');
  }
  assert.equal(toCubeQuery({ ...emptyQuery(), filters: [null, {}] }).filters, undefined, 'toCubeQuery reads them without failing');
});

test('pass 2, note 2: the Add filter button never makes a row without a member', () => {
  const q = emptyQuery();
  assert.equal(addFilter(q, undefined), q, 'a view with nothing to filter on: nothing added');
  assert.equal(addFilter(q, ''), q);
  assert.equal(addFilter(q, 'sales.revenue').filters[0].member, 'sales.revenue', 'a view with measures only filters on its first measure');
});

test('changing only the KPI comparison saves the settings and preserves other visualization fields', () => {
  const saved = { name: 'Sales', query: { measures: ['sales.revenue'] }, viz: { type: 'kpi', extra: true } };
  const options = { kpi: { compare: 'year' } };
  const screen = { name: saved.name, type: 'kpi', q: normalize(saved.query), options };
  assert.equal(eq.unsavedChanges(saved, screen).any, true);
  const next = eq.saveBody(saved, screen);
  assert.deepEqual(next.viz, { ...saved.viz, options });
  assert.equal(eq.unsavedChanges(next, screen).any, false);
  assert.deepEqual(eq.newBody(saved.name, screen.q, screen.type, options).viz.options, options);
});

test('a custom range looks back 30 days across a year boundary', () => {
  assert.deepEqual(customRange(Date.UTC(2026, 0, 10)), ['2025-12-11', '2026-01-10']);
});

test('limit alone patches the issued and saved query without rewriting stored fields', () => {
  const stored = {
    ...SHAPES.unknownKeys, order: SHAPES.arrayOrder.order, futureOption: { enabled: true },
    filters: [{ and: [GROUP] }, { dimension: 'sales.country', operator: 'set' },
      { member: 'sales.channel', operator: 'custom', values: { key: 1 } }, ...SHAPES.emptyFilter.filters],
  };
  for (const query of [stored, { ...stored, limit: 17 }]) {
    const saved = report(query);
    const screen = { ...screenOf(saved), q: setLimit(normalize(query), '25') };
    const issued = queryToStore(query, screen.q);
    const sent = saveBody(saved, screen);
    assert.deepEqual(issued, { ...stored, limit: 25 });
    assert.deepEqual(sent.query, issued);
    assert.equal(queryChanged(sent.query, afterSave(screen.q, sent.query)), false);
    assert.equal(queryToStore(query, normalize(query)), query);
    assert.deepEqual(queryToStore(query, setLimit(screen.q, '')), { ...stored, limit: 500 });
  }
});

test('typing, composing and pasting retain raw input until commit and produce identical filters', () => {
  const q = addFilter(emptyQuery(), 'sales.country');
  const filter = q.filters[0];
  const raw = 'New York ,  東京, Paris, ';
  let draft = { filter, text: '' };
  for (const char of raw) {
    draft = { filter, text: filterText(filter, draft) + char };
    assert.equal(filterText(filter, draft), raw.slice(0, draft.text.length));
    assert.equal(toCubeQuery(q).filters, undefined);
  }
  const typed = commitFilter(q, 0, draft);
  assert.deepEqual(typed, commitFilter(q, 0, { filter, text: raw }));
  assert.deepEqual(toCubeQuery(typed).filters[0].values, ['New York', '東京', 'Paris']);
  assert.equal(filterText(typed.filters[0]), 'New York, 東京, Paris');
});

test('filter drafts cannot overwrite a replaced row or reset, and untouched comma values stay intact', () => {
  const stored = { filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris, TX'] }] };
  const q = normalize(stored);
  const filter = q.filters[0];
  assert.equal(commitFilter(q, 0, { filter, text: 'Paris, TX' }), q);
  const edited = commitFilter(q, 0, { filter, text: 'London' });
  const draft = { filter: edited.filters[0], text: 'New ' };
  for (const next of [normalize(stored), removeFilter(addFilter(edited, 'sales.city'), 0),
    updateFilter(edited, 0, { member: 'sales.country', values: [] })]) {
    assert.equal(commitFilter(next, 0, draft), next);
    assert.equal(filterText(next.filters[0], draft), next.filters[0].values.join(', '));
  }
  assert.equal(toCubeQuery(commitFilter(edited, 0, { ...draft, text: '' })).filters, undefined);
});

test('unsupported unary filters survive sibling edits and can be explicitly removed', () => {
  const unary = { member: 'sales.revenue', operator: 'measureFilter' };
  const country = { member: 'sales.country', operator: 'equals', values: ['France'] };
  const stored = { measures: ['sales.revenue'], filters: [unary, country], limit: 10 };
  const q = normalize(stored);
  assert.equal(keptAsStored(unary), true);
  const edited = updateFilter(q, 1, { values: ['Germany'] });
  assert.deepEqual(queryToStore(stored, edited).filters, [unary, { ...country, values: ['Germany'] }]);
  assert.deepEqual(queryToStore(stored, removeFilter(q, 0)).filters, [country]);
});
