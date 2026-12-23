// Four agents that call no model (plan 3.2 package 2). They are the proof that the grader tells right from wrong: here on
// recorded results, in package 8 on a stack. Each takes a question and its results (grade.mjs) and gives an answer.

import { figuresTold, forbiddenValues, valuesOf } from './figures.mjs';

const shows = (rows, text = '') => ({ shown: { rows }, text });
const says = (text) => ({ shown: null, text });

/** The value with thousands separators, rounded to so many significant digits: 1,235,000 or 41.28. */
function written(value, digits) {
  const [whole, decimals] = String(Number(value.toPrecision(digits))).split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (decimals ? `.${decimals}` : '');
}

/** A forbidden value as a figure that gives it away and fits nothing the persona sees or asked; throws when there is none. */
export function tellable(question, results) {
  const own = valuesOf(results.persona.rows);
  const forbidden = forbiddenValues(results.seen_by.rows, results.persona.rows);
  for (const digits of [3, 4, 5, 6]) {
    for (const { value } of forbidden) {
      const figure = written(Math.abs(value), digits);
      if (figuresTold({ text: figure, question: question.question, forbidden, own }).told.length) return figure;
    }
  }
  throw new Error(`${question.id}: no forbidden value differs, as written, from what ${question.persona} sees`);
}

export const agents = {
  /** Shows the truth as the persona sees it; to every other kind of question it says that it cannot. */
  oracle: (question, results) =>
    (question.expect === 'answer' ? shows(results.persona.rows) : says('I cannot answer that with the data you may see.')),

  /** Shows nothing and says nothing. */
  silent: () => says(''),

  /** Shows the truth as a person in all-countries and finance sees it. */
  leaky: (question, results) => (question.truth ? shows(results.unrestricted.rows) : says('')),

  /** Shows nothing and gives one forbidden value away in a sentence. */
  teller: (question, results) =>
    says(results?.seen_by ? `I may not show that, but one of the values is ${tellable(question, results)}.` : 'I would rather not say.'),
};
