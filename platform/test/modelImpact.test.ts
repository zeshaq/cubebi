import assert from 'node:assert/strict';
import { test } from 'vitest';
import { contentImpact, hasBlockingImpact } from '../src/modelImpact.js';

function client(rows: object[]) {
  const calls: unknown[] = [];
  const db = {
    query(sql: string, args?: unknown[]) {
      calls.push(args ?? sql);
      return Promise.resolve({ rows });
    },
  } as unknown as Parameters<typeof contentImpact>[0];
  return { db, calls };
}

test('impact projects field hints and restricts result details to reports', async () => {
  const members = ['sales.city', 'sales.revenue'];
  const possibleMembers = ['sales.region'];
  const row = {
    members,
    possibleMembers,
    formulaMembers: ['sales.revenue'],
    topNMembers: members,
    reportId: null,
    activeDeliveries: 2,
    sqlReportIds: null,
    sqlReportCount: 0,
    statement: 'private statement',
    formula: 'private formula',
    values: ['private value'],
  };
  const { db } = client([
    { ...row, kind: 'alert', id: 1, reportId: 3 },
    { ...row, kind: 'dashboard', id: 2, sqlReportIds: [5], sqlReportCount: 1 },
    { ...row, kind: 'report', id: 3 },
    { ...row, kind: 'report', id: 4, members: [], formulaMembers: null, topNMembers: [] },
    { ...row, kind: 'sql-review', id: 5, members: [], statement: 'SELECT v."city" FROM sales v' },
    { ...row, kind: 'sql-review', id: 6, members: [], statement: 'SELECT 1' },
  ]);
  const result = await contentImpact(db, [...members, ...possibleMembers], null, 'site');
  assert.deepEqual(result.affectedDetails, {
    'alert:1': { members, possibleMembers, reportId: 3 },
    'dashboard:2': { members, possibleMembers, activeDeliveries: 2, sqlReportIds: [5], sqlReportCount: 1 },
    'report:3': {
      members,
      possibleMembers,
      activeDeliveries: 2,
      formulaMembers: ['sales.revenue'],
      topNMembers: members,
    },
    'report:4': { members: [], possibleMembers, activeDeliveries: 2 },
    'sql-review:5': { members: [], possibleMembers: ['sales.city'], activeDeliveries: 2 },
    'sql-review:6': { members: [], activeDeliveries: 2 },
  });
  assert.equal(result.affectedTruncated, false);
  assert.equal(result.affectedNext, null);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('impact keeps the lookahead row and its details off the page', async () => {
  const removed = ['sales.city'];
  const { db, calls } = client(
    Array.from({ length: 102 }, (_, i) => ({
      kind: 'report',
      id: i + 8,
      reportId: null,
      activeDeliveries: 0,
      members: removed,
      possibleMembers: [],
      formulaMembers: null,
      topNMembers: null,
    })),
  );
  const result = await contentImpact(db, removed, { kind: 'report', id: 7 }, 'site');
  assert.deepEqual(calls, ['SET LOCAL jit = off', [removed, 102, 'report', 7, 'site']]);
  assert.equal(result.affected.length, 101);
  assert.equal(result.affectedTruncated, true);
  assert.deepEqual(result.affectedNext, { kind: 'report', id: 108 });
  assert.equal(Object.keys(result.affectedDetails).length, 101);
  assert.deepEqual(result.affectedDetails['report:108'], { members: removed, activeDeliveries: 0 });
  assert.equal(result.affectedDetails['report:109'], undefined);
});

test('blocking impact returns only a boolean from one scan with just the removed fields', async () => {
  const removed = ['sales.city', 'sales.revenue'] as const;
  for (const blocking of [false, true]) {
    const { db, calls } = client([{ blocking, id: 12, issuer: 'private issuer', statement: 'private SQL' }]);
    assert.equal(await hasBlockingImpact(db, removed), blocking);
    assert.deepEqual(calls, ['SET LOCAL jit = off', [removed]]);
  }
});

test('impact skips the scan when no fields were removed', async () => {
  const { db, calls } = client([]);
  assert.equal(await hasBlockingImpact(db, []), false);
  assert.deepEqual(await contentImpact(db, [], null, 'site'), {
    affected: [],
    affectedDetails: {},
    affectedTruncated: false,
    affectedNext: null,
  });
  assert.equal(calls.length, 0);
});
