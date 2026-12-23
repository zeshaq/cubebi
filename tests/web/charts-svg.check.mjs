// With npm ci in web/, run node tests/web/charts-svg.check.mjs. Real Cube pivots and real ECharts, without a server.
import { createRequire } from 'node:module';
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

const cases = [
  ['pie', example(1, 1, [['East', 4], ['West', 3]])],
  ['bar', example(1, 1, [['East', 4], ['West', 3]])],
  ['scatter', example(2, 2, [['East', 'One', 14, -1], ['West', 'Two', -2, 4], ['East', 'Two', 14, null]])],
  ['scatter', example(2, 1, [['East', 0, 0]])],
  ['heatmap', example(1, 2, [['East', 'One', -2], ['West', 'Two', 10], ['East', 'Two', 0]])],
  ['heatmap', example(1, 2, [['East', 'One', 0]])],
  ['combo', example(2, 1, [['East', 5, 10], ['West', 0, null], ['South', -2, -4]])],
  ['funnel', example(2, 0, [[0, 0]])],
  ['funnel', example(1, 1, [['First', 4], ['Next', 0], ['Third', null], ['Last', 2]])],
];

for (const [id, sample] of cases) {
  const { default: type } = await import(`../../web/client/src/components/charts/types/${id}.js`);
  for (const [theme, pal] of Object.entries(CHART)) {
    const { text, option } = whatToDraw({ type, ...sample, pal, options: {}, height: 300 });
    assert.ok(option, `${id}: ${text}`);
    const echarts = await runtime(option);
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: theme === 'light' ? 800 : 360, height: 300 });
    try {
      chart.setOption({ ...option, animation: false });
      const svg = chart.renderToSVGString();
      assert.match(svg, /<path\b/);
      assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
    } finally {
      chart.dispose();
    }
  }
}
console.log(`Rendered ${cases.length} chart cases in both themes.`);
