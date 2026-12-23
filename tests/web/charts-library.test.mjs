import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { chartLibrary } from '../../web/client/src/components/charts/library.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('the first chart starts one download, shared by later charts, even after a long wait', async () => {
  let timeout, finish, loads = 0;
  const library = chartLibrary(() => {
    loads++;
    return new Promise((resolve) => { finish = resolve; });
  }, {
    setTimeout(fn, ms) { assert.equal(ms, 30000); timeout = fn; return 9; },
    clearTimeout(id) { assert.equal(id, 9); timeout = null; },
  });
  assert.equal(loads, 0);
  const first = [], second = [];
  const leave = library.subscribe(() => first.push(library.snapshot().status));
  library.subscribe(() => second.push(library.snapshot().status));
  await flush();
  assert.equal(loads, 1);
  timeout();
  leave();
  const echarts = {};
  finish(echarts);
  await flush();
  assert.equal(timeout, null);
  assert.deepEqual(first, ['slow']);
  assert.deepEqual(second, ['slow', 'ready']);
  assert.equal(library.snapshot().echarts, echarts);
  library.subscribe(() => {});
  await flush();
  assert.equal(loads, 1);
});

test('failure stays visible until reload without repeating a rejected import', async () => {
  let loads = 0;
  const library = chartLibrary(async () => { loads++; throw new Error('missing'); });
  library.subscribe(() => {});
  await flush();
  library.subscribe(() => {});
  await flush();
  assert.equal(loads, 1);
  assert.equal(library.snapshot().status, 'failed');
});

test('ECharts loads dynamically through EChart alone', () => {
  const root = new URL('../../web/client/src/', import.meta.url);
  const imports = (s) => [...s.matchAll(/(?:\b(?:import|require)\s*\(?|\bfrom)\s*['"]echarts(?:\/[^'"]*)?['"]/g)].map(([match]) => match);
  for (const code of ["import 'echarts'", "import { init } from 'echarts/core'", "export * from 'echarts'", "require('echarts')"]) {
    assert.equal(imports(code).length, 1);
  }
  const found = readdirSync(root, { recursive: true }).filter((file) => /\.jsx?$/.test(file))
    .flatMap((file) => imports(readFileSync(new URL(file, root), 'utf8')).map((match) => [file, match]));
  assert.deepEqual(found, [['components/charts/EChart.jsx', "import('echarts'"]]);
  const print = new URL('print/ready.js', root);
  if (existsSync(print)) {
    const code = readFileSync(print, 'utf8');
    assert.match(code, /aria-busy/);
    assert.match(code, /data-chart/);
  }
});
test('a load finishing after every chart leaves is reused by the next chart', async () => {
  let finish, loads = 0;
  const library = chartLibrary(() => { loads++; return new Promise((resolve) => { finish = resolve; }); });
  const leave = library.subscribe(() => {});
  await flush(); leave(); finish({});
  await flush();
  assert.equal(library.snapshot().status, 'ready');
  library.subscribe(() => {}); await flush();
  assert.equal(loads, 1);
});
