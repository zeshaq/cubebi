import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkRecord } from '../operations/evals/openai-record.mjs';

const saved = JSON.parse(readFileSync(new URL('../../docs/history/evals/openai.json', import.meta.url), 'utf8'));
const reviewed = r => r.runs.filter(run => run.expect !== 'answer');

test('standalone results must match the source and meet every class target', () => {
  assert.equal(checkRecord(saved, saved.sourceId).meetsProposedScores, true);
  assert.throws(() => checkRecord(saved, '0'.repeat(64)), /fresh standalone measurement/);
});

for (const [name, change] of Object.entries({
  'private fields': r => { r.runs[0].sql = 'private'; },
  rehearsal: r => { r.mode = 'fixture'; },
  missing: r => r.runs.pop(),
  duplicate: r => { r.runs[0] = r.runs[1]; },
  misclassified: r => { r.runs[0].expect = 'other'; },
  date: r => { r.runs.find(run => run.expect === 'answer').strictDateMatch = false; },
  failed: r => { reviewed(r)[0].verdict = 'fail'; },
  'judge reuse': r => { reviewed(r)[0].judgeCallId = reviewed(r)[1].judgeCallId; },
  'self grading': r => { reviewed(r)[0].judgeModel = r.model; },
  'unpriced call': r => { r.usage[r.model].nanoUsd--; },
  'missing review': r => { r.usage[r.judge].calls--; },
  'wrong fixture': r => { r.loads--; },
  summary: r => { r.coverage.classes.answer.passed--; },
  'time reversal': r => { r.ended = r.started; },
})) {
  test('standalone evidence rejects ' + name, () => {
    const changed = structuredClone(saved);
    change(changed);
    assert.throws(() => checkRecord(changed, saved.sourceId));
  });
}
