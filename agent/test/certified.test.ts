import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Config } from '../src/config.js';
import { findExamples } from '../src/certified.js';

type CertifiedItem = { name: string; header: Record<string, unknown>; body: string };

function makeCertified(
  name: string,
  userRequest: string,
  query: Record<string, unknown>,
  options: { description?: unknown; conditions?: unknown; body?: string } = {},
): CertifiedItem {
  return {
    name,
    header: {
      name,
      user_request: userRequest,
      ...(options.description === undefined ? {} : { description: options.description }),
      ...(options.conditions === undefined ? {} : { conditions: options.conditions }),
    },
    body: options.body ?? '```json\n' + JSON.stringify(query) + '\n```',
  };
}

function configWith(items: CertifiedItem[]): Config {
  return { state: 'ready', settings: {}, rules: [], certified_queries: items, skills: [] };
}

const identity = (groups: string[] = [], country: string | null = null) => ({ groups, country });
const salesQuery = { measures: ['sales.revenue'], dimensions: ['sales.city'] };
const salesVisible = ['sales.revenue', 'sales.city', 'sales.orders', 'sales.category', 'sales.region', 'sales.premium'];

test('returns name, userRequest and the parsed fenced query only, matching case- and punctuation-insensitively', () => {
  const config = configWith([
    makeCertified('revenue-by-city', 'How does revenue vary by city?', {
      measures: ['sales.revenue'],
      dimensions: ['sales.city'],
      limit: 10,
    }),
  ]);
  const result = findExamples(config, identity(), 'REVENUE, by CITY!', salesVisible);
  assert.deepEqual(result, [{
    name: 'revenue-by-city',
    userRequest: 'How does revenue vary by city?',
    query: { measures: ['sales.revenue'], dimensions: ['sales.city'], limit: 10 },
  }]);
  assert.deepEqual(Object.keys(result[0]!), ['name', 'userRequest', 'query']);
  // The query is parsed afresh on each call, not shared with the config or a prior result.
  const again = findExamples(config, identity(), 'revenue city', salesVisible);
  assert.deepEqual(again, result);
  assert.notEqual(again[0]!.query, result[0]!.query);
});

test('prioritises question overlap and breaks ties by description, capped at three', () => {
  const config = configWith([
    makeCertified('alpha', 'revenue report', salesQuery, { description: 'monthly summary' }),
    makeCertified('bravo', 'revenue city', salesQuery),
    makeCertified('charlie', 'orders channel', salesQuery, { description: 'revenue city' }),
    makeCertified('delta', 'revenue city orders', salesQuery),
    makeCertified('echo', 'revenue', salesQuery),
  ]);
  assert.deepEqual(
    findExamples(config, identity(), 'revenue city orders', salesVisible).map(r => r.name),
    ['delta', 'bravo', 'charlie'],
  );
});

test('a match found only in the description counts, and a repeated question token does not inflate the score', () => {
  const config = configWith([
    makeCertified('desc-only', 'quarterly totals', salesQuery, { description: 'revenue by city breakdown' }),
    makeCertified('req-only', 'revenue', salesQuery),
    makeCertified('unrelated', 'weather forecast', salesQuery),
  ]);
  assert.deepEqual(
    findExamples(config, identity(), 'revenue city', salesVisible).map(r => r.name),
    ['req-only', 'desc-only'],
  );
  const duplicates = configWith([
    makeCertified('city-one', 'city', salesQuery),
    makeCertified('rev', 'revenue', salesQuery),
  ]);
  assert.deepEqual(
    findExamples(duplicates, identity(), 'revenue revenue city', salesVisible).map(r => r.name),
    ['city-one', 'rev'],
  );
});

test('no overlap, an empty question or an empty config returns nothing', () => {
  const config = configWith([makeCertified('revenue-by-city', 'How does revenue vary by city?', salesQuery)]);
  for (const question of ['', '   ', '???', 'zebra']) {
    assert.deepEqual(findExamples(config, identity(), question, salesVisible), []);
  }
  assert.deepEqual(findExamples(configWith([]), identity(), 'revenue city', salesVisible), []);
});

test('conditions are filtered through applicableItems: group, country, all-must-hold and malformed denies', () => {
  const config = configWith([
    makeCertified('open', 'revenue city', salesQuery),
    makeCertified('empty', 'revenue city', salesQuery, { conditions: [] }),
    makeCertified('finance', 'revenue city', salesQuery, { conditions: [{ group: 'finance' }] }),
    makeCertified('eu', 'revenue city', salesQuery, {
      conditions: [{ user_attribute: 'country', values: ['Germany'] }],
    }),
    makeCertified('both', 'revenue city', salesQuery, {
      conditions: [{ group: 'finance' }, { user_attribute: 'country', values: ['Germany'] }],
    }),
    makeCertified('bad-attribute', 'revenue city', salesQuery, {
      conditions: [{ user_attribute: 'language', values: ['en'] }],
    }),
    makeCertified('bad-group', 'revenue city', salesQuery, { conditions: [{ group: 42 }] }),
  ]);
  const onlyBoth=configWith(config.certified_queries.filter(item=>item.name==='both'));
  for(const [group,country,expected] of [['finance','Germany',1],['sales','Germany',0],['finance',null,0]] as const){
    assert.equal(findExamples(onlyBoth,identity([group],country),'revenue city',salesVisible).length,expected);
  }
  const names = (groups: string[], country: string | null) =>
    findExamples(config, identity(groups, country), 'revenue city', salesVisible).map(r => r.name);
  assert.deepEqual(names(['finance'], 'Germany'), ['open', 'empty', 'finance']);
  assert.deepEqual(names(['sales'], 'Germany'), ['open', 'empty', 'eu']);
  assert.deepEqual(names(['finance'], null), ['open', 'empty', 'finance']);
  assert.deepEqual(names([], null), ['open', 'empty']);
  assert.deepEqual(names(['Finance'], 'germany'), ['open', 'empty']);
});

test('requires visible members and omits unsupported segment queries', () => {
  const config = configWith([
    makeCertified('visible', 'revenue city', salesQuery),
    makeCertified('hidden-dimension', 'revenue city', { measures: ['sales.revenue'], dimensions: ['sales.secret'] }),
    makeCertified('hidden-measure', 'revenue city', { measures: ['sales.secret'], dimensions: ['sales.city'] }),
    makeCertified('hidden-filter', 'revenue city', {
      ...salesQuery,
      filters: [{ member: 'sales.secret', operator: 'equals', values: ['x'] }],
    }),
    makeCertified('visible-filter', 'revenue city', {
      ...salesQuery,
      filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris'] }],
    }),
    makeCertified('hidden-segment', 'revenue city', { ...salesQuery, segments: ['sales.secret'] }),
    makeCertified('visible-segment', 'revenue city', { ...salesQuery, segments: ['sales.premium'] }),
  ]);
  assert.deepEqual(
    findExamples(config, identity(), 'revenue city', salesVisible).map(r => r.name),
    ['visible', 'visible-filter'],
  );
  // Visibility is case-sensitive and duplicates in the list add nothing.
  assert.deepEqual(findExamples(config, identity(), 'revenue city', ['Sales.revenue', 'sales.city', 'sales.premium']), []);
  assert.deepEqual(
    findExamples(config, identity(), 'revenue city', ['sales.revenue', 'sales.revenue', 'sales.city', 'sales.premium']).map(r => r.name),
    ['visible', 'visible-filter'],
  );
  assert.deepEqual(findExamples(config, identity(), 'revenue city', []), []);
});

test('findExamples does not mutate the config', () => {
  const config = configWith([
    makeCertified('revenue-by-city', 'How does revenue vary by city?', salesQuery),
    makeCertified('orders', 'revenue city', salesQuery),
  ]);
  const before = JSON.stringify(config);
  findExamples(config, identity(), 'revenue city', salesVisible);
  assert.equal(JSON.stringify(config), before);
});

test('omit certified queries grouped differently from the explicit breakdown', () => {
  const config = configWith([makeCertified('revenue-by-city', 'Revenue by city', salesQuery)]);
  for (const question of ['Revenue for two cities by region?', 'Revenue by category']) {
    assert.deepEqual(findExamples(config, identity(), question, salesVisible), []);
  }
  for (const question of ['Revenue by cities?', 'Revenue by city and region', 'Show revenue']) {
    assert.equal(findExamples(config, identity(), question, salesVisible).length, 1);
  }
});

test('distinguish sort and change phrases from actual grouping fields', () => {
  const config = configWith([makeCertified('revenue-by-city', 'Revenue by city', salesQuery)]);
  for (const question of ['Top cities ordered by revenue', 'Revenue by city sorted by revenue', 'Cities where revenue increased by 10%']) {
    assert.equal(findExamples(config, identity(), question, salesVisible).length, 1);
  }
  assert.deepEqual(findExamples(config, identity(), 'Revenue by category sorted by city', salesVisible), []);
});

test('time examples must match an explicitly requested time bucket', () => {
  const config = configWith([makeCertified('monthly', 'Monthly revenue', {
    measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }],
  })]);
  const find = (question: string) => findExamples(config, identity(), question, [...salesVisible, 'sales.ordered_at']);
  assert.equal(find('Revenue by month').length, 1);
  assert.deepEqual(find('Revenue by quarter'), []);
  assert.deepEqual(find('Revenue by category'), []);
});
