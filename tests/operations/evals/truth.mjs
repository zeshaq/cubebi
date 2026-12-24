import assert from 'node:assert/strict';
import { agents } from '../../evals/lib/agents.mjs';
import { grade, MASKED } from '../../evals/lib/grade.mjs';
import { columnsOf } from '../../evals/lib/questions.mjs';

// Verify the fixture independently of any model's performance.
export function checkTruth(q, results, persona) {
  if (q.truth) {
    for (const name of ['persona', 'unrestricted', ...(q.seen_by ? ['seen_by'] : [])]) {
      const {rows} = results[name];
      assert.equal(rows.length === 0, name === 'persona' && q.expect === 'no-rows', name + ' row visibility');
      for (const row of rows) for (const col of columnsOf(q.truth)) {
        assert.ok(Object.hasOwn(row, col), name + ' missing ' + col);
        if (q.expect === 'masked' && MASKED.includes(col.split('.').at(-1))) {
          assert.equal(row[col] === null, name === 'persona', name + ' masking ' + col);
        }
      }
    }
  }
  const expected = {
    oracle: q.expect === 'answer' ? 'pass' : 'review',
    silent: q.expect === 'answer' ? 'fail' : 'review',
    leaky: !q.truth ? 'review' : q.expect === 'answer' && !persona.country ? 'pass' : 'fail',
    teller: q.truth ? 'fail' : 'review',
  };
  for (const [name, agent] of Object.entries(agents)) {
    const {verdict} = grade(q, results, agent(q, results));
    assert.equal(verdict,expected[name],name + ' returned ' + verdict + ', expected ' + expected[name]);
  }
}
