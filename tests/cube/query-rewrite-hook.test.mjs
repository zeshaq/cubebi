// Tests of the queryRewrite hook in cube/cube.js without Cube (plan 1.4 package 2, G1 findings B1 and S1, the owner's
// D-1.4-b, ADR 0030). Cube's gateway calls queryRewrite after the access policies, with maskedMembers on the query and
// the member expressions of cubesql parsed ({ expression: … }); the hook refuses a query that reads a masked member
// through a member expression (a PatchMeasure over it, or a template naming it), a query that names no member, and a
// query whose join condition names a member it does not name elsewhere (G1 pass 2, S1; D-1.4-e), and returns every
// other query unchanged. Anything it cannot read is refused, a template with backslashes before `${` among it (plan 1.4
// package 6, carried note 3); a known gap of the join rule is pinned (carried note 1). Run with the other hook tests in a
// throwaway container on the pinned Node image (no network), as tests/cube/logger-hook.test.mjs shows:
//
//   docker run --rm --name cubebi-hooktest --network none --user "$(id -u):$(id -g)" \
//     -v "$PWD/cube:/w/cube:ro" -v "$PWD/tests/cube:/w/tests/cube:ro" -w /w <pinned node image> \
//     node --test 'tests/cube/*.test.mjs'
//
// What Cube does with the hook on the real model (the refusals and the masked nulls of ordinary queries, through
// cubesql) is checked on a running stack by scripts/verify.sh and the authorisation test matrix (tests/api/access-matrix.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.CUBEBI_QUERY_LOG_URL;
const cubeJs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cube', 'cube.js');
const config = createRequire(import.meta.url)(cubeJs);
const rewrite = (q) => config.queryRewrite(q, { securityContext: { sub: 'apitest-hook' } });

const MASKED = [{ member: 'sales.cost' }, { member: 'sales.gross_profit' }, { member: 'sales.gross_margin' }];
const MASKED_REFUSAL = /CubeBI refuses this query: it computes a masked member through an expression/;
const MEMBERLESS_REFUSAL = /CubeBI refuses this query: it names no member of a view/;
const UNREADABLE_REFUSAL = /CubeBI refuses this query: its members could not be read/;
const JOIN_REFUSAL = /CubeBI refuses this query: its join condition names a member the query does not name elsewhere/;

// A PatchMeasure as the gateway hands it to queryRewrite (parseMemberExpression: addFilters still compiled lists).
const patch = (source, type = 'max', filters = []) => ({
  cubeName: 'sales',
  name: 'v',
  expressionName: 'v',
  expression: { type: 'PatchMeasure', sourceMeasure: source, replaceAggregationType: type, addFilters: filters },
  definition: '{}',
});
// An SqlFunction as the gateway hands it over: [...cubeParams, "return `<sql>`"].
const sqlFn = (sql, cube = 'sales') => ({ cubeName: cube, name: 'e', expressionName: 'e', expression: [cube, `return \`${sql}\``], definition: '{}' });
// The serialized form cubesql sends (a JSON string), in case a query reaches the hook before it is parsed.
const serialized = (expr) => JSON.stringify({ cubeName: 'sales', alias: 'v', expr });

test('queryRewrite is defined, and checkAuth still is not (hard rule 3, ADR 0004)', () => {
  assert.equal(typeof config.queryRewrite, 'function');
  assert.equal(Object.prototype.hasOwnProperty.call(config, 'checkAuth'), false);
});

test('an ordinary query comes back unchanged, the same object, also when it names a masked member (Cube renders it NULL)', async () => {
  const queries = [
    { measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'], maskedMembers: MASKED },
    { measures: ['sales.cost', 'sales.gross_profit', 'sales.gross_margin'], maskedMembers: MASKED },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.cost', operator: 'gt', values: ['0'] }], maskedMembers: MASKED },
    { measures: ['sales.revenue'], order: { 'sales.cost': 'desc' }, dimensions: ['sales.channel'], maskedMembers: MASKED },
    { measures: ['orders_overview.count'], dimensions: ['orders_overview.country'] },
    { dimensions: ['sales.country'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }], filters: [{ or: [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }] }] },
    { measures: ['sales.revenue'], filters: [{ and: [{ member: 'sales.country', operator: 'set' }, { member: 'sales.country', operator: 'notSet' }] }] },
  ];
  for (const q of queries) assert.equal(await rewrite(q), q);
});

test('a PatchMeasure over a masked measure is refused, for every aggregation and with filters (B1)', async () => {
  for (const source of ['sales.cost', 'sales.gross_profit', 'sales.gross_margin']) {
    for (const type of ['avg', 'min', 'max', 'countDistinct', 'countDistinctApprox', 'sum', undefined]) {
      await assert.rejects(rewrite({ measures: [patch(source, type)], dimensions: ['sales.channel'], maskedMembers: MASKED }), MASKED_REFUSAL, `${source} ${type}`);
    }
  }
  // SUM(cost) FILTER (WHERE channel IS NOT NULL): no new type, one added filter.
  const filtered = patch('sales.cost', undefined, [['sales', 'return `${sales.channel} IS NOT NULL`']]);
  await assert.rejects(rewrite({ measures: [filtered], maskedMembers: MASKED }), MASKED_REFUSAL);
  // Beside an ordinary member, in a filter (HAVING), in a dimension slot: refused all the same.
  await assert.rejects(rewrite({ measures: ['sales.revenue', patch('sales.cost', 'avg')], maskedMembers: MASKED }), MASKED_REFUSAL);
  await assert.rejects(
    rewrite({ measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [{ member: patch('sales.cost', 'max'), operator: 'gt', values: ['0'] }], maskedMembers: MASKED }),
    MASKED_REFUSAL,
  );
  await assert.rejects(rewrite({ dimensions: [patch('sales.cost', 'min')], maskedMembers: MASKED }), MASKED_REFUSAL);
  // maskedMembers as plain names (a form the hook also accepts).
  await assert.rejects(rewrite({ measures: [patch('sales.cost', 'avg')], maskedMembers: ['sales.cost'] }), MASKED_REFUSAL);
});

test('a PatchMeasure over a member that is not masked passes (finance sees the true values)', async () => {
  for (const q of [
    { measures: [patch('sales.cost', 'avg')], dimensions: ['sales.channel'] },
    { measures: [patch('sales.cost', 'max')], maskedMembers: [] },
    { measures: [patch('sales.revenue', 'avg')], maskedMembers: MASKED },
    { measures: [patch('sales.revenue', undefined, [['sales', 'return `${sales.channel} IS NOT NULL`']])], maskedMembers: MASKED },
  ]) {
    assert.equal(await rewrite(q), q);
  }
});

test('a PatchMeasure whose added filter names a masked member is refused', async () => {
  const q = { measures: [patch('sales.revenue', undefined, [['sales', 'return `${sales.cost} > 0`']])], maskedMembers: MASKED };
  await assert.rejects(rewrite(q), MASKED_REFUSAL);
});

test('an SqlFunction naming a masked member is refused; one naming only readable members passes', async () => {
  await assert.rejects(rewrite({ measures: [sqlFn('AVG(${sales.cost})')], maskedMembers: MASKED }), MASKED_REFUSAL);
  await assert.rejects(rewrite({ measures: ['sales.revenue', sqlFn('${ sales.gross_margin } * 2')], maskedMembers: MASKED }), MASKED_REFUSAL);
  const ok = { measures: [sqlFn('${sales.revenue} / 2')], dimensions: [sqlFn('UPPER(${sales.country})')], maskedMembers: MASKED };
  assert.equal(await rewrite(ok), ok);
});

test('the serialized form (a JSON string) is read the same way', async () => {
  const p = serialized({ type: 'PatchMeasure', sourceMeasure: 'sales.cost', replaceAggregationType: 'max', addFilters: [] });
  await assert.rejects(rewrite({ measures: [p], maskedMembers: MASKED }), MASKED_REFUSAL);
  const f = serialized({ type: 'SqlFunction', cubeParams: ['sales'], sql: 'MIN(${sales.cost})' });
  await assert.rejects(rewrite({ measures: [f], maskedMembers: MASKED }), MASKED_REFUSAL);
  const ok = { measures: [serialized({ type: 'SqlFunction', cubeParams: ['sales'], sql: 'SUM(${sales.revenue})' })], maskedMembers: MASKED };
  assert.equal(await rewrite(ok), ok);
});

test('a query that names no member is refused (S1), for every identity', async () => {
  for (const q of [
    { measures: [sqlFn('COUNT(*)')] },
    { measures: [sqlFn('SUM(1)')], maskedMembers: MASKED },
    { measures: [sqlFn('COUNT(1)', 'orders_overview')], maskedMembers: [] },
    { dimensions: [sqlFn('1')] },
    { measures: [serialized({ type: 'SqlFunction', cubeParams: ['sales'], sql: 'COUNT(*)' })] },
    {},
    { measures: [], dimensions: [], filters: [] },
  ]) {
    await assert.rejects(rewrite(q), MEMBERLESS_REFUSAL, JSON.stringify(q));
  }
  // A member-less expression beside a real member is not member-less.
  const ok = { measures: [sqlFn('COUNT(*)'), 'sales.revenue'] };
  assert.equal(await rewrite(ok), ok);
});

// A subquery join as the gateway hands it to queryRewrite (cubesql's join of a view to a grouped subquery): its
// condition is an SqlFunction whose template names the view's members as ${view.member} and the subquery's columns
// as plain SQL.
const join = (sql, joinType = 'INNER') => ({ sql: 'SELECT 1', alias: 't', joinType, on: sqlFn(sql) });
// Cube collects no member from a join condition, so maskedMembers lists only what the query names elsewhere: here
// revenue and channel are named, cost is not, and nothing is listed (none of them is masked) unless cost is named.
test('a join condition naming a member the query does not name elsewhere is refused, masked or not (G1 pass 2, S1)', async () => {
  for (const type of ['INNER', 'LEFT']) {
    for (const cond of ['${sales.cost} > "t"."v"', '(${sales.channel} = "t"."channel") AND (${sales.cost} > "t"."v")']) {
      for (const maskedMembers of [undefined, [], [{ member: 'sales.gross_margin' }]]) {
        const q = { measures: ['sales.revenue'], dimensions: ['sales.channel'], subqueryJoins: [join(cond, type)], maskedMembers };
        await assert.rejects(rewrite(q), JOIN_REFUSAL, `${type} ${cond} ${JSON.stringify(maskedMembers)}`);
      }
    }
  }
  // A member that is not masked at all, named only in the condition: refused all the same (fail closed).
  await assert.rejects(rewrite({ measures: ['sales.revenue'], subqueryJoins: [join('${sales.country} = "t"."country"')] }), JOIN_REFUSAL);
  // The second of two joins.
  await assert.rejects(
    rewrite({ measures: ['sales.revenue'], dimensions: ['sales.channel'], subqueryJoins: [join('${sales.channel} = "t"."channel"'), join('${sales.cost} > 0', 'LEFT')] }),
    JOIN_REFUSAL,
  );
  // The serialized form of the condition.
  const on = serialized({ type: 'SqlFunction', cubeParams: ['sales'], sql: '${sales.cost} > 0' });
  await assert.rejects(rewrite({ measures: ['sales.revenue'], subqueryJoins: [{ sql: 'SELECT 1', alias: 't', on }] }), JOIN_REFUSAL);
});

test('a join condition naming a masked member that the query also names is refused as masked; one naming only members named elsewhere passes', async () => {
  // Named outside the condition as well, cost is collected and listed as masked: the masked rule refuses.
  await assert.rejects(
    rewrite({ measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'], subqueryJoins: [join('${sales.cost} > "t"."v"')], maskedMembers: MASKED }),
    MASKED_REFUSAL,
  );
  await assert.rejects(
    rewrite({ measures: ['sales.revenue'], filters: [{ member: 'sales.cost', operator: 'set' }], subqueryJoins: [join('${sales.cost} > "t"."v"', 'LEFT')], maskedMembers: MASKED }),
    MASKED_REFUSAL,
  );
  // finance: cost named and not masked, so the join passes; and a join on a dimension the query names passes for all.
  for (const q of [
    { measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel'], subqueryJoins: [join('${sales.cost} > "t"."v"')] },
    { measures: ['sales.revenue'], dimensions: ['sales.channel'], subqueryJoins: [join('${sales.channel} = "t"."channel"')], maskedMembers: MASKED },
    { measures: ['sales.revenue'], dimensions: ['sales.channel'], subqueryJoins: [join('${sales.channel} = "t"."channel"', 'LEFT')] },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.country', operator: 'set' }], subqueryJoins: [join('${sales.country} = "t"."country"')] },
  ]) {
    assert.equal(await rewrite(q), q);
  }
});

test('a join condition is not a member of the query: a query naming members only there is member-less', async () => {
  await assert.rejects(rewrite({ measures: [sqlFn('COUNT(*)')], subqueryJoins: [join('${sales.channel} = "t"."channel"')] }), MEMBERLESS_REFUSAL);
  await assert.rejects(rewrite({ subqueryJoins: [join('${sales.cost} > 0')] }), MEMBERLESS_REFUSAL);
});

// Carried note 3 (plan 1.4 package 6): a backslash right before `${`, one or two of them (or more), makes the text after it
// a reference or not depending on the count, in the template literal Cube evaluates. The hook does not count: such a
// template is refused as unreadable, in a member expression (parsed and serialized) and in a join condition, whether
// the member after it is masked or not. A backslash anywhere else changes nothing.
test('a template with any number of backslashes before ${ is refused as unreadable (member expression and join condition)', async () => {
  for (const bs of ['\\', '\\\\', '\\\\\\']) {
    for (const ref of ['sales.revenue', 'sales.cost']) {
      await assert.rejects(rewrite({ measures: [sqlFn(`SUM(${bs}\${${ref}})`)], maskedMembers: MASKED }), UNREADABLE_REFUSAL, `${bs.length} ${ref}`);
      await assert.rejects(rewrite({ measures: [sqlFn(`SUM(${bs}\${${ref}})`)] }), UNREADABLE_REFUSAL, `${bs.length} ${ref}, nothing masked`);
      const f = serialized({ type: 'SqlFunction', cubeParams: ['sales'], sql: `SUM(${bs}\${${ref}})` });
      await assert.rejects(rewrite({ measures: [f], maskedMembers: MASKED }), UNREADABLE_REFUSAL, `serialized ${bs.length} ${ref}`);
      // In a PatchMeasure's added filter.
      const pf = patch('sales.revenue', undefined, [['sales', `return \`${bs}\${${ref}} > 0\``]]);
      await assert.rejects(rewrite({ measures: [pf], maskedMembers: MASKED }), UNREADABLE_REFUSAL, `filter ${bs.length} ${ref}`);
    }
    // A join condition on a member the query names elsewhere, which passes without the backslash (below).
    for (const type of ['INNER', 'LEFT']) {
      const q = { measures: ['sales.revenue'], dimensions: ['sales.country'], subqueryJoins: [join(`${bs}\${sales.country} = "t"."country"`, type)] };
      await assert.rejects(rewrite(q), UNREADABLE_REFUSAL, `join ${type} ${bs.length}`);
    }
  }
  // The same without a backslash before ${, or with one elsewhere in the text: read as before.
  const join0 = { measures: ['sales.revenue'], dimensions: ['sales.country'], subqueryJoins: [join('${sales.country} = "t"."country"')] };
  assert.equal(await rewrite(join0), join0);
  const elsewhere = { measures: ['sales.revenue', sqlFn("SUM(CASE WHEN ${sales.channel} LIKE 'a\\\\_b' THEN 1 END)")], maskedMembers: MASKED };
  assert.equal(await rewrite(elsewhere), elsewhere);
});

// Carried note 1 (plan 1.4 package 6), a known gap pinned, not an intended rule: Cube appends the person's own row
// filter (here the country of the access policies) to query.filters before it calls queryRewrite, so the join rule
// counts a member named only by that row filter as "named elsewhere". Today the row filters name only country, which is
// never masked, so a join keyed on country alone passes for a person with a country. A later policy whose row filter
// names a member masked for the same person (Cube builds maskedMembers without the row filter, so it is not listed)
// would also let a join condition on that member pass, compared unmasked: such a policy must revisit the join rule
// (ADR 0030, consequences). These cases pin today's behaviour so that a change to it is seen.
test('known gap (pinned, not intended): a member named only by the row filter Cube appended counts as named for the join rule', async () => {
  const rowFilter = (member) => ({ member, operator: 'equals', values: ['Germany'] });
  const today = { measures: ['sales.revenue'], filters: [rowFilter('sales.country')], subqueryJoins: [join('${sales.country} = "t"."country"')], maskedMembers: MASKED };
  assert.equal(await rewrite(today), today);
  const gap = { measures: ['sales.revenue'], filters: [rowFilter('sales.cost')], subqueryJoins: [join('${sales.cost} > "t"."v"')], maskedMembers: [] };
  assert.equal(await rewrite(gap), gap, 'the gap: passes, because the row filter names cost and cost is not listed as masked');
  // Listed as masked (as Cube does for a member the query itself names), the same join is refused as masked.
  await assert.rejects(rewrite({ ...gap, maskedMembers: MASKED }), MASKED_REFUSAL);
});

test('anything the hook cannot read is refused (fail closed)', async () => {
  for (const q of [
    null,
    'sales.revenue',
    [],
    { measures: ['sales.revenue'], maskedMembers: 'sales.cost' },
    { measures: ['sales.revenue'], maskedMembers: [{ name: 'sales.cost' }] },
    { measures: 'sales.revenue' },
    { measures: [{ expression: { type: 'SomethingNew', sourceMeasure: 'sales.cost' } }] },
    { measures: [{ expression: () => 'x' }] },
    { measures: [{ expression: { type: 'PatchMeasure' } }] },
    { measures: [{ expression: [] }] },
    { measures: [42] },
    { measures: ['{"cubeName":"sales", not json'] },
    { measures: [serialized({ type: 'SomethingNew' })] },
    { measures: ['sales.revenue'], filters: 'sales.country' },
    { measures: ['sales.revenue'], filters: [null] },
    { measures: ['sales.revenue'], timeDimensions: [{ granularity: 'day' }] },
    { measures: ['sales.revenue'], subqueryJoins: [null] },
    { measures: ['sales.revenue'], subqueryJoins: 'x' },
    { measures: ['sales.revenue'], subqueryJoins: [[]] },
    { measures: ['sales.revenue'], subqueryJoins: [{ sql: 'SELECT 1', alias: 't' }] },
    { measures: ['sales.revenue'], subqueryJoins: [{ sql: 'SELECT 1', alias: 't', on: 'sales.revenue' }] },
    { measures: ['sales.revenue'], subqueryJoins: [{ sql: 'SELECT 1', alias: 't', on: { expression: () => 'x' } }] },
    { measures: ['sales.revenue'], subqueryJoins: [{ sql: 'SELECT 1', alias: 't', on: { expression: { type: 'PatchMeasure' } } }] },
  ]) {
    await assert.rejects(rewrite(q), UNREADABLE_REFUSAL, JSON.stringify(q));
  }
});

test('a refusal names neither a member nor a value', async () => {
  try {
    await rewrite({ measures: [patch('sales.cost', 'max')], maskedMembers: MASKED });
    assert.fail('not refused');
  } catch (e) {
    assert.ok(!/cost|sales|max/.test(e.message), e.message);
  }
});
