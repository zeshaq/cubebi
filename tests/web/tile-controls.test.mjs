import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileControls } from '../../web/client/src/components/dashboard/tileControls.js';

const control = { id: 'a', member: 'sales.country', operator: 'equals', values: ['Qatar'], exclude: ['tile-2'] };
const cubes = ['sales', 'orders'].map(name => ({
  name, dimensions: [{ name: name + '.country', type: 'string', aliasMember: 'customers.country' }],
}));
const view = { controls: [control], cubes, fields: new Map([['sales.country', 'string']]), values: new Map() };

test('reach diagnostics cover excluded and incompatible tiles, but stay quiet for cleared conditions', () => {
  const query = { measures: ['orders.count'] };
  const result = tileControls(view, 'tile-1', query, false);
  assert.equal(result.controls[0].member, 'orders.country');
  assert.equal(control.member, 'sales.country');
  assert.equal(tileControls(view, 'tile-2', query, false).warnings.length, 1);
  assert.equal(tileControls(view, 'tile-3', { dimensions: ['foo.bar'] }, false).warnings.length, 1);
  const cleared = { ...view, values: new Map([['a', []]]) };
  assert.deepEqual(tileControls(cleared, 'tile-2', query, false), { filters: [], warnings: [], controls: [] });
});

test('SQL rewrites use active filters and drill-through, respecting explicit exclusions', () => {
  const landing = { ...view, passed: new Map([['sales.channel', 'Web']]) };
  assert.deepEqual(tileControls(landing, 'tile-1', {}, true).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Qatar'] },
    { member: 'sales.channel', operator: 'equals', values: ['Web'] },
  ]);
  assert.deepEqual(tileControls(view, 'tile-2', {}, true).filters, []);
});
