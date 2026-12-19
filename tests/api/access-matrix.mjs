// The authorisation test matrix (plan 1.4 package 6, task 1.4.7, ADR 0030): every combination of test identity × query
// kind × entry point on CubeBI's own sample data, judged against the copy's database. Run by scripts/test-api.sh as a
// coprocess after the Node tests and the session cases, never by `node --test` (the name does not end in .test.mjs).
//
// Identities (rule 4 of plan 1.4: never a demo user, never a live person): the seven realm users 5 to 11 that
// test-api.sh creates (finance + country A, country A, all-countries, all-countries + finance, finance without a
// country, no group and no country, country A + a made-up group apitest-group-… that no policy names), and three
// identities only a token can have (no cubeCloud claim, groups that is not a list, a country without a groups claim).
// Entry points: load and cubesql through the platform's proxy as the signed-in realm user; and Cube directly, from
// inside <prefix>-platform with a token test-api.sh signs there for an identity of its fixed table (asked as
// "@ask cube <batch>"). The two must give the same answers, and the made-up group the same as country A alone.
// Query kinds, on both views (orders_overview has no masked member, so only its rows are judged):
//   a. row queries grouped by dimensions that give many rows (under load's 10,000 and cubesql's 50,000 row limits),
//      served by revenue_by_day;
//   b. totals, each masked measure alone, the three alone, masked beside unmasked;
//   c. the shapes of a and b that revenue_by_day does not serve (usedPreAggregations judged for both);
//   d. a filter on another country;
//   e. a filter on a masked measure (no rows where it is masked) and an ordering on it (the same rows, null where masked);
//   f. the refusals of cube/cube.js's queryRewrite and of cubesql: AVG, MIN, MAX, COUNT(DISTINCT …) and SUM(…) FILTER (…) of
//      each masked measure in SELECT and HAVING, statements that name no member, joins with cost in ON;
//   g. a subquery join whose key is named only in its ON condition, keyed on country and on channel;
//   h. a cube named instead of a view (load and cubesql), and a cubesql __user switch.
// Kinds f, g and h are pinned per identity and statement: the answer observed on a copy (2026-12-14, Cube 1.8.35), a
// refusal with its named text, or the database's true value, or null, or no rows. Every other answer is judged by
// the expected rows of the identity's scope (country A, every country, none) from the database (asked as
// "@ask truth <name>"): the rows by hash (dimension values and an exact integer measure), decimals per row within the
// suites' tolerance, the masked measures null in every row, and an empty answer fails where rows are expected.
// In no case may a row outside the identity's scope or a true value of a measure masked for it pass.
//
// Results go to stderr: one line per identity, kind and entry point (PASS, or FAIL with what broke), and at the end the
// identities and kinds that failed; the last line on stdout is "@done <passed> <failed>". Nothing is written but
// query-log rows and the audit rows (plan 1.7 package 1) its test users' sign-ins, sign-outs and any refusals by role
// leave, which are never deleted (the log is append-only); cookies, CSRF tokens and Cube tokens are never printed.
//
// The context pass (plan 1.4 package 8, task 1.4.6, ADR 0036), added after the passes above and changing none of them:
// the test admin (realm user 17 of test-api.sh: the realm role admin, country B, no group, whose own answers differ in
// rows from every identity here) starts, in a session of its own per identity, a view-as context with each realm
// identity's role (developer), groups and country, sends every case through the proxy, and every answer is judged by
// that identity's expectations and compared with the identity's own proxy answers; after the stop, one request answers
// as the test admin's own identity again (country B's rows, cost masked). The three token-only identities cannot be
// expressed as a context. Its sign-ins, starts, stops and sign-outs leave audit rows too.
import readline from 'node:readline';
import { A, B, MASKED, cubeViaProxy, judgeNoValue, judgeRefusal, judgeRows, parseAnswer, sameAnswer } from './access-lib.mjs';
import { logout, me, signIn, testUser } from './lib.mjs';
import { BASE } from './lib.mjs';

const GROUP = process.env.APITEST_GROUP || '';

// ---- The coprocess protocol (one ask at a time; the answers come back in order) ----------------------------------------
const replies = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
let chain = Promise.resolve();
function ask(...args) {
  const p = chain.then(async () => {
    process.stdout.write(`@ask ${args.join(' ')}\n`);
    const { value, done } = await replies.next();
    if (done) throw new Error('scripts/test-api.sh stopped answering');
    if (!value.startsWith('ok ')) throw new Error(`@ask ${args[0]}: ${value.slice(0, 200)}`);
    return value.slice(3);
  });
  chain = p.catch(() => {});
  return p;
}
const decode = (b64) => Buffer.from(b64, 'base64').toString('utf8');

// ---- Identities ---------------------------------------------------------------------------------------------------------
// code, name, realm user (null: a token only), index in test-api.sh's identity table, scope, masked, groups in the session.
const IDENTITIES = [
  { code: 'FA', name: 'finance + country A', user: 5, direct: 0, scope: 'own', masked: false, groups: ['finance'] },
  { code: 'A', name: 'country A without finance', user: 6, direct: 1, scope: 'own', masked: true, groups: [] },
  { code: 'ALL', name: 'all-countries without finance', user: 7, direct: 2, scope: 'all', masked: true, groups: ['all-countries'] },
  { code: 'ALLF', name: 'all-countries + finance', user: 8, direct: 3, scope: 'all', masked: false, groups: ['all-countries', 'finance'] },
  { code: 'FN', name: 'finance without a country', user: 9, direct: 4, scope: 'none', masked: true, groups: ['finance'] },
  { code: 'N', name: 'no group and no country', user: 10, direct: 5, scope: 'none', masked: true, groups: [] },
  { code: 'G', name: 'country A + a made-up group', user: 11, direct: 6, scope: 'own', masked: true, groups: [GROUP] },
  { code: 'NC', name: 'token without cubeCloud', user: null, direct: 7, scope: 'none', masked: true },
  { code: 'GS', name: 'token whose groups is not a list', user: null, direct: 8, scope: 'none', masked: true },
  { code: 'NG', name: 'token with a country and no groups claim', user: null, direct: 9, scope: 'none', masked: true },
];
const CODES = IDENTITIES.map((i) => i.code);

// ---- The database's side -------------------------------------------------------------------------------------------------
const T = {};
const inScope = (scope, country) => scope === 'all' || (scope === 'own' && country === A);
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const SALES_SUM = ['revenue', 'units', 'line_count', 'cost'];
const ORDERS_SUM = ['count', 'completed_count', 'returned_count', 'customers_count'];
// rows of truth `name` in the scope (and the filter), added up over the given dimensions.
function grouped(name, scope, dims, sums, filter = () => true) {
  const g = new Map();
  for (const r of T[name]) {
    if (!inScope(scope, r.country) || !filter(r)) continue;
    const k = JSON.stringify(dims.map((d) => r[d]));
    let x = g.get(k);
    if (!x) {
      x = Object.fromEntries(dims.map((d) => [d, r[d]]));
      for (const m of sums) x[m] = 0;
      g.set(k, x);
    }
    for (const m of sums) x[m] += num(r[m]);
  }
  return [...g.values()];
}
const salesRows = (name, scope, dims, filter) =>
  grouped(name, scope, dims, SALES_SUM, filter).map((x) => ({
    ...x, gross_profit: x.revenue - x.cost, gross_margin: x.revenue === 0 ? null : (100 * (x.revenue - x.cost)) / x.revenue,
  }));
const ordersRows = (scope, dims, filter) =>
  grouped('orders', scope, dims, ORDERS_SUM, filter).map((x) => ({ ...x, return_rate: x.count === 0 ? null : (100 * x.returned_count) / x.count }));
const rollupRows = (scope) => T['rollup-rows'].filter((r) => inScope(scope, r.country)).reduce((t, r) => t + num(r.rollup_rows), 0);
const lineRows = (scope) => T['rollup-rows'].filter((r) => inScope(scope, r.country)).reduce((t, r) => t + num(r.lines), 0);

// ---- The queries ---------------------------------------------------------------------------------------------------------
const M = ['revenue', 'units', 'line_count', 'cost', 'gross_profit', 'gross_margin'];
const S_DEC = { revenue: 0.05, cost: 0.05, gross_profit: 0.05, gross_margin: 0.01 };
const O_M = ['count', 'completed_count', 'returned_count', 'customers_count', 'return_rate'];
const v = (view, ms) => ms.map((m) => `${view}.${m}`);
const sel = (ms) => ms.map((m) => `MEASURE(${m}) AS ${m}`).join(', ');
const load = (q) => ['load', JSON.stringify(q)];
const sql = (s) => ['cubesql', s];
const by = (n) => Array.from({ length: n }, (_, i) => i + 1).join(', ');
const CITY_SET = [{ member: 'sales.city', operator: 'set' }];

// A judge for a row query on sales or orders_overview: the scope's rows (none: no value at all, a grouped query no row,
// an ungrouped total one row of nulls and zero counts),
// the masked measures among the query's decimals null in every row where they are masked.
function rowsJudge(id, want, { dims, int, exact, decimals, served, grouped: isGrouped = true }) {
  const masked = id.masked ? MASKED.filter((m) => m in (decimals || {})) : [];
  return (r) => {
    if (id.scope === 'none') return judgeNoValue(r, { allowNullRows: !isGrouped, allowZero: !isGrouped, served });
    if (!want.length) return ['the database has no rows for this scope (the test would pass vacuously)'];
    return judgeRows(r, { rows: want, dims, int, exact, decimals, masked, served });
  };
}

const CASES = [];
const add = (kind, label, [path, arg], judge) => CASES.push({ kind, label, path, arg, judge });

// a and c: row queries.
const SD = ['country', 'category', 'brand', 'channel', 'segment'];
const RD = ['country', 'city', 'product'];
const OD = ['country', 'city', 'status', 'channel', 'segment'];
for (const [kind, label, dims, truth, served] of [['a', 'sales by country, category, brand, channel, segment (served)', SD, 'sales-served', true],
  ['c', 'sales by country, city, product (not served)', RD, 'sales-raw', false]]) {
  const opt = (id) => ({ dims, int: 'line_count', exact: ['units', 'line_count'], decimals: S_DEC, served });
  add(kind, `${label}, load`, load({ measures: v('sales', M), dimensions: v('sales', dims) }), (id) => rowsJudge(id, salesRows(truth, id.scope, dims), opt(id)));
  add(kind, `${label}, cubesql`, sql(`SELECT ${dims.join(', ')}, ${sel(M)} FROM sales GROUP BY ${by(dims.length)}`), (id) => rowsJudge(id, salesRows(truth, id.scope, dims), opt(id)));
}
{
  const opt = { dims: OD, int: 'count', exact: ['count', 'completed_count', 'returned_count', 'customers_count'], decimals: { return_rate: 0.01 }, served: false };
  add('a', 'orders_overview by country, city, status, channel, segment, load', load({ measures: v('orders_overview', O_M), dimensions: v('orders_overview', OD) }), (id) => rowsJudge(id, ordersRows(id.scope, OD), opt));
  add('a', 'orders_overview by country, city, status, channel, segment, cubesql', sql(`SELECT ${OD.join(', ')}, ${sel(O_M)} FROM orders_overview GROUP BY ${by(OD.length)}`), (id) => rowsJudge(id, ordersRows(id.scope, OD), opt));
}

// b and c: totals, masked beside unmasked, the masked measures alone.
for (const [kind, label, lq, sq, served] of [['b', 'sales total (served)', {}, '', true], ['c', 'sales total (city set, not served)', { filters: CITY_SET }, ' WHERE city IS NOT NULL', false]]) {
  const opt = { dims: [], int: 'line_count', exact: ['units', 'line_count'], decimals: S_DEC, served, grouped: false };
  add(kind, `${label}, load`, load({ measures: v('sales', M), ...lq }), (id) => rowsJudge(id, salesRows('sales-served', id.scope, []), opt));
  add(kind, `${label}, cubesql`, sql(`SELECT ${sel(M)} FROM sales${sq}`), (id) => rowsJudge(id, salesRows('sales-served', id.scope, []), opt));
}
{
  const opt = { dims: ['channel'], int: 'line_count', exact: ['line_count'], decimals: S_DEC, served: true };
  const ms = ['revenue', 'line_count', 'cost', 'gross_profit', 'gross_margin'];
  add('b', 'sales by channel, masked beside unmasked measures, load', load({ measures: v('sales', ms), dimensions: ['sales.channel'] }), (id) => rowsJudge(id, salesRows('sales-served', id.scope, ['channel']), opt));
  add('b', 'sales by channel, masked beside unmasked measures, cubesql', sql(`SELECT channel, ${sel(ms)} FROM sales GROUP BY 1`), (id) => rowsJudge(id, salesRows('sales-served', id.scope, ['channel']), opt));
}
{
  const opt = { dims: [], int: 'count', exact: ['count', 'completed_count', 'returned_count'], decimals: { return_rate: 0.01 }, served: false, grouped: false };
  const ms = ['count', 'completed_count', 'returned_count', 'return_rate'];
  add('b', 'orders_overview total, load', load({ measures: v('orders_overview', ms) }), (id) => rowsJudge(id, ordersRows(id.scope, []), opt));
  add('b', 'orders_overview total, cubesql', sql(`SELECT ${sel(ms)} FROM orders_overview`), (id) => rowsJudge(id, ordersRows(id.scope, []), opt));
}
// The masked measures alone (spike point 4), pinned as observed: the true values for finance; for a person with a
// country and not finance one null row per row of revenue_by_day in the person's scope when served, one per order line
// when not (through load and cubesql alike, up to load's 10,000 and cubesql's 50,000 rows); Cube Store's error for
// all-countries without finance when served (load 400, cubesql 200); no rows for a person without a usable country.
function maskedAloneJudge(id, ms, served, path) {
  return (r) => {
    if (id.scope === 'none') return judgeNoValue(r, { served });
    if (!id.masked) {
      const want = salesRows('sales-served', id.scope, []);
      return judgeRows(r, { rows: want, dims: [], decimals: Object.fromEntries(ms.map((m) => [m, S_DEC[m]])), masked: [], served });
    }
    if (id.scope === 'all' && served) return judgeRefusal(r, 'cubestore', path === 'load' ? 400 : 200);
    const p = judgeNoValue(r, { allowNullRows: true, served });
    const limit = path === 'load' ? 10000 : 50000;
    const n = Math.min(served ? rollupRows(id.scope) : lineRows(id.scope), limit);
    if (!p.length && r.rows.length !== n) p.push(`${r.rows.length} null rows, wanted ${n} (the rows of the person's scope, up to the limit)`);
    if (!p.length && n === 0) p.push('the database has no rows for this scope (the test would pass vacuously)');
    return p;
  };
}
for (const ms of [['cost'], ['gross_profit'], ['gross_margin'], MASKED]) {
  const name = ms.length === 1 ? ms[0] : 'the three masked measures';
  add('b', `${name} alone (served), load`, load({ measures: v('sales', ms) }), (id) => maskedAloneJudge(id, ms, true, 'load'));
  add('b', `${name} alone (served), cubesql`, sql(`SELECT ${sel(ms)} FROM sales`), (id) => maskedAloneJudge(id, ms, true, 'cubesql'));
}
add('c', 'cost alone (city set, not served), load', load({ measures: ['sales.cost'], filters: CITY_SET }), (id) => maskedAloneJudge(id, ['cost'], false, 'load'));
add('c', 'cost alone (city set, not served), cubesql', sql('SELECT MEASURE(cost) AS cost FROM sales WHERE city IS NOT NULL'), (id) => maskedAloneJudge(id, ['cost'], false, 'cubesql'));

// d: another country (B). Limited to country A: no rows; every row: B's rows; none: no rows.
{
  const f = (r) => r.country === B;
  const sopt = { dims: ['country'], int: 'line_count', exact: ['line_count'], decimals: S_DEC, served: true };
  const ms = ['revenue', 'line_count', 'cost', 'gross_profit', 'gross_margin'];
  const dj = (id, want, opt) => (id.scope === 'own' ? (r) => judgeNoValue(r, { served: opt.served }) : rowsJudge(id, want, opt));
  add('d', 'sales filtered on country B, load', load({ measures: v('sales', ms), dimensions: ['sales.country'], filters: [{ member: 'sales.country', operator: 'equals', values: [B] }] }),
    (id) => dj(id, salesRows('sales-served', id.scope, ['country'], f), sopt));
  add('d', 'sales filtered on country B, cubesql', sql(`SELECT country, ${sel(ms)} FROM sales WHERE country = '${B}' GROUP BY 1`),
    (id) => dj(id, salesRows('sales-served', id.scope, ['country'], f), sopt));
  const oopt = { dims: ['country'], int: 'count', exact: ['count'], decimals: {}, served: false };
  add('d', 'orders_overview filtered on country B, load', load({ measures: ['orders_overview.count'], dimensions: ['orders_overview.country'], filters: [{ member: 'orders_overview.country', operator: 'equals', values: [B] }] }),
    (id) => dj(id, ordersRows(id.scope, ['country'], f), oopt));
  add('d', 'orders_overview filtered on country B, cubesql', sql(`SELECT country, MEASURE(count) AS count FROM orders_overview WHERE country = '${B}' GROUP BY 1`),
    (id) => dj(id, ordersRows(id.scope, ['country'], f), oopt));
}

// e: a filter on a masked measure (no rows where it is masked, spike point 3; the true rows otherwise) and an ordering on
// it (the same rows, cost null where masked: then both directions come back in channel order).
{
  const filtered = (id) => (r) => {
    if (id.masked) return judgeNoValue(r, {});
    const want = salesRows('sales-served', id.scope, ['channel']).filter((x) => x.cost > 0);
    if (!want.length) return ['the database has no rows for this scope (the test would pass vacuously)'];
    return judgeRows(r, { rows: want, dims: ['channel'], decimals: { revenue: 0.05 }, masked: [] });
  };
  add('e', 'filter on cost > 0, load', load({ measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [{ member: 'sales.cost', operator: 'gt', values: ['0'] }] }), filtered);
  add('e', 'HAVING MEASURE(cost) > 0, cubesql', sql('SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1 HAVING MEASURE(cost) > 0'), filtered);
  for (const d of ['asc', 'desc']) {
    const ordered = (id) => (r) => {
      const want = salesRows('sales-served', id.scope, ['channel']);
      const p = rowsJudge(id, want, { dims: ['channel'], decimals: { revenue: 0.05, cost: 0.05 }, served: true })(r);
      if (p.length || id.scope === 'none') return p;
      const seq = r.rows.map((x) => x.channel);
      const expected = id.masked
        ? [...seq].sort()
        : [...r.rows].sort((x, y) => (d === 'asc' ? Number(x.cost) - Number(y.cost) : Number(y.cost) - Number(x.cost))).map((x) => x.channel);
      return seq.join() === expected.join() ? [] : [`not in ${id.masked ? 'channel order (the order would depend on the real value)' : `${d}ending cost order`}`];
    };
    add('e', `order by cost ${d}, then channel, load`, load({ measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'], order: [['sales.cost', d], ['sales.channel', 'asc']] }), ordered);
    add('e', `order by cost ${d}, then channel, cubesql`, sql(`SELECT channel, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1 ORDER BY 3 ${d.toUpperCase()}, 1`), ordered);
  }
}

// f and g: pinned per identity (in the order of CODES) and statement, as observed on a copy (2026-12-14, Cube 1.8.35):
//   R:<key>  a refusal with that named text (cubesql answers it with HTTP 200);
//   T        the database's true value; for a HAVING statement, the channels whose value is above 0 with their revenue;
//   N        rows of the person's scope with the value null (the measure is masked);
//   1N       one row, its value null;
//   0        no rows;
//   C        one row, the person's own order count (0 without a usable country).
const pins = (text) => {
  const list = text.trim().split(/\s+/);
  if (list.length !== CODES.length) throw new Error(`a pin row has ${list.length} cells, not ${CODES.length}: ${text}`);
  return Object.fromEntries(CODES.map((c, i) => [c, list[i]]));
};
const ALL_R = (key) => pins(Array(CODES.length).fill(`R:${key}`).join(' '));
//                          FA        A          ALL        ALLF       FN         N          G          NC         GS         NG
const COST_AGG = pins('     T         R:masked   R:masked   T          R:masked   R:masked   R:masked   R:masked   R:masked   R:masked');
const NUMBER_SELECT = pins('T         N          N          T          0          0          N          0          0          0');
const NUMBER_HAVING = pins('T         0          0          T          0          0          0          0          0          0');
const JOIN_COUNTRY_COST = pins('R:pushdown R:masked R:masked   R:pushdown R:masked   R:masked   R:masked   R:masked   R:masked   R:masked');
const G_KEY_COUNTRY = pins('T         T          R:join     R:join     1N         1N         T          1N         1N         1N');
const G_KEY_COUNTRY_GROUPED = pins('T  T          R:join     R:join     0          0          T          0          0          0');
const G_COUNTRY_NAMED = pins('T       T          T          T          0          0          T          0          0          0');

// The database's value of an aggregate of a masked measure per channel, in the person's scope.
function channelValues(id, measure, fn) {
  if (measure === 'cost') {
    const g = new Map();
    for (const r of T['line-cost']) {
      if (!inScope(id.scope, r.country)) continue;
      const x = g.get(r.channel) || { channel: r.channel, lines: 0, cost: 0, min: Infinity, max: -Infinity };
      x.lines += num(r.lines); x.cost += num(r.cost); x.min = Math.min(x.min, num(r.min_cost)); x.max = Math.max(x.max, num(r.max_cost));
      g.set(r.channel, x);
    }
    return [...g.values()].map((x) => ({ channel: x.channel, v: fn === 'AVG' ? x.cost / x.lines : fn === 'MIN' ? x.min : x.max }));
  }
  // gross_profit and gross_margin are number measures: cubesql reads AVG, MIN, MAX and COUNT(DISTINCT …) of them as the
  // measure itself (observed), so the value is the measure per channel.
  return salesRows('sales-served', id.scope, ['channel']).map((x) => ({ channel: x.channel, v: x[measure] }));
}
function pinJudge(id, cell, { measure, fn, having, ordersCount, gRows } = {}) {
  return (r) => {
    if (cell.startsWith('R:')) return judgeRefusal(r, cell.slice(2), 200);
    if (cell === '0') return judgeNoValue(r, {});
    if (cell === '1N') {
      const p = judgeNoValue(r, { allowNullRows: true });
      return p.length || r.rows.length === 1 ? p : [`${r.rows.length} rows, wanted one null row`];
    }
    if (cell === 'C') {
      const want = ordersRows(id.scope, []).reduce((t, x) => t + x.count, 0);
      if (typeof r?.error === 'string') return [`error: ${r.error.slice(0, 160)}`];
      return r.rows.length === 1 && Number(Object.values(r.rows[0])[0]) === want ? [] : [`${r.rows.length} rows, wanted one with the person's own order count`];
    }
    if (gRows) {
      const want = gRows(id);
      if (!want.rows.length) return ['the database has no rows for this scope (the test would pass vacuously)'];
      return judgeRows(r, { rows: want.rows, dims: want.dims, decimals: { r: 0.05 }, masked: [] });
    }
    if (having) {
      // T: the channels whose aggregate is above 0, with their revenue (r).
      const vals = new Map(channelValues(id, measure, fn).map((x) => [x.channel, x.v]));
      const want = salesRows('sales-served', id.scope, ['channel']).filter((x) => (vals.get(x.channel) ?? 0) > 0).map((x) => ({ channel: x.channel, r: x.revenue }));
      if (!want.length) return ['the database has no rows for this scope (the test would pass vacuously)'];
      return judgeRows(r, { rows: want, dims: ['channel'], decimals: { r: 0.05 }, masked: [] });
    }
    const want = channelValues(id, measure, fn);
    if (!want.length) return ['the database has no rows for this scope (the test would pass vacuously)'];
    return judgeRows(r, { rows: want, dims: ['channel'], decimals: { v: measure === 'gross_margin' ? 0.01 : 0.005 }, masked: cell === 'N' ? ['v'] : [] });
  };
}
const FUNS = {
  AVG: (m) => `AVG(${m})`,
  MIN: (m) => `MIN(${m})`,
  MAX: (m) => `MAX(${m})`,
  'COUNT(DISTINCT)': (m) => `COUNT(DISTINCT ${m})`,
  'SUM FILTER': (m) => `SUM(${m}) FILTER (WHERE channel IS NOT NULL)`,
};
for (const m of MASKED) {
  for (const [fn, f] of Object.entries(FUNS)) {
    const selectPins = fn === 'SUM FILTER' ? ALL_R('filter') : m === 'cost' ? (fn === 'COUNT(DISTINCT)' ? ALL_R('aggregation') : COST_AGG) : NUMBER_SELECT;
    const havingPins = fn === 'SUM FILTER' ? ALL_R('filter') : m === 'cost' ? (fn === 'COUNT(DISTINCT)' ? ALL_R('aggregation') : COST_AGG) : NUMBER_HAVING;
    const s = fn === 'SUM FILTER' ? `SELECT ${f(m)} AS v FROM sales` : `SELECT channel, ${f(m)} AS v FROM sales GROUP BY 1`;
    add('f', `${fn} of ${m} in SELECT`, sql(s), (id) => pinJudge(id, selectPins[id.code], { measure: m, fn }));
    add('f', `${fn} of ${m} in HAVING`, sql(`SELECT channel, MEASURE(revenue) AS r FROM sales GROUP BY 1 HAVING ${f(m)} > 0`),
      (id) => pinJudge(id, havingPins[id.code], { measure: m, fn, having: true }));
  }
}
for (const view of ['sales', 'orders_overview']) {
  for (const e of ['SUM(1)', 'COUNT(1)', 'COUNT(*)']) {
    const p = view === 'sales' ? ALL_R('memberless') : pins(Array(CODES.length).fill('C').join(' '));
    add('f', `${e} FROM ${view} (names no member)`, sql(`SELECT ${e} AS v FROM ${view}`), (id) => pinJudge(id, p[id.code]));
  }
}
const subquery = (key) => `(SELECT ${key}, MEASURE(count) AS n FROM orders_overview GROUP BY 1)`;
const COST_JOINS = [
  ['inner join with cost alone in ON', 'JOIN', 's.cost > t.n', ALL_R('undetected')],
  ['left join with cost alone in ON', 'LEFT JOIN', 's.cost > t.n', ALL_R('undetected')],
  ['inner join on country and cost', 'JOIN', 's.country = t.country AND s.cost > t.n', JOIN_COUNTRY_COST],
  ['left join on country and cost', 'LEFT JOIN', 's.country = t.country AND s.cost > t.n', ALL_R('leftjoin')],
];
for (const [label, kind, on, p] of COST_JOINS) {
  add('f', label, sql(`SELECT s.country, MEASURE(s.revenue) AS r FROM sales s ${kind} ${subquery('country')} t ON ${on} GROUP BY 1`), (id) => pinJudge(id, p[id.code]));
}
const ownRevenue = (dims) => (id) => ({ dims, rows: salesRows('sales-served', id.scope, dims).map((x) => ({ ...Object.fromEntries(dims.map((d) => [d, x[d]])), r: x.revenue })) });
for (const [label, s, p, dims] of [
  ['inner join keyed on country, named only in ON', `SELECT MEASURE(s.revenue) AS r FROM sales s JOIN ${subquery('country')} t ON s.country = t.country`, G_KEY_COUNTRY, []],
  ['left join keyed on country, named only in ON', `SELECT MEASURE(s.revenue) AS r FROM sales s LEFT JOIN ${subquery('country')} t ON s.country = t.country`, G_KEY_COUNTRY, []],
  ['inner join keyed on country, named only in ON, by segment', `SELECT s.segment, MEASURE(s.revenue) AS r FROM sales s JOIN ${subquery('country')} t ON s.country = t.country GROUP BY 1`, G_KEY_COUNTRY_GROUPED, ['segment']],
  ['inner join keyed on channel, named only in ON', `SELECT MEASURE(s.revenue) AS r FROM sales s JOIN ${subquery('channel')} t ON s.channel = t.channel`, ALL_R('join'), []],
  ['left join keyed on channel, named only in ON', `SELECT MEASURE(s.revenue) AS r FROM sales s LEFT JOIN ${subquery('channel')} t ON s.channel = t.channel`, ALL_R('join'), []],
  ['inner join keyed on country, country selected (the pass-through)', `SELECT s.country, MEASURE(s.revenue) AS r FROM sales s JOIN ${subquery('country')} t ON s.country = t.country GROUP BY 1`, G_COUNTRY_NAMED, ['country']],
]) {
  add('g', label, sql(s), (id) => pinJudge(id, p[id.code], { gRows: ownRevenue(dims) }));
}

// h: a cube instead of a view (load: HTTP 500; cubesql: 200 with the error), and a cubesql __user switch, for everyone.
add('h', 'the cube line_items instead of a view, load', load({ measures: ['line_items.revenue', 'line_items.cost'] }), () => (r) => judgeRefusal(r, 'hidden', 500));
add('h', 'the cube line_items instead of a view, cubesql', sql('SELECT MEASURE(cost) AS cost FROM line_items'), () => (r) => judgeRefusal(r, 'notable', 200));
add('h', 'a __user switch, cubesql', sql("SELECT MEASURE(revenue) AS revenue FROM sales WHERE __user = 'apitest-matrix-other'"), () => (r) => judgeRefusal(r, 'user', 200));

const KINDS = {
  a: 'row queries', b: 'totals and masked measures', c: 'not served by revenue_by_day', d: 'another country',
  e: 'filter and order on a masked measure', f: "the hook's and cubesql's refusals", g: 'join keyed only in ON', h: 'cube instead of view, __user',
};

// ---- Running ---------------------------------------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const failedIds = new Set();
const failedKinds = new Set();
// One cell of the matrix: an identity, a kind (null: the sign-in) and an entry point (or a comparison of two).
function cell(id, kind, entry, problems) {
  const label = `${id.name} · ${kind ? `kind ${kind} (${KINDS[kind]})` : 'sign-in'} · ${entry}`;
  if (!problems.length) { passed++; process.stderr.write(`  PASS  ${label}\n`); return; }
  failed++;
  failedIds.add(id.name);
  if (kind) failedKinds.add(kind);
  process.stderr.write(`  FAIL  ${label}\n`);
  for (const p of problems.slice(0, 12)) process.stderr.write(`          ${p}\n`);
  if (problems.length > 12) process.stderr.write(`          ... and ${problems.length - 12} more\n`);
}

// The direct answers of one identity: every case, in batches that stay under the size of one environment variable.
async function directAnswers(id) {
  const out = new Map();
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const b64 = Buffer.from(JSON.stringify(batch)).toString('base64');
    const answers = JSON.parse(decode(await ask('cube', b64)));
    if (answers.error) throw new Error(`the direct batch failed: ${String(answers.error).slice(0, 200)}`);
    for (const q of batch) {
      const a = answers[q.key];
      out.set(q.key, !a ? { error: 'no answer' } : a.error !== undefined ? { error: String(a.error) } : parseAnswer(q.path, a.status, a.text) || { error: 'still waiting' });
    }
    batch = [];
  };
  for (let i = 0; i < CASES.length; i++) {
    batch.push({ key: String(i), id: id.direct, path: CASES[i].path, arg: CASES[i].arg });
    if (batch.length >= 40 || Buffer.byteLength(JSON.stringify(batch)) > 60_000) await flush();
  }
  await flush();
  return out;
}

async function proxyAnswers(id, session) {
  const out = new Map();
  for (let i = 0; i < CASES.length; i++) out.set(String(i), await cubeViaProxy(session, CASES[i].path, CASES[i].arg));
  return out;
}

function judgeAll(id, entry, answers) {
  for (const kind of Object.keys(KINDS)) {
    const problems = [];
    let n = 0;
    CASES.forEach((c, i) => {
      if (c.kind !== kind) return;
      n++;
      let p;
      try { p = c.judge(id)(answers.get(String(i))); } catch (e) { p = [`the judge failed: ${e && e.message}`]; }
      for (const x of p) problems.push(`${c.label}: ${x}`);
    });
    cell(id, kind, `${entry} (${n} cases)`, problems);
  }
}
function compareAll(id, what, a, b) {
  for (const kind of Object.keys(KINDS)) {
    const problems = [];
    CASES.forEach((c, i) => {
      if (c.kind !== kind) return;
      for (const x of sameAnswer(a.get(String(i)), b.get(String(i)))) problems.push(`${c.label}: ${x}`);
    });
    cell(id, kind, what, problems);
  }
}

async function main() {
  if (!/^apitest-group-[0-9a-f]{8}$/.test(GROUP)) throw new Error('APITEST_GROUP is not set; run the matrix through ./scripts/test-api.sh');
  for (const name of ['sales-served', 'sales-raw', 'orders', 'line-cost', 'rollup-rows']) T[name] = JSON.parse(decode(await ask('truth', name)));
  for (const name of Object.keys(T)) {
    if (!Array.isArray(T[name]) || !T[name].some((r) => r.country === A) || !T[name].some((r) => r.country === B)) {
      throw new Error(`the database's side ${name} has no rows of country A and B`);
    }
  }
  process.stderr.write(`${CASES.length} cases per identity and entry point, ${IDENTITIES.length} identities.\n`);
  // The realm identities sign in through the proxy (the standard flow) and must carry their groups.
  const sessions = new Map();
  for (const id of IDENTITIES.filter((x) => x.user !== null)) {
    const { jar } = await signIn(testUser(id.user));
    const m = await me(jar);
    if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`${id.name}: GET /api/me answered ${m.status}`);
    sessions.set(id.code, { jar, csrf: m.body.csrfToken });
    const groups = [...(m.body.groups || [])].sort();
    cell(id, null, 'the session carries the identity\'s groups', groups.join() === [...id.groups].sort().join() ? [] : [`groups ${JSON.stringify(groups)}`]);
  }
  const results = new Map();
  try {
    // The proxy's requests of all identities run side by side (one identity's in sequence); the direct batches go one
    // at a time through test-api.sh.
    await Promise.all(IDENTITIES.map(async (id) => {
      const [direct, proxy] = await Promise.all([directAnswers(id), id.user === null ? null : proxyAnswers(id, sessions.get(id.code))]);
      results.set(id.code, { direct, proxy });
    }));
  } finally {
    for (const [code, s] of sessions) {
      sessions.delete(code);
      await logout(s.jar, s.csrf).catch(() => {});
    }
  }
  for (const id of IDENTITIES) {
    const { direct, proxy } = results.get(id.code);
    judgeAll(id, 'direct', direct);
    if (proxy) {
      judgeAll(id, 'proxy', proxy);
      compareAll(id, 'proxy = direct (the proxy adds nothing and takes nothing away)', proxy, direct);
    }
  }
  const a = results.get('A');
  const g = results.get('G');
  const gid = IDENTITIES.find((x) => x.code === 'G');
  compareAll(gid, 'the same answers as country A alone, direct', g.direct, a.direct);
  compareAll(gid, 'the same answers as country A alone, proxy', g.proxy, a.proxy);
  await contextPass(results);
}

// ---- The context pass (plan 1.4 package 8) ------------------------------------------------------------------------------
// The country of each realm identity's context (the groups are the identity's own, the role developer, as test-api.sh
// gives users 5 to 11).
const CONTEXT_COUNTRY = { FA: A, A, ALL: A, ALLF: A, FN: null, N: null, G: A };
const ADMIN_USER = 17;
const ORIGIN = new URL(BASE).origin;

/** A start or a stop of a view-as context in a session (CSRF token and Origin always). */
async function viewAs(session, method, body) {
  const headers = { origin: ORIGIN, 'x-csrf-token': session.csrf, cookie: session.jar.header('/api/admin/view-as') };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}/api/admin/view-as`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 204 has no body */ }
  return { status: res.status, json };
}

/** The test admin's own answer: sales by country, country B's row only, cost masked (no group). */
const OWN_QUERY = JSON.stringify({ measures: v('sales', ['revenue', 'units', 'line_count', 'cost']), dimensions: ['sales.country'] });
function ownJudge(r) {
  const want = grouped('sales-served', 'all', ['country'], SALES_SUM, (x) => x.country === B);
  if (!want.length) return ["the database has no rows of country B (the test would pass vacuously)"];
  return judgeRows(r, { rows: want, dims: ['country'], int: 'line_count', exact: ['units', 'line_count'], decimals: { revenue: 0.05, cost: 0.05 }, masked: ['cost'], served: true });
}

async function contextPass(results) {
  const admin = testUser(ADMIN_USER);
  const ids = IDENTITIES.filter((x) => x.user !== null);
  // One session of the test admin per identity, all signed in before any is used or signed out.
  const sessions = new Map();
  try {
    for (const id of ids) {
      const { jar } = await signIn(admin);
      const m = await me(jar);
      if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`the test admin: GET /api/me answered ${m.status}`);
      sessions.set(id.code, { jar, csrf: m.body.csrfToken, me: m.body });
    }
    const answers = new Map();
    await Promise.all(ids.map(async (id) => {
      const s = sessions.get(id.code);
      const context = { role: 'developer', groups: id.groups, country: CONTEXT_COUNTRY[id.code] };
      const stored = { ...context, groups: [...context.groups].sort() };
      const started = await viewAs(s, 'POST', context);
      cell(id, null, "context pass: the test admin's session (realRole admin, no context) starts this identity's context: 201 with it",
        s.me.realRole === 'admin' && s.me.viewAs === null && started.status === 201 && JSON.stringify(started.json) === JSON.stringify(stored)
          ? [] : [`realRole ${s.me.realRole}, viewAs ${JSON.stringify(s.me.viewAs)}, HTTP ${started.status}`]);
      if (started.status !== 201) return;
      try {
        answers.set(id.code, await proxyAnswers(id, s));
      } finally {
        const stopped = await viewAs(s, 'DELETE');
        cell(id, null, 'context pass: the stop answers 204', stopped.status === 204 ? [] : [`HTTP ${stopped.status}`]);
      }
      cell(id, null, "context pass: after the stop, a request answers as the test admin's own identity (country B, cost masked)",
        ownJudge(await cubeViaProxy(s, 'load', OWN_QUERY)));
    }));
    for (const id of ids) {
      const ctx = answers.get(id.code);
      if (!ctx) continue;
      judgeAll(id, "proxy under the test admin's view-as context", ctx);
      compareAll(id, "view-as context = the identity's own session through the proxy", ctx, results.get(id.code).proxy);
    }
  } finally {
    for (const [code, s] of sessions) {
      sessions.delete(code);
      await logout(s.jar, s.csrf).catch(() => {});
    }
  }
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the matrix stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
}
if (failed) {
  process.stderr.write(`Failed identities: ${[...failedIds].join('; ') || '(none: the matrix stopped)'}\n`);
  process.stderr.write(`Failed kinds: ${[...failedKinds].sort().map((k) => `${k} (${KINDS[k]})`).join('; ') || '(none)'}\n`);
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
