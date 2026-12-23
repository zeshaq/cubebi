// The words for the codes of platform/migrations/0016_job_runs.sql: every reason, status, schedule state and kind in
// the migration has a sentence in web/client/src/components/jobReasons.js, and no code outside the migration is
// answered as if it were one. Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jobKind, jobReason, jobStatus } from '../../web/client/src/components/jobReasons.js';

const sql = readFileSync(new URL('../../platform/migrations/0016_job_runs.sql', import.meta.url), 'utf8');

// The quoted codes of one constraint's IN list, in order: from the constraint to the first `)` after its `IN (`.
function codesOf(constraint) {
  const at = sql.indexOf(`CONSTRAINT ${constraint} CHECK`);
  assert.notEqual(at, -1, `${constraint} not found in 0016_job_runs.sql`);
  const list = sql.slice(sql.indexOf('IN (', at) + 4, sql.indexOf(')', sql.indexOf('IN (', at)));
  const codes = [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.ok(codes.length > 0, `${constraint} read as an empty list`);
  return codes;
}

for (const [label, words, constraints] of [
  ['reason', jobReason, ['schedules_reason_check', 'job_runs_reason_check']],
  ['state', jobStatus, ['schedules_state_check', 'job_runs_status_check']],
  ['kind', jobKind, ['schedules_kind_check', 'job_runs_kind_check']],
]) {
  test(`every persisted job ${label} has distinct readable text`, () => {
    const codes = new Set(constraints.flatMap(codesOf));
    const labels = [...codes].map(words);
    assert.equal(new Set(labels).size, codes.size);
    for (const text of labels) {
      assert.doesNotMatch(text, /^Unknown/);
      assert.match(text, /[a-z]/);
    }
    for (const invalid of ['__proto__', 'toString', null, {}, 'unsupported']) {
      assert.match(words(invalid), /^(Unknown|No reason)/);
    }
  });
}
