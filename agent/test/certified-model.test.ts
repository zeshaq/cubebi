import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { dependencies, publicIndex } from './certified-dependencies.js';
import { loadAgentConfig, type Config } from '../src/config.js';

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z_]\w*$/.test(value);
}

function mapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function publicMembers(source: string, file: string) {
  const model: unknown = parse(source);
  assert.ok(mapping(model) && Array.isArray(model.views) && model.views.length === 1,
    file + ': expected one view');
  const view: unknown = model.views[0];
  assert.ok(mapping(view) && identifier(view.name) && Array.isArray(view.cubes) && view.cubes.length,
    file + ': expected a named view with cubes');
  const members: string[] = [];
  for (const [index, cube] of view.cubes.entries()) {
    const location = file + ': cubes[' + index + ']';
    assert.ok(mapping(cube) && (cube.prefix === undefined || cube.prefix === false) &&
      cube.excludes === undefined && Array.isArray(cube.includes) && cube.includes.length,
      location + ': expected explicit unprefixed includes');
    for (const [i, include] of cube.includes.entries()) {
      const error = location + '.includes[' + i + ']: unsupported include';
      let name: unknown = include;
      if (mapping(include)) {
        assert.ok(identifier(include.name) && Object.keys(include).every(k => k === 'name' || k === 'alias'), error);
        name = 'alias' in include ? include.alias : include.name;
      }
      assert.ok(identifier(name), error);
      members.push(view.name + '.' + name);
    }
  }
  return members;
}

function missingMembers(items: Config['certified_queries'], members: string[]) {
  const available = new Set(members);
  const errors: string[] = [];
  let eligible = 0;
  // Conditions affect who sees an example. Check it for every potential audience.
  for (const item of items) {
    const used = dependencies(item);
    if (!used) continue;
    eligible++;
    for (const member of used) {
      if (!available.has(member)) errors.push(item.name + ': missing ' + member);
    }
  }
  assert.ok(eligible > 0, 'No eligible certified examples');
  return errors.sort();
}

test('eligible certified examples use public members of the shipped PostgreSQL views', () => {
  const root = new URL('../../../', import.meta.url);
  const config = loadAgentConfig(fileURLToPath(new URL('agents/', root)));
  assert.equal(config.state, 'ready');
  const members = ['sales.yml', 'orders_overview.yml'].flatMap(file =>
    publicMembers(readFileSync(new URL('cube/model/views/' + file, root), 'utf8'), file));
  assert.deepEqual(missingMembers(config.certified_queries, members), []);
  const saved = readFileSync(new URL('platform/src/shipped-examples.json',root), 'utf8');
  assert.deepEqual(JSON.parse(saved), publicIndex(config.certified_queries),
    'Run npm --prefix agent run index:certified and review the public dependency changes');
});

function example(name: string, query: unknown) {
  return {
    name,
    header: { user_request: 'Show totals', conditions: [{ groups: ['finance'] }] },
    body: '```json\n' + JSON.stringify(query) + '\n```',
  };
}

function sales(includes: string) {
  return publicMembers('views: [{name: sales, cubes: [{join_path: line_items, includes: ' +
    includes + '}]}]', 'sales.yml');
}

test('renaming a source while keeping its alias preserves only the public name', () => {
  const item = example('by-product', { dimensions: ['sales.product'] });
  for (const source of ['name', 'label']) {
    const members = sales('[{name: ' + source + ', alias: product}]');
    assert.deepEqual(members, ['sales.product']);
    assert.deepEqual(missingMembers([item], members), []);
  }
});

test('renamed and removed members are reported by example without filter values', () => {
  const items = [
    example('monthly', {
      measures: ['sales.revenue'],
      timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }],
    }),
    example('by-city', {
      dimensions: ['sales.city'],
      filters: [{ member: 'sales.city', operator: 'equals', values: ['private'] }],
    }),
    example('unsupported', { measures: ['sales.other'], segments: ['sales.active'] }),
  ];
  assert.deepEqual(missingMembers(items, sales('[revenue, ordered_at, city]')), []);
  assert.deepEqual(missingMembers(items, sales('[{name: revenue, alias: total}, town]')), [
    'by-city: missing sales.city',
    'monthly: missing sales.ordered_at',
    'monthly: missing sales.revenue',
  ]);
});

test('unsupported includes cannot silently change the public member list', () => {
  for (const includes of ['"*"', '["*"]', '[{alias: city}]', '[{name: city, alias: null}]']) {
    assert.throws(() => sales(includes), /sales\.yml: cubes\[0\].*include/);
  }
});


test('the editor index excludes private names, request text, filters and unsupported examples', () => {
  const item = example('regional-totals', {
    measures: ['sales.revenue'], dimensions: ['sales.city'],
    timeDimensions: [{ dimension:'sales.ordered_at',granularity:'month' }],
    filters: [{member:'sales.city',operator:'equals',values:['private-value']}],
  });
  const index = publicIndex([
    { ...item, header:{user_request:'Private display text',description:'Not in the index'} },
    { ...item, name:'private-audience' },
    { ...example('unsupported',{measures:['sales.revenue'],unrecognized:true}),header:{user_request:'Question'} },
  ]);
  assert.deepEqual(index, {
    examples:[{name:'regional-totals',members:['sales.city','sales.ordered_at','sales.revenue']}],
    reviewRequired:true,
  });
  assert.deepEqual(publicIndex([]), {examples:[],reviewRequired:false});
});
