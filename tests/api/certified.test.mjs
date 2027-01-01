// No stack or model needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certifiedQueries, certifiedShape } from './certified.mjs';

test('every shipped certified example has an independent reference case', () => {
  const cases = certifiedQueries();
  assert.deepEqual(cases.map(c=>c.source).sort(), ['orders','sales-raw']);
  for (const example of cases) {
    const row = {[example.dimension]:'Example', [example.measure]:'25'};
    assert.deepEqual(certifiedShape({rows:[row]},example),[]);
    assert.deepEqual(certifiedShape({rows:[]},example),[]);
    for (const invalid of [undefined, {error:'failed'}, {rows:[row,row]}, {rows:[{...row,extra:1}]},
      ...[null,'',false,'NaN','Infinity'].map(value=>({rows:[{...row,[example.measure]:value}]}))]) {
      assert.ok(certifiedShape(invalid,example).length);
    }
  }
});
