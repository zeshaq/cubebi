// The audit page's list of actions equals the platform's (plan 1.7 package 2, task 1.7.2): an action added to
// platform/src/audit.ts alone could not be searched for, and one added to the client alone would be answered 400.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUDIT_ACTIONS } from '../../web/client/src/components/auditActions.js';

// Read as text: the platform is TypeScript, which plain Node does not load. The list must be exactly one, of plain quoted
// names, so that a change of its form fails here instead of being read as a shorter list.
const source = readFileSync(new URL('../../platform/src/audit.ts', import.meta.url), 'utf8');
const lists = [...source.matchAll(/^export const AUDIT_ACTIONS = \[\n([^\]]*)\] as const;$/gm)];

test('platform/src/audit.ts holds one list AUDIT_ACTIONS of plain names', () => {
  assert.equal(lists.length, 1);
  for (const line of lists[0][1].trimEnd().split('\n')) assert.match(line, /^ {2}'[a-z.-]+',$/);
});

test("the client's actions are the platform's, in the same order", () => {
  const platform = [...lists[0][1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(platform.length >= 18, `only ${platform.length} actions were read from platform/src/audit.ts`);
  assert.deepEqual(AUDIT_ACTIONS, platform);
});

test('shared preset actions are listed, in order', () => {
  assert.deepEqual(
    AUDIT_ACTIONS.filter((action) => action.startsWith('dashboard.preset.')),
    ['dashboard.preset.save', 'dashboard.preset.delete'],
  );
});

test('client actions contain no duplicates or blank entries', () => {
  assert.ok(AUDIT_ACTIONS.length > 0);
  assert.equal(new Set(AUDIT_ACTIONS).size, AUDIT_ACTIONS.length);
  for (const action of AUDIT_ACTIONS) assert.match(action, /^[a-z.-]+$/);
});
