import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapMember } from '../../web/client/src/components/dashboard/mapping.js';

const cubes = () => [
  {
    name: 'sales',
    measures: [{ name: 'sales.revenue', type: 'number' }],
    dimensions: [
      { name: 'sales.country', type: 'string', aliasMember: 'customers.country' },
      { name: 'sales.channel', type: 'string' },
      { name: 'sales.ordered_at', type: 'time', aliasMember: 'line_items.ordered_at' },
      { name: 'sales.secret', type: 'string', isVisible: false },
      { name: 'sales.geo', type: 'geo' },
    ],
  },
  {
    name: 'orders_overview',
    measures: [{ name: 'orders_overview.count', type: 'number' }],
    dimensions: [
      { name: 'orders_overview.country', type: 'string', aliasMember: 'customers.country' },
      { name: 'orders_overview.channel', type: 'string' },
      { name: 'orders_overview.ordered_at', type: 'time', aliasMember: 'line_items.ordered_at' },
      { name: 'orders_overview.created_at', type: 'time', aliasMember: 'orders.created_at' },
    ],
  },
];

const salesQuery = () => ({ measures: ['sales.revenue'], dimensions: ['sales.channel'] });
const overviewQuery = () => ({ measures: ['orders_overview.count'], dimensions: ['orders_overview.channel'] });

function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) frozen(v);
  }
  return value;
}

test('direct: the control member is a dimension of the tile view', () => {
  assert.deepEqual(mapMember({ member: 'sales.country' }, salesQuery(), cubes()),
    { member: 'sales.country' });
  // The member need not already be grouped by the query; the tile's view is enough.
  assert.deepEqual(mapMember({ member: 'sales.country' },
    { measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }] }, cubes()),
    { member: 'sales.country' });
});

test('also wins over the aliasMember origin', () => {
  const control = { member: 'sales.ordered_at', also: ['orders_overview.created_at'] };
  assert.deepEqual(mapMember(control, overviewQuery(), cubes()),
    { member: 'orders_overview.created_at' });
});

test('aliasMember origin matches the same field in another view, once', () => {
  assert.deepEqual(mapMember({ member: 'sales.country' }, overviewQuery(), cubes()),
    { member: 'orders_overview.country' });
  assert.deepEqual(mapMember({ member: 'sales.ordered_at' }, overviewQuery(), cubes()),
    { member: 'orders_overview.ordered_at' });
});

test('an also entry that does not reach the tile falls back to the origin', () => {
  const control = { member: 'sales.country', also: ['other.country'] };
  assert.deepEqual(mapMember(control, overviewQuery(), cubes()),
    { member: 'orders_overview.country' });
});

test('no origin and no also means no match in another view', () => {
  const out = mapMember({ member: 'sales.channel' }, overviewQuery(), cubes());
  assert.equal(out.member, undefined);
  assert.match(out.reason, /No dimension in this tile's view matches sales\.channel/);
});

test('an ambiguous origin does not match', () => {
  const ambiguous = cubes();
  ambiguous[1].dimensions.push({ name: 'orders_overview.country_alt', type: 'string', aliasMember: 'customers.country' });
  const out = mapMember({ member: 'sales.country' }, overviewQuery(), ambiguous);
  assert.equal(out.member, undefined);
  assert.match(out.reason, /More than one dimension/);
});

test('measures, hidden and unsupported dimensions are refused with a reason', () => {
  assert.match(mapMember({ member: 'sales.revenue' }, salesQuery(), cubes()).reason, /measure, not a dimension/);
  assert.match(mapMember({ member: 'sales.secret' }, salesQuery(), cubes()).reason, /hidden/);
  assert.match(mapMember({ member: 'sales.geo' }, salesQuery(), cubes()).reason, /not a filterable dimension/);
  assert.match(mapMember({ member: 'sales.unknown' }, salesQuery(), cubes()).reason, /No dimension/);
});

test('SQL tiles and bad input give a reason, never a throw', () => {
  assert.match(mapMember({ member: 'sales.country' }, { sql: 'SELECT 1' }, cubes()).reason, /SQL/);
  for (const args of [[{}, salesQuery(), cubes()], [{ member: 'country' }, salesQuery(), cubes()],
    [{ member: 'sales.country' }, null, cubes()], [{ member: 'sales.country' }, salesQuery(), null]]) {
    const out = mapMember(...args);
    assert.equal(out.member, undefined);
    assert.equal(typeof out.reason, 'string');
    assert.ok(out.reason.length > 0);
  }
});

test('exclude is handled elsewhere, and frozen inputs are left alone', () => {
  const control = frozen({ member: 'sales.country', exclude: ['tile-1'] });
  const query = frozen(salesQuery());
  const meta = frozen(cubes());
  assert.deepEqual(mapMember(control, query, meta), { member: 'sales.country' });
});

test('mixed views and incompatible explicit aliases do not bind', () => {
  const mixed = { ...overviewQuery(), filters: [{ or: [{ member: 'sales.channel' }] }] };
  assert.match(mapMember({ member: 'sales.country' }, mixed, cubes()).reason, /several views/);
  const picked = { member: 'sales.channel', also: ['orders_overview.created_at'] };
  assert.equal(mapMember(picked, overviewQuery(), cubes()).member, undefined);
});
