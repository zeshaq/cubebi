import test from 'node:test';
import assert from 'node:assert/strict';
import { searchModel } from '../../web/client/src/components/modelSearch.js';

const sales = {
  name: 'sales', title: 'Sales', description: 'Revenue and margin at order-line grain',
  measures: [
    { name: 'sales.margin', description: 'Profit divided by revenue' },
    { name: 'sales.revenue', shortTitle: 'Revenue' },
    { name: 'sales.units', shortTitle: 'Units sold' },
  ],
  dimensions: [{ name: 'sales.city', title: 'City' }],
};
const orders = { name: 'orders', description: 'Revenue by location', measures: [{ name: 'orders.count' }] };
const search = (term, options) => searchModel([orders, sales], { search: term, ...options });
const names = groups => groups.flatMap(g => g.list.map(m => m.name));

test('direct member names precede description hits and view-only matches', () => {
  const { count, results } = search(' REVENUE ');
  assert.equal(count, 2);
  assert.deepEqual(names(results[0].groups), ['sales.revenue', 'sales.margin']);
  assert.deepEqual(names(results[0].related), ['sales.units', 'sales.city']);
  assert.equal(results[0].extra, 2);
  assert.deepEqual(names(results[1].groups), []);
  assert.deepEqual(names(results[1].related), ['orders.count']);
});

test('a view match alone keeps its filtered members available without counting them', () => {
  const { results, count } = search('sales', { kind: 'dimensions' });
  assert.equal(count, 0);
  assert.equal(results.length, 1);
  assert.deepEqual(names(results[0].related), ['sales.city']);
  assert.equal(search('order-line').results[0].extra, 4);
  assert.equal(search('sales.revenue').count, 1);
  assert.equal(search('units sold').count, 1);
  assert.equal(search('not found').results.length, 0);
});

test('usage and kind restrictions also apply to other members of a matching view', () => {
  const uses = new Map([['sales.revenue', {}], ['sales.city', {}]]);
  const { results, count } = search('revenue', { usedOnly: true, uses });
  assert.equal(count, 1);
  assert.equal(results.length, 1);
  assert.deepEqual(names(results[0].related), ['sales.city']);
  assert.equal(search('revenue', { usedOnly: true, uses, kind: 'measures' }).results[0].extra, 0);
  assert.equal(search('revenue', { usedOnly: true, uses: new Map() }).results.length, 0);
  assert.equal(search('', { usedOnly: true, uses: null }).count, 5);
});

test('a blank search retains catalogue order and hides no members', () => {
  const { count, results } = search('   ');
  assert.equal(count, 5);
  assert.deepEqual(results.map(r => r.view.name), ['orders', 'sales']);
  assert.deepEqual(names(results[1].groups), ['sales.margin', 'sales.revenue', 'sales.units', 'sales.city']);
  assert.ok(results.every(r => !r.extra));
});
