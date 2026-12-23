import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relativeDates, operatorsFor } from '../../web/client/src/components/dashboard/filterChoices.js';
import { DATE_RANGES } from '../../web/client/src/format.js';
import { validCondition } from '../../web/client/src/components/dashboard/viewState.js';

test('complete periods cross leap days and year boundaries in UTC', () => {
  const now = new Date('2024-03-01T01:30:00Z');
  assert.deepEqual(relativeDates('last 7 days', now), ['2024-02-23', '2024-02-29']);
  assert.deepEqual(relativeDates('last month', now), ['2024-02-01', '2024-02-29']);
  assert.deepEqual(relativeDates('last quarter', now), ['2023-10-01', '2023-12-31']);
  assert.deepEqual(relativeDates('last 12 months', now), ['2023-03-01', '2024-02-29']);
  for (const name of DATE_RANGES) {
    assert.ok(validCondition('time', 'inDateRange', relativeDates(name, now)));
  }
  assert.equal(relativeDates('custom', now), null);
});

test('only offer operators for the dimension type', () => {
  assert.ok(operatorsFor('string').includes('contains'));
  assert.ok(!operatorsFor('time').includes('contains'));
  assert.ok(operatorsFor('number').includes('gte'));
  assert.ok(!operatorsFor('boolean').includes('gt'));
  assert.deepEqual(operatorsFor('constructor'), []);
});

test('relative periods follow the dashboard calendar on either side of midnight', () => {
  const instant = new Date('2026-03-31T20:00:00Z');
  assert.deepEqual(relativeDates('last month', instant, 'Asia/Dhaka'), ['2026-03-01', '2026-03-31']);
  assert.deepEqual(relativeDates('last month', instant, 'America/New_York'), ['2026-02-01', '2026-02-28']);
  assert.deepEqual(relativeDates('this quarter', instant, 'Asia/Dhaka'), ['2026-04-01', '2026-06-30']);
});
