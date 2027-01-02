// With npm ci in web/, run node tests/web/charts-svg.check.mjs. Real Cube pivots and real ECharts, without a server.
import { createRequire } from 'node:module';
import { fitDrawing } from '../../web/client/src/components/charts/fitDrawing.js';
import { libraryFor } from '../../web/client/src/components/charts/library.js';
import assert from 'node:assert/strict';
import { describe } from '../../web/client/src/components/charts/shape.js';
import { whatToDraw } from '../../web/client/src/components/charts/registryRules.js';
import { CHART } from '../../web/client/src/tokens.js';

const load = createRequire(new URL('../../web/package.json', import.meta.url));
const { ResultSet } = load('@cubejs-client/core');

async function runtime(option) {
  const library = libraryFor(option);
  return new Promise((resolve, reject) => {
    const check = () => {
      const { status, echarts } = library.snapshot();
      if (status === 'failed' || status === 'ready') {
        leave();
        if (status === 'failed') reject(new Error('Chart runtime import failed'));
        else resolve(echarts);
      }
    };
    const leave = library.subscribe(check);
    check();
  });
}

function example(count, groups, data) {
  const measures = ['sales.total', 'sales.net'].slice(0, count);
  const dimensions = ['sales.region', 'sales.team'].slice(0, groups);
  const query = { measures, dimensions, timeDimensions: [] };
  const annotation = {
    measures: Object.fromEntries(measures.map((m) => [m, { shortTitle: m, type: 'number', format: 'currency' }])),
    dimensions: Object.fromEntries(dimensions.map((m) => [m, { shortTitle: m, type: 'string' }])),
    timeDimensions: {}, segments: {},
  };
  const rows = data.map((values) => Object.fromEntries([...dimensions, ...measures].map((key, i) => [key, values[i]])));
  const resultSet = new ResultSet({ queryType: 'regularQuery', results: [{ query, annotation, data: rows }], pivotQuery: { ...query, queryType: 'regularQuery' } });
  return { query, resultSet, shape: describe(resultSet, query) };
}

const longCategory = 'Accessories for international distributors and wholesale partners';
const longTeam = 'North central region including all overseas territories and direct sales';
const grouped = example(1, 2, [[longCategory, longTeam, 3650], ['Business', 'West', 4750]]);
const titled = { category: { title: 'Full name of the business division' }, value: { title: 'Sales over the whole financial year' } };

const channels = ['Web', 'Mobile app', 'Marketplace', 'Store'];
const orders = example(1, 1, channels.map((name, i) => [name, [7454, 5058, 1987, 1125][i]]));
const cases = [
  ['bar', orders],
  ['hbar', grouped, titled],
  ['bar', grouped, titled],
  ['pie', example(1, 1, [['East', 4], ['West', 3]])],
  ['pie', example(1, 1, [['A long channel label that would overlap a narrow ring', 8], ['Direct', 1]])],
  ['bar', example(1, 1, [['East', 4], ['West', 3]])],
  ['scatter', example(2, 2, [['East', 'One', 14, -1], ['West', 'Two', -2, 4], ['East', 'Two', 14, null]])],
  ['scatter', example(2, 1, [['East', 0, 0]])],
  ['heatmap', example(1, 2, [['East', 'One', -2], ['West', 'Two', 10], ['East', 'Two', 0]])],
  ['heatmap', example(1, 2, [['East', 'One', 0]])],
  ['combo', example(2, 1, [['East', 5, 10], ['West', 0, null], ['South', -2, -4]])],
  ['funnel', example(2, 0, [[0, 0]])],
  ['funnel', example(1, 1, [['First', 4], ['Next', 0], ['Third', null], ['Last', 2]])],
];

for (const [id, sample, options = {}] of cases) {
  const { default: type } = await import(`../../web/client/src/components/charts/types/${id}.js`);
  for (const [theme, pal] of Object.entries(CHART)) {
    const { text, option } = whatToDraw({ type, ...sample, pal, options, height: 300 });
    assert.ok(option, `${id}: ${text}`);
    const echarts = await runtime(option);
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: theme === 'light' ? 800 : 360, height: 300 });
    try {
      chart.setOption({ ...fitDrawing(option, 300), animation: false });
      if (sample === orders) {
        for (const width of [800, 260, 320, 360, 800]) {
          chart.resize({ width, height: 300 });
          const svg = chart.renderToSVGString();
          for (const label of channels) assert.ok(svg.includes(label), label + ' at ' + width);
          assert.equal(chart.getOption().xAxis[0].axisLabel.rotate, width === 800 ? 0 : 40);
        }
      }
      if (sample === grouped) {
        const horizontal = id === 'hbar';
        for (const width of [800, 260, 360, 800]) {
          chart.resize({ width, height: 300 });
          const rect = chart.getModel().getComponent('grid').coordinateSystem.getRect();
          assert.ok(rect.width > width * 0.25 && rect.x >= 0 && rect.x + rect.width <= width, 'a usable plot inside the tile');
          const saved = chart.getOption();
          assert.ok(saved[horizontal ? 'yAxis' : 'xAxis'][0].data.includes(longCategory));
          assert.ok(saved.series.some(s => s.name === longTeam));
          const svg = chart.renderToSVGString();
          assert.ok(!svg.includes(longCategory) && !svg.includes(longTeam), 'only the drawn labels are shortened');
          assert.match(svg, /Acc[^<]*\.\.\./, 'a category label is still visible');
          assert.match(svg, /North[^<]*\.\.\./, 'the series remains in the legend');
        }
      }
      if (id === 'pie') {
        // Also exercise a resize in both directions without receiving new data.
        for (const width of [800, 260, 800]) {
          chart.resize({ width, height: 300 });
          const { legend, series } = chart.getOption();
          const svg = chart.renderToSVGString();
          assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
          assert.ok(!svg.includes('A long channel label that would overlap a narrow ring'), 'legend text fits the available space');
          assert.equal(legend[0].orient, width === 260 ? 'horizontal' : 'vertical');
          assert.deepEqual(series[0].center, width === 260 ? ['50%', '50%'] : option.series[0].center);
        }
      }
      const svg = chart.renderToSVGString();
      assert.match(svg, /<path\b/);
      assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
    } finally {
      chart.dispose();
    }
  }
}
console.log(`Rendered ${cases.length} chart cases in both themes.`);
