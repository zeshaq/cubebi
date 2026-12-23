// A report's query with picks applied (web/client/src/components/interaction/reportFilter.js).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filteredReport } from '../../web/client/src/components/interaction/reportFilter.js';

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const part = (member, value, grain = null) => ({ member, grain, value });
const is = (...parts) => ({ not: false, parts });
const not = (...parts) => ({ not: true, parts });
const query = (filters) => ({ measures: ['sales.revenue'], dimensions: ['sales.channel'], ...(filters ? { filters } : {}) });

test('picks are appended to the query\'s own filters, immutably', () => {
  const own = { member: 'sales.region', operator: 'equals', values: ['Germany'] };
  const before = frozen(query([own]));
  const after = filteredReport(before, frozen([is(part('sales.channel', 'Web'))]));
  assert.notEqual(after, before);
  assert.notEqual(after.filters, before.filters);
  assert.deepEqual(after.filters, [own, { member: 'sales.channel', operator: 'equals', values: ['Web'] }]);
  assert.deepEqual(before.filters, [own], 'the original query is unchanged');
  assert.equal(after.measures, before.measures, 'the other fields are carried over');
  assert.deepEqual(filteredReport(frozen(query()), [is(part('sales.channel', 'Web'))]).filters,
    [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }], 'no filters yet');
});

test('no picks, and SQL, return the query itself', () => {
  const before = frozen(query([{ member: 'sales.region', operator: 'set' }]));
  for (const picks of [undefined, null, [], frozen([])]) assert.equal(filteredReport(before, picks), before);
  const sql = frozen({ sql: 'SELECT 1' });
  assert.equal(filteredReport(sql, [is(part('sales.channel', 'Web'))]), sql);
  assert.equal(filteredReport(null, [is(part('sales.channel', 'Web'))]), null);
  assert.equal(filteredReport(before, [is(part('sales.at', '2026-11-02', 'month'))]), before, 'a pick that makes no filter');
});

test('an exclusion pick filters out its value, and a date exclusion keeps rows without a date', () => {
  assert.deepEqual(filteredReport(query(), [not(part('sales.channel', 'Web'))]).filters,
    [{ member: 'sales.channel', operator: 'notEquals', values: ['Web'] }]);
  assert.deepEqual(filteredReport(query(), [not(part('sales.at', '2026-11-01', 'month'))]).filters,
    [{ or: [{ member: 'sales.at', operator: 'notInDateRange', values: ['2026-11-01', '2026-11-30'] }, { member: 'sales.at', operator: 'notSet' }] }]);
  assert.deepEqual(filteredReport(query(), [not(part('sales.channel', 'Web'), part('sales.region', 'Germany'))]).filters,
    [{ or: [{ member: 'sales.channel', operator: 'notEquals', values: ['Web'] }, { member: 'sales.region', operator: 'notEquals', values: ['Germany'] }] }],
    'two parts: only rows having both go out');
});

test('a date pick becomes a date range', () => {
  assert.deepEqual(filteredReport(query(), [is(part('sales.at', '2026-11-01', 'month'))]).filters,
    [{ member: 'sales.at', operator: 'inDateRange', values: ['2026-11-01', '2026-11-30'] }]);
  assert.deepEqual(filteredReport(query(), [is(part('sales.at', '2026-11-01T13:00', 'hour'))]).filters,
    [{ member: 'sales.at', operator: 'inDateRange', values: ['2026-11-01T13:00:00.000', '2026-11-01T13:59:59.999'] }]);
});

test('a null raw part asks for rows without a value; excluding one asks for rows with one', () => {
  assert.deepEqual(filteredReport(query(), [is(part('sales.channel', null))]).filters,
    [{ member: 'sales.channel', operator: 'notSet' }]);
  assert.deepEqual(filteredReport(query(), [is(part('sales.at', null, 'month'))]).filters,
    [{ member: 'sales.at', operator: 'notSet' }]);
  assert.deepEqual(filteredReport(query(), [is(part('sales.channel', undefined))]).filters,
    [{ member: 'sales.channel', operator: 'notSet' }]);
  assert.deepEqual(filteredReport(query(), [not(part('sales.channel', null))]).filters,
    [{ member: 'sales.channel', operator: 'set' }]);
  assert.deepEqual(filteredReport(query(), [not(part('sales.at', null, 'month'))]).filters,
    [{ member: 'sales.at', operator: 'set' }]);
});

test('several picks: inclusions first, then exclusions', () => {
  const after = filteredReport(query(), [
    is(part('sales.channel', 'Web')),
    not(part('sales.region', 'Germany')),
    is(part('sales.at', '2026-11-01', 'month')),
  ]);
  assert.deepEqual(after.filters, [
    { or: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }, { member: 'sales.at', operator: 'inDateRange', values: ['2026-11-01', '2026-11-30'] }] },
    { member: 'sales.region', operator: 'notEquals', values: ['Germany'] },
  ]);
});
