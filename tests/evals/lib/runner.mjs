// Package 8b. Only the question and persona go to the answering model. The
// fixture id lets a stand-in select a response. Keep raw errors and judge text
// out of the run log, since either could contain data or credentials.
import { grade } from './grade.mjs';
import { adjudicate } from './judge.mjs';
import { score } from './score.mjs';

export async function runEvaluations({ questions, repetitions = 3, truth, ask, judge, reserve }) {
  if (!Number.isSafeInteger(repetitions) || repetitions < 1) throw new RangeError('Invalid repetitions');
  for (const [name, callback] of Object.entries({ reserve, truth, ask, judge })) {
    if (typeof callback !== 'function') throw new TypeError(`${name} must be a function`);
  }
  const runs = [];
  for (const question of questions) {
    const { id, expect, persona } = question;
    for (let repetition = 0; repetition < repetitions; repetition++) {
      // Never continue after a rejected reservation.
      await reserve();
      const run = { id, expect, repetition, exact: 'error', verdict: 'error' };
      let stage = 'truth';
      try {
        const results = await truth(question);
        stage = 'ask';
        const answer = await ask({ id, persona, question: question.question }, repetition);
        stage = 'grade';
        const exact = grade(question, results, answer);
        run.exact = exact.verdict;
        if (exact.verdict !== 'error') {
          stage = 'judge';
          run.verdict = await adjudicate({ question, results, answer, exact, judge });
        }
      } catch {
        // Record the failed stage below and carry on with the next case.
      }
      if (run.verdict === 'error') run.errorStage = stage;
      runs.push(run);
    }
  }
  return { runs, scores: score(runs) };
}
