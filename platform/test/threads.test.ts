import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';

const id = '00000000-0000-4000-8000-000000000001';
const secret = 'made-up-ai-credential-for-local-tests';
const requests: Array<[string, string, unknown]> = [
  ['GET', '/api/threads', undefined],
  ['POST', '/api/threads', { title: 'Test' }],
  ['PUT', `/api/threads/${id}`, { title: 'Next' }],
  ['GET', `/api/threads/${id}`, undefined],
  ['DELETE', `/api/threads/${id}`, undefined],
  ['POST', `/api/threads/${id}/messages`, { text: 'hello' }],
];

const disabled = new TestApp();
const enabled = new TestApp();

beforeAll(async () => {
  await disabled.start();
  await enabled.start(undefined, secret);
});
afterAll(async () => {
  await disabled.stop();
  await enabled.stop();
});
beforeEach(() => {
  disabled.reset();
  enabled.reset();
});

it.each(requests)('answers 503 with AI disabled: %s %s', async (method, path, body) => {
  expect((await disabled.send(await disabled.session('viewer'), method, path, body)).status).toBe(503);
  expect(disabled.texts()).toEqual([]);
});

it.each(requests)('answers 409 under view-as: %s %s', async (method, path, body) => {
  const s = await enabled.session('admin', { role: 'viewer', groups: [], country: null });
  expect((await enabled.send(s, method, path, body)).status).toBe(409);
  expect(enabled.texts()).toEqual([]);
});

it.each([
  { text: 'hello', kind: 'assistant' },
  { text: 'hello', kind: 'tool_call' },
  { text: 'abc', owner_sub: 'other' },
  { text: ' '.repeat(40) },
  { text: 'x'.repeat(16385) },
  { text: '\u0000' },
  { text: '\uD800' },
  { text: 42 },
  { text: null },
  {},
])('rejects a forged or non-text message: %j', async (body) => {
  expect(
    (await enabled.send(await enabled.session('viewer'), 'POST', `/api/threads/${id}/messages`, body)).status,
  ).toBe(400);
  expect(enabled.texts()).toEqual([]);
});

it('rejects a non-UUID thread id without reading any rows', async () => {
  const s = await enabled.session('viewer');
  expect((await enabled.send(s, 'GET', '/api/threads/not-a-uuid')).status).toBe(400);
  expect((await enabled.send(s, 'POST', '/api/threads/not-a-uuid/messages', { text: 'hello' })).status).toBe(400);
  expect(enabled.texts()).toEqual([]);
});

it('checks pagination, CSRF, private titles and ownership before writing', async () => {
  const s = await enabled.session('viewer');
  for (const suffix of ['?offset=-1', '?offset=3&offset=4', '?owner=other', '/' + id + '?after=9223372036854775808']) {
    expect((await enabled.send(s, 'GET', '/api/threads' + suffix)).status).toBe(400);
  }
  for (const body of [{ title: '  ' }, { title: 'x'.repeat(201) }, { title: 'Test', owner_sub: 'other' }]) {
    expect((await enabled.send(s, 'POST', '/api/threads', body)).status).toBe(400);
  }
  expect((await enabled.send({ ...s, csrf: 'bad' }, 'POST', '/api/threads', { title: 'Hi' })).status).toBe(403);
  expect(enabled.texts()).toEqual([]);
  const page = await enabled.raw(s, 'GET', '/api/threads');
  expect(page.headers['cache-control']).toBe('no-store');
  expect(page.body).toEqual({ items: [], next: null });
  expect(enabled.seen[0]?.values?.[0]).toBe('made-up-sub-viewer');
});
