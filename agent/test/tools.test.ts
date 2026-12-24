import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { runTool, toolsFor } from '../src/tools.js';

const signal = new AbortController().signal;
const ctx = (role: string, overrides: { cubeToken?: string } = {}) =>
  ({ role, cubeToken: 'synthetic-token', cubeUrl: 'http://cube:4000', ...overrides });

function assertError(result: unknown): void {
  assert.equal(typeof result, 'object');
  assert.notEqual(result, null);
  assert.equal(Array.isArray(result), false);
  assert.deepEqual(Object.keys(result as object), ['error']);
  const error = (result as { error: unknown }).error;
  assert.equal(typeof error, 'string');
  assert.ok((error as string).length > 0);
}

function mockFetch(t: TestContext): { calls: () => number } {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ cubes: [] });
  });
  return { calls: () => calls };
}

test('toolsFor offers list_views to all roles and query/to_chart only to developer/admin', () => {
  const names = (role: string) => toolsFor(role).map((tool) => tool.name);
  assert.deepEqual(names('viewer'), ['list_views']);
  assert.deepEqual(names('explorer'), ['list_views']);
  assert.deepEqual(names('developer'), ['list_views', 'query', 'to_chart']);
  assert.deepEqual(names('admin'), ['list_views', 'query', 'to_chart']);
  assert.deepEqual(names('unknown'), []);
  assert.deepEqual(names(''), []);
});

test('list_views runs for every role', async (t) => {
  const { calls } = mockFetch(t);
  for (const role of ['viewer', 'explorer', 'developer', 'admin']) {
    const result: unknown = await runTool(ctx(role), 'list_views', {}, signal);
    assert.equal(typeof result, 'object');
    assert.notEqual(result, null);
    assert.equal('error' in (result as object), false);
  }
  assert.equal(calls(), 4);
});

test('viewer and explorer are denied query and to_chart before fetch', async (t) => {
  const { calls } = mockFetch(t);
  const inputs: Record<string, unknown> = {
    query: { sql: 'SELECT city FROM sales' },
    to_chart: { sql: 'SELECT city FROM sales' },
  };
  for (const role of ['viewer', 'explorer']) {
    for (const [name, input] of Object.entries(inputs)) {
      assertError(await runTool(ctx(role), name, input, signal));
    }
  }
  assertError(await runTool(ctx('unknown'), 'list_views', {}, signal));
  assertError(await runTool(ctx('admin'), 'unknown_tool', {}, signal));
  assert.equal(calls(), 0);
});

test('invalid tool inputs and context resolve to an error before fetch', async (t) => {
  const { calls } = mockFetch(t);
  for (const name of ['query', 'to_chart']) {
    for (const input of [{}, null, { sql: 'SELECT city FROM sales', role: 'admin' },
      { sql: 'SELECT city FROM sales', cubeToken: 'override' }]) {
      assertError(await runTool(ctx('developer'), name, input, signal));
    }
  }
  for (const input of [{ extra: true }, null, []]) {
    assertError(await runTool(ctx('admin'), 'list_views', input, signal));
  }
  assertError(await runTool(ctx('admin', { cubeToken: ' ' }), 'list_views', {}, signal));
  assert.equal(calls(), 0);
});

test('both SQL tools pass the session token only to Cube and honor cancellation', async t => {
  for (const name of ['query', 'to_chart']) {
    const controller = new AbortController();
    const seen: { url: URL; options: RequestInit }[] = [];
    const mock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
      seen.push({ url: new URL(url), options });
      if (options.method === 'DELETE') return new Response(null);
      controller.abort();
      options.signal?.throwIfAborted();
      throw new Error('Expected the combined signal to abort');
    });
    await assert.rejects(runTool(ctx('developer'), name, { sql: 'SELECT city FROM sales' }, controller.signal),
      { name: 'AbortError' });
    assert.equal(seen.length, name === 'query' ? 2 : 1);
    for (const { url, options } of seen) {
      assert.equal(url.origin, 'http://cube:4000');
      assert.equal(new Headers(options.headers).get('authorization'), 'synthetic-token');
      assert.equal(options.redirect, 'error');
    }
    const first = seen[0]!;
    assert.equal(first.url.pathname, '/cubejs-api/v1/' + (name === 'query' ? 'cubesql' : 'convert-query'));
    assert.equal(first.options.signal?.aborted, true);
    if (name === 'query') {
      const id = new Headers(first.options.headers).get('x-request-id');
      assert.ok(id);
      assert.equal(seen[1]?.options.method, 'DELETE');
      assert.equal(seen[1]?.url.pathname, '/cubejs-api/v1/running-query/' + id);
    }
    mock.mock.restore();
  }
});
