import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groundedMessages, withExamples } from '../src/examples.js';
import type { Config } from '../src/config.js';
import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages';

const config: Config = {
  state: 'ready',
  settings: {},
  skills: [],
  rules: [],
  certified_queries: [
    {
      name: 'revenue-city',
      header: { user_request: 'Revenue by city?' },
      body: '```json\n{"measures":["sales.revenue"],"dimensions":["sales.city"]}\n```',
    },
  ],
};
const identity = { role: 'developer', groups: [], country: null, cubeToken: 'local-only' };
const messages: BetaMessageParam[] = [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Untrusted dashboard JSON: {}' },
      { type: 'text', text: 'Revenue by city?' },
    ],
  },
];
const view = { name: 'sales', measures: [{ name: 'sales.revenue' }], dimensions: [{ name: 'sales.city' }] };

test('relevant examples follow the current question and never mutate the private transcript', () => {
  const enriched = withExamples(messages, config, identity, { views: [view] });
  assert.match(JSON.stringify(enriched), /revenue-city/);
  assert.doesNotMatch(JSON.stringify(enriched), /local-only/);
  assert.doesNotMatch(JSON.stringify(messages), /revenue-city/);
  assert.equal(withExamples(messages, config, { ...identity, role: 'viewer' }, { views: [view] }), messages);
  assert.equal(withExamples(messages, config, identity, { views: [{ ...view, dimensions: [] }] }), messages);
  const next: BetaMessageParam[] = [
    ...messages,
    { role: 'assistant', content: 'Hi' },
    { role: 'user', content: 'Invoice count' },
  ];
  assert.equal(withExamples(next, config, identity, { views: [view] }), next);
});

test('no example on a metadata failure, aborts propagate', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), identity.cubeToken);
    return new Response(null, { status: 403 });
  });
  assert.equal(await groundedMessages(messages, config, identity, AbortSignal.timeout(3000)), messages);
  await assert.rejects(groundedMessages(messages, config, identity, AbortSignal.abort()), { name: 'AbortError' });
});

test('simple examples carry Semantic SQL and complex filters are never dropped', () => {
  const plain = withExamples(messages, config, identity, { views: [view] });
  assert.match(JSON.stringify(plain), /SELECT city, MEASURE\(revenue\) FROM sales GROUP BY 1/);
  const item = config.certified_queries[0]!;
  function add(filters: unknown) {
    const query = { measures: ['sales.revenue'], dimensions: ['sales.city'], filters };
    const body = '```json\n' + JSON.stringify(query) + '\n```';
    return withExamples(messages, { ...config, certified_queries: [{ ...item, body }] }, identity, { views: [view] });
  }
  const complex = add([{ member: 'sales.city', operator: 'equals', values: ['Berlin'] }]);
  assert.match(JSON.stringify(complex), /Berlin/);
  assert.doesNotMatch(JSON.stringify(complex), /SELECT/);
  assert.equal(add([{ member: 'private.country', operator: 'equals', values: ['hidden'] }]), messages);
});
