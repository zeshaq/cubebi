// Runs only in the sample warehouse's network namespace. No endpoints,
// connection strings, subject IDs or SQL can be supplied by the draft.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as pause } from 'node:timers/promises';
import { cubeTokenPayload, signCubeToken } from '../../platform/dist/cubeIdentity.js';
import { accessIdentities } from '../api/access-identities.mjs';
import { DraftError, check, verifyAliasRows, verifyGroups } from './results.mjs';

const { Client } = createRequire(new URL('../../platform/package.json', import.meta.url))('pg');
const plan = JSON.parse(readFileSync('/check/plan.json', 'utf8'));
const identities = accessIdentities('draft-reader').filter((id) => id.user !== null);
const country = 'Germany';
const base = 'http://127.0.0.1:4000';
const sql = {
  orders: `SELECT o.channel, count(*) AS count FROM sales.orders o
    JOIN sales.customers c ON c.id=o.customer_id
    WHERE ($1::text IS NULL OR c.country=$1) GROUP BY o.channel`,
  'sales-raw': `SELECT c.city, sum(i.quantity*i.unit_price*(1-i.discount)) AS revenue,
    sum(i.quantity*p.unit_cost) AS cost
    FROM sales.orders o JOIN sales.customers c ON c.id=o.customer_id
    JOIN sales.order_items i ON i.order_id=o.id JOIN sales.products p ON p.id=i.product_id
    WHERE ($1::text IS NULL OR c.country=$1) GROUP BY c.city`,
};

async function ready() {
  for (let i = 0; i < 60; i++) {
    const response = await fetch(base + '/readyz', { redirect: 'error', signal: AbortSignal.timeout(2500) }).catch(
      () => null,
    );
    await response?.body?.cancel();
    if (response?.ok) return;
    await pause(500);
  }
  throw new DraftError('Cube did not become ready. Check the pinned images and available Docker resources.');
}

async function call(id, query) {
  const payload = cubeTokenPayload(
    'draft-' + id.code,
    { groups: id.groups, country: id.scope === 'none' ? null : country },
    'developer',
    Math.floor(Date.now() / 1000),
  );
  const token = signCubeToken(process.env.CUBEJS_API_SECRET, payload);
  const path = query ? '/load?query=' + encodeURIComponent(JSON.stringify(query)) : '/meta';
  const deadline = AbortSignal.timeout(45000);
  for (;;) {
    const response = await fetch(base + '/cubejs-api/v1' + path, {
      headers: { Authorization: token },
      signal: deadline,
      redirect: 'error',
    });
    const result = await response.json();
    if (response.ok && result.error === 'Continue wait') {
      await pause(250);
      continue;
    }
    check(response.ok && !result.error, query ? 'Cube could not run this query.' : 'Cube could not compile the draft.');
    return result;
  }
}

async function compiledView() {
  const allFinance = identities.find((item) => item.code === 'ALLF');
  check(
    identities.length === 7 &&
      new Set(identities.map((id) => id.code)).size === 7 &&
      allFinance?.scope === 'all' &&
      ['own', 'none'].every((scope) => identities.some((id) => id.scope === scope)),
    'Missing sample identities.',
  );
  const metadata = await call(allFinance);
  const view = metadata.cubes.find((c) => c.name === plan.view);
  check(view, 'The expected public view is missing.');
  const fields = new Map([...view.measures, ...view.dimensions].map((field) => [field.name, field]));
  for (const { draft } of plan.previewMembers) check(fields.has(draft), 'Compiled metadata is missing ' + draft + '.');
  for (const name of plan.removed) check(!fields.has(name), 'Removed field is still exposed as ' + name + '.');
  console.log(`Compiled ${plan.view} with ${plan.previewMembers.length} expected public fields.`);
  const countryKey = plan.view + '.country';
  for (const name of plan.added) {
    stage = 'querying ' + name;
    const isMeasure = view.measures.some((m) => m.name === name);
    const field = fields.get(name);
    const dimensions = [countryKey];
    // Keep the sample outside the daily sales rollup.
    if (plan.view === 'sales') dimensions.push('sales.city');
    const order = Object.fromEntries(dimensions.map((dimension) => [dimension, 'asc']));
    const query = { dimensions, order, limit: 5, timezone: 'UTC' };
    if (isMeasure) query.measures = [name];
    else {
      if (field.type === 'time') query.timeDimensions = [{ dimension: name, granularity: 'day' }];
      else dimensions.push(name);
      order[name] = 'asc';
    }
    const key = query.timeDimensions ? name + '.day' : name;
    const outside = { ...query, filters: [{ member: countryKey, operator: 'notEquals', values: [country] }] };
    async function sample(id, excludeCountry = false) {
      stage = 'querying ' + name + ' for ' + id.name + (excludeCountry ? ' outside the sample country' : '');
      const result = await call(id, excludeCountry ? outside : query);
      verifyAliasRows(result.data, { key, countryKey, country, scope: id.scope, excludeCountry });
    }
    for (const id of identities) {
      await sample(id);
      // A limited sample could otherwise hide out-of-scope groups on a later page.
      await sample(id, true);
    }
    console.log('Queried ' + name + '.');
  }
  const count = plan.added.length;
  if (count)
    console.log(`Verified ${count} ${count === 1 ? 'alias' : 'aliases'} for ${identities.length} sample identities.`);
}

let stage = 'sample setup';
const db = new Client({
  host: '127.0.0.1',
  port: 5432,
  user: 'cube_reader',
  database: 'warehouse',
  password: process.env.CUBEJS_DB_PASS,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});
try {
  await db.connect();
  await ready();
  stage = 'model compilation';
  await compiledView();
  const references = new Map();
  check(identities.length > 0 && plan.examples.length > 0, 'Missing reference cases.');
  for (const example of plan.examples) {
    const { source, file, query } = example;
    for (const id of identities) {
      stage = file + ' for ' + id.name;
      check(Object.hasOwn(sql, source), 'Missing an independent PostgreSQL reference query.');
      const key = source + ':' + id.scope;
      if (!references.has(key)) {
        const rows =
          id.scope === 'none' ? [] : (await db.query(sql[source], [id.scope === 'own' ? country : null])).rows;
        check(id.scope === 'none' || rows.length, 'No sample groups to compare.');
        references.set(key, rows);
      }
      const expected = references.get(key);
      verifyGroups((await call(id, query)).data, expected, example, false);
      if (source === 'sales-raw') {
        stage = 'cost masking for ' + id.name;
        const cost = { ...query, measures: ['sales.cost'] };
        verifyGroups((await call(id, cost)).data, expected, { ...example, measure: 'cost' }, id.masked);
      }
    }
    console.log(`Verified ${file} for ${identities.length} sample identities.`);
  }
  console.log('Draft checks passed, including restricted rows and cost masking. No installed model changed.');
} catch (error) {
  console.error(
    'Draft check failed during ' + stage + '.',
    error instanceof DraftError ? error.message : 'Check the isolated services and try again.',
  );
  process.exitCode = 1;
} finally {
  await db.end();
}
