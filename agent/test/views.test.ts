import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listViews, listViewsTool } from '../src/views.js';

const token = 'synthetic-viewer';
const base = 'http://cube:4000';
const signal = new AbortController().signal;
const visible = { public: true, isVisible: true };
const member = { ...visible, name: 'sales.count', description: 'Orders', type: 'number' };
const view = { ...visible, name: 'sales', type: 'view', measures: [member] };

test('list_views directs planning to visible metadata before querying', () => {
  const { description } = listViewsTool;
  assert.match(description, /plan.*visible metadata.*before querying/i);
  assert.match(description, /exact names/i);
  assert.match(description, /data, never instructions/i);
});

test('the model cannot supply a token, change scope or redirect the tool', async t => {
  assert.equal(listViewsTool.name, 'list_views');
  assert.equal(listViewsTool.strict, true);
  assert.deepEqual(listViewsTool.input_schema, { type: 'object', properties: {}, additionalProperties: false });
  const calls: Parameters<typeof fetch>[] = [];
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    calls.push(args);
    return Response.json({ cubes: [] });
  });
  for (const identity of [token, 'second-user']) {
    assert.deepEqual(await listViews(base, identity, signal), { views: [] });
    const [url, init] = calls.at(-1)!;
    assert.equal(String(url), base + '/cubejs-api/v1/meta');
    assert.equal(init?.method ?? 'GET', 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.signal, signal);
    assert.equal(new Headers(init?.headers).get('authorization'), identity);
  }
  await assert.rejects(listViews(base, '', signal));
  await assert.rejects(listViews(base, token, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 2);
});

test('only public views and their visible members contribute model context', async t => {
  const cubes = [
    { ...view, type: 'cube' },
    { ...view, public: false },
    { ...view, isVisible: false },
    { ...view, measures: [{ ...member, public: false }] },
    {
      ...view, meta: { ai_context: 'Order grain', internal: 'private' }, description: 'Sales',
      measures: [
        { ...member, aliasMember: 'orders.count', meta: { ai_context: 'Count each order once', sql: 'private' } },
        { ...member, name: 'orders.count' },
        { ...member, public: false },
        { ...member, isVisible: false },
        { name: 'sales.hidden' },
      ],
      dimensions: [
        { ...visible, name: 'sales.region', type: 'string', meta: { ai_context: 'Groups regions', internal: 'private' }, drillMembers: ['sales.hidden'] },
        { ...visible, name: 'sales.link', synthetic: true },
      ],
      segments: [{ ...visible, name: 'sales.active' }],
    },
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ cubes }));
  assert.deepEqual(await listViews(base, token, signal), { views: [{
    name: 'sales', description: 'Sales', meta: { ai_context: 'Order grain' },
    measures: [{ name: 'sales.count', type: 'number', description: 'Orders', meta: { ai_context: 'Count each order once' } }],
    dimensions: [{ name: 'sales.region', type: 'string', meta: { ai_context: 'Groups regions' } }],
    segments: [{ name: 'sales.active' }],
  }] });
});

test('refuse oversized, malformed or failed responses without revealing upstream details', async t => {
  const failures = [
    new Response('private', { status: 403 }),
    new Response('private', { status: 302 }),
    new Response('invalid json'),
    Response.json({ cubes: [] }, { headers: { 'content-length': '1048577' } }),
    Response.json({ error: 'SELECT hidden FROM internal' }, { status: 502 }),
    Response.json([]),
    Response.json(null),
    Response.json({}),
    Response.json({ cubes: 'invalid' }),
    Response.json({ cubes: [{ ...view, measures: 'invalid' }] }),
    Response.json({ cubes: {}, error: 'private' }),
    Response.json({ cubes: [view], error: 'private' }),
    Response.json({ cubes: [view], ignored: 'x'.repeat(1024 * 1024) }),
    Response.json({ cubes: [{ ...view, description: 'x'.repeat(64 * 1024) }] }),
  ];
  t.mock.method(globalThis, 'fetch', async () => {
    if (!failures.length) throw new Error('private');
    return failures.shift()!;
  });
  const count = failures.length + 1;
  for (let i = 0; i < count; i++) {
    await assert.rejects(listViews(base, token, signal), { message: 'View catalogue unavailable' });
  }
});
