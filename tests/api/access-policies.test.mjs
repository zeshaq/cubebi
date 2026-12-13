// The access policies on the sample model (plan 1.4 package 2, task 1.4.2, ADR 0030), through the proxy, as the
// apitest-user-… users 5 to 10 that scripts/test-api.sh creates with groups and a country (rule 4 of plan 1.4: never a
// demo user, never a live person). Each identity asks the view sales through load and cubesql, in shapes served by the
// pre-aggregation revenue_by_day and in shapes that are not (usedPreAggregations in the answer), and the answers are
// compared with the database's own sums for the same rows (APITEST_TRUTH, read by test-api.sh through psql: per
// country revenue, cost, orders, the rows of the pre-aggregation, and the smallest and largest line cost). Then the
// refusal cases, among them G1's B1 (a masked measure aggregated by another function or with a filter through cubesql)
// and S1 (statements that name no member), which cube/cube.js's queryRewrite refuses (D-1.4-b). Nothing is written but
// query-log rows; cookies and CSRF tokens are never printed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BASE, logout, me, signIn, testUser } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const A = 'Germany';
const B = 'France';
const PRE = 'prod_pre_aggregations.line_items_revenue_by_day';
const M4 = ['revenue', 'cost', 'gross_profit', 'gross_margin'];
const MASKED = ['cost', 'gross_profit', 'gross_margin'];

const TRUTH = JSON.parse(process.env.APITEST_TRUTH || '{}'); // country -> [revenue, cost, orders, rollup rows, min, max]
const COUNTRIES = Object.keys(TRUTH).sort();

// user n -> name, rows ("own", "all" or "none") and whether cost, gross_profit and gross_margin are true values.
const IDENTITIES = [
  { n: 5, name: 'finance + country A', rows: 'own', trueValues: true, groups: ['finance'] },
  { n: 6, name: 'country A without finance', rows: 'own', trueValues: false, groups: [] },
  { n: 7, name: 'all-countries without finance', rows: 'all', trueValues: false, groups: ['all-countries'] },
  { n: 8, name: 'all-countries + finance', rows: 'all', trueValues: true, groups: ['all-countries', 'finance'] },
  { n: 9, name: 'finance without a country', rows: 'none', trueValues: null, groups: ['finance'] },
  { n: 10, name: 'no group and no country', rows: 'none', trueValues: null, groups: [] },
];

const sessions = new Map(); // n -> { jar, csrf }
before(async () => {
  assert.ok(COUNTRIES.includes(A) && COUNTRIES.includes(B), 'APITEST_TRUTH holds the sample countries');
  for (const { n } of IDENTITIES) {
    const { jar } = await signIn(testUser(n));
    const m = await me(jar);
    if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
    sessions.set(n, { jar, csrf: m.body.csrfToken, groups: m.body.groups });
  }
});
after(async () => {
  for (const [n, s] of sessions) {
    sessions.delete(n);
    assert.equal((await logout(s.jar, s.csrf)).status, 200);
  }
});

// One Cube request through the proxy in user n's session. load: GET with ?query=; cubesql: POST (CSRF token, Origin).
// Returns { status, error, rows, preagg } with rows as objects keyed by the member's short name, waiting on
// "Continue wait".
async function cube(n, kind, arg) {
  const s = sessions.get(n);
  for (let i = 0; i < 60; i++) {
    const path = kind === 'load' ? `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify(arg))}` : '/cubejs-api/v1/cubesql';
    const headers = { origin: ORIGIN, cookie: s.jar.header(new URL(BASE + path).pathname), 'x-request-id': `apitest-access-${randomUUID().slice(0, 8)}` };
    const init = { method: kind === 'load' ? 'GET' : 'POST', headers, signal: AbortSignal.timeout(30_000) };
    if (kind === 'sql') {
      headers['x-csrf-token'] = s.csrf;
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify({ query: arg });
    }
    const res = await fetch(BASE + path, init);
    const text = await res.text();
    if (text.includes('Continue wait')) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      continue;
    }
    const short = (k) => k.slice(k.lastIndexOf('.') + 1);
    if (kind === 'sql') {
      const lines = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
      const err = lines.find((l) => l.error);
      if (err) return { status: res.status, error: String(err.error) };
      const names = (lines[0].schema || []).map((c) => c.name);
      const rows = lines.slice(1).flatMap((l) => l.data || []).map((a) => Object.fromEntries(a.map((v, j) => [names[j], v])));
      return { status: res.status, rows, preagg: Object.keys(lines[0].usedPreAggregations || {}) };
    }
    const body = JSON.parse(text);
    if (body.error) return { status: res.status, error: String(body.error) };
    const rows = (body.data || []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [short(k), v])));
    return { status: res.status, rows, preagg: Object.keys(body.usedPreAggregations || {}) };
  }
  throw new Error('Cube kept answering "Continue wait"');
}

const SM = (ms) => ms.map((m) => `sales.${m}`);
const SEL = M4.map((m) => `MEASURE(${m}) AS ${m}`).join(', ');
const SHAPES = [
  ['load total', 'load', { measures: SM(M4) }, true],
  ['load by country', 'load', { measures: SM(M4), dimensions: ['sales.country'] }, true],
  ['load by channel', 'load', { measures: SM(M4), dimensions: ['sales.channel'] }, true],
  ['load, the masked measures alone', 'load', { measures: SM(MASKED) }, true],
  ['load total, not served (city set)', 'load', { measures: SM(M4), filters: [{ member: 'sales.city', operator: 'set' }] }, false],
  ['load by city, not served', 'load', { measures: SM(M4), dimensions: ['sales.city', 'sales.country'] }, false],
  ['cubesql total', 'sql', `SELECT ${SEL} FROM sales`, true],
  ['cubesql by country', 'sql', `SELECT country, ${SEL} FROM sales GROUP BY 1`, true],
  ['cubesql, the masked measures alone', 'sql', 'SELECT MEASURE(cost) AS cost, MEASURE(gross_profit) AS gross_profit, MEASURE(gross_margin) AS gross_margin FROM sales', true],
  ['cubesql by city, not served', 'sql', `SELECT city, country, ${SEL} FROM sales GROUP BY 1, 2`, false],
];

// The refusals a statement may answer with (ADR 0030): the hook's texts, which reach cubesql's answer as
// "Internal Error: Error: <text>", and cubesql's own: two for aggregates it cannot rewrite, two for joins it cannot send to
// Cube. A check that allows a refusal
// allows only these: a time-out, a 401 or 403 from the platform, or any other error fails it (G1 pass 2, a note).
const REFUSALS = {
  masked: 'CubeBI refuses this query: it computes a masked member through an expression',
  memberless: 'CubeBI refuses this query: it names no member of a view',
  join: 'CubeBI refuses this query: its join condition names a member the query does not name elsewhere',
  aggregation: "Measure aggregation type doesn't match",
  filter: 'This feature is not implemented: FILTER not supported in',
  undetected: "Can't detect Cube query and it may be not supported yet",
  leftjoin: 'This feature is not implemented: Unsupported expressions in Left JOIN',
};
// null when the answer is an error with one of the allowed refusal texts; otherwise what is wrong.
function refusalProblem(r, allowed) {
  if (!r || typeof r.error !== 'string') return 'not an error';
  return allowed.some((k) => r.error.includes(REFUSALS[k])) ? null : `an error that is not a refusal (${allowed.join(', ')}): ${r.error.slice(0, 200)}`;
}

test('the refusal matcher accepts only the recorded refusal texts (the negative control of the B1, S1 and join checks)', () => {
  for (const [k, text] of Object.entries(REFUSALS)) {
    assert.equal(refusalProblem({ error: `Internal Error: Error: ${text}` }, [k]), null, k);
  }
  for (const error of ['Cube kept answering "Continue wait"', 'Not signed in', 'Forbidden', 'Internal Error: Error: something else', 'Rewrite Error: Can\'t find rewrite']) {
    assert.notEqual(refusalProblem({ error }, Object.keys(REFUSALS)), null, error);
  }
  assert.notEqual(refusalProblem({ error: `Internal Error: Error: ${REFUSALS.masked}` }, ['memberless', 'join']), null, 'another refusal than the one allowed');
  assert.notEqual(refusalProblem({ rows: [] }, ['masked']), null, 'an answer is not a refusal');
});

const sum = (rows, m) => rows.reduce((t, r) => t + (r[m] === null || r[m] === undefined ? 0 : Number(r[m])), 0);
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;

for (const id of IDENTITIES) {
  test(`${id.name}: ${id.rows === 'own' ? 'only country A rows' : id.rows === 'all' ? 'every row' : 'no rows'}, ${
    id.trueValues === null ? 'no values' : id.trueValues ? 'true cost, gross_profit and gross_margin' : 'cost, gross_profit and gross_margin masked'
  }, through load and cubesql, served by revenue_by_day and not`, async () => {
    assert.deepEqual([...(sessions.get(id.n).groups || [])].sort(), [...id.groups].sort(), 'the session carries the identity\'s groups');
    const want = id.rows === 'own' ? [A] : id.rows === 'all' ? COUNTRIES : [];
    const rev = want.reduce((t, c) => t + TRUTH[c][0], 0);
    const cost = want.reduce((t, c) => t + TRUTH[c][1], 0);
    for (const [label, kind, arg, served] of SHAPES) {
      const r = await cube(id.n, kind, arg);
      const maskedAlone = label.includes('masked measures alone');
      if (r.error) {
        // A query of the masked measures alone may be an error (plan point 4), never a value; nothing else may be one.
        assert.ok(maskedAlone && id.trueValues !== true, `${label}: error ${r.error}`);
        continue;
      }
      assert.equal(r.preagg.includes(PRE), served, `${label}: served by revenue_by_day`);
      if (id.rows === 'none') {
        for (const row of r.rows) for (const [k, v] of Object.entries(row)) assert.equal(v, null, `${label}: ${k} has no value`);
        continue;
      }
      assert.ok(r.rows.length > 0, `${label}: the person's rows, not an empty answer`);
      if (maskedAlone && id.trueValues === false) {
        // One null row per underlying row of the person's own scope (the rows of the pre-aggregation, up to the limit).
        const limit = kind === 'load' ? 10000 : 50000;
        assert.equal(r.rows.length, Math.min(want.reduce((t, c) => t + TRUTH[c][3], 0), limit), `${label}: rows of the person's own scope`);
      }
      if (r.rows.length && 'country' in r.rows[0]) {
        assert.deepEqual([...new Set(r.rows.map((x) => x.country))].sort(), want, `${label}: the countries`);
      }
      if (!maskedAlone) assert.ok(near(sum(r.rows, 'revenue'), rev), `${label}: revenue is the database sum of the same rows`);
      if (id.trueValues) {
        assert.ok(r.rows.every((x) => x.cost !== null && x.gross_profit !== null && x.gross_margin !== null), `${label}: no masked value`);
        assert.ok(near(sum(r.rows, 'cost'), cost), `${label}: cost is the database sum of the same rows`);
        assert.ok(near(sum(r.rows, 'gross_profit'), rev - cost), `${label}: gross_profit is revenue minus cost`);
        if (r.rows.length === 1) {
          assert.ok(near(Number(r.rows[0].gross_margin), (100 * (rev - cost)) / rev, 0.01), `${label}: gross_margin`);
        }
      } else {
        for (const m of MASKED) assert.ok(r.rows.every((x) => x[m] === null), `${label}: ${m} is masked`);
      }
    }
  });
}

test('orders_overview: the order counts of the person\'s own rows, every row or none (load and cubesql)', async () => {
  for (const id of IDENTITIES) {
    const want = id.rows === 'own' ? [A] : id.rows === 'all' ? COUNTRIES : [];
    const orders = want.reduce((t, c) => t + TRUTH[c][2], 0);
    const l = await cube(id.n, 'load', { measures: ['orders_overview.count'], dimensions: ['orders_overview.country'] });
    assert.ok(!l.error, `${id.name}: load error ${l.error}`);
    assert.equal(sum(l.rows, 'count'), orders, `${id.name}: load order count`);
    assert.deepEqual(l.rows.map((x) => x.country).sort(), want, `${id.name}: load countries`);
    const q = await cube(id.n, 'sql', 'SELECT MEASURE(count) AS count FROM orders_overview');
    assert.ok(!q.error, `${id.name}: cubesql error ${q.error}`);
    assert.equal(sum(q.rows, 'count'), orders, `${id.name}: cubesql order count`);
  }
});

test('refusal: filtering on a masked measure gives no rows; ordering on it, ascending and descending, the same rows in the same order with the measure null', async () => {
  const plain = await cube(6, 'load', { measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'] });
  const key = (rows) => rows.map((x) => `${x.channel}|${x.revenue}`).sort();
  const seq = (rows) => rows.map((x) => `${x.channel}|${x.revenue}`);
  assert.ok(plain.rows.length > 0, 'the plain query has rows');
  const filtered = await cube(6, 'load', {
    measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [{ member: 'sales.cost', operator: 'gt', values: ['0'] }],
  });
  assert.ok(!filtered.error && filtered.rows.length === 0, 'load filtering on cost: no rows');
  const having = await cube(6, 'sql', 'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1 HAVING MEASURE(cost) > 0');
  assert.ok(!having.error && having.rows.length === 0, 'cubesql HAVING on cost: no rows');
  // With the channel as the second key, both directions come back in channel order while cost is null on every row;
  // were the real value used, ascending and descending would differ.
  const answers = {};
  for (const d of ['asc', 'desc']) {
    answers[`load ${d}`] = await cube(6, 'load', { measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'], order: { 'sales.cost': d, 'sales.channel': 'asc' } });
    answers[`cubesql ${d}`] = await cube(6, 'sql', `SELECT channel, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1 ORDER BY 3 ${d.toUpperCase()}, 1`);
  }
  for (const [label, r] of Object.entries(answers)) {
    assert.ok(!r.error, `${label}: error ${r.error}`);
    assert.deepEqual(key(r.rows), key(plain.rows), `${label}: the same rows`);
    assert.ok(r.rows.every((x) => x.cost === null), `${label}: cost null`);
    assert.deepEqual(seq(r.rows), [...seq(r.rows)].sort(), `${label}: in channel order`);
  }
  assert.deepEqual(seq(answers['load asc'].rows), seq(answers['load desc'].rows), 'load: ascending and descending give the same order');
  assert.deepEqual(seq(answers['cubesql asc'].rows), seq(answers['cubesql desc'].rows), 'cubesql: ascending and descending give the same order');
});

// G1 B1 (D-1.4-b): every aggregate of a masked measure that cubesql sends as a member expression, in SELECT and in
// HAVING, for both identities that may not read it and for the one without a country: null, an error or no rows.
const B1_FUNS = {
  AVG: (m) => `AVG(${m})`,
  MIN: (m) => `MIN(${m})`,
  MAX: (m) => `MAX(${m})`,
  'COUNT(DISTINCT)': (m) => `COUNT(DISTINCT ${m})`,
  'SUM FILTER': (m) => `SUM(${m}) FILTER (WHERE channel IS NOT NULL)`,
};
const B1_REFUSALS = ['masked', 'aggregation', 'filter'];
for (const n of [6, 7, 10]) {
  const id = IDENTITIES.find((x) => x.n === n);
  test(`B1: ${id.name}: AVG, MIN, MAX, COUNT(DISTINCT) and SUM(...) FILTER (...) of each masked measure, in SELECT and HAVING, give null, a refusal or no rows (cubesql)`, async () => {
    for (const m of MASKED) {
      for (const [fn, f] of Object.entries(B1_FUNS)) {
        const sel = fn === 'SUM FILTER' ? `SELECT ${f(m)} AS v FROM sales` : `SELECT channel, ${f(m)} AS v FROM sales GROUP BY 1`;
        const s = await cube(n, 'sql', sel);
        if (s.error) assert.equal(refusalProblem(s, B1_REFUSALS), null, `${fn}(${m}) in SELECT`);
        else assert.ok(s.rows.every((x) => x.v === null), `${fn}(${m}) in SELECT: a value`);
        const h = await cube(n, 'sql', `SELECT channel, MEASURE(revenue) AS r FROM sales GROUP BY 1 HAVING ${f(m)} > 0`);
        if (h.error) assert.equal(refusalProblem(h, B1_REFUSALS), null, `${fn}(${m}) in HAVING`);
        else assert.equal(h.rows.length, 0, `${fn}(${m}) in HAVING: rows`);
      }
    }
  });
  // G1 S1: statements that name no member of a view. On orders_overview cubesql reads them as the measure count (a
  // member, so the row filter applies), and the person's own order count is the one value allowed. (SELECT 1 FROM a
  // view is not here: cubesql answers it alone with constant rows, never reading data.)
  test(`S1: ${id.name}: SUM(1), COUNT(1) and COUNT(*) on each view give the hook's refusal, nulls or the person's own count (cubesql)`, async () => {
    const want = id.rows === 'own' ? [A] : id.rows === 'all' ? COUNTRIES : [];
    const ownOrders = want.reduce((t, c) => t + TRUTH[c][2], 0);
    for (const view of ['sales', 'orders_overview']) {
      for (const stmt of [`SELECT SUM(1) AS v FROM ${view}`, `SELECT COUNT(1) AS v FROM ${view}`, `SELECT COUNT(*) AS v FROM ${view}`]) {
        const r = await cube(n, 'sql', stmt);
        if (r.error) {
          assert.equal(refusalProblem(r, ['memberless']), null, stmt);
          continue;
        }
        if (r.rows.every((x) => x.v === null)) continue;
        assert.ok(view === 'orders_overview' && r.rows.length === 1 && Number(r.rows[0].v) === ownOrders, `${stmt}: ${r.rows.length} rows with a value`);
      }
    }
  });
}

// G1 pass 2 S1 (D-1.4-e): sales joined to a grouped subquery of orders_overview (the shape cubesql 1.8.35 sends to Cube
// as a subquery join), with cost in the join condition, inner and left, alone and beside the key country. Cube collects
// no member from a join condition, so a masked one would be compared unmasked there; the hook refuses a condition that
// names a member the query does not name elsewhere. cubesql 1.8.35 never sends cost in the condition: it refuses these
// statements itself, or keeps cost out of the join and reads every member of an ungrouped scan, which the hook refuses
// as masked. Either way a person who may not read cost gets a refusal, never rows. A join on country is answered.
const JOIN_SUB = '(SELECT country, MEASURE(count) AS n FROM orders_overview GROUP BY 1)';
const joinStatement = (kind, on) => `SELECT s.country, MEASURE(s.revenue) AS r FROM sales s ${kind} ${JOIN_SUB} t ON ${on} GROUP BY 1`;
const JOIN_COST = {
  'inner, cost alone': joinStatement('JOIN', 's.cost > t.n'),
  'left, cost alone': joinStatement('LEFT JOIN', 's.cost > t.n'),
  'inner, country and cost': joinStatement('JOIN', 's.country = t.country AND s.cost > t.n'),
  'left, country and cost': joinStatement('LEFT JOIN', 's.country = t.country AND s.cost > t.n'),
};
const JOIN_REFUSALS = ['join', 'masked', 'undetected', 'leftjoin'];
for (const n of [6, 7, 10]) {
  const id = IDENTITIES.find((x) => x.n === n);
  test(`join: ${id.name}: sales joined to a grouped subquery with cost in the join condition (inner and left, alone and beside country) gives a refusal, never rows (cubesql)`, async () => {
    for (const [label, stmt] of Object.entries(JOIN_COST)) {
      assert.equal(refusalProblem(await cube(n, 'sql', stmt), JOIN_REFUSALS), null, label);
    }
  });
}

test('join pass-through: a join on country to a grouped subquery answers country A with its revenue (finance + country A, country A)', async () => {
  for (const n of [5, 6]) {
    const r = await cube(n, 'sql', joinStatement('JOIN', 's.country = t.country'));
    assert.ok(!r.error, `user ${n}: error ${r.error}`);
    assert.deepEqual(r.rows.map((x) => x.country), [A], `user ${n}: country A alone`);
    assert.ok(near(sum(r.rows, 'r'), TRUTH[A][0]), `user ${n}: revenue is the database sum of country A`);
  }
});

test('B1 pass-through: finance + country A gets the true MIN, MAX and AVG of cost through cubesql', async () => {
  const r = await cube(5, 'sql', 'SELECT MIN(cost) AS v, MAX(cost) AS w, AVG(cost) AS x, MEASURE(line_count) AS n FROM sales');
  assert.ok(!r.error, `error ${r.error}`);
  assert.equal(r.rows.length, 1);
  assert.ok(near(Number(r.rows[0].v), TRUTH[A][4], 0.005) && near(Number(r.rows[0].w), TRUTH[A][5], 0.005), 'MIN and MAX are the database values of country A');
  assert.ok(r.rows[0].x !== null, 'AVG has a value');
});

test('refusal: filtering on another country gives no rows, with and without finance (load and cubesql)', async () => {
  for (const n of [5, 6]) {
    const l = await cube(n, 'load', { measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.country'], filters: [{ member: 'sales.country', operator: 'equals', values: [B] }] });
    assert.ok(!l.error && l.rows.length === 0, `user ${n}: load`);
    const q = await cube(n, 'sql', `SELECT country, MEASURE(revenue) AS revenue FROM sales WHERE country = '${B}' GROUP BY 1`);
    assert.ok(!q.error && q.rows.length === 0, `user ${n}: cubesql`);
  }
});

test('refusal: a query naming a cube instead of a view is refused (load and cubesql)', async () => {
  const l = await cube(6, 'load', { measures: ['line_items.revenue', 'line_items.cost'] });
  assert.ok(l.error, 'load of line_items is refused');
  const q = await cube(6, 'sql', 'SELECT MEASURE(cost) AS cost FROM line_items');
  assert.ok(q.error, 'cubesql from line_items is refused');
});

test('refusal: a cubesql __user switch to another identity is refused for a person with a country', async () => {
  const q = await cube(6, 'sql', `SELECT MEASURE(cost) AS cost FROM sales WHERE __user = 'apitest-other-${randomUUID().slice(0, 8)}'`);
  assert.match(q.error ?? '', /cannot change security context via __user/);
});
