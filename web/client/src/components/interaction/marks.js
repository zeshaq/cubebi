// What a click stands for (plan 2.4, C1): a mark, one plain object with raw values, never the text on the screen. Plain
// JavaScript with no imports, so that Node's test runner loads it as it is (tests/web/interaction-marks.test.mjs).
//
//   { view: 'sales',
//     parts: [{ member: 'sales.ordered_at', grain: 'month', value: '2026-11-01T00:00:00.000' },
//             { member: 'sales.channel', grain: null, value: 'Web' }],
//     measure: 'sales.revenue', value: '12345.60' }
//
// `parts` name the dimensions and periods, `measure` the clicked measure (null for a dimension), `value` is the clicked
// value itself, the one "Copy value" copies. A null is a value like any other.
//
// `copyOnly: true` stands on a mark that is no value of the data: the lump "Other", or a point of a chart that cannot say
// what it shows. It has no parts, and gives no pick, no filter and no drill. It is needed, because a mark without parts can
// also be a total (the number view of a report without groupings), whose rows can be shown.
//
// `query` is always the query that was SENT, never the answer's: only its lists say what is a value of the data. A column or a
// series that was worked out afterwards, such as plan 2.7's `sales.revenue~previous`, stands on the row of another period, so
// it can only be copied.
//
// `others` is optional: { [member]: label }, for Explore's "Other" (plan 2.7), which Cube's rows hold as if it were a value:
// { 'sales.channel': annotation.dimensions['sales.channel'].other }. Without it nothing is taken for a lump, so a real
// category called "Other" stays one.

// Cube leaves a key out, or gives null; a chart may mark a filled place with NaN.
const isNone = (value) => value === undefined || value === null || Number.isNaN(value);
const raw = (value) => (isNone(value) ? null : value);

/** The view of a member: 'sales' for 'sales.revenue'; null for what is no member's name. */
const viewOf = (member) => (typeof member === 'string' && member.includes('.') ? member.split('.')[0] : null);

const grouped = (query) => (query?.timeDimensions || []).filter((td) => td?.granularity);
const comparesPeriods = (query) => (query?.timeDimensions || []).some((td) => td?.compareDateRange);

/** The { member, grain } a column of the answer stands for ('sales.ordered_at.month', 'sales.channel'), or null. */
function fieldOf(query, key) {
  const td = grouped(query).find((t) => `${t.dimension}.${t.granularity}` === key);
  if (td) return { member: td.dimension, grain: td.granularity };
  return (query?.dimensions || []).includes(key) ? { member: key, grain: null } : null;
}

/** Every column of the answer that is no measure: grouped time fields first, then dimensions, as the table shows them. */
const groupingKeys = (query) => [
  ...new Set([...grouped(query).map((td) => `${td.dimension}.${td.granularity}`), ...(query?.dimensions || [])]),
];

const isMeasure = (query, key) => (query?.measures || []).includes(key);

const copyOnly = (measure, value) => ({ view: viewOf(measure), parts: [], measure: measure ?? null, value: raw(value), copyOnly: true });

/** A mark from its parts, or the copy-only one when a part is the lump that `others` names. */
function markOf(parts, measure, value, others) {
  const lump = parts.some((p) => p.grain === null && Object.hasOwn(others || {}, p.member)
    && !isNone(others[p.member]) && p.value === others[p.member]);
  if (lump) return copyOnly(measure, value);
  return { view: viewOf(measure ?? parts[0]?.member), parts, measure: measure ?? null, value: raw(value) };
}

/**
 * Whether a chart of this query can say what each point stands for. False with more than one grouped time field, since only
 * the first is on an axis, and with `compareDateRange`. A table shows every grouping in a column of its own, so there only
 * `compareDateRange` counts (markOfCell).
 */
export function isDrawnWhole(query) {
  return grouped(query).length <= 1 && !comparesPeriods(query);
}

/**
 * The mark of a point, bar or slice. `pivot` is describe()'s pivotConfig ({ x, y }), `rows` and `series` are the client
 * library's for it: rows[i].xValues beside pivot.x, series[i].yValues beside pivot.y, where 'measures' stands for the
 * measure's name. The two places are those in the lists handed in, so a caller that sorts them hands in the sorted lists.
 * The mark's value is what stands in the row; the library's chartPivot() has already made a number of it, and 0 of a null.
 * Null when there is no such place. A series whose measure the query did not ask for can only be copied.
 */
export function markOfPoint({ query, pivot, rows, series, others }, rowIndex, seriesIndex) {
  const row = rows?.[rowIndex];
  const line = series?.[seriesIndex];
  if (!row || !line) return null;
  let measure = null;
  const parts = [];
  const take = (keys, values) => (keys || []).forEach((key, i) => {
    if (key === 'measures') { measure = values?.[i] ?? null; return; }
    const field = fieldOf(query, key);
    if (field) parts.push({ ...field, value: raw(values?.[i]) });
  });
  take(pivot?.x, row.xValues);
  take(pivot?.y, line.yValues);
  const value = row[line.key];
  return isDrawnWhole(query) && isMeasure(query, measure) ? markOf(parts, measure, value, others) : copyOnly(measure, value);
}

/** The mark of a measure's figure in a row of the answer: every dimension and period of that row. */
function markOfFigure(query, measure, row, others) {
  const parts = groupingKeys(query).map((key) => ({ ...fieldOf(query, key), value: raw(row[key]) }));
  return markOf(parts, measure, row[measure], others);
}

/**
 * The mark of a table's cell. `column` is the column's key in a row of the answer ('sales.ordered_at.month'), `row` the
 * answer's own row. A cell of a dimension or a period stands for that field alone, one of a measure for every grouping of
 * its row. The query's lists decide which it is, never the type: `sales.discount_rate` is a number and a dimension. A
 * column in none of the lists (Semantic SQL, one that Explore worked out) can only be copied. Null when there is no row.
 */
export function markOfCell(query, column, row, others) {
  if (!row) return null;
  if (comparesPeriods(query)) return copyOnly(isMeasure(query, column) ? column : null, row[column]);
  if (isMeasure(query, column)) return markOfFigure(query, column, row, others);
  const field = fieldOf(query, column);
  if (!field) return copyOnly(null, row[column]);
  const value = raw(row[column]);
  return markOf([{ ...field, value }], null, value, others);
}

/**
 * The mark of a figure of the number view. `row` is the row of the answer the figure comes from; null when there is none (an
 * empty answer), since a mark of no row would stand for the rows without a value. A measure that the query did not ask for
 * can only be copied.
 */
export function markOfNumber(query, measure, row, others) {
  if (!row) return null;
  return isDrawnWhole(query) && isMeasure(query, measure) ? markOfFigure(query, measure, row, others) : copyOnly(measure, row[measure]);
}

/**
 * The mark of a donut's lumped slice, and of any other value that can only be copied. The caller knows the slice by its
 * place, never by the name "Other": a category may have that name.
 */
export function otherMark(measure, value) {
  return copyOnly(measure, value);
}

const sameValue = (a, b) => (isNone(a) || isNone(b) ? isNone(a) && isNone(b) : String(a) === String(b));
const samePart = (a, b) => a.member === b.member && (a.grain ?? null) === (b.grain ?? null) && sameValue(a.value, b.value);

/**
 * Whether two marks stand for the same thing: the same measure and the same parts with the same values, in any order. Null
 * and the empty text differ. The figure itself is not compared, so a mark is found again after the data changed; only
 * where it is all there is (a mark that can only be copied) it counts.
 */
export function sameMark(a, b) {
  if (!a || !b) return false;
  if ((a.measure ?? null) !== (b.measure ?? null) || Boolean(a.copyOnly) !== Boolean(b.copyOnly)) return false;
  if (a.copyOnly && !sameValue(a.value, b.value)) return false;
  return a.parts.length === b.parts.length
    && a.parts.every((p) => b.parts.some((q) => samePart(p, q)))
    && b.parts.every((p) => a.parts.some((q) => samePart(p, q)));
}
