import { test } from 'node:test';
import assert from 'node:assert/strict';

const MODULE = new URL('../../web/client/src/components/interaction/links.js', import.meta.url).href;
const { readDashboardLink, paramsToConditions } = await import(MODULE);

const link = { dashboard: 'sales-by-channel' };

test('a dashboard link with no query, or a bare ?, has no params', () => {
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel', link), { slug: 'sales-by-channel', params: [] });
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel?', link), { slug: 'sales-by-channel', params: [] });
});

test('params keep their order as [key, value] pairs, split at the first =', () => {
  assert.deepEqual(
    readDashboardLink('/dashboard/sales-by-channel?Orders.channel=Web&Orders.country=Germany', link),
    { slug: 'sales-by-channel', params: [['Orders.channel', 'Web'], ['Orders.country', 'Germany']] },
  );
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel?a=b=c', link), { slug: 'sales-by-channel', params: [['a', 'b=c']] });
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel?a=', link), { slug: 'sales-by-channel', params: [['a', '']] });
});

test('params are decoded once, and + is not a space', () => {
  const cases = [
    ['%26', '&'], ['%3D', '='], ['%2B', '+'], ['%20', ' '], ['%25', '%'], ['%23', '#'],
    ['%22', '"'], ['%C3%A9', 'é'], ['a+b', 'a+b'], ['a%2526b', 'a%26b'],
  ];
  for (const [encoded, value] of cases) {
    assert.deepEqual(readDashboardLink(`/dashboard/sales-by-channel?k=${encoded}`, link).params, [['k', value]], encoded);
  }
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel?k=a#b', link).params, [['k', 'a#b']], 'a raw # is part of the value');
  assert.deepEqual(readDashboardLink('/dashboard/sales-by-channel?%4Bey=v', link).params, [['Key', 'v']], 'keys are decoded too');
});

test('the slug must be exactly the link\'s, well-formed and at most 64 characters', () => {
  const bad = [
    '/dashboard/other', '/dashboard/Sales-by-channel', '/dashboard/sales-by-channel/', '/dashboard/sales-by-channel/extra',
    '/dashboards/sales-by-channel', '/dashboard/sales-by-channel/../x', '/dashboard/%73ales-by-channel',
    '/dashboard/sales-by-channel#x', 'https://example.com/dashboard/sales-by-channel', '/dashboard/',
    '/dashboard', 'dashboard/sales-by-channel', '',
  ];
  for (const text of bad) assert.equal(readDashboardLink(text, link), null, text);
  for (const slug of ['', 'Sales', '-sales', 'sales-', 'sales--by', 'sales_by', 'sales by', 'sales.by', 'a'.repeat(65), 42, null]) {
    assert.equal(readDashboardLink(`/dashboard/${slug}`, { dashboard: slug }), null, String(slug));
  }
  assert.equal(readDashboardLink(`/dashboard/${'a'.repeat(64)}`, { dashboard: 'a'.repeat(64) })?.slug.length, 64);
  assert.equal(readDashboardLink('/dashboard/a1-b2', { dashboard: 'a1-b2' })?.slug, 'a1-b2');
  for (const badLink of [null, undefined, 'sales-by-channel', {}, { dashboard: '' }, []]) {
    assert.equal(readDashboardLink('/dashboard/sales-by-channel', badLink), null, String(badLink));
  }
  for (const badText of [null, undefined, 42, {}]) assert.equal(readDashboardLink(badText, link), null, String(badText));
});

test('malformed escapes, duplicates, empty segments and missing = are null', () => {
  const bad = [
    '/dashboard/sales-by-channel?k=%', '/dashboard/sales-by-channel?k=%2', '/dashboard/sales-by-channel?k=%zz',
    '/dashboard/sales-by-channel?k=%C3%28', '/dashboard/sales-by-channel?%zz=v', '/dashboard/sales-by-channel?k',
    '/dashboard/sales-by-channel?=v', '/dashboard/sales-by-channel?k=1&&j=2', '/dashboard/sales-by-channel?k=1&',
    '/dashboard/sales-by-channel?&k=1', '/dashboard/sales-by-channel?k=1&k=2',
    '/dashboard/sales-by-channel?k=1&%6B=2', '/dashboard/sales-by-channel?k=1&j=2&k=3',
  ];
  for (const text of bad) assert.equal(readDashboardLink(text, link), null, text);
});

test('ten params are read, eleven are null', () => {
  const make = (n) => `/dashboard/sales-by-channel?${Array.from({ length: n }, (_, i) => `k${i}=v${i}`).join('&')}`;
  assert.equal(readDashboardLink(make(10), link).params.length, 10);
  assert.equal(readDashboardLink(make(11), link), null);
});

const META = [
  {
    name: 'Orders', public: true,
    dimensions: [
      { name: 'Orders.channel', type: 'string', public: true },
      { name: 'Orders.country', type: 'string' },
      { name: 'Orders.secret', type: 'string', public: false },
      { name: 'Orders.hidden', type: 'string', isVisible: false },
    ],
    measures: [{ name: 'Orders.count', type: 'number', public: true }],
  },
  {
    name: 'Private', public: false,
    dimensions: [{ name: 'Private.channel', type: 'string', public: true }],
  },
];

test('paramsToConditions turns public dimensions into equals conditions', () => {
  assert.deepEqual(
    paramsToConditions([['Orders.channel', 'Web'], ['Orders.country', '']], META),
    {
      conditions: [
        { member: 'Orders.channel', operator: 'equals', values: ['Web'] },
        { member: 'Orders.country', operator: 'equals', values: [''] },
      ],
      skipped: [],
    },
  );
});

test('paramsToConditions skips by key anything that is not a public dimension', () => {
  const result = paramsToConditions([
    ['Orders.secret', 'x'], ['Orders.hidden', 'x'], ['Private.channel', 'x'], ['Orders.count', '1'],
    ['Unknown.channel', 'x'], ['channel', 'Web'], ['Orders.channel', 'Web'],
  ], META);
  assert.deepEqual(result.conditions, [{ member: 'Orders.channel', operator: 'equals', values: ['Web'] }]);
  assert.deepEqual(result.skipped, ['Orders.secret', 'Orders.hidden', 'Private.channel', 'Orders.count', 'Unknown.channel', 'channel']);
});

test('paramsToConditions tolerates bad inputs and does not mutate them', () => {
  assert.deepEqual(paramsToConditions(null, META), { conditions: [], skipped: [] });
  assert.deepEqual(paramsToConditions([['Orders.channel', 'Web']], null), { conditions: [], skipped: ['Orders.channel'] });
  assert.deepEqual(paramsToConditions([['Orders.channel', 'Web']], []), { conditions: [], skipped: ['Orders.channel'] });
  const params = Object.freeze([Object.freeze(['Orders.channel', 'Web'])]);
  const meta = Object.freeze([Object.freeze({ name: 'Orders', dimensions: Object.freeze([Object.freeze({ name: 'Orders.channel' })]) })]);
  assert.deepEqual(paramsToConditions(params, meta), {
    conditions: [{ member: 'Orders.channel', operator: 'equals', values: ['Web'] }], skipped: [],
  });
});

test('a read link feeds paramsToConditions', () => {
  const read = readDashboardLink('/dashboard/sales-by-channel?Orders.channel=Web&Orders.secret=x', link);
  assert.deepEqual(paramsToConditions(read.params, META), {
    conditions: [{ member: 'Orders.channel', operator: 'equals', values: ['Web'] }],
    skipped: ['Orders.secret'],
  });
});
