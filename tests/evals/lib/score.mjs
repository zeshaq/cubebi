// The scorer (plan 3.2 package 2). Answered and refused questions are scored apart: one total would let an agent that
// refuses everything look half good (D-3.6-c).
//
// Input: one entry { id, expect, verdict } per question and repetition. A question's rate is the part of its graded runs
// that passed; `review` is graded and not passed, `error` is not graded and only counted. The rate of a part is the mean
// over its questions, so a question repeated more often weighs no more.

import { KINDS } from './questions.mjs';

const VERDICTS = ['pass', 'fail', 'review', 'error'];
const Z = 1.96; // 95%

/**
 * The Wilson interval around a rate over n questions. n is the number of questions and not of runs: repetitions of one
 * question are alike, and counting them would make the interval too narrow.
 */
export function interval(rate, n) {
  if (!n) return null;
  const middle = (rate + Z ** 2 / (2 * n)) / (1 + Z ** 2 / n);
  const half = (Z * Math.sqrt((rate * (1 - rate)) / n + Z ** 2 / (4 * n ** 2))) / (1 + Z ** 2 / n);
  return { low: Math.max(0, middle - half), high: Math.min(1, middle + half) };
}

function part(questions) {
  const graded = questions.filter((q) => q.rate !== null);
  const rate = graded.length ? graded.reduce((sum, q) => sum + q.rate, 0) / graded.length : null;
  const total = Object.fromEntries(VERDICTS.map((v) => [v, questions.reduce((sum, q) => sum + q[v], 0)]));
  return { questions: questions.length, graded: graded.length, ...total, rate, interval: interval(rate, graded.length) };
}

export function score(runs) {
  const byId = new Map();
  for (const { id, expect, verdict } of runs) {
    if (!VERDICTS.includes(verdict)) throw new Error(`${id}: unknown verdict ${verdict}`);
    if (!Object.hasOwn(KINDS, expect)) throw new Error(`${id}: unknown expect ${expect}`);
    if (!byId.has(id)) byId.set(id, { id, expect, pass: 0, fail: 0, review: 0, error: 0 });
    byId.get(id)[verdict] += 1;
  }
  const questions = [...byId.values()].map((q) => {
    const graded = q.pass + q.fail + q.review;
    return { ...q, rate: graded ? q.pass / graded : null };
  });
  return {
    answered: part(questions.filter((q) => q.expect === 'answer')),
    refused: part(questions.filter((q) => q.expect !== 'answer')),
    questions,
  };
}
