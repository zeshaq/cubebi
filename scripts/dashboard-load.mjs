// Read-only replay against a seeded rehearsal. No tokens, rows or query text in output.
import { performance } from 'node:perf_hooks';
import { BASE, signIn } from '../tests/api/lib.mjs';

const users = ['demo-ae', 'demo-sa', 'demo-qa', 'demo-kw', 'demo-om', 'demo-bh', 'demo-eg', 'demo-jo',
  'demo-gb', 'demo-de', 'demo-fr', 'demo-us', 'demo-finance', 'demo-developer', 'demo-explorer', 'demo-viewer'];
const clients = Number(process.argv[2] ?? 8);
const rounds = Number(process.argv[3] ?? 3);
const password = process.env.DEMO_USERS_PASSWORD;
if (!/^http:\/\/127\.0\.0\.1:18(5[5-9]|6[0-4])0$/.test(BASE) || !password ||
    !Number.isInteger(clients) || clients < 1 || clients > users.length ||
    !Number.isInteger(rounds) || rounds < 1 || rounds > 20 || process.argv.length > 4) {
  throw new Error('Use a seeded copy with DEMO_USERS_PASSWORD, CUBEBI_SLOT and CUBEBI_URL. Choose 1–16 clients and 1–20 rounds.');
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function read(jar, path, signal) {
  const response = await fetch(BASE + path, {
    headers: { cookie: jar.header(path.split('?')[0]) }, redirect: 'error', signal,
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

async function tile(jar, query, signal) {
  const path = '/cubejs-api/v1/load?query=' + encodeURIComponent(JSON.stringify(query));
  for (let i = 0; i < 20; i++) {
    const response = await read(jar, path, signal);
    if (Array.isArray(response.data) && !response.error) return;
    if (response.error !== 'Continue wait') throw new Error('Query refused');
    await pause(500);
  }
  throw new Error('Retry limit');
}

async function view(jar, path, round) {
  const signal = AbortSignal.timeout(30000);
  const dashboard = await read(jar, path, signal);
  const queries = dashboard.items.map(item => item.report?.query);
  if (queries.length !== 7 || queries.some(q => !q?.measures?.length || q.sql)) throw new Error('Expected the seven demo tiles');
  // Alternate an unfiltered view, a dashboard date selection and a channel pick.
  const answers = await Promise.allSettled(queries.map(q => {
    if (round % 3 === 1 && q.timeDimensions?.length) {
      q.timeDimensions = q.timeDimensions.map(t => ({ ...t, dateRange: 'last 6 months' }));
    }
    if (round % 3 === 2 && q.measures[0].startsWith('sales.')) {
      q.filters = [...(q.filters || []), { member: 'sales.channel', operator: 'equals', values: ['Web'] }];
    }
    return tile(jar, q, signal);
  }));
  if (answers.some(answer => answer.status !== 'fulfilled')) throw new Error('Tile failed');
}

async function main() {
  const sessions = [];
  for (const name of users.slice(0, clients)) {
    const { jar } = await signIn({ name, password });
    sessions.push(jar);
  }
  const list = await read(sessions[0], '/api/dashboards', AbortSignal.timeout(10000));
  const demo = list.find(item => item.name === 'Sales overview');
  if (!demo) throw new Error('Missing demo');
  const path = '/api/dashboards/' + demo.id;
  const durations = [];
  let failures = 0;
  const start = performance.now();
  await Promise.all(sessions.map(async (jar, id) => {
    for (let i = 0; i < rounds; i++) {
      const before = performance.now();
      try {
        await view(jar, path, i + id);
        durations.push(performance.now() - before);
      } catch {
        failures++;
      }
    }
  }));
  const seconds = (performance.now() - start) / 1000;
  durations.sort((a,b) => a-b);
  const percentile = p => durations.length ? Math.round(durations[Math.ceil(p * durations.length)-1]) : null;
  console.log(JSON.stringify({ clients, rounds, complete: durations.length, failures, p50Ms: percentile(.5),
    p95Ms: percentile(.95), seconds: +seconds.toFixed(2), viewsPerSecond: +(durations.length / seconds).toFixed(2) }));
  if (failures) process.exitCode = 1;
}

main().catch(() => { console.error('Load test setup failed. Check the demo accounts, dashboard and rehearsal status.'); process.exitCode = 1; });
