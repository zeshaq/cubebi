// Dashboard links of a dimension and the query for one link's address (plan 2.4, package 2).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const FOLDER = new URL('../../web/client/src/components/interaction/', import.meta.url);
const { linksOf, linkQuery, externalLinksOf } = await import(new URL('linkQuery.js', FOLDER).href);

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const synthetic = (name) => ({ name, synthetic: true });

const DIMENSION = frozen({
  name: 'sales.brand',
  type: 'string',
  links: [
    { name: 'detail', label: 'Brand detail', dashboard: 'brand-detail' },
    { name: 'site', label: 'Brand site', url: 'https://example.com/search' },
    { name: 'missing', label: 'No hidden member', dashboard: 'missing' },
  ],
});

const VIEW = frozen({
  name: 'sales',
  dimensions: [
    { name: 'sales.brand' },
    synthetic('sales.brand___link_detail_url'),
    synthetic('sales.brand___link_site_url'),
  ],
});

const DETAIL = { dashboard: 'brand-detail', label: 'Brand detail', member: 'sales.brand', hidden: 'sales.brand___link_detail_url' };

test('linksOf keeps only dashboard links whose hidden member is synthetic', () => {
  assert.deepEqual(linksOf(DIMENSION, VIEW), [DETAIL], 'the url link and the one with no hidden member are left out');
});

test('linksOf finds the hidden member under the old name when a view renames the dimension', () => {
  const renamed = frozen({
    name: 'sales.product',
    aliasMember: 'products.name',
    links: [{ name: 'detail', label: 'Product detail', dashboard: 'product-detail' }],
  });
  const view = frozen({ name: 'sales', dimensions: [synthetic('sales.name___link_detail_url')] });
  assert.deepEqual(linksOf(renamed, view), [
    { dashboard: 'product-detail', label: 'Product detail', member: 'sales.product', hidden: 'sales.name___link_detail_url' },
  ]);
});

test('linksOf prefers the dimension\'s own name over the alias name', () => {
  const dimension = frozen({
    name: 'sales.product',
    aliasMember: 'products.name',
    links: [{ name: 'detail', label: 'Detail', dashboard: 'detail' }],
  });
  const view = frozen({ name: 'sales', dimensions: [synthetic('sales.name___link_detail_url'), synthetic('sales.product___link_detail_url')] });
  assert.equal(linksOf(dimension, view)[0].hidden, 'sales.product___link_detail_url');
});

test('linksOf falls back to the link name as label and ignores non-synthetic members', () => {
  const dimension = frozen({ name: 'sales.brand', links: [{ name: 'detail', dashboard: 'detail' }] });
  const plain = frozen({ name: 'sales', dimensions: [{ name: 'sales.brand___link_detail_url' }] });
  assert.deepEqual(linksOf(dimension, plain), [], 'not marked synthetic');
  assert.deepEqual(linksOf(dimension, frozen({ name: 'sales', dimensions: [synthetic('sales.brand___link_detail_url')] })),
    [{ dashboard: 'detail', label: 'detail', member: 'sales.brand', hidden: 'sales.brand___link_detail_url' }]);
});

test('linksOf returns [] for invalid inputs and malformed links', () => {
  for (const [dimension, view] of [
    [null, VIEW], [undefined, VIEW], ['sales.brand', VIEW], [{}, VIEW], [{ name: '' }, VIEW],
    [{ name: 'sales.brand' }, VIEW], [{ name: 'sales.brand', links: 'detail' }, VIEW],
    [DIMENSION, null], [DIMENSION, {}], [DIMENSION, { dimensions: 'sales.brand' }],
  ]) assert.deepEqual(linksOf(dimension, view), []);
  const malformed = frozen({
    name: 'sales.brand',
    links: [null, { dashboard: 'x' }, { name: 'detail' }, { name: '', dashboard: 'x' }, { name: 'detail', dashboard: '' }],
  });
  assert.deepEqual(linksOf(malformed, VIEW), []);
});

const mark = (parts) => ({ view: 'sales', parts, measure: null, value: parts[0]?.value ?? null });

test('linkQuery asks for the hidden member filtered to the mark\'s part, limit 2', () => {
  const clicked = frozen(mark([{ member: 'sales.brand', grain: null, value: 'Acme' }]));
  assert.deepEqual(linkQuery(clicked, DETAIL), {
    dimensions: ['sales.brand___link_detail_url'],
    filters: [{ member: 'sales.brand', operator: 'equals', values: ['Acme'] }],
    limit: 2,
  });
});

test('linkQuery takes the part for the link\'s dimension among other parts', () => {
  const clicked = mark([
    { member: 'sales.ordered_at', grain: 'month', value: '2026-11-01T00:00:00.000' },
    { member: 'sales.brand', grain: null, value: 42 },
  ]);
  assert.deepEqual(linkQuery(clicked, DETAIL).filters, [{ member: 'sales.brand', operator: 'equals', values: ['42'] }]);
});

test('null and aggregated periods have no single dashboard address', () => {
  assert.equal(linkQuery(mark([{ member: 'sales.brand', value: null }]), DETAIL), null);
  assert.equal(linkQuery(mark([{ member: 'sales.brand', grain: 'month', value: '2026-11-01T00:00:00.000' }]), DETAIL), null);
});

test('hidden link metadata stays separate from visible columns', () => {
  const view = { name: 'sales', dimensions: [DIMENSION], syntheticDimensions: VIEW.dimensions.filter(d => d.synthetic) };
  assert.deepEqual(linksOf(DIMENSION, view), [DETAIL]);
  assert.deepEqual(externalLinksOf(DIMENSION, view), [{ label: 'Brand site', hidden: 'sales.brand___link_site_url', primary: false }]);
});

test('linkQuery returns null without a usable part or link', () => {
  const brand = mark([{ member: 'sales.brand', grain: null, value: 'Acme' }]);
  for (const [m, l] of [
    [null, DETAIL], [undefined, DETAIL], [brand, null], [brand, {}], [brand, { member: 'sales.brand' }], [brand, { hidden: DETAIL.hidden }],
    [mark([{ member: 'sales.channel', grain: null, value: 'Web' }]), DETAIL],
    [{ ...brand, copyOnly: true, parts: [] }, DETAIL],
    [mark([{ member: 'sales.brand', grain: 'month', value: '2026-11-02T00:00:00.000' }]), DETAIL],
    [mark([{ member: 'sales.brand', grain: 'fortnight', value: '2026-11-01T00:00:00.000' }]), DETAIL],
  ]) assert.equal(linkQuery(m, l), null);
});
