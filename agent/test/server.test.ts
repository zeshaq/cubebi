import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, test, type TestContext } from 'node:test';
import { createServer } from '../src/server.js';

type Check = (token: string, signal: AbortSignal) => Promise<string>;
const SECRET = 'test-secret';

async function start(t: TestContext, check: Check): Promise<string> {
  const server: Server = createServer(SECRET, check);
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  assert.ok(address.port > 0);
  return `http://127.0.0.1:${address.port}`;
}

interface Reply {
  status: number;
  text: string;
  contentType: string | null;
}

async function request(base: string, path: string, init: RequestInit): Promise<Reply> {
  const response = await fetch(`${base}${path}`, init);
  return {
    status: response.status,
    text: await response.text(),
    contentType: response.headers.get('content-type'),
  };
}

function post(base: string, body: unknown, authorization?: string): Promise<Reply> {
  return request(base, '/check', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization === undefined ? {} : { authorization }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const bearer = (secret: string = SECRET): string => `Bearer ${secret}`;

function recorder(answer = 'the answer') {
  const calls: { token: string; signal: AbortSignal }[] = [];
  const check: Check = async (token, signal) => {
    calls.push({ token, signal });
    return answer;
  };
  return { calls, check };
}

describe('POST /check', () => {
  test('returns the answer for a valid token', async (t) => {
    const { calls, check } = recorder();
    const base = await start(t, check);
    const reply = await post(base, { cubeToken: 'cube-token-1' }, bearer());
    assert.equal(reply.status, 200);
    assert.match(reply.contentType ?? '', /^application\/json/);
    assert.deepEqual(JSON.parse(reply.text), { answer: 'the answer' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.token, 'cube-token-1');
    assert.ok(calls[0]?.signal instanceof AbortSignal);
    assert.equal(calls[0]?.signal.aborted, false);
  });

  test('refuses bad auth without calling check', async (t) => {
    const { calls, check } = recorder();
    const base = await start(t, check);
    for (const authorization of [undefined, bearer('wrong'), 'Bearer', `Basic ${SECRET}`, bearer(`${SECRET} extra`)]) {
      calls.length = 0;
      const reply = await post(base, { cubeToken: 'cube-token-1' }, authorization);
      assert.equal(reply.status, 401, String(authorization));
      assert.equal(calls.length, 0);
    }
  });

  test('refuses invalid bodies without calling check', async (t) => {
    const { calls, check } = recorder();
    const base = await start(t, check);
    const bodies: unknown[] = [
      { cubeToken: 'cube-token-1', extra: true },
      {},
      { cubeToken: '' },
      { cubeToken: 42 },
      { cubeToken: null },
      [],
      '"cube-token-1"',
      '{',
      '',
    ];
    for (const body of bodies) {
      calls.length = 0;
      const reply = await post(base, body, bearer());
      assert.equal(reply.status, 400, JSON.stringify(body));
      assert.equal(calls.length, 0);
    }
  });

  test('refuses wrong method, path and content type', async (t) => {
    const { calls, check } = recorder();
    const base = await start(t, check);
    assert.equal((await request(base, '/check', { method: 'GET', headers: { authorization: bearer() } })).status, 404);
    assert.equal(
      (await request(base, '/other', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: bearer() },
        body: JSON.stringify({ cubeToken: 'cube-token-1' }),
      })).status,
      404,
    );
    assert.equal(
      (await request(base, '/check', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', authorization: bearer() },
        body: JSON.stringify({ cubeToken: 'cube-token-1' }),
      })).status,
      415,
    );
    assert.equal(calls.length, 0);
  });

  test('refuses an oversize body without calling check', async (t) => {
    const { calls, check } = recorder();
    const base = await start(t, check);
    const reply = await post(base, { cubeToken: 'a'.repeat(256 * 1024) }, bearer());
    assert.equal(reply.status, 413);
    assert.equal(calls.length, 0);
  });

  test('sanitizes check errors', async (t) => {
    const base = await start(t, async () => {
      throw new Error(`db failed for cube-token-secret at /srv/internal with ${SECRET}`);
    });
    const reply = await post(base, { cubeToken: 'cube-token-1' }, bearer());
    assert.equal(reply.status, 502);
    assert.equal(reply.text, '');
    for (const leaked of ['db failed', 'cube-token-secret', '/srv/internal', SECRET, '\n    at ']) {
      assert.ok(!reply.text.includes(leaked), leaked);
    }

    const other = await start(t, async (): Promise<string> => {
      throw 'leaked-string-value';
    });
    const reply2 = await post(other, { cubeToken: 'cube-token-1' }, bearer());
    assert.equal(reply2.status, 502);
    assert.ok(!reply2.text.includes('leaked-string-value'));
  });
});
