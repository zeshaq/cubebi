import jwt from 'jsonwebtoken';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { TestApp } from './helpers/app.js';

const secret = 'made-up-ai-credential-for-local-tests';
const app = new TestApp();
const status = '/api/admin/ai';
const check = status + '/check';
const usage = {
  durationMs: 18,
  stopReason: 'end_turn',
  attempts: [
    {
      model: 'claude-opus-5-5',
      inputTokens: 30,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      hourWriteTokens: 0,
    },
  ],
};
const send = vi.fn<typeof fetch>();

beforeAll(() => app.start(undefined, secret));
afterAll(() => app.stop());
beforeEach(() => {
  app.reset();
  app.answer = (text) => (text.includes('AS stamp') ? { rows: [{ reason: null }] } : { rowCount: 1 });
  send.mockReset();
  vi.stubGlobal('fetch', send);
});
afterEach(() => vi.unstubAllGlobals());

it('stays disabled without configuration and never contacts the service', async () => {
  const off = new TestApp();
  await off.start();
  try {
    const admin = await off.session('admin');
    expect(await off.send(admin, 'GET', status)).toEqual({ status: 200, body: { enabled: false } });
    expect((await off.send(admin, 'POST', check, {})).status).toBe(503);
    expect(off.records()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  } finally {
    await off.stop();
  }
});

it('checks only as the signed-in admin after the attempt has been audited', async () => {
  const admin = await app.session('admin', null, { groups: ['sales'] });
  const config = await app.raw(admin, 'GET', status);
  expect(config.body).toEqual({ enabled: true });
  expect(config.headers['cache-control']).toBe('no-store');
  expect(send).not.toHaveBeenCalled();
  let before: unknown;
  send.mockImplementationOnce(() => {
    before = app.records();
    return Promise.resolve(Response.json({ answer: 'Three views', usage, debug: 'hidden' }));
  });
  const reply = await app.raw(admin, 'POST', check, {});
  expect(before).toEqual([['ai.check', 'ok', null, null, '{}']]);
  expect(reply.body).toEqual({ answer: 'Three views' });
  expect(reply.headers['cache-control']).toBe('no-store');
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0]!;
  expect(url).toBe('http://agent:8080/check');
  expect(init).toMatchObject({
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
  });
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  if (typeof init?.body !== 'string') throw new Error('Missing request body');
  const body = JSON.parse(init.body) as { cubeToken: string };
  expect(Object.keys(body)).toEqual(['cubeToken']);
  expect(jwt.verify(body.cubeToken, 'made-up-cube-secret-for-content-tests')).toMatchObject({
    sub: 'made-up-sub-admin',
    cubeCloud: { groups: ['sales'] },
    cubebi: { role: 'admin' },
  });
});

it('rejects view-as, bad CSRF, user input and failed audits before any model call', async () => {
  const simulated = await app.session('admin', { role: 'viewer', groups: [], country: null });
  expect((await app.send(simulated, 'GET', status)).status).toBe(403);
  expect((await app.send(simulated, 'POST', check, {})).status).toBe(403);
  const admin = await app.session('admin');
  expect((await app.send({ ...admin, csrf: 'bad' }, 'POST', check, {})).status).toBe(403);
  for (const body of [[], { prompt: 'question' }, { cubeToken: 'other' }])
    expect((await app.send(admin, 'POST', check, body)).status).toBe(400);
  expect((await app.send(admin, 'POST', check + '?prompt=question', {})).status).toBe(400);
  expect(app.records()).toEqual([]);
  app.auditAnswer = new Error('failed');
  expect((await app.send(admin, 'POST', check, {})).status).toBe(500);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  new Response('private', { status: 500 }),
  new Response('not JSON'),
  Response.json({ answer: '' }),
  Response.json({ answer: 'A'.repeat(16385) }),
  Response.json({ answer: 'valid', extra: 'A'.repeat(65536) }),
])('sanitizes unavailable, malformed and oversized responses', async (response) => {
  send.mockResolvedValueOnce(response);
  expect(await app.send(await app.session('admin'), 'POST', check, {})).toEqual({
    status: 502,
    body: { error: 'AI check unavailable' },
  });
  expect(app.records()).toHaveLength(1);
});

it.each(['viewer', 'explorer', 'developer'] as const)('refuses a %s before parsing the check body', async (role) => {
  const signed = await app.session(role);
  expect((await app.send(signed, 'GET', status)).status).toBe(403);
  expect((await app.send(signed, 'POST', check, { prompt: 'x'.repeat(2048) })).status).toBe(403);
  expect(app.records()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

it('keeps refused usage but never forwards partial text', async () => {
  send.mockResolvedValueOnce(
    Response.json({ usage: { ...usage, stopReason: 'refusal' }, answer: 'discard' }, { status: 502 }),
  );
  expect((await app.send(await app.session('admin'), 'POST', check, {})).status).toBe(502);
  const update = app.seen.find((q) => q.text.startsWith('UPDATE model_calls'));
  expect(update?.values?.slice(1, 10)).toEqual([
    'failed',
    18,
    'claude-opus-5-5',
    'refusal',
    30,
    5,
    0,
    0,
    '0.000220000',
  ]);
});
it('blocks model access when the ledger cannot be opened', async () => {
  app.answer = () => new Error('Unavailable');
  expect((await app.send(await app.session('admin'), 'POST', check, {})).status).toBe(500);
  expect(send).not.toHaveBeenCalled();
});

it('withholds the answer and reports a sanitized accounting failure after a call', async () => {
  app.answer = (text) =>
    text.startsWith('UPDATE model_calls') ? new Error('database details') : { rows: [{ reason: null }], rowCount: 1 };
  send.mockResolvedValueOnce(Response.json({ answer: 'partial', usage }));
  const result = await app.send(await app.session('admin'), 'POST', check, {});
  expect(result.status).toBe(503);
  expect(JSON.stringify(result.body)).not.toMatch(/database details|partial/);
  expect(send).toHaveBeenCalledTimes(1);
});

it('reports budget exhaustion before sending a request', async () => {
  app.answer = (text) => (text.includes('AS stamp') ? { rows: [{ reason: 'day' }] } : { rowCount: 1 });
  const reply = await app.send(await app.session('admin'), 'POST', check, {});
  expect(reply.status).toBe(429);
  expect(JSON.stringify(reply.body)).toContain('00:00 UTC');
  expect(send).not.toHaveBeenCalled();
});
