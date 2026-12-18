// Explore's query and its rules as data (plan 2.0 package 4, task 2.0.4). Plain JavaScript with no imports, so that Node's
// test runner loads it as it is (tests/web/explore-query.test.mjs).
//
// The builder's state is a query in the builder's shape: { measures, dimensions, timeDimensions, filters, order, limit }
// (normalize). toCubeQuery turns it into the query that is run and, once the person changed a field, stored. The field
// toggle, the time setter and the filter, sort and limit setters were closures over the page's state before this package;
// here they are pure functions of the query, and the same choices give the same query, byte for byte, as before (the
// tests hold the bytes the client of commit 68c44f9 sent).
//
// Saving changes only what the person changed (pattern 8 of plan 2.0, step 2 of package 4): a saved chart whose fields,
// time settings, filters, sort and row limit are as loaded stores its query as loaded (queryToStore), whatever its shape
// (no row limit, `segments`, `timezone`, …); only a change to them stores the query in the builder's shape, with the row
// limit 500 when it had none. Whether something changed is decided after the same normalising on both sides
// (queryChanged), so opening a chart and changing nothing never marks it.

export const OPERATORS = {
  string: [['equals', 'is'], ['notEquals', 'is not'], ['contains', 'contains'], ['notContains', 'does not contain'], ['set', 'is set'], ['notSet', 'is not set']],
  number: [['equals', '='], ['notEquals', '≠'], ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['set', 'is set'], ['notSet', 'is not set']],
};
const NO_VALUE_OPS = new Set(['set', 'notSet']);
export const DEFAULT_LIMIT = 500;

/** Whether a filter operator takes no value ("is set", "is not set"). */
export function noValue(operator) {
  return NO_VALUE_OPS.has(operator);
}

/** The empty builder query (a new object each time). */
export function emptyQuery() {
  return { measures: [], dimensions: [], timeDimensions: [], filters: [], order: {}, limit: DEFAULT_LIMIT };
}

const list = (value) => (Array.isArray(value) ? value : []);

/** A stored order as the builder's object: { member: 'asc' | 'desc' }. Cube's array form [[member, dir], …] is read too. */
function orderObject(order) {
  if (Array.isArray(order)) {
    const out = {};
    for (const entry of order) if (Array.isArray(entry) && typeof entry[0] === 'string') out[entry[0]] = entry[1];
    return out;
  }
  return order && typeof order === 'object' ? order : {};
}

/**
 * A stored query in the builder's shape (as before: every key of the stored query is kept, the missing lists are empty,
 * a missing row limit is 500). Lists that are not lists are read as empty, and an order in Cube's array form as the
 * builder's object, so that no stored shape breaks the page.
 */
export function normalize(q) {
  const src = q && typeof q === 'object' ? q : {};
  return {
    ...emptyQuery(),
    ...src,
    measures: list(src.measures),
    dimensions: list(src.dimensions),
    timeDimensions: list(src.timeDimensions),
    filters: list(src.filters),
    order: orderObject(src.order),
  };
}

/** The query that is run and saved: the builder's bits stripped (as before, byte for byte). */
export function toCubeQuery(q) {
  const out = { measures: q.measures, dimensions: q.dimensions, timeDimensions: q.timeDimensions, limit: Number(q.limit) || DEFAULT_LIMIT };
  const filters = q.filters.filter((f) => f.member && f.operator && (NO_VALUE_OPS.has(f.operator) || f.values?.length));
  if (filters.length) out.filters = filters;
  if (Object.keys(q.order).length) out.order = q.order;
  return out;
}

/** Chooses or unchooses a measure or dimension (key 'measures' or 'dimensions'); unchoosing drops its sort. */
export function toggleMember(q, key, name) {
  const items = q[key].includes(name) ? q[key].filter((x) => x !== name) : [...q[key], name];
  const order = { ...q.order };
  if (!items.includes(name)) delete order[name];
  return { ...q, [key]: items, order };
}

/**
 * Sets the time field, its grouping or its date range (patch: { dimension }, { granularity } or { dateRange }). With no
 * time field yet, `fallback` is the field the patch applies to. Choosing another field keeps the grouping and the date
 * range; an empty field leaves none; an empty grouping or date range is dropped.
 */
export function setTime(q, patch, fallback) {
  const cur = q.timeDimensions[0] || { dimension: fallback };
  const next = { ...cur, ...patch };
  if (!next.dimension) return { ...q, timeDimensions: [] };
  if (!next.granularity) delete next.granularity;
  if (!next.dateRange) delete next.dateRange;
  return { ...q, timeDimensions: [next] };
}

/** The date range a "Custom…" choice starts with: the last 30 days, as UTC dates, from the clock `now` (milliseconds). */
export function customRange(now) {
  return [new Date(now - 864e5 * 30).toISOString().slice(0, 10), new Date(now).toISOString().slice(0, 10)];
}

/** Adds a filter row on `member` (the view's first dimension), operator "is", no value. */
export function addFilter(q, member) {
  return { ...q, filters: [...q.filters, { member, operator: 'equals', values: [] }] };
}

/** Changes one filter row. */
export function updateFilter(q, index, patch) {
  return { ...q, filters: q.filters.map((x, j) => (j === index ? { ...x, ...patch } : x)) };
}

/** Removes one filter row. */
export function removeFilter(q, index) {
  return { ...q, filters: q.filters.filter((_, j) => j !== index) };
}

/** The values typed into a filter's value field ("a, b" gives ["a", "b"]). */
export function filterValues(text) {
  return String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** The sort as [member, direction]; ['', 'desc'] when there is none. */
export function sortEntry(q) {
  return Object.entries(q.order)[0] || ['', 'desc'];
}

/** Sorts by a member (keeping the direction), or by nothing (''). */
export function setSortMember(q, member) {
  return { ...q, order: member ? { [member]: sortEntry(q)[1] } : {} };
}

/** Changes the sort's direction. */
export function setSortDirection(q, direction) {
  return { ...q, order: { [sortEntry(q)[0]]: direction } };
}

/** Sets the row limit as typed. */
export function setLimit(q, value) {
  return { ...q, limit: value };
}

/** The members the sort can use: the chosen measures and dimensions, and the time field when it is grouped. */
export function sortable(q) {
  const td = q.timeDimensions[0];
  return [...q.measures, ...q.dimensions, ...(td?.granularity ? [td.dimension] : [])];
}

/**
 * The options of a select over `names` (member names) holding `current`: the names, and `current` as an option of its
 * own when it is set and not among them, so that the select shows the member the query holds and never another one in
 * its place. Answers [{ name, known }].
 */
export function withCurrent(names, current) {
  const out = names.map((name) => ({ name, known: true }));
  if (current && !names.includes(current)) out.push({ name: current, known: false });
  return out;
}

/** Whether the query holds anything a view switch would clear: a field, a time field, a filter or a sort. */
export function holdsChoices(q) {
  return q.measures.length > 0 || q.dimensions.length > 0 || q.timeDimensions.length > 0 || q.filters.length > 0
    || Object.keys(q.order).length > 0;
}

// ---- Saved and unsaved -----------------------------------------------------------------------------------------------

/** A JSON text with every object's keys in order, so that two queries are compared by content, not by key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Whether two queries are the same (by content; arrays in order). */
export function sameQuery(a, b) {
  return canonical(a) === canonical(b);
}

/** Whether the builder's query differs from a stored one, both read through the same normalising. */
export function queryChanged(stored, q) {
  return !sameQuery(toCubeQuery(normalize(stored)), toCubeQuery(q));
}

/**
 * The query a save stores: for a saved chart (`stored` is its query as loaded or last saved), that query as it is, unless
 * the person changed the fields, time settings, filters, sort or row limit; then, and for a new chart (`stored` null),
 * the builder's query.
 */
export function queryToStore(stored, q) {
  if (stored && !queryChanged(stored, q)) return stored;
  return toCubeQuery(q);
}

/**
 * What differs between the chart as last saved ({ name, query, viz }) and the screen ({ name, q, type }): the name
 * (trimmed on both sides), the query, the type. `any` is true when one does.
 */
export function unsavedChanges(saved, screen) {
  const name = String(screen.name ?? '').trim() !== String(saved.name ?? '').trim();
  const query = queryChanged(saved.query, screen.q);
  const type = (screen.type || 'table') !== (saved.viz?.type || 'table');
  return { name, query, type, any: name || query || type };
}

/**
 * The body of the PUT that saves a chart (or of the POST of "Save as new", from the same saved chart): the name trimmed,
 * the description as loaded, the query per queryToStore, the stored viz with the type on screen.
 */
export function saveBody(saved, screen) {
  return {
    name: String(screen.name ?? '').trim(),
    description: saved.description ?? '',
    query: queryToStore(saved.query, screen.q),
    viz: { ...(saved.viz && typeof saved.viz === 'object' ? saved.viz : {}), type: screen.type },
  };
}

/** The body of the POST that saves a new chart. */
export function newBody(name, q, type) {
  return { name: String(name ?? '').trim(), description: '', query: toCubeQuery(q), viz: { type } };
}

/** What "Save" on a saved chart does: 'name' (an empty name: nothing is sent), 'nothing' (no change) or 'save'. */
export function saveAction(saved, screen) {
  if (!String(screen.name ?? '').trim()) return 'name';
  return unsavedChanges(saved, screen).any ? 'save' : 'nothing';
}

// ---- Names, search, kinds --------------------------------------------------------------------------------------------

/**
 * The suggested name of a new chart: the measures' short titles joined by ", ", then " by " and the dimensions' short
 * titles, then " per " and the grouping when the time field is grouped ("Revenue, Orders by Country per month"; without
 * dimensions "Revenue per month"). `titleOf(name)` gives a member's short title (its name when unknown). Empty when no
 * field is chosen.
 */
export function suggestName(q, titleOf) {
  const title = (n) => titleOf(n) || n;
  const measures = q.measures.map(title).join(', ');
  const dimensions = q.dimensions.map(title).join(', ');
  let head = measures && dimensions ? `${measures} by ${dimensions}` : measures || dimensions;
  const td = q.timeDimensions[0];
  if (td?.dimension && td.granularity) head = head ? `${head} per ${td.granularity}` : `${title(td.dimension)} per ${td.granularity}`;
  return head;
}

/** The name "Save as new" suggests: the current name followed by " (copy)". */
export function copyName(name) {
  return `${String(name ?? '').trim()} (copy)`;
}

/** Whether a member matches the search: its title, short title or name holds the text, ignoring case. */
export function matchesSearch(member, text) {
  const needle = String(text ?? '').trim().toLowerCase();
  if (!needle) return true;
  return [member?.title, member?.shortTitle, member?.name].some((v) => typeof v === 'string' && v.toLowerCase().includes(needle));
}

/** The kind a member's type icon shows: 'number', 'time', 'boolean' or 'text'. */
export function memberKind(member) {
  if (member?.type === 'time') return 'time';
  if (member?.type === 'boolean') return 'boolean';
  if (member?.type === 'number' || member?.type === 'count' || member?.type === 'sum' || member?.type === 'avg'
    || member?.type === 'count_distinct' || member?.type === 'count_distinct_approx' || member?.type === 'min' || member?.type === 'max') return 'number';
  return 'text';
}
