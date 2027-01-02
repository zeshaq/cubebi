// Chart.jsx, rendered by ../render.check.mjs: what it does with each answer of whatToDraw, with the types of this build and
// with made-up ones that come in by the property `registry`; and the properties no page passes yet.
import { ResultSet } from '@cubejs-client/core';
import Chart, { VIZ_TYPES } from '../../../web/client/src/components/Chart.jsx';
import { buildRegistry } from '../../../web/client/src/components/charts/registryRules.js';

/** A made-up answer, read through the real client. */
function resultOf({ measures, dimensions = [], data }) {
  const query = { measures: Object.keys(measures), dimensions, timeDimensions: [] };
  const annotation = { measures, dimensions: Object.fromEntries(dimensions.map((d) => [d, { shortTitle: 'Channel', type: 'string' }])), segments: {}, timeDimensions: {} };
  return { query, resultSet: new ResultSet({ queryType: 'regularQuery', results: [{ query, annotation, data }], pivotQuery: { ...query, queryType: 'regularQuery' } }) };
}
const REVENUE = { 'sales.revenue': { title: 'Sales Revenue', shortTitle: 'Revenue', type: 'number', format: 'currency' } };
const plain = resultOf({ measures: REVENUE, dimensions: ['sales.channel'], data: [{ 'sales.channel': 'Online', 'sales.revenue': '5200' }, { 'sales.channel': 'Store', 'sales.revenue': '1800' }] });
const below = resultOf({ measures: REVENUE, dimensions: ['sales.channel'], data: [{ 'sales.channel': 'Online', 'sales.revenue': '-5200' }] });
const total = resultOf({ measures: REVENUE, data: [{ 'sales.revenue': '7000' }] });
const fields = resultOf({ measures: {}, dimensions: ['sales.channel'], data: [{ 'sales.channel': 'Online' }] });
const nine = resultOf({
  measures: Object.fromEntries('ABCDEFGHI'.split('').map((c) => [`sales.${c}`, { shortTitle: `Measure ${c}`, type: 'number' }])),
  dimensions: ['sales.channel'],
  data: [Object.fromEntries([['sales.channel', 'Online'], ...'ABCDEFGHI'.split('').map((c) => [`sales.${c}`, '1'])])],
});

const type = (id, order, more) => ({ id, label: id, order, uses: [], problem: () => null, ...more });
const gauge = type('gauge', 1, {
  build: ({ resultSet }) => (resultSet.rawData().some((row) => Number(row['sales.revenue']) < 0)
    ? { problem: 'This chart cannot show values below zero.' }
    : { option: {}, notes: ['First note.', 'Second note.'], name: 'Gauge: Revenue by Channel' }),
});
const card = type('card', 2, { view: 'Card' });
const Card = ({ options, height, shape, ...rest }) => <p>{`${options.text ?? 'no text'}, ${height} high, by ${shape.xKey}, ${Object.keys(rest).sort().join(' ')}`}</p>;
const registry = buildRegistry({ 'gauge.js': gauge, 'card.js': card, 'table.js': type('table', 3, { view: 'Card' }) }, {}, { 'Card.jsx': Card });

// Feed tablePivot rows directly so a missing value stays distinguishable from a real zero.
function trend(previous, current, answer = {}) {
  const query = { measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.date', granularity: 'month' }] };
  const resultSet = {
    query: () => answer,
    annotation: () => ({ measures: REVENUE }),
    tablePivot: () => ['100', '120', null, previous, current].map((value, i) => ({
      'sales.date.month': `2026-0${i + 1}-01`, 'sales.revenue': value,
    })),
  };
  return <Chart resultSet={resultSet} query={query} type="kpi" />;
}

const drawing = (id, name) => ({ name: `the type ${id} is a drawing with its name`, element: <Chart {...plain} type={id} />, expect: { roles: { img: 1, table: 0 }, labels: [name] } });

export default [
  { name: 'a made-up type that refuses the data: its sentence as an empty state, and no drawing', element: <Chart {...below} type="gauge" registry={registry} />, expect: { texts: ['This chart cannot show values below zero.'], roles: { img: 0 } } },
  { name: 'the same type with other data: the drawing, its name, and its notes below', element: <Chart {...plain} type="gauge" registry={registry} />, expect: { texts: ['First note. Second note.'], labels: ['Gauge: Revenue by Channel'], roles: { img: 1 } } },
  { name: 'a made-up view shows a text it was given in the options, and has the other properties', element: <Chart {...plain} type="card" options={{ text: 'Hello from the options' }} height={120} registry={registry} />, expect: { texts: ['Hello from the options, 120 high, by sales.channel, pal query resultSet'], roles: { img: 0 } } },
  { name: 'without options, or with null in their place, a view gets an empty object', element: <><Chart {...plain} type="card" registry={registry} /><Chart {...plain} type="card" options={null} registry={registry} /></>, expect: { texts: ['no text, 360 high, by sales.channel, pal query resultSet no text, 360 high'] } },
  drawing('line', 'Line chart: Revenue by Channel'),
  drawing('area', 'Area chart: Revenue by Channel'),
  drawing('bar', 'Column chart: Revenue by Channel'),
  drawing('stacked', 'Stacked column chart: Revenue by Channel'),
  drawing('hbar', 'Bar chart: Revenue by Channel'),
  drawing('pie', 'Donut chart: Revenue by Channel, 2 slices'),
  { name: 'the type kpi is the number view', element: <Chart {...total} type="kpi" />, expect: { texts: ['Revenue', '$7,000'], roles: { img: 0, table: 0 } } },
  { name: 'a real zero after a positive value is a drop', element: trend('200', '0'), expect: { texts: ['▼ 100.0% vs Apr 2026'] } },
  { name: 'a missing value is not a drop', element: trend('200', null), expect: { texts: ['May 2026', '–', 'Unavailable in this view.'], noTexts: ['vs', '%'] } },
  { name: 'a masked measure has no visible value or change', element: trend('200', '350', { maskedMembers: ['sales.revenue'] }),
    expect: { texts: ['Restricted by your access.'], noTexts: ['$350', 'vs', '%'] } },
  { name: 'a resolved range clips both periods', element: trend('200', '350', {
    timeDimensions: [{ dimension: 'sales.date', granularity: 'month', dateRange: ['2026-04-28', '2026-05-04'] }],
  }), expect: { texts: ['May 1, 2026 – May 4, 2026', 'Apr 28, 2026 – Apr 30, 2026'], noTexts: ['▲', '%'] } },
  { name: 'no comparison against zero or a hidden value', element: <>{trend('0', '200')}{trend(null, '200')}</>, expect: { texts: ['$200'], noTexts: ['vs', '%'] } },
  { name: 'a flat trend has no direction', theme: 'dark', element: trend('200', '200'), expect: { texts: ['No change vs Apr 2026'], noTexts: ['▲', '▼'] } },
  { name: 'no type, an unknown one, and a word every object knows: the table', element: <><Chart {...plain} /><Chart {...plain} type="nonsense" /><Chart {...plain} type="constructor" /></>, expect: { texts: ['Channel Revenue Online $5,200 Store $1,800'], roles: { table: 3, img: 0 } } },
  { name: 'no measure: today\'s sentence', element: <Chart {...fields} type="line" />, expect: { texts: ['Pick at least one measure to chart.'], roles: { img: 0 } } },
  { name: 'no category: today\'s sentence', element: <Chart {...total} type="line" />, expect: { texts: ['Add a dimension or a time granularity for this chart type.'], roles: { img: 0 } } },
  { name: 'nine series: today\'s sentence below the drawing, in the dark theme', theme: 'dark', element: <Chart {...nine} type="bar" />, expect: { texts: ['Showing the first 8 of 9 series. Filter, or use the table view for all.'], roles: { img: 1 } } },
  { name: 'the picker\'s list begins with the eight types of today', element: <p>{VIZ_TYPES.map((t) => `${t.id}=${t.label}`).join(' ')}</p>, expect: { texts: ['table=Table kpi=Number line=Line area=Area bar=Column stacked=Stacked hbar=Bar pie=Donut'] } },
];
