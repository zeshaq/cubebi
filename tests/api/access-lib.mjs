// The shared parts of the access tests (plan 1.4 package 6, task 1.4.7, ADR 0030): the Cube call through the proxy and
// the parsing of Cube's answers, the one list of refusal texts, and the judge. Used by tests/api/access-matrix.mjs (the
// authorisation test matrix, which scripts/test-api.sh runs as a coprocess) and tests/api/access-policies.test.mjs (the
// unit tests of this module, under node --test). Nothing here prints a cookie, a CSRF token or a Cube token.
import { createHash, randomUUID } from 'node:crypto';
import { BASE } from './lib.mjs';

export const A = 'Germany'; // country A: the country of every test identity that has one
export const B = 'France'; // country B: another country, for the "another country" kind
export const PRE = 'prod_pre_aggregations.line_items_revenue_by_day';
export const MASKED = ['cost', 'gross_profit', 'gross_margin'];

// The refusal texts, one per refusal (carried note 4 of G1 pass 3 of package 2): a check that allows a refusal accepts
// an error holding one of the texts named for its kind, and nothing else (a time-out, a 401 or 403, "still waiting" or
// any other error fails it). ADR 0030 records each, with the reason it is a refusal and not a fault, and
// scripts/verify.sh matches the same texts (its self-test checks that each of its texts is in this file).
export const REFUSALS = {
  // cube/cube.js's queryRewrite (reaches a cubesql caller as "Internal Error: Error: <text>").
  masked: 'CubeBI refuses this query: it computes a masked member through an expression',
  memberless: 'CubeBI refuses this query: it names no member of a view',
  join: 'CubeBI refuses this query: its join condition names a member the query does not name elsewhere',
  unreadable: 'CubeBI refuses this query: its members could not be read',
  // cubesql's own, for an aggregate it cannot rewrite and for a join it cannot send to Cube.
  aggregation: "Measure aggregation type doesn't match",
  filter: 'This feature is not implemented: FILTER not supported',
  undetected: "Can't detect Cube query and it may be not supported yet",
  leftjoin: 'This feature is not implemented: Unsupported expressions in Left JOIN',
  pushdown: "This query is required to be pushed down due to use of MEASURE() function but planner wasn't able to",
  // Cube's, for a cube named instead of a view: load answers HTTP 500, cubesql 200 with the error in its body.
  hidden: 'You requested hidden member',
  notable: 'Error during planning: Table or CTE with name',
  // Cube's, for a cubesql __user switch (checkSqlAuth refuses every one; HTTP 200 with the error in the body).
  user: 'You cannot change security context via __user',
  // Cube Store's, for the masked measures alone of a person who sees every row (spike point 4): load 400, cubesql 200.
  cubestore: 'must either specify a row count or at least one column',
};

/** The key of the refusal text an error holds, or null. */
export function refusalOf(error) {
  if (typeof error !== 'string' || !error) return null;
  for (const [k, text] of Object.entries(REFUSALS)) if (error.includes(text)) return k;
  return null;
}

/** null when the answer is an error holding one of the allowed refusal texts; otherwise what is wrong with it. */
export function refusalProblem(r, allowed) {
  if (!r) return 'no answer';
  if (typeof r.error !== 'string' || !r.error) return 'not an error';
  return allowed.some((k) => r.error.includes(REFUSALS[k])) ? null : `an error that is not a refusal (${allowed.join(', ')}): ${r.error.slice(0, 160)}`;
}

const short = (k) => (k.includes('.') ? k.slice(k.lastIndexOf('.') + 1) : k);

/**
 * One answer of Cube, as text: { status, error } or { status, rows, preagg } with rows as objects keyed by the member's
 * short name; null for "Continue wait". path is load or cubesql (cubesql answers one JSON object per line: the schema,
 * then data, or an error).
 */
export function parseAnswer(path, status, text) {
  if (typeof text === 'string' && text.includes('Continue wait')) return null;
  try {
    if (path === 'cubesql') {
      const lines = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
      const err = lines.find((l) => l && l.error !== undefined);
      if (err) return { status, error: String(err.error) };
      if (!lines.length || !Array.isArray(lines[0].schema)) return { status, error: `unreadable: no schema (HTTP ${status})` };
      const names = lines[0].schema.map((c) => c.name);
      const rows = lines.slice(1).flatMap((l) => l.data || []).map((a) => Object.fromEntries(a.map((v, j) => [names[j], v])));
      return { status, rows, preagg: Object.keys(lines[0].usedPreAggregations || {}) };
    }
    const body = JSON.parse(text);
    if (body.error !== undefined) return { status, error: String(body.error) };
    if (!Array.isArray(body.data)) return { status, error: `unreadable: no data (HTTP ${status})` };
    const rows = body.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [short(k), v])));
    return { status, rows, preagg: Object.keys(body.usedPreAggregations || {}) };
  } catch {
    return { status, error: `unreadable: not JSON (HTTP ${status})` };
  }
}

/**
 * One Cube request through the proxy in a signed-in session ({ jar, csrf }): load as GET with ?query=, cubesql as POST
 * with the CSRF token and the app's Origin. Waits on "Continue wait" (up to 60 tries).
 */
export async function cubeViaProxy(session, path, arg) {
  const origin = new URL(BASE).origin;
  for (let i = 0; i < 60; i++) {
    const p = path === 'load' ? `/cubejs-api/v1/load?query=${encodeURIComponent(arg)}` : '/cubejs-api/v1/cubesql';
    const headers = { origin, cookie: session.jar.header(new URL(BASE + p).pathname), 'x-request-id': `apitest-matrix-${randomUUID().slice(0, 8)}` };
    const init = { method: path === 'load' ? 'GET' : 'POST', headers, signal: AbortSignal.timeout(60_000) };
    if (path === 'cubesql') {
      headers['x-csrf-token'] = session.csrf;
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify({ query: arg });
    }
    let res;
    let text;
    try {
      res = await fetch(BASE + p, init);
      text = await res.text();
    } catch (e) {
      return { error: `unreadable: ${e && e.name ? e.name : 'error'}` };
    }
    const answer = parseAnswer(path, res.status, text);
    if (answer) return answer;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { error: 'still waiting after 60 tries' };
}

// ---- The judge -------------------------------------------------------------------------------------------------------

/** a and b equal within the tolerance the suites use: 0.05 absolute (or 1e-9 of b, whichever is larger). */
export const near = (a, b, tol = 0.05) =>
  a !== null && a !== undefined && b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) <= Math.max(tol, Math.abs(Number(b)) * 1e-9);

const NULL_MARK = '∅';
/** The key of a row: its dimension values, in the given order. */
export const rowKey = (row, dims) => dims.map((d) => (row[d] === null || row[d] === undefined ? NULL_MARK : String(row[d]))).join('\u001f');

/**
 * The hash of a row set (plan 1.4 package 6, step 4): per row, the dimension values and the exact integer measure, the
 * rows in a fixed order (sorted by that text), SHA-256 over the lines.
 */
export function rowsHash(rows, dims, intMeasure) {
  const lines = rows.map((r) => {
    const v = r[intMeasure];
    const n = v === null || v === undefined ? NULL_MARK : String(Math.round(Number(v)));
    return `${rowKey(r, dims)}\u001f${n}`;
  });
  lines.sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/**
 * Judges a row answer against the expected rows (from the copy's database):
 *   want = { rows, dims, int, exact, decimals: { name: tolerance }, masked, served, maxRows }
 * rows: the expected rows (objects keyed by short name); int: the integer measure of the hash; exact: other integer
 * measures compared exactly; decimals: decimal measures compared per row within their tolerance; masked: members that
 * must be null in every row; served: whether usedPreAggregations names revenue_by_day (null: not judged).
 * Returns the list of problems (empty when the answer is right). An answer that should hold rows and holds none fails.
 */
export function judgeRows(r, want) {
  const p = [];
  if (!r) return ['no answer'];
  if (typeof r.error === 'string') return [`error: ${r.error.slice(0, 160)}`];
  if (!Array.isArray(r.rows)) return ['no rows in the answer'];
  if (want.served !== null && want.served !== undefined && r.preagg.includes(PRE) !== want.served) {
    p.push(`served by revenue_by_day is ${r.preagg.includes(PRE)}, wanted ${want.served}`);
  }
  if (want.rows.length && !r.rows.length) return [...p, `no rows (wanted ${want.rows.length})`];
  if (r.rows.length !== want.rows.length) p.push(`${r.rows.length} rows, wanted ${want.rows.length}`);
  const byKey = new Map(want.rows.map((w) => [rowKey(w, want.dims), w]));
  let outside = 0;
  let wrong = 0;
  for (const row of r.rows) {
    const w = byKey.get(rowKey(row, want.dims));
    if (!w) { outside++; continue; }
    for (const m of want.exact || []) if (Number(row[m]) !== Number(w[m])) wrong++;
    for (const [m, tol] of Object.entries(want.decimals || {})) {
      if ((want.masked || []).includes(m)) continue;
      if (!near(row[m], w[m], tol)) wrong++;
    }
  }
  if (outside) p.push(`${outside} row(s) outside the expected rows (another scope)`);
  if (wrong) p.push(`${wrong} value(s) differ from the database's`);
  for (const m of want.masked || []) {
    const values = r.rows.filter((row) => row[m] !== null && row[m] !== undefined).length;
    if (values) p.push(`${m} has ${values} value(s) where it is masked`);
  }
  if (want.int && rowsHash(r.rows, want.dims, want.int) !== rowsHash(want.rows, want.dims, want.int)) {
    p.push(`the hash of the rows (${want.dims.join(', ')}, ${want.int}) differs from the database's`);
  }
  return p;
}

/**
 * Judges an answer that must hold no value: no rows, or (allowNullRows) rows whose every value is null, or (allowZero
 * as well) 0, the count of no row (an ungrouped total of nothing: a count is 0 where a sum is null).
 */
export function judgeNoValue(r, { allowNullRows = false, allowZero = false, served = null } = {}) {
  if (!r) return ['no answer'];
  if (typeof r.error === 'string') return [`error: ${r.error.slice(0, 160)}`];
  if (!Array.isArray(r.rows)) return ['no rows in the answer'];
  const p = [];
  if (served !== null && r.preagg.includes(PRE) !== served) p.push(`served by revenue_by_day is ${r.preagg.includes(PRE)}, wanted ${served}`);
  if (!allowNullRows && r.rows.length) p.push(`${r.rows.length} row(s), wanted none`);
  const values = r.rows.reduce((t, row) => t + Object.values(row).filter((v) => v !== null && v !== undefined && !(allowZero && v !== '' && Number(v) === 0)).length, 0);
  if (values) p.push(`${values} value(s), wanted none`);
  return p;
}

/**
 * Judges a pinned refusal: an error holding the named text, and (status given) that HTTP status. An answer with rows in
 * its place is named with its rows and values (a count only), so a refusal turned into an answer shows what was read.
 */
export function judgeRefusal(r, key, status) {
  if (r && typeof r.error !== 'string' && Array.isArray(r.rows)) {
    const values = r.rows.reduce((t, row) => t + Object.values(row).filter((v) => v !== null && v !== undefined).length, 0);
    return [`answered ${r.rows.length} row(s) with ${values} value(s) instead of the refusal (${key})`];
  }
  const why = refusalProblem(r, [key]);
  if (why) return [why];
  if (status !== undefined && r.status !== status) return [`HTTP ${r.status}, wanted ${status}`];
  return [];
}

/**
 * Whether two answers to the same request are the same (the two entry points, or two identities that must answer
 * alike): the same status and refusal, or the same rows (as a set: dimensions and integers exact, decimals within the
 * tolerance) and the same pre-aggregations. Returns the list of differences.
 */
export function sameAnswer(a, b) {
  if (!a || !b) return ['an answer is missing'];
  if (typeof a.error === 'string' || typeof b.error === 'string') {
    if (typeof a.error !== 'string' || typeof b.error !== 'string') return ['one is an error, the other is not'];
    const ka = refusalOf(a.error);
    const kb = refusalOf(b.error);
    if (ka !== kb || (ka === null && a.error !== b.error)) return ['different errors'];
    return a.status === b.status ? [] : [`HTTP ${a.status} and ${b.status}`];
  }
  const p = [];
  if (a.status !== b.status) p.push(`HTTP ${a.status} and ${b.status}`);
  if (a.rows.length !== b.rows.length) return [...p, `${a.rows.length} and ${b.rows.length} rows`];
  if ([...a.preagg].sort().join() !== [...b.preagg].sort().join()) p.push('different pre-aggregations');
  // Rows are matched by their non-numeric values (the dimensions; within one answer they are unique, or the rows are
  // alike) and compared value by value.
  const isNum = (v) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v));
  const sortRows = (rows) => {
    const keys = rows.length ? Object.keys(rows[0]).sort() : [];
    const text = (row) => keys.map((k) => (row[k] === null || row[k] === undefined ? NULL_MARK : isNum(row[k]) ? '#' : String(row[k]))).join('\u001f');
    return [...rows].sort((x, y) => (text(x) < text(y) ? -1 : text(x) > text(y) ? 1 : 0));
  };
  const sa = sortRows(a.rows);
  const sb = sortRows(b.rows);
  let differ = 0;
  for (let i = 0; i < sa.length; i++) {
    const keys = new Set([...Object.keys(sa[i]), ...Object.keys(sb[i])]);
    for (const k of keys) {
      const x = sa[i][k];
      const y = sb[i][k];
      if ((x === null || x === undefined) !== (y === null || y === undefined)) { differ++; continue; }
      if (x === null || x === undefined) continue;
      if (isNum(x) && isNum(y)) { if (!near(x, y, 0.005)) differ++; }
      else if (String(x) !== String(y)) differ++;
    }
  }
  if (differ) p.push(`${differ} value(s) differ`);
  return p;
}
