// The chart types (plan 2.6 package 1, ADR 0053): the folder of types and the rules of the registry; the contract of a type,
// through whatToDraw, with made-up types; and the eight first types, whose answers are held against recorded ones.
//
// fixtures/charts/*.json were made once, before the types existed: made-up answers read through @cubejs-client/core 1.8.36, and for
// each the option that the one buildOption of that time (Chart.jsx at 2d97f09) gave for six types in the two palettes of
// palettes.json. A function in an option is recorded as { called: [{ args, answer }] }, a NaN as the text "NaN", and an exception
// of that buildOption as { threw: message }. So the test needs neither the client nor ECharts, and a change of the palette does
// not reach it.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const charts = new URL('../../web/client/src/components/charts/', import.meta.url);
const fixtures = new URL('fixtures/charts/', import.meta.url);
const { buildRegistry, whatToDraw, COMMON_CONTROLS } = await import(new URL('registryRules.js', charts).href);
const { describe, unitOf } = await import(new URL('shape.js', charts).href);
const { pickForClick } = await import(new URL('pickForClick.js', charts).href);
const { esc } = await import(new URL('html.js', charts).href);
const { drawingName, MAX_SERIES } = await import(new URL('base.js', charts).href);

const files = readdirSync(new URL('types/', charts)).sort();
const TYPES = {};
for (const file of files) TYPES[`./types/${file}`] = (await import(new URL(`types/${file}`, charts).href)).default;
const settingsDir = new URL('settings/', charts);
const settingsFiles = existsSync(settingsDir) ? readdirSync(settingsDir).filter((f) => f.endsWith('.jsx')) : [];
// JSX modules are exercised by render.check.mjs. Match the files here without loading React.
const viewFiles = readdirSync(new URL('views/', charts)).filter((f) => f.endsWith('.jsx'));
const registry = buildRegistry(TYPES,
  Object.fromEntries(settingsFiles.map((f) => [`./settings/${f}`, () => null])),
  Object.fromEntries(['Table.jsx', ...viewFiles].map((f) => [f, () => null])));

const readJson = (name) => JSON.parse(readFileSync(new URL(name, fixtures), 'utf8'));
const palettes = readJson('palettes.json');
const results = readdirSync(fixtures).filter((f) => f !== 'palettes.json').map((f) => [f.replace(/\.json$/, ''), readJson(f)]);
const recorded = (name) => results.find(([n]) => n === name)[1];

/** The methods of the client's ResultSet that the recorded types read, with the recorded answers. */
const resultSetOf = (r) => {
  const asked = (config, answer) => { assert.deepEqual(config, r.pivotConfig, 'the pivot asked for'); return answer; };
  return {
    annotation: () => r.annotation,
    chartPivot: (config) => asked(config, r.chartPivot),
    seriesNames: (config) => asked(config, r.seriesNames),
    tablePivot: () => r.tablePivot,
    rawData: () => r.rawData,
  };
};
const draw = (type, r, pal, options = {}) => {
  const resultSet = resultSetOf(r);
  return whatToDraw({ type, resultSet, query: r.query, shape: describe(resultSet, r.query), options, pal, height: 300 });
};

// ---- The folder ----------------------------------------------------------------------------------------------------------

test('the folder of types: the eight first ones stand first, in the picker\'s order, each under its label', () => {
  assert.ok(files.every((f) => f.endsWith('.js')), `another file than a type: ${files}`);
  assert.equal(registry.types.length, files.length);
  assert.deepEqual(registry.types.slice(0, 8).map((t) => [t.id, t.label, t.order]), [
    ['table', 'Table', 10], ['kpi', 'Number', 20], ['line', 'Line', 30], ['area', 'Area', 40],
    ['bar', 'Column', 50], ['stacked', 'Stacked', 60], ['hbar', 'Bar', 70], ['pie', 'Donut', 80],
  ]);
});

test('no type, and nothing a type loads, imports a package, React, theme.js or a .jsx file', () => {
  const seen = new Set();
  const visit = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const source = readFileSync(url, 'utf8');
    for (const [, from] of source.matchAll(/^(?:import|export)\b(?:[^;'"]*?\bfrom)?\s*['"]([^'"]+)['"]/gm)) {
      assert.match(from, /^\.\.?\/.*\.js$/, `${url.pathname} imports ${from}`);
      assert.doesNotMatch(from, /theme\.js$/, `${url.pathname} imports ${from}`);
      visit(new URL(from, url));
    }
    assert.doesNotMatch(source, /import\s*\(|import\.meta/, `${url.pathname} loads something at run time`);
  };
  for (const file of files) visit(new URL(`types/${file}`, charts));
  assert.ok(seen.size > files.length, 'the test followed no import');
});

test('a type drawn by React names a view that exists: the table, or a file of views/', () => {
  for (const { id, view } of registry.types.filter((t) => t.view)) {
    assert.ok(view === 'Table' || existsSync(new URL(`views/${view}.jsx`, charts)), `${id} names the view ${view}`);
  }
});

// ---- The registry ----------------------------------------------------------------------------------------------------------

const made = (id, order, more = {}) => ({ id, label: id, order, uses: [], problem: () => null, build: () => ({ option: {} }), ...more });
const refused = (types, settings, message) => assert.throws(() => buildRegistry(types, settings), { message });

test('buildRegistry refuses what breaks the contract, and names the file', () => {
  const good = { './types/one.js': made('one', 1) };
  refused(good, {}, 'chart registry: missing fallback type table.js');
  refused({ ...good, './more/one.js': made('one', 2) }, {}, 'chart type one.js: the id "one" is already taken');
  refused({ ...good, './types/two.js': made('two', 1) }, {}, 'chart type two.js: the order 1 is already that of "one"');
  refused({ './types/two.js': made('one', 1) }, {}, 'chart type two.js: its id "one" is not the name of the file');
  refused({ './types/one.js': made('one', 1, { build: undefined }) }, {}, 'chart type one.js: it needs either build or view, and has neither');
  refused({ './types/one.js': made('one', 1, { view: 'Table' }) }, {}, 'chart type one.js: it needs either build or view, and has both');
  refused({ './types/one.js': made('one', 1, { uses: ['series', 'colour'] }) }, {}, 'chart type one.js: uses names "colour", which is no common control');
  refused(good, { './settings/two.jsx': () => null }, 'chart settings two.jsx: there is no chart type "two"');
  refused({ './types/one.js': undefined }, {}, 'chart type one.js: it exports no type by default');
  refused({ './types/one.js': made('one', 1, { problem: undefined }) }, {}, 'chart type one.js: it has no function problem');
  refused({ './types/one.js': made('one', '1') }, {}, 'chart type one.js: its order is not a number');
  refused({ './types/one.js': made('one', 1, { uses: undefined }) }, {}, 'chart type one.js: uses is not a list');
  refused({ './types/one.js': made('one', 1, { label: '' }) }, {}, 'chart type one.js: it has no label');
  refused({ './types/one.js': made('one', 1, { build: true }) }, {}, 'chart type one.js: build must be a function');
  refused({ './types/one.js': made('one', 1, { build: undefined, view: 1 }) }, {}, 'chart type one.js: view must name a component');
  refused({ './types/one.js': made('one', 1, { build: undefined, view: 'Missing' }) }, {}, 'chart type one.js: no component for view "Missing"');
  assert.equal(buildRegistry({ './types/table.js': made('table', 1, { uses: COMMON_CONTROLS }) }).types.length, 1);
});

test('the registry: sorted by order, the settings and views of a type, and the table for everything unknown', () => {
  const Settings = () => null;
  const View = () => null;
  const r = buildRegistry({ './types/b.js': made('b', 2), './types/table.js': made('table', 3), './types/a.js': made('a', 1) }, { './settings/b.jsx': Settings }, { './views/Made.jsx': View });
  assert.deepEqual(r.types.map((t) => t.id), ['a', 'b', 'table']);
  assert.deepEqual([r.settingsOf('b'), r.settingsOf('a'), r.settingsOf('__proto__')], [Settings, null, null]);
  assert.equal(r.viewOf('Made'), View);
  for (const id of ['nonsense', undefined, null, '__proto__', 'constructor', 'toString', 3, {}]) {
    assert.equal(registry.typeOf(id).id, 'table', `the type ${String(id)}`);
    assert.equal(registry.has(id), false);
  }
  for (const { id } of registry.types) assert.equal(registry.typeOf(id).id, id);
});

// ---- The contract, with made-up types ------------------------------------------------------------------------------------

const ANY = { resultSet: {}, query: {}, shape: {}, options: {}, pal: {}, height: 300 };

test('whatToDraw: a sentence judged from the data takes the place of the drawing, and only there', () => {
  const type = made('gauge', 1, {
    build: ({ resultSet }) => (resultSet.rawData().some((row) => Number(row['sales.gross_margin']) < 0)
      ? { problem: 'This chart cannot show values below zero.' }
      : { option: { series: [1] }, notes: ['a note'], name: 'Gauge' }),
  });
  assert.deepEqual(draw(type, recorded('negative'), palettes.light), { text: 'This chart cannot show values below zero.' });
  assert.deepEqual(draw(type, recorded('sent-null'), palettes.light), { option: { series: [1] }, notes: ['a note'], name: 'Gauge' });
});

test('whatToDraw: a sentence judged from the query comes before the view and before build', () => {
  const never = () => { throw new Error('build was called'); };
  const seen = [];
  const problem = (shape, options) => { seen.push([shape, options]); return 'Pick something else.'; };
  assert.deepEqual(whatToDraw({ ...ANY, type: made('one', 1, { problem, build: never }) }), { text: 'Pick something else.' });
  assert.deepEqual(whatToDraw({ ...ANY, type: made('one', 1, { problem, build: undefined, view: 'Made' }) }), { text: 'Pick something else.' });
  assert.ok(seen[0][0] === ANY.shape && seen[0][1] === ANY.options, 'problem gets the shape and the options');
});

test('whatToDraw: a view gets exactly the six properties of the contract, and the options as they were given', () => {
  const options = { kpi: { compare: 'none' } };
  const { view, props, ...rest } = whatToDraw({ ...ANY, options, type: made('one', 1, { build: undefined, view: 'Made' }) });
  assert.deepEqual([view, rest], ['Made', {}]);
  assert.deepEqual(Object.keys(props).sort(), ['height', 'options', 'pal', 'query', 'resultSet', 'shape']);
  for (const key of Object.keys(props)) assert.ok(props[key] === (key === 'options' ? options : ANY[key]), `the property ${key}`);
});

test('whatToDraw: build gets five properties, and an answer without an option or a problem is an error that names the type', () => {
  let got;
  whatToDraw({ ...ANY, type: made('one', 1, { build: (props) => { got = props; return { option: {} }; } }) });
  assert.deepEqual(Object.keys(got).sort(), ['options', 'pal', 'query', 'resultSet', 'shape']);
  for (const answer of [{}, undefined, { notes: ['a note'] }]) {
    assert.throws(() => whatToDraw({ ...ANY, type: made('gauge', 1, { build: () => answer }) }), { message: 'chart type "gauge": build answered neither an option nor a problem' });
  }
});

// ---- The recorded types ----------------------------------------------------------------------------------------------------

/** An option as it was recorded: without undefined, and each function as its answers to the recorded arguments. */
function written(value, record) {
  if (typeof value === 'function') {
    assert.ok(record?.called?.length, 'a function that was not recorded');
    return { called: record.called.map(({ args }) => ({ args, answer: value(...args) })) };
  }
  if (Array.isArray(value)) return value.map((v, i) => written(v, record?.[i]));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, written(v, record?.[k])]));
  }
  return value;
}

test('the recorded answers cover the cases of the plan', () => {
  assert.ok(results.length >= 15, `only ${results.length} results are recorded`);
  for (const [name, r] of results) assert.deepEqual(Object.keys(r.drawn), ['light', 'dark'], name);
});

for (const [name, r] of results) {
  test(`the options of ${name} are the recorded ones: ${r.about}`, () => {
    for (const [mode, types] of Object.entries(r.drawn)) {
      assert.deepEqual(Object.keys(types), ['line', 'area', 'bar', 'stacked', 'hbar', 'pie']);
      for (const [id, { cutFrom, option }] of Object.entries(types)) {
        const drawn = draw(registry.typeOf(id), r, palettes[mode]);
        // The one drawing that differs from its record on purpose: a donut without a series. The test after these says how.
        if (id === 'pie' && !r.seriesNames.length) continue;
        assert.deepEqual(written(drawn.option, option), option, `${id}, ${mode}`);
        assert.deepEqual(drawn.notes, cutFrom ? [`Showing the first 8 of ${cutFrom} series. Filter, or use the table view for all.`] : [], `${id}, ${mode}: the notes`);
      }
    }
  });
}

const click = (drawing, dataIndex, seriesIndex = 0, componentType = 'series') =>
  pickForClick(drawing.points, { componentType, dataIndex, seriesIndex });

test('chart clicks use the drawn order of the eight series and the raw period', () => {
  for (const id of ['line', 'area', 'bar', 'stacked', 'hbar']) {
    const chart = draw(registry.typeOf(id), recorded('nine-series'), palettes.light);
    assert.equal(chart.option.series[0].name, 'Atlas');
    assert.deepEqual(click(chart, 1), { not: false, parts: [
      { member: 'sales.ordered_at', grain: 'month', value: '2026-02-01' },
      { member: 'sales.product', grain: null, value: 'Atlas' },
    ] }, id);
    assert.equal(click(chart, 0, 7).parts[1].value, 'Harbor');
    assert.equal(click(chart, 0, 8), null);
    assert.equal(click(chart, undefined), null);
    assert.equal(click(chart, 0, 0, 'legend'), null);
    assert.equal(click(chart, 3), null);
  }
});

test('a donut maps sorted slices, preserving null and a real Other but ignoring the lump', () => {
  const r = structuredClone(recorded('one-series-categories'));
  r.chartPivot[0].x = 'Other';
  r.chartPivot[0].xValues = ['Other'];
  r.chartPivot.reverse();
  const chart = draw(registry.typeOf('pie'), r, palettes.light);
  assert.equal(click(chart, 0).parts[0].value, 'Other');
  assert.equal(click(chart, 1).parts[0].value, 'Birch');
  assert.equal(click(chart, 3).parts[0].value, null);
  assert.equal(click(chart, 7), null);
  assert.equal(click(chart, 0, 1), null);
});

test('chart clicks skip annotated aggregate values, invalid periods and comparison queries', () => {
  const r = structuredClone(recorded('series-lacks-month'));
  const chart = () => draw(registry.typeOf('bar'), r, palettes.dark);
  r.annotation.dimensions['sales.channel'].other = 'Online';
  assert.equal(click(chart(), 0), null);
  assert.equal(click(chart(), 0, 1).parts[1].value, 'Store');
  r.chartPivot[0].xValues = ['2026-01-14'];
  assert.equal(click(chart(), 0, 1), null);
  r.query.timeDimensions[0].compareDateRange = ['last month', 'this month'];
  assert.equal(click(chart(), 1, 1), null);
});

test('nine series: eight are drawn, and today\'s sentence stands below, word for word', () => {
  const r = recorded('nine-series');
  assert.equal(MAX_SERIES, 8);
  const { option, notes } = draw(registry.typeOf('line'), r, palettes.light);
  assert.equal(option.series.length, 8);
  assert.deepEqual(notes, ['Showing the first 8 of 9 series. Filter, or use the table view for all.']);
});

test('a query without a measure, or without a category, is today\'s sentence for every type but the table', () => {
  const resultSet = { annotation: () => ({ measures: {}, dimensions: {} }) };
  const say = (id, query) => whatToDraw({ ...ANY, type: registry.typeOf(id), resultSet, query, shape: describe(resultSet, query) });
  for (const id of ['line', 'area', 'bar', 'stacked', 'hbar', 'pie']) {
    assert.deepEqual(say(id, { dimensions: ['sales.channel'] }), { text: 'Pick at least one measure to chart.' }, id);
    assert.deepEqual(say(id, { measures: ['sales.units'] }), { text: 'Add a dimension or a time granularity for this chart type.' }, id);
    assert.deepEqual(say(id, { measures: ['sales.units'], timeDimensions: [{ dimension: 'sales.ordered_at' }] }), { text: 'Add a dimension or a time granularity for this chart type.' }, id);
  }
  assert.deepEqual(say('kpi', {}), { text: 'Pick at least one measure to chart.' });
  assert.equal(say('kpi', { measures: ['sales.units'] }).view, 'Number');
  assert.equal(say('table', {}).view, 'Table');
});

test('a donut without a single row is a sentence (before the registry an exception over months, and else an empty ring)', () => {
  for (const mode of ['light', 'dark']) {
    assert.ok(recorded('no-rows-months').drawn[mode].pie.threw);
    assert.deepEqual(recorded('no-rows-categories').drawn[mode].pie.option.series[0].data, []);
    for (const name of ['no-rows-months', 'no-rows-categories']) {
      assert.deepEqual(draw(registry.typeOf('pie'), recorded(name), palettes[mode]), { text: 'No data for this chart.' }, `${name}, ${mode}`);
    }
  }
});

// ---- Names, units, escaping ------------------------------------------------------------------------------------------------

test('a drawing\'s name holds the type, the titles and counts, and no value of the data', () => {
  const name = (id, result) => draw(registry.typeOf(id), recorded(result), palettes.light).name;
  assert.equal(name('line', 'one-series'), 'Line chart: Revenue per month');
  assert.equal(name('area', 'series-lacks-month'), 'Area chart: Revenue by Channel per month, 2 series');
  assert.equal(name('bar', 'nine-series'), 'Column chart: Revenue by Product per month, 8 of 9 series');
  assert.equal(name('stacked', 'markup'), 'Stacked column chart: Units sold by Category and Channel, 2 series');
  assert.equal(name('hbar', 'missing-key-category'), 'Bar chart: Revenue and Units sold by Channel, 2 series');
  assert.equal(name('pie', 'one-series-categories'), 'Donut chart: Revenue by Product, 8 slices');
  assert.equal(name('pie', 'one-row'), 'Donut chart: Return rate by Channel, 1 slice');
  // A donut shows one series; its name does not promise the others.
  assert.equal(name('pie', 'missing-key'), 'Donut chart: Revenue per month, 3 slices, the first of 2 series');
  assert.equal(drawingName('Line chart', describe({ annotation: () => ({ measures: {} }) }, { measures: ['a.b', 'a.c', 'a.d'], dimensions: ['a.e'] })), 'Line chart: a.b, a.c and a.d by a.e');
  for (const [, r] of results) {
    const values = r.rawData.flatMap((row) => Object.entries(row).filter(([k, v]) => r.annotation.dimensions[k] && v).map(([, v]) => v));
    for (const id of Object.keys(r.drawn.light)) {
      const said = draw(registry.typeOf(id), r, palettes.light).name;
      assert.deepEqual(values.filter((v) => said.includes(v)), [], said);
    }
  }
});

test('the unit of a measure', () => {
  const custom = (value) => ({ type: 'custom-numeric', value });
  for (const [meta, unit] of [
    [undefined, 'number'], [{}, 'number'], [{ format: 'number' }, 'number'], [{ format: custom(',.2f') }, 'number'], [{ format: custom('.2~s') }, 'number'], [{ format: { type: 'sql' } }, 'number'],
    [{ format: 'percent' }, 'percent'], [{ format: custom('.1~%') }, 'fraction'],
    [{ format: 'currency' }, 'currency:USD'], [{ format: 'currency', currency: 'USD' }, 'currency:USD'], [{ format: 'currency', currency: 'eur' }, 'currency:EUR'],
    [{ format: custom('$,.2~f'), currency: 'EUR' }, 'currency:EUR'], [{ format: custom('$,.2~f') }, 'currency:USD'],
  ]) assert.equal(unitOf(meta), unit, JSON.stringify(meta));
});

test('esc writes the five characters of markup as text, and nothing as an empty text', () => {
  assert.equal(esc('<img src=x onerror="a(\'b\')"> & co'), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt; &amp; co');
  assert.deepEqual([esc(null), esc(undefined), esc(0), esc(false)], ['', '', '0', 'false']);
});

test('chart clicks ignore negative data and series indexes', () => {
  const chart = draw(registry.typeOf('line'), recorded('nine-series'), palettes.light);
  assert.equal(click(chart, -1), null);
  assert.equal(click(chart, 0, -1), null);
});
