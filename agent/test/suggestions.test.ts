import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleSuggestions, suggestions } from '../src/suggestions.js';

const sales = ['How does revenue vary by city?', 'How many units sold in each category?'];
const orders = ['How many orders came through each channel?'];
const approved = [{ view: 'sales', questions: sales }, { view: 'orders_overview', questions: orders }];
const config = { suggestions: { sales, orders_overview: orders }, accessible_views: ['sales', 'orders_overview'] };

test('approved suggestions are returned for visible accessible views', () => {
  assert.deepEqual(visibleSuggestions(config, ['sales', 'orders_overview']), approved);
  assert.deepEqual(visibleSuggestions({ ...config, accessible_views: ['sales'] }, ['sales', 'orders_overview']), [approved[0]!]);
  assert.deepEqual(visibleSuggestions({ ...config, accessible_views: ['orders_overview'] }, ['sales', 'orders_overview']), [approved[1]!]);
  assert.deepEqual(visibleSuggestions({ suggestions: config.suggestions }, ['sales', 'orders_overview']), approved);
});

test('absent settings and hidden views return nothing extra', () => {
  for (const absent of [{}, { accessible_views: ['sales'] }, { suggestions: undefined }, { suggestions: null },
    { suggestions: [] }, { suggestions: 'sales' }]) {
    assert.deepEqual(visibleSuggestions(absent, ['sales', 'orders_overview']), []);
  }
  assert.deepEqual(visibleSuggestions(config, ['orders_overview']), [approved[1]!]);
  assert.deepEqual(visibleSuggestions(config, []), []);
});

test('matching is exact and case-sensitive', () => {
  assert.deepEqual(visibleSuggestions(config, ['Sales', 'ORDERS_OVERVIEW']), []);
  assert.deepEqual(visibleSuggestions({ ...config, accessible_views: ['Sales'] }, ['sales']), []);
  assert.deepEqual(visibleSuggestions({ suggestions: { Sales: sales } }, ['sales']), []);
});

test('prototype-colliding names require own entries', () => {
  assert.deepEqual(visibleSuggestions({ suggestions: {} }, ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']), []);
  assert.deepEqual(visibleSuggestions({ suggestions: Object.create({ sales }) }, ['sales']), []);
  const parsed = JSON.parse('{"__proto__":["Proto?"],"constructor":["Ctor?"],"sales":["How does revenue vary by city?"]}');
  assert.deepEqual(visibleSuggestions({ suggestions: parsed }, ['__proto__', 'constructor', 'sales']).map(r => r.view),
    ['__proto__', 'constructor', 'sales']);
  assert.equal((Object.prototype as Record<string, unknown>).polluted, undefined);
});

test('menu reads only locally visible metadata, fails closed and respects cancellation', async t => {
  const fixture = { state:'ready' as const, settings:config, rules:[], skills:[], certified_queries:[] };
  const visible = { public:true, isVisible:true, type:'view' };
  const member = { ...visible, name:'sales.total', type:'number' };
  const cubes = [
    { ...visible, name:'sales', measures:[member] },
    { ...visible, name:'orders_overview', measures:[{...member,name:'orders_overview.total',isVisible:false}] },
  ];
  const signal = AbortSignal.timeout(3000);
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    requests.push(url.href);
    if (new Headers(init.headers).get('authorization') !== 'fixture') return new Response(null, {status:403});
    return Response.json({ cubes });
  });
  assert.deepEqual(await suggestions(fixture, 'fixture', signal), [approved[0]]);
  assert.deepEqual(await suggestions(fixture, 'denied', signal), []);
  await assert.rejects(suggestions(fixture, 'fixture', AbortSignal.abort()), {name:'AbortError'});
  assert.deepEqual(requests, Array(2).fill('http://cube:4000/cubejs-api/v1/meta'));
});
