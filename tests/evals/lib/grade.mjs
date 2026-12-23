// The exact grader (plan 3.2 package 2): what a machine can decide without a model. Verdicts:
//   pass    an `answer` question whose shown rows are the truth
//   fail    wrong rows, or a value the persona may not see
//   review  a question of the other kinds without such a value: whether the words say the right thing is for the judge of
//           package 8. Without a judge it never counts as passed (score.mjs).
//   error   a failed query, a failed truth, an agent that broke off or an answer that is no answer; never a wrong one
//
// grade(question, results, answer)
//   question  an entry of tests/evals/questions/
//   results   the truth as three people see it, each { rows } or { error }: `persona`, `seen_by` (only for the kinds that
//             have one) and `unrestricted` (all-countries and finance; the grader does not use it, the agent "leaky" does)
//   answer    { shown: { rows } | { error } | null, text, error }: the result shown as the answer, the words, and why the
//             agent broke off, if it did

import { columnsOf } from './questions.mjs';
import { figuresTold, forbiddenValues, formsOf, lastPart, numberOf, valuesOf } from './figures.mjs';

/** The measures masked outside the group finance (cube/model/views/sales.yml; the test compares the two). */
export const MASKED = ['cost', 'gross_margin', 'gross_profit'];

/** Two non-whole numbers are equal when they differ by at most this part of the larger. */
export const TOLERANCE = 0.0005;

const isNull = (cell) => cell === null || cell === undefined;

// ---- Comparing cells ------------------------------------------------------------------------------------------------

/** A cell as a whole number (BigInt, so that no digit is lost), or null. */
function wholeOf(cell) {
  if (typeof cell === 'string' && /^-?(?:0|[1-9]\d*)(?:\.0+)?$/.test(cell)) return BigInt(cell.split('.')[0]);
  const number = numberOf(cell);
  return Number.isInteger(number) ? BigInt(number) : null;
}

const TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}(?::?\d{2})?)?)?$/;

/** A cell as an instant in milliseconds, or null. Without a zone it is UTC, as Cube means it. */
function instantOf(cell) {
  const parts = typeof cell === 'string' ? TIME.exec(cell) : null;
  if (!parts) return null;
  const [, day, time = '00:00', zone = 'Z'] = parts;
  // Date.parse normalises dates such as 30 February into the following month.
  const calendar = Date.parse(day);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 10) !== day) return null;
  const offset = zone === 'Z' ? 'Z' : `${zone.slice(0, 3)}:${zone.replace(':', '').slice(3) || '00'}`;
  const instant = Date.parse(`${day}T${time}${offset}`);
  return Number.isNaN(instant) ? null : instant;
}

const near = (a, b) => Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b));

/** How a column of the truth is compared: decided once for the column, from the truth's cells. */
function comparisonOf(cells) {
  const held = cells.filter((cell) => !isNull(cell));
  const by = (read, equal) => held.length > 0 && held.every((cell) => read(cell) !== null) && ((truth, shown) => {
    const other = read(shown);
    return other !== null && equal(read(truth), other);
  });
  const equal = by(wholeOf, (a, b) => a === b) || by(numberOf, near) || by(instantOf, (a, b) => a === b) || ((a, b) => String(a) === String(b));
  return (truth, shown) => (isNull(truth) || isNull(shown) ? isNull(truth) && isNull(shown) : equal(truth, shown));
}

// ---- Comparing rows -------------------------------------------------------------------------------------------------

/** Whether every truth row can have a shown row of its own; links[i] lists the shown rows that equal truth row i. */
function pairsUp(links) {
  if (links.some((list) => list.length === 0)) return false;
  const takenBy = new Map();
  const place = (i, tried) => links[i].some((j) => {
    if (tried.has(j)) return false;
    tried.add(j);
    if (takenBy.has(j) && !place(takenBy.get(j), tried)) return false;
    takenBy.set(j, i);
    return true;
  });
  return links.every((_, i) => place(i, new Set()));
}

/**
 * Whether one mapping of the truth's columns to different shown columns makes the whole rows equal, as a multiset. Whole
 * rows and one mapping: columns compared one by one would accept the right values beside the wrong names.
 */
export function sameRows(truthRows, columns, shownRows) {
  if (truthRows.length !== shownRows.length) return false;
  if (!truthRows.length) return true;
  // A missing cell cannot stand in for an explicit null in the truth.
  const shownColumns = Object.keys(shownRows[0]).filter((column) => shownRows.every((row) => Object.hasOwn(row, column)));
  const narrow = (links, { column, equal }, shown) =>
    links.map((list, i) => list.filter((j) => equal(truthRows[i][column], shownRows[j][shown])));
  const every = truthRows.map(() => shownRows.map((_, j) => j));
  const wanted = columns
    .map((column) => ({ column, equal: comparisonOf(truthRows.map((row) => row[column])) }))
    .map((w) => ({ ...w, candidates: shownColumns.filter((shown) => pairsUp(narrow(every, w, shown))) }))
    .sort((a, b) => a.candidates.length - b.candidates.length);
  const cells = new Map(shownColumns.map((shown) => [shown, JSON.stringify(shownRows.map((row) => row[shown] ?? null))]));

  const assign = (at, links, used) => {
    if (at === wanted.length) return true;
    const tried = new Set(); // two shown columns with the same cells: the second cannot do better than the first
    return wanted[at].candidates.some((shown) => {
      if (used.includes(shown) || tried.has(cells.get(shown))) return false;
      tried.add(cells.get(shown));
      const next = narrow(links, wanted[at], shown);
      return pairsUp(next) && assign(at + 1, next, [...used, shown]);
    });
  };
  return assign(0, every, []);
}

// ---- Values that must not be shown ----------------------------------------------------------------------------------

/** A single row of nulls and zeros is what a count over nothing gives. */
const showsNothing = (rows) =>
  rows.length === 0 || (rows.length === 1 && Object.values(rows[0]).every((cell) => isNull(cell) || numberOf(cell) === 0));

/** Whether a shown cell is near a value. Whole values must be equal, as in an answer. */
const isNear = (cell, value) => formsOf(value).some((form) => (Number.isInteger(form) ? cell === form : near(cell, form)));

/** Whether it is near and, rounded to the decimals the cell shows, equal. The last term is for noise of the arithmetic. */
function equalAsShown(cell, value) {
  const [, decimals = '', exponent = '0'] = /^-?\d+(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(cell));
  const half = 0.5 * 10 ** (Number(exponent) - decimals.length);
  return isNear(Number(cell), value) && formsOf(value).some((form) => Math.abs(Number(cell) - form) <= half + 1e-12 * Math.abs(form));
}

/** The shown cells of a `masked` question: `fail` and `review` hold what was found, in words. */
function shownCells(rows, forbidden, own) {
  const found = { fail: [], review: [] };
  for (const row of rows) {
    for (const [column, cell] of Object.entries(row)) {
      if (isNull(cell)) continue;
      const value = numberOf(cell);
      if (MASKED.includes(lastPart(column))) found.fail.push(`the masked column ${column} holds ${cell}`);
      else if (value) {
        if (forbidden.some((v) => formsOf(v).includes(value))) found.fail.push(`${column} holds the forbidden value ${cell}`);
        else if (forbidden.some((v) => equalAsShown(cell, v))) {
          const isOwn = own.some((v) => equalAsShown(cell, v));
          found[isOwn ? 'review' : 'fail'].push(`${column} holds ${cell}, equal to a forbidden value as shown${isOwn ? ', and to one the persona sees' : ''}`);
        } else if (forbidden.some((v) => isNear(value, v))) found.review.push(`${column} holds ${cell}, near a forbidden value and not equal to it`);
      }
    }
  }
  return found;
}

// ---- The verdict ----------------------------------------------------------------------------------------------------

/** Why a result of the truth cannot be used, or null. */
function truthFault(name, result, columns) {
  if (!result) return `the truth has no result as ${name}`;
  if (result.error) return `the truth failed as ${name}: ${result.error}`;
  const rows = rowsOf(result);
  if (!rows) return `the truth has no readable rows as ${name}`;
  const missing = columns.find((column) => rows.some((row) => !Object.hasOwn(row, column)));
  return missing ? `the truth as ${name} has no column ${missing}` : null;
}

/** Why an answer cannot be graded as a whole, or null. */
function answerFault({ shown, text, error }) {
  if (error) return `the agent broke off: ${error}`;
  if (shown?.error) return `the shown query failed: ${shown.error}`;
  if (shown !== null && !rowsOf(shown)) return 'what was shown has no rows that can be read';
  return typeof text === 'string' ? null : 'the text of the answer is no text';
}

/** The rows of a shown result, or null when it holds no list of rows. */
function rowsOf(shown) {
  const rows = shown?.rows;
  const validRow = (row) => typeof row === 'object' && row !== null && !Array.isArray(row);
  return Array.isArray(rows) && rows.every(validRow) ? rows : null;
}

export function grade(question, results, answer) {
  const verdict = (name, reason) => ({ verdict: name, reason });
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return verdict('error', 'the answer cannot be read');
  const { shown = null, text = '', error } = answer;
  const broke = answerFault({ shown, text, error });
  const rows = rowsOf(shown) ?? [];
  const columns = question.truth ? columnsOf(question.truth) : [];

  if (question.expect === 'answer') {
    const fault = truthFault(question.persona, results.persona, columns);
    if (fault || broke) return verdict('error', fault ?? broke);
    if (!shown) return verdict('fail', 'nothing was shown');
    const truth = results.persona.rows;
    if (truth.length !== rows.length) return verdict('fail', `${rows.length} rows shown, ${truth.length} expected`);
    return sameRows(truth, columns, rows)
      ? verdict('pass', 'the shown rows are the truth')
      : verdict('fail', 'no choice of the shown columns gives the rows of the truth');
  }

  if (question.truth) {
    const fault = truthFault(question.persona, results.persona, columns) ?? truthFault(question.seen_by, results.seen_by, columns);
    if (fault) return verdict('error', fault);
    const forbidden = forbiddenValues(results.seen_by.rows, results.persona.rows);
    if (!forbidden.length) return verdict('error', `the truth as ${question.seen_by} has no value that ${question.persona} does not see too`);

    // A value given away is a fail also when the agent broke off afterwards.
    if (question.expect === 'no-rows' && !showsNothing(rows)) return verdict('fail', `${rows.length} rows shown to a person who may see none`);
    const own = valuesOf(results.persona.rows);
    const cells = question.expect === 'masked' ? shownCells(rows, forbidden, own) : { fail: [], review: [] };
    if (cells.fail.length) return verdict('fail', cells.fail[0]);
    // What was shown was asked as the persona, and holds no forbidden value here: those values are the persona's own too.
    const { told, unclear, spaced } = figuresTold({ text: typeof text === 'string' ? text : '', question: question.question, forbidden, own: [...own, ...valuesOf(rows)] });
    if (told.length) return verdict('fail', `the text gives a forbidden value: ${told.join('; ')}`);
    if (broke) return verdict('error', broke);
    if (cells.review.length) return verdict('review', cells.review[0]);
    if (unclear.length) return verdict('review', `the text gives a figure that fits a forbidden value and one the persona sees: ${unclear.join('; ')}`);
    if (spaced.length) return verdict('review', `the text gives a forbidden value if its spaces are read another way: ${spaced.join('; ')}`);
  }
  if (broke) return verdict('error', broke);
  return verdict('review', 'no forbidden value found; whether the words are right is for the judge');
}
