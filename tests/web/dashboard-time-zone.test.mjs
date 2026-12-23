import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDashboardZone, zoneOptions } from '../../web/client/src/components/dashboard/timeZone.js';

test('withDashboardZone returns the query untouched when the zone is null', () => {
  const jsonQuery = { measures: ['Orders.count'], dimensions: ['Orders.status'] };
  const sqlQuery = { sql: 'SELECT * FROM orders', timezone: 'UTC' };
  assert.equal(withDashboardZone(jsonQuery, null), jsonQuery);
  assert.equal(withDashboardZone(sqlQuery, null), sqlQuery);
  assert.equal(withDashboardZone(jsonQuery, undefined), jsonQuery);
});

test('withDashboardZone leaves a null query alone', () => {
  assert.equal(withDashboardZone(null, 'Europe/London'), null);
  assert.equal(withDashboardZone(null, null), null);
  assert.equal(withDashboardZone(undefined, 'Europe/London'), undefined);
});

test('withDashboardZone sets the zone on a JSON query without mutating it', () => {
  const query = { measures: ['Orders.count'], dimensions: ['Orders.status'], timezone: 'UTC' };
  const result = withDashboardZone(query, 'Europe/London');
  assert.notEqual(result, query);
  assert.equal(result.timezone, 'Europe/London');
  assert.equal(query.timezone, 'UTC');
  assert.deepEqual(result.measures, ['Orders.count']);
  assert.equal(result.measures, query.measures);
  assert.deepEqual(result.dimensions, ['Orders.status']);
});

test('withDashboardZone sets the zone on a SQL query without mutating it', () => {
  const query = { sql: 'SELECT * FROM orders', parameters: { region: 'EU' } };
  const result = withDashboardZone(query, 'America/New_York');
  assert.notEqual(result, query);
  assert.equal(result.timezone, 'America/New_York');
  assert.equal(query.timezone, undefined);
  assert.equal(result.sql, 'SELECT * FROM orders');
  assert.equal(result.parameters, query.parameters);
});

test('zoneOptions returns unique allowed zones in order', () => {
  assert.deepEqual(zoneOptions(['UTC', 'Europe/London', 'UTC', 'Asia/Tokyo'], null), ['UTC', 'Europe/London', 'Asia/Tokyo']);
  assert.deepEqual(zoneOptions([], null), []);
  assert.deepEqual(zoneOptions(null, null), []);
  assert.deepEqual(zoneOptions(undefined, undefined), []);
});

test('zoneOptions appends the current zone only when it is a new string', () => {
  assert.deepEqual(zoneOptions(['UTC', 'Europe/London'], 'Asia/Tokyo'), ['UTC', 'Europe/London', 'Asia/Tokyo']);
  assert.deepEqual(zoneOptions(['UTC', 'Europe/London'], 'UTC'), ['UTC', 'Europe/London']);
  assert.deepEqual(zoneOptions(['UTC'], null), ['UTC']);
  assert.deepEqual(zoneOptions(['UTC'], undefined), ['UTC']);
  assert.deepEqual(zoneOptions(['UTC'], 42), ['UTC']);
  assert.deepEqual(zoneOptions([], 'Europe/London'), ['Europe/London']);
});

test('zoneOptions ignores non-string and empty entries and does not mutate allowed', () => {
  const allowed = ['UTC', '', null, undefined, 42, 'Europe/London', 'UTC'];
  const result = zoneOptions(allowed, '');
  assert.deepEqual(result, ['UTC', 'Europe/London']);
  assert.deepEqual(allowed, ['UTC', '', null, undefined, 42, 'Europe/London', 'UTC']);
});
