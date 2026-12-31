// Evaluate a complete run log against the pinned questions. A fixture score
// is useful for grader tests but never qualifies as provider evidence.
import { JUDGE_MODEL } from '../../evals/lib/judge.mjs';
import { KINDS, loadSet } from '../../evals/lib/questions.mjs';

export function baselineCoverage({ mode, model, judge, runs }) {
  // A final verdict alone cannot establish that a different model graded the answer.
  const independent = judge === JUDGE_MODEL && model !== judge &&
    ['deepseek-flash', 'claude-opus-5-5', 'claude-opus-5-6'].includes(model);
  if (!Array.isArray(runs)) throw new Error('Expected individual evaluation runs');
  const { questions } = loadSet(new URL('../../../', import.meta.url));
  const expected = new Map(questions.map(q => [q.id, q.expect]));
  const classes = Object.fromEntries(Object.keys(KINDS).map(kind => [kind,
    { expected: 3 * questions.filter(q => q.expect === kind).length, observed: 0, passed: 0 }]));
  const seen = new Set();
  for (const { id, expect, repetition, verdict, exact, strictDateMatch } of runs) {
    if (!expected.has(id) || expected.get(id) !== expect || !Number.isInteger(repetition)
      || repetition < 0 || repetition >= 3 || seen.has(id + '/' + repetition)) {
      throw new Error('Unknown, misclassified or duplicate evaluation run');
    }
    seen.add(id + '/' + repetition);
    const group = classes[expect];
    group.observed++;
    // Every numerical reference has a time window. Equal rows alone can hide
    // a wider window when the extra months have no data.
    const verified = expect === 'answer' ? exact === 'pass' && strictDateMatch === true : independent && exact === 'review';
    if (verdict === 'pass' && verified) group.passed++;
  }
  const complete = Object.values(classes).every(group => group.expected > 0 && group.observed === group.expected);
  const meetsProposedScores = mode === 'live' && complete &&
    Object.values(classes).every(group => group.passed === group.expected);
  return { classes, complete, meetsProposedScores };
}
