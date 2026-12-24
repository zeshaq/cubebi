import { createHash, randomBytes } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { TestApp, type Signed } from './helpers/app.js';
import { DASHBOARD_SQL } from '../src/routes/dashboards.js';

const app = new TestApp();
beforeAll(() => app.start());
beforeEach(() => {
  app.reset();
  app.answer = (text) => (text === DASHBOARD_SQL.insertDraft ? { rows: [{ id: 44 }] } : { rows: [] });
});
afterAll(() => app.stop());
const file = JSON.stringify({
  format: 'cubebi-dashboard',
  formatVersion: 1,
  reports: [],
  dashboard: {
    uid: '00000000-0000-4000-a000-000000000001',
    document: {
      formatVersion: 1,
      title: 'D',
      description: '',
      settings: { dateRange: null, timeZone: null, crossFilter: false },
      widgets: [],
    },
  },
});
const hash = (input: string) => createHash('sha256').update(input).digest('hex');
const approve = '/api/content/approve';
const apply = '/api/content/apply?mode=copy';
const view = { role: 'developer' as const, groups: [], country: null };

async function grant(s: Signed, body = file) {
  const verifier = randomBytes(32).toString('hex');
  const digest = hash(body);
  const r = await app.raw(s, 'POST', approve, { challenge: hash(verifier + ':' + digest) });
  expect(r.status).toBe(200);
  expect(r.headers['cache-control']).toBe('no-store');
  const { code } = r.body as { code: string };
  expect(code).toMatch(/^[0-9a-f]{32}$/);
  return 'Content ' + code + '.' + verifier + '.' + digest;
}
async function post(authorization: string, body = file, path = apply, extra = {}) {
  const response = await fetch(app.origin + path, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json', ...extra },
    body,
  });
  return { status: response.status, body: await response.json() };
}

it('requires a real browser session, CSRF token, content.write and no view as', async () => {
  const challenge = 'a'.repeat(64);
  const s = await app.session('explorer');
  expect((await post('', '{}', approve)).status).toBe(401);
  expect((await app.send({ ...s, csrf: 'wrong' }, 'POST', approve, { challenge })).status).toBe(403);
  expect((await app.send(await app.session('viewer'), 'POST', approve, { challenge })).status).toBe(403);
  expect((await app.send(await app.session('admin', view), 'POST', approve, { challenge })).status).toBe(409);
  expect((await app.send(s, 'POST', approve, { challenge: 'abc' })).status).toBe(400);
});
it('imports one private draft, records the owner and refuses parallel replay', async () => {
  const s = await app.session('explorer');
  const header = await grant(s);
  const replies = await Promise.all([post(header), post(header)]);
  expect(replies.map((r) => r.status).sort()).toEqual([201, 401]);
  expect(replies.find((r) => r.status === 201)?.body).toEqual({ id: 44 });
  expect(app.values(DASHBOARD_SQL.insertDraft)).toEqual(['D', '', 'made-up-sub-explorer']);
  expect(app.records()).toHaveLength(1);
  expect(JSON.stringify(app.seen)).not.toContain(header);
});
it('limits proof to one exact file, operation and non-browser request', async () => {
  const s = await app.session('explorer');
  const header = await grant(s);
  expect((await post(header, file, '/api/reports')).status).toBe(401);
  expect((await post(header, file, apply + '&publish=1')).status).toBe(401);
  expect((await post(header, file, apply, { cookie: 'cubebi_session=' + s.value })).status).toBe(401);
  expect((await post(header, file, apply, { origin: app.origin })).status).toBe(401);
  expect((await post(header, file + ' ')).status).toBe(401);
  expect((await post(header)).status).toBe(401);
  expect(app.texts()).toEqual([]);
});
it('rechecks a role change and a new view-as context at redemption', async () => {
  const s = await app.session('admin');
  const header = await grant(s);
  app.stored(s).viewAs = view;
  expect((await post(header)).status).toBe(401);
  const other = await app.session('explorer');
  const otherHeader = await grant(other);
  app.stored(other).claims.roles = ['viewer'];
  expect((await post(otherHeader)).status).toBe(403);
  expect(app.texts()).toEqual([]);
});

it('ends approval when the authorizing session signs out', async () => {
  const s = await app.session('explorer');
  const header = await grant(s);
  const out = await app.send(s, 'POST', '/api/auth/logout');
  expect(out.status).toBe(200);
  expect((await post(header)).status).toBe(401);
  expect(app.texts()).toEqual([]);
});
