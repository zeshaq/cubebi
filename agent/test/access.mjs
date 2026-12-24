// Run manually against a disposable, loopback-only Cube with the sample data.
// The deployed agent never receives the signing secret.
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { accessIdentities } from '../../tests/api/access-identities.mjs';
import { runTool } from '../dist/src/tools.js';

const { CUBE_URL: cubeUrl, CUBEJS_API_SECRET: secret } = process.env;
if (!secret || !/^http:\/\/127\.0\.0\.1:\d+$/.test(cubeUrl) || /^18(45|46)/.test(new URL(cubeUrl).port)) {
  throw new Error('Provide the scratch Cube loopback URL and its test signing secret');
}
const role = 'developer';
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign({ code, groups }) {
  const now = Math.floor(Date.now() / 1000);
  const country = ['FN', 'N'].includes(code) ? undefined : 'Germany';
  const cubeCloud = code === 'NC' ? undefined : {
    groups: code === 'GS' ? 'finance' : groups, userAttributes: { country },
  };
  const payload = { sub: 'agent-test-' + code, cubeCloud, cubebi: { role }, iat: now, exp: now + 90 };
  const body = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part(payload);
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}

const sql = 'SELECT country, city, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1, 2';
for (const identity of accessIdentities('test-unknown')) {
  const { code, scope, masked } = identity;
  const cubeToken = sign(identity);
  const signal = AbortSignal.timeout(30000);
  const run = (name, input) => runTool({ role, cubeUrl, cubeToken }, name, input, signal);
  const { views } = await run('list_views', {});
  const meta = await fetch(cubeUrl + '/cubejs-api/v1/meta', { headers: { Authorization: cubeToken }, signal, redirect: 'error' });
  const { cubes } = await meta.json();
  assert.ok(views.some(v => v.name === 'sales'));
  for (const view of views) {
    const source = cubes.find(c => c.type === 'view' && c.name === view.name && c.public && c.isVisible);
    assert.ok(source);
    for (const group of ['measures', 'dimensions', 'segments']) {
      for (const member of view[group]) {
        assert.ok(source[group].some(m => m.name === member.name && m.public && m.isVisible));
      }
    }
  }

  const result = await run('query', { sql });
  assert.equal(result.truncated, false, code + ': ' + result.error);
  // Compare the complete answer to the one this identity can obtain
  // outside the agent. The sample city grouping fits under the row cap.
  const direct = await fetch(cubeUrl + '/cubejs-api/v1/cubesql', {
    method: 'POST', signal, redirect: 'error',
    headers: { Authorization: cubeToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  assert.equal(direct.status, 200);
  const [header, ...batches] = (await direct.text()).trim().split('\n').map(line => JSON.parse(line));
  const expected = batches.flatMap(batch => batch.data.map(row =>
    Object.fromEntries(header.schema.map(({ name }, i) => [name, row[i]]))));
  const byCity = (a, b) => a.city.localeCompare(b.city);
  assert.deepEqual(result.rows.sort(byCity), expected.sort(byCity), code);
  assert.equal(result.rows.length === 0, scope === 'none', code);
  if (scope === 'all') assert.ok(result.rows.some(row => row.country === 'France'));
  for (const row of result.rows) {
    if (scope === 'own') assert.equal(row.country, 'Germany');
    assert.ok(Number(row.revenue) > 0);
    if (masked) assert.equal(row.cost, null);
    else assert.ok(Number(row.cost) > 0);
  }
  for (const denied of ['SELECT MEASURE(cost) FROM line_items',
    "SELECT MEASURE(revenue) FROM sales WHERE __user = 'other'"]) {
    assert.match((await run('query', { sql: denied })).error, /Cube rejected/);
  }
  console.log(code, 'passed');
}
