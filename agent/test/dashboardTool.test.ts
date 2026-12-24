import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proposeDashboardChange } from '../src/dashboardTool.js';

const valid = { action: 'filter', target: 'sales.city', value: 'Paris' } as const;

function assertError(result: unknown): void {
  assert.equal(typeof result, 'object');
  assert.notEqual(result, null);
  assert.deepEqual(Object.keys(result as object), ['error']);
  assert.equal(typeof (result as { error: unknown }).error, 'string');
  assert.ok(((result as { error: string }).error).length > 0);
}

test('accepts each action and returns only the proposal', () => {
  for (const action of ['filter', 'time-grain', 'cross-filter'] as const) {
    assert.deepEqual(proposeDashboardChange({ ...valid, action }), { proposal: { ...valid, action } });
  }
  assert.deepEqual(
    proposeDashboardChange({ action: 'time-grain', target: '😀'.repeat(120), value: 'x'.repeat(120) }),
    { proposal: { action: 'time-grain', target: '😀'.repeat(120), value: 'x'.repeat(120) } },
  );
});

test('rejects malformed, extra, empty, non-printable and overlong inputs', () => {
  const invalid: unknown[] = [
    null, undefined, 'filter', [], {}, { ...valid, extra: true },
    { ...valid, action: 'FILTER' }, { ...valid, action: '' }, { ...valid, action: 1 },
    { ...valid, target: '' }, { ...valid, target: ' ' }, { ...valid, target: 1 }, { ...valid, target: '😀'.repeat(121) },
    { ...valid, value: '' }, { ...valid, value: '   ' }, { ...valid, value: null }, { ...valid, value: 'x'.repeat(121) },
    { action: 'filter', target: 'sales.city' },
    { ...valid, target: 'sales.\ncity' }, { ...valid, target: 'sales.\x00city' },
    { ...valid, value: 'Paris\t' }, { ...valid, value: 'Paris\x7f' }, { ...valid, value: 'Paris\x1f' },
  ];
  for (const input of invalid) assertError(proposeDashboardChange(input));
});
