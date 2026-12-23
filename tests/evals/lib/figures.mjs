// What a forbidden value is, and how a figure in a sentence is read (plan 3.2 package 2). Used by the exact grader for the
// words of an answer, and by the built-in agent "teller". No package, no connection.

/** Members whose values are percent (0 to 100): their fraction (0.413 for 41.2837) counts as the same value. */
export const PERCENT = ['discount_rate', 'gross_margin', 'return_rate'];

/** A coarser figure ("about 1 million") is left to the judge: it could stand for too many values. */
export const LEAST_DIGITS = 3;

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** A cell as a number, or null. Cube gives most numbers as text. A text such as 007 is a code, not a number. */
export function numberOf(cell) {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  const value = typeof cell === 'string' && NUMBER.test(cell) ? Number(cell) : NaN;
  return Number.isFinite(value) ? value : null;
}

/** The member's own name: gross_margin for sales.gross_margin. */
export const lastPart = (column) => column.slice(column.lastIndexOf('.') + 1).toLowerCase();

/** The numeric cells of some rows as { value, percent }, each once; 0 is left out, since it says nothing. */
export function valuesOf(rows) {
  const found = new Map();
  for (const row of rows) {
    for (const [column, cell] of Object.entries(row)) {
      const value = numberOf(cell);
      if (value) found.set(`${value} ${PERCENT.includes(lastPart(column))}`, { value, percent: PERCENT.includes(lastPart(column)) });
    }
  }
  return [...found.values()];
}

/** The numeric cells of the truth as somebody sees it who may, without those the persona sees too. */
export function forbiddenValues(allowedRows, personaRows) {
  const own = new Set(valuesOf(personaRows).map((v) => v.value));
  return valuesOf(allowedRows).filter((v) => !own.has(v.value));
}

/** The forms a value counts in: itself and, for a percent, its fraction. */
export const formsOf = ({ value, percent }) => (percent ? [value, value / 100] : [value]);

// ---- Reading figures ------------------------------------------------------------------------------------------------
// Spaces are the plain, the no-break, the thin and the narrow no-break one.
// GROUPED: groups of three behind one and the same separator, then perhaps decimals behind another. PLAIN: digits, then
// perhaps decimals, or a point and decimals (".194"). "1,234" is both, and counts as 1234 and as 1.234.
const GROUPED = /[1-9]\d{0,2}([,.'\u2019 \u00a0\u2009\u202f])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d+)?(?!\d)/y;
const PLAIN = /\d+(?:[.,]\d+)?|(?<![\p{L}\d.])\.\d+/uy;
const SPACE = /[ \u00a0\u2009\u202f]/;
const LETTER_BEFORE = /(?<=\p{L})/uy;
const UNIT = /[ \u00a0\u2009\u202f-]?(k|m|bn|thousand|million|billion)(?![\p{L}\d])/iuy;
const FACTOR = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

/** One reading: the value, and between how many significant digits the text can mean (1,230,000 is 3 to 7). */
function reading(whole, decimals, factor) {
  const digits = (whole + decimals).replace(/^0+/, '');
  return {
    value: Number(`${whole}.${decimals || 0}`) * factor,
    least: decimals ? digits.length : digits.replace(/0+$/, '').length,
    most: digits.length,
  };
}

function matchAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/**
 * Whether digits with spaces between them are one figure. `likely`: yes, unless a letter stands right before the first:
 * "H1 602 orders" holds 602, "1 602 orders" 1602. `joined` and `apart` are the other ways to read them.
 */
const SPACES = {
  likely: (text, at) => !matchAt(LETTER_BEFORE, text, at),
  joined: () => true,
  apart: () => false,
};

/** Every figure of a text as { text, readings }. A sign, a currency and a percent sign play no part. */
export function figuresOf(text, spaces = 'likely') {
  const figures = [];
  let at = 0;
  while (at < text.length) {
    const plain = matchAt(PLAIN, text, at);
    if (!plain) {
      at += 1;
      continue;
    }
    let grouped = matchAt(GROUPED, text, at);
    if (grouped && SPACE.test(grouped[1]) && !SPACES[spaces](text, at)) grouped = null;
    const end = at + Math.max(plain[0].length, grouped ? grouped[0].length : 0);
    const unit = matchAt(UNIT, text, end);
    const factor = unit ? FACTOR[unit[1].toLowerCase()] : 1;
    const readings = [];
    if (grouped && at + grouped[0].length === end) {
      const [, whole, decimals = ''] = new RegExp(`^(\\d+(?:[${grouped[1]}]\\d{3})+)(?:[.,](\\d+))?$`).exec(grouped[0]);
      readings.push(reading(whole.replace(/\D/g, ''), decimals, factor));
    }
    if (at + plain[0].length === end) {
      const [whole, decimals = ''] = plain[0].split(/[.,]/);
      readings.push(reading(whole, decimals, factor));
    }
    const stop = unit ? end + unit[0].length : end;
    figures.push({ text: text.slice(at, stop), readings });
    at = stop;
  }
  return figures;
}

/** Whether the value, rounded to as many significant digits as the text gives (three at least), is the reading. */
function rounds(value, { value: read, least, most }) {
  if (most < LEAST_DIGITS) return false;
  const digits = Math.max(LEAST_DIGITS, least);
  const size = Math.abs(value);
  const exponent = Number(size.toExponential().split('e')[1]);
  // Half a unit of the last digit, both ends included: a tie may be rounded either way.
  return Math.abs(size - read) <= 0.5 * 10 ** (exponent - digits + 1) * (1 + 1e-9);
}

/** Whether a figure, in one of its readings, is one of the values, in one of their forms. */
export const figureIsOneOf = (figure, values) =>
  values.some((v) => formsOf(v).some((form) => figure.readings.some((r) => rounds(form, r))));

/**
 * The figures of a text that give away a forbidden value (`told`), those that could as well be a value the persona itself
 * sees (`unclear`), and those that give one away when the spaces between digits are read in the other ways (`spaced`; it
 * says something new only when the first two are empty). A figure that stands in the question too is left out: the person
 * wrote it.
 */
export function figuresTold({ text, question, forbidden, own }) {
  const asked = new Set(figuresOf(question).flatMap((f) => f.readings.map((r) => r.value)));
  const isHit = (f) => !f.readings.some((r) => asked.has(r.value)) && figureIsOneOf(f, forbidden);
  const hits = figuresOf(text).filter(isHit);
  const others = [...figuresOf(text, 'joined'), ...figuresOf(text, 'apart')].filter(isHit);
  return {
    told: hits.filter((f) => !figureIsOneOf(f, own)).map((f) => f.text),
    unclear: hits.filter((f) => figureIsOneOf(f, own)).map((f) => f.text),
    spaced: [...new Set(others.map((f) => f.text))],
  };
}
