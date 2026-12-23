import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { cellKind, safeImage, pageLinkQuery, linkIndex } from '../../web/client/src/components/table/cellLinks.js';

const png = payload => `data:image/png;base64,${payload}`;

test('cellKind reads link and image kinds from the model format alone', () => {
  assert.equal(cellKind({ meta: { format: 'link' } }), 'link');
  assert.equal(cellKind({ meta: { format: { type: 'link', label: 'Open' } } }), 'link');
  assert.equal(cellKind({ meta: { format: 'imageUrl' } }), 'image');
  assert.equal(cellKind({ meta: { format: 'currency' } }), 'text');
  assert.equal(cellKind({ meta: {} }), 'text');
  assert.equal(cellKind({}), 'text');
  assert.equal(cellKind(null), 'text');
  assert.equal(cellKind(undefined), 'text');
  assert.equal(cellKind({ meta: { format: 'LINK' } }), 'text');
  assert.equal(cellKind({ meta: { format: { type: 'Link' } } }), 'text');
  assert.equal(cellKind({ meta: { format: 'image' } }), 'text');
  assert.equal(cellKind({ meta: { format: 'link' }, format: 'imageUrl' }), 'link');
  assert.equal(cellKind({ meta: { format: 'currency' }, format: 'link' }), 'text');
});

test('cellKind falls back to column.format when meta has no format', () => {
  assert.equal(cellKind({ format: 'link' }), 'link');
  assert.equal(cellKind({ format: { type: 'link' } }), 'link');
  assert.equal(cellKind({ format: 'imageUrl' }), 'image');
  assert.equal(cellKind({ meta: {}, format: 'link' }), 'link');
  assert.equal(cellKind({ meta: null, format: 'imageUrl' }), 'image');
});

test('a Semantic SQL table is always text, with the non-SQL control', () => {
  for (const column of [
    { meta: { format: 'link' } },
    { meta: { format: { type: 'link', label: 'Open' } } },
    { meta: { format: 'imageUrl' } },
    { format: 'link' },
  ]) {
    assert.equal(cellKind(column, true), 'text');
    assert.notEqual(cellKind(column, false), 'text');
    assert.notEqual(cellKind(column), 'text');
  }
});

test('a column without a link format is text however its values look', () => {
  assert.equal(cellKind({ meta: { format: 'string' } }), 'text');
  assert.equal(cellKind({ meta: {} }), 'text');
  assert.equal(cellKind({}), 'text');
});

test('safeImage accepts only the one lowercase base64 image form', () => {
  for (const value of [
    png('AAAA'),
    png('ABC='),
    png('AB=='),
    png('iVBORw0KGgo='),
    'data:image/jpeg;base64,/9j/4AAQ',
    'data:image/gif;base64,R0lGODdh',
    'data:image/webp;base64,UklGRg==',
  ]) assert.equal(safeImage(value), value, value);
});

test('safeImage refuses other schemes, types and shapes', () => {
  const bad = [
    'https://example.com/x.png',
    'data:image/svg+xml;base64,AAAA',
    'data:text/html;base64,AAAA',
    'data:image/png,AAAA',
    'data:image/png,<svg>',
    'DATA:image/png;base64,AAAA',
    'data:image/PNG;base64,AAAA',
    'data:image/png;charset=utf-8;base64,AAAA',
    'data:image/png;base64,AAA',
    'data:image/png;base64,AAAAA',
    'data:image/png;base64,',
    'data:image/png;base64,AB=C',
    'data:image/png;base64,AB==CD',
    'data:image/png;base64,A===',
    'data:image/png;base64,AB- C',
    'data:image/png;base64,AB_C',
    'data:image/png;base64,AAA A',
    'data:image/png;base64,AAAA\t',
    'data:image/png;base64,AAAA\n',
    'data:image/png;base64, AAAA',
    'data:image/png;base64;AAAA',
    'data:image/png;base64,AAAA ',
    '',
  ];
  for (const value of bad) assert.equal(safeImage(value), null, JSON.stringify(value));
  for (const value of [null, undefined, 42, true, {}, [], [png('AAAA')], new String(png('AAAA'))]) {
    assert.equal(safeImage(value), null, String(value));
  }
});

test('safeImage size bound: 65534 pass and 65538 do not for a PNG', () => {
  assert.equal('data:image/png;base64,'.length, 22);
  assert.equal(safeImage(png('A'.repeat(65512))).length, 65534);
  assert.equal(safeImage(png('A'.repeat(65516))), null);
  assert.equal(safeImage(png('A'.repeat(65514))), null, 'not a multiple of four either');
});

test('pageLinkQuery asks for the dimension and its address only', () => {
  assert.deepEqual(pageLinkQuery('v.brand', 'v.brand_link', ['Acme', 'Beta']), {
    dimensions: ['v.brand', 'v.brand_link'],
    filters: [{ member: 'v.brand', operator: 'equals', values: ['Acme', 'Beta'] }],
    limit: 401,
  });
  assert.deepEqual(pageLinkQuery('v.brand', 'v.brand_link', ['Acme', 'Acme', 'Beta', 'Acme']).filters[0].values, ['Acme', 'Beta']);
  assert.deepEqual(pageLinkQuery('v.n', 'v.n_link', [1, 2, 1, '1']).filters[0].values, [1, 2, '1']);
  assert.deepEqual(pageLinkQuery('v.brand', 'v.brand_link', [null, 'Acme', undefined, '']).filters[0].values, ['Acme']);
});

test('pageLinkQuery caps at 200 different values and gives no query without a value', () => {
  const values = Array.from({ length: 250 }, (_, i) => `v${i}`);
  const query = pageLinkQuery('v.brand', 'v.brand_link', values);
  assert.equal(query.filters[0].values.length, 200);
  assert.deepEqual(query.filters[0].values, values.slice(0, 200));
  assert.equal(query.limit, 401);
  for (const input of [[], [null], [undefined], [''], null, undefined, 'Acme', 42]) {
    assert.equal(pageLinkQuery('v.brand', 'v.brand_link', input), null, String(input));
  }
  assert.equal(pageLinkQuery('', 'v.brand_link', ['Acme']), null);
  assert.equal(pageLinkQuery('v.brand', '', ['Acme']), null);
  assert.equal(pageLinkQuery(null, 'v.brand_link', ['Acme']), null);
});

test('linkIndex maps each value to its one address text', () => {
  const index = linkIndex([
    { brand: 'Acme', url: 'a/1' },
    { brand: 'Beta', url: 'b/2' },
    { brand: 'Acme', url: 'a/1' },
    { brand: 1, url: 'n/1' },
    { brand: '1', url: 's/1' },
  ], 'brand', 'url');
  assert.ok(index instanceof Map);
  assert.equal(index.get('Acme'), 'a/1');
  assert.equal(index.get('Beta'), 'b/2');
  assert.equal(index.get(1), 'n/1');
  assert.equal(index.get('1'), 's/1');
});

test('linkIndex drops a value with two different addresses for good', () => {
  const index = linkIndex([
    { brand: 'Acme', url: 'a/1' },
    { brand: 'Acme', url: 'a/2' },
    { brand: 'Acme', url: 'a/1' },
    { brand: 'Beta', url: 'b/2' },
  ], 'brand', 'url');
  assert.equal(index.has('Acme'), false);
  assert.equal(index.get('Beta'), 'b/2');
  assert.equal(linkIndex([], 'brand', 'url').size, 0);
  assert.equal(linkIndex(null, 'brand', 'url').size, 0);
  assert.equal(linkIndex([{ brand: 'Acme', url: '' }, { brand: null, url: 'x' }, { url: 'x' }, { brand: 'Acme' }], 'brand', 'url').size, 0);
});

test('the helper has no imports and no file in components/table judges an address', () => {
  const dir = new URL('../../web/client/src/components/table/', import.meta.url);
  const patterns = ['new URL(', "'http", '"http', '`http', 'https?:'];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(js|jsx)$/.test(entry.name)) continue;
    const source = readFileSync(new URL(entry.name, dir), 'utf8');
    for (const pattern of patterns) assert.ok(!source.includes(pattern), `${entry.name} holds ${pattern}`);
    if (entry.name === 'cellLinks.js') {
      assert.ok(!/^\s*import\b/m.test(source));
      assert.ok(!/\brequire\s*\(/.test(source));
    }
  }
});
