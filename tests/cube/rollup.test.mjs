import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the standalone revenue rollup publishes all months together and retains the country filter', () => {
  const model = readFileSync(new URL('../../cube/model/cubes/line_items.yml', import.meta.url), 'utf8');
  const rollup = model.split(/^    pre_aggregations:\s*$/m)[1];
  assert.match(rollup, /- name: revenue_by_day\s/);
  assert.match(rollup, /dimensions: .*customers\.country\b/);
  assert.match(rollup, /^        granularity: day$/m);
  assert.doesNotMatch(rollup, /^\s*partition_granularity:/m);
});
