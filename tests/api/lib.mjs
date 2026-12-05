// Shared helpers for the API tests (Node's built-in test runner, no dependencies).
//
// The tests write: every object they create is named with the prefix `apitest-` and deleted again, also when a test
// fails. Run them through ./scripts/test-api.sh, which allows only a throwaway copy's address (unless the owner asked
// for CUBEBI_TESTS_ALLOW_LIVE=1) and compares the stack's saved content before and after. The same allow-list is
// repeated here, so running `node --test` by hand cannot reach the live stack by accident.
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';

// Only 127.0.0.1, never localhost: the one address (plan 1.3 package 0, rule 6 of that plan).
const COPY_URL = /^http:\/\/127\.0\.0\.1:1855[0-9]$/;
const LIVE_URL = /^http:\/\/127\.0\.0\.1:18450$/;

function baseUrl() {
  const raw = process.env.CUBEBI_URL;
  if (!raw) throw new Error('CUBEBI_URL is not set; run the tests through ./scripts/test-api.sh');
  const url = raw.replace(/\/$/, '');
  if (COPY_URL.test(url)) return url;
  if (LIVE_URL.test(url) && process.env.CUBEBI_TESTS_ALLOW_LIVE === '1') return url;
  throw new Error(`CUBEBI_URL ${JSON.stringify(raw)} is not a copy's address (http://127.0.0.1:1855x); refusing to run`);
}

export const BASE = baseUrl();
export const PREFIX = 'apitest-';
export const TIMEOUT_MS = 30_000;

// A name for one test object: apitest-<what>-<random>.
export const uniqueName = (what) => `${PREFIX}${what}-${randomUUID().slice(0, 8)}`;

// A minimal valid chart query against the public views.
export const QUERY = { measures: ['sales.revenue'], dimensions: ['sales.channel'] };

// api(method, path, body?, headers?): one request with fetch. Returns { status, body } with body parsed as JSON when
// the answer is JSON, as text otherwise, and null when empty.
export async function api(method, path, body, headers = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) };
  if (body !== undefined) {
    init.headers['Content-Type'] ??= 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let parsed = text || null;
  if (text && (res.headers.get('content-type') || '').includes('json')) parsed = JSON.parse(text);
  return { status: res.status, body: parsed, headers: res.headers };
}

// rawRequest(method, path, headers): node:http, for headers fetch will not send as given (Host).
export function rawRequest(method, path, headers = {}) {
  const url = new URL(BASE + path);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: url.hostname, port: url.port, method, path: url.pathname + url.search, headers, timeout: TIMEOUT_MS,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let body = data || null;
        if (data && (res.headers['content-type'] || '').includes('json')) body = JSON.parse(data);
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end();
  });
}

// A random string of the given length that is not a real token: 'x' never occurs in the hex tokens init-env.sh
// generates, so the first character makes sure of it.
export const fakeToken = (length) =>
  ('x' + randomBytes(length).toString('base64url')).slice(0, length);

// objects(t): creates test objects and deletes them when the test ends, passed or failed (t.after). Dashboards go
// first (their tiles go with them), then charts. adoptChart(res) and adoptDashboard(res) register an object that a
// refusal test's POST created although it should not have (the server answered 2xx with an id), so it is deleted
// too; call them before asserting on the answer.
export function objects(t) {
  const charts = [];
  const dashboards = [];
  t.after(async () => {
    for (const id of dashboards) await api('DELETE', `/api/dashboards/${id}`).catch(() => {});
    for (const id of charts) await api('DELETE', `/api/charts/${id}`).catch(() => {});
  });
  const adopt = (list, res) => {
    if (res && res.status >= 200 && res.status < 300 && res.body && Number.isInteger(res.body.id)) list.push(res.body.id);
  };
  return {
    adoptChart(res) { adopt(charts, res); },
    adoptDashboard(res) { adopt(dashboards, res); },
    async chart(fields = {}) {
      const res = await api('POST', '/api/charts', { name: uniqueName('chart'), query: QUERY, ...fields });
      if (res.status !== 201) throw new Error(`creating a chart answered ${res.status}: ${JSON.stringify(res.body)}`);
      charts.push(res.body.id);
      return res.body;
    },
    async dashboard(fields = {}) {
      const res = await api('POST', '/api/dashboards', { name: uniqueName('dashboard'), ...fields });
      if (res.status !== 201) throw new Error(`creating a dashboard answered ${res.status}: ${JSON.stringify(res.body)}`);
      dashboards.push(res.body.id);
      return res.body;
    },
    async tile(dashboardId, chartId, width) {
      const body = { chart_id: chartId };
      if (width !== undefined) body.width = width;
      const res = await api('POST', `/api/dashboards/${dashboardId}/items`, body);
      if (res.status !== 201) throw new Error(`adding a tile answered ${res.status}: ${JSON.stringify(res.body)}`);
      return res.body;
    },
  };
}

// Rule 4 of the 1.1 plan: a "missing" object is one this test created and deleted itself.
export async function deletedChartId(t) {
  const c = await objects(t).chart();
  const res = await api('DELETE', `/api/charts/${c.id}`);
  if (res.status !== 204) throw new Error(`deleting a chart answered ${res.status}`);
  return c.id;
}
export async function deletedDashboardId(t) {
  const d = await objects(t).dashboard();
  const res = await api('DELETE', `/api/dashboards/${d.id}`);
  if (res.status !== 204) throw new Error(`deleting a dashboard answered ${res.status}`);
  return d.id;
}
