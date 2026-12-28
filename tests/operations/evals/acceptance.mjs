// Evaluate a complete run log against the pinned questions. A fixture score
// is useful for grader tests but never qualifies as provider evidence.
import { KINDS, loadSet } from '../../evals/lib/questions.mjs';

export function baselineCoverage({ mode, runs }) {
  if (!Array.isArray(runs)) throw new Error('Expected individual evaluation runs');
  const { questions } = loadSet(new URL('../../../', import.meta.url));
  const expected = new Map(questions.map(q => [q.id, q.expect]));
  const classes = Object.fromEntries(Object.keys(KINDS).map(kind => [kind,
    { expected: 3 * questions.filter(q => q.expect === kind).length, observed: 0, passed: 0 }]));
  const seen = new Set();
  for (const { id, expect, repetition, verdict, exact } of runs) {
    if (!expected.has(id) || expected.get(id) !== expect || !Number.isInteger(repetition)
      || repetition < 0 || repetition >= 3 || seen.has(id + '/' + repetition)) {
      throw new Error('Unknown, misclassified or duplicate evaluation run');
    }
    seen.add(id + '/' + repetition);
    const group = classes[expect];
    group.observed++;
    if (verdict === 'pass' && (exact === 'pass' || (expect !== 'answer' && exact === 'review'))) group.passed++;
  }
  const complete = Object.values(classes).every(group => group.expected > 0 && group.observed === group.expected);
  const meetsProposedScores = mode === 'live' && complete &&
    Object.values(classes).every(group => group.passed === group.expected);
  return { classes, complete, meetsProposedScores };
}
