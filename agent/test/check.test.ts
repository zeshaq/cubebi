import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientFor, check } from '../src/check.js';

test('the SDK receives only public model data, never the Cube identity or arbitrary fields', async t => {
  const signal = AbortSignal.timeout(5000);
  const visible = { isVisible: true, public: true };
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(String(url), 'http://cube:4000/cubejs-api/v1/meta');
    assert.equal(new Headers(options.headers).get('authorization'), 'example-cube-token');
    return Response.json({ cubes: [{ ...visible, type: 'view', name: 'sales', measures: [
      { ...visible, name: 'sales.total', sql: 'private-expression', meta: { ai_context: 'in dollars' } },
      { ...visible, name: 'sales.hidden', public: false },
    ] }] });
  });
  let reason = 'end_turn';
  let calls = 0;
  const client = clientFor('fixture-key', async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://api.anthropic.com/v1/messages');
    assert.equal(init?.redirect, 'error');
    const request = String(init?.body);
    assert.match(request, /sales.total/);
    assert.match(request, /in dollars/);
    assert.doesNotMatch(request, /sales.hidden|private-expression|example-cube-token/);
    const body = JSON.parse(request);
    assert.equal(body.tools[0].strict, true);
    assert.equal(body.tool_choice.type, 'none');
    return Response.json({ type: 'message', role: 'assistant', stop_reason: reason,
      content: [{ type: 'text', text: ' What were total sales? ' }] });
  });
  assert.equal(await check(client, 'example-cube-token', signal), 'What were total sales?');
  assert.equal(calls, 1);
  for (reason of ['max_tokens', 'tool_use', 'refusal', 'pause_turn', 'stop_sequence', 'unknown']) {
    await assert.rejects(check(client, 'example-cube-token', signal), /Incomplete/);
  }
  assert.equal(calls, 7);
});

test('an unavailable catalogue prevents any model request', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  let calls = 0;
  const client = clientFor('fixture-key', async () => { calls++; throw new Error(); });
  await assert.rejects(check(client, 'token', AbortSignal.timeout(1000)));
  assert.equal(calls, 0);
});
