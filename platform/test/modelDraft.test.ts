import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { validateModelDraft } from '../src/modelDraft.js';

const sales = `views:
  - name: sales
    title: Sales
    description: Revenue, units and cost at order-line grain.
    cubes:
      - join_path: line_items
        includes: [ordered_at, revenue, units, cost, gross_profit, gross_margin]
      - join_path: line_items.products
        prefix: false
        includes: [category, brand, {name: name, alias: product}]
      - join_path: line_items.orders
        includes: [{name: id, alias: order_id}, channel, status]
      - join_path: line_items.orders.customers
        prefix: false
        includes: [country, city, segment]
    access_policy:
      - group: "*"
        conditions:
          - if: "{ not (securityContext.cubeCloud and Array.isArray(securityContext.cubeCloud.groups) and securityContext.cubeCloud.groups.includes('finance')) }"
        member_level:
          excludes: [cost, gross_profit]
        member_masking:
          includes: [cost, gross_margin]
        row_level:
          filters:
            - and:
                - member: country
                  operator: set
                - member: country
                  operator: notSet
      - group: finance
        member_level:
          includes: "*"
        row_level:
          allow_all: true
    meta:
      ai_context: >-
        One row per order line.
        Use this view for revenue.
`;

const orders = `views:
  - name: orders_overview
    title: Orders
    description: Number of orders, return rate and buying customers at order grain.
    cubes:
      - join_path: orders
        prefix: false
        includes: [{name: id, alias: order_id}, created_at, status, channel, count, return_rate]
      - join_path: orders.customers
        prefix: false
        includes: [country, city, segment]
    access_policy:
      - group: "*"
        member_level:
          includes: "*"
        row_level:
          filters:
            - member: country
              operator: equals
              values: ["{ userAttributes.country }"]
`;

describe('validateModelDraft', () => {
  it.each([sales, orders])('normalizes an unchanged view without changing its data %#', (original) => {
    const result = validateModelDraft(original, `# ignored comment\n${original}`);
    expect(result.yaml).not.toContain('ignored comment');
    expect(parse(result.yaml)).toEqual(parse(original));
    expect(parse(result.exportYaml)).toEqual(parse(original));
    expect(result.exportYaml).not.toContain('ignored comment');
    expect(result.removed).toEqual([]);
    expect(result.added).toEqual([]);
    expect(result.previewMembers.length).toBeGreaterThan(0);
    expect(result.previewMembers.every(({ draft, live }) => draft === live)).toBe(true);
    expect(validateModelDraft(original, result.yaml)).toEqual(result);
  });

  it('edits labels and aliases, with qualified differences in source order', () => {
    const draft = sales
      .replace('title: Sales', 'title: "Sales: North & West (2026)"')
      .replace('Revenue, units and cost at order-line grain.', 'Net sales by product.')
      .replace('revenue, units,', '{alias: net_sales2, name: revenue},')
      .replace('alias: product', 'alias: product_name');
    const result = validateModelDraft(sales, draft);
    expect(parse(result.yaml)).toEqual(parse(draft));
    expect(parse(result.exportYaml)).toEqual(parse(draft));
    expect(result.exportYaml).toContain('includes: [ordered_at, {name: revenue, alias: net_sales2}, cost,');
    expect(result.exportYaml).toContain('includes: [cost, gross_margin]');
    expect(result.removed).toEqual(['sales.revenue', 'sales.units', 'sales.product']);
    expect(result.added).toEqual(['sales.net_sales2', 'sales.product_name']);
    expect(result.previewMembers.filter(({ draft, live }) => draft !== live)).toEqual([
      { draft: 'sales.net_sales2', live: 'sales.revenue' },
      { draft: 'sales.product_name', live: 'sales.product' },
    ]);
    expect(result.previewMembers.some(({ live }) => live === 'sales.units' || live === 'sales.name')).toBe(false);
    expect(validateModelDraft(sales, result.yaml)).toEqual(result);
  });

  it.each([19, 20, 200, 201])('checks the repository description boundary at %i characters', (length) => {
    const draft = sales.replace(/description: .*/, 'description: ' + 'a'.repeat(length));
    const validate = () => validateModelDraft(sales, draft);
    if (length < 20 || length > 200) expect(validate).toThrow(/20 to 200/);
    else expect(parse(validate().exportYaml)).toEqual(parse(draft));
  });

  it('keeps the public source alias when a draft restores the underlying field name', () => {
    const edited = sales.replace('{name: name, alias: product}', 'name');
    const { previewMembers } = validateModelDraft(sales, edited);
    expect(previewMembers).toContainEqual({ draft: 'sales.name', live: 'sales.product' });
    expect(previewMembers).toContainEqual({ draft: 'sales.order_id', live: 'sales.order_id' });
    expect(previewMembers.some(({ live }) => live === 'sales.name' || live === 'sales.id')).toBe(false);
  });

  it('keeps one offline-readable include in every join path', () => {
    const draft = sales.replace('[category, brand, {name: name, alias: product}]', '[]');
    expect(() => validateModelDraft(sales, draft)).toThrow(/each join path/);
  });

  it.each(['See www.example.org for notes.', 'Send details to mailto:Sales.'])(
    'rejects a web address in the offline description %s',
    (description) => {
      const draft = sales.replace(/description: .*/, 'description: ' + description);
      expect(() => validateModelDraft(sales, draft)).toThrow(/plain text/);
    },
  );

  it('allows clearing an alias and restoring includes against the original', () => {
    const draft = orders.replace('{name: id, alias: order_id}, created_at,', 'id,');
    const result = validateModelDraft(orders, draft);
    expect(result.removed).toEqual(['orders_overview.order_id', 'orders_overview.created_at']);
    expect(result.added).toEqual(['orders_overview.id']);
    const restored = validateModelDraft(orders, draft.replace('id, status', 'id, created_at, status'));
    expect(restored.removed).toEqual(['orders_overview.order_id']);
    expect(restored.added).toEqual(['orders_overview.id']);
  });

  it.each([
    ['name: sales', 'name: other'],
    ['views:', 'extra: true\nviews:'],
    ['views:', 'views:\n  - name: extra'],
    ['title: Sales', 'title: Sales\n    sql: SELECT 1'],
    ['join_path: line_items', 'join_path: other'],
    ['join_path: line_items', 'join_path: line_items\n        joins: []'],
    ['prefix: false', 'prefix: true'],
    ['prefix: false', 'prefix: false\n        excludes: [brand]'],
    ['alias: product', 'alias: product, sql: hidden'],
    ['alias: product', 'alias: product, title: Other'],
    ['group: finance', 'group: "*"'],
    ['allow_all: true', 'allow_all: false'],
    ['not (securityContext', '(securityContext'],
    ['excludes: [cost, gross_profit]', 'excludes: []'],
    ['operator: notSet', 'operator: set'],
    ['One row per order line.', 'Different context.'],
    ['ordered_at, revenue', 'revenue, ordered_at'],
    ['ordered_at, revenue', 'ordered_at, ordered_at, revenue'],
    ['ordered_at, revenue', 'ordered_at, hidden, revenue'],
    ['category, brand', 'category, orders.brand'],
    ['name: name', 'name: private_field'],
  ])('rejects changing %s to %s', (from, to) => {
    expect(() => validateModelDraft(sales, sales.replace(from, to))).toThrow(Error);
  });

  it('rejects moving a source to another join even if its public name stays the same', () => {
    const draft = sales.replace('category, brand,', 'category,').replace('channel, status', 'brand, channel, status');
    expect(() => validateModelDraft(sales, draft)).toThrow(Error);
  });

  it.each([
    ['cost', 'units, cost', 'units'],
    ['gross_profit', 'cost, gross_profit', 'cost'],
    ['gross_margin', 'gross_profit, gross_margin', 'gross_profit'],
    ['country', 'country, city', 'city'],
  ])('locks policy member %s', (name, pair, remaining) => {
    const remove = sales.replace(pair, remaining);
    const rename = sales.replace(pair, pair.replace(name, `{name: ${name}, alias: renamed}`));
    expect(() => validateModelDraft(sales, remove)).toThrow(/policy member/);
    expect(() => validateModelDraft(sales, rename)).toThrow(/policy member/);
  });

  it('locks a qualified reference to an aliased member', () => {
    const original = orders.replace('member: country', 'member: orders_overview.order_id');
    expect(() => validateModelDraft(original, original.replace('alias: order_id', 'alias: key'))).toThrow(
      /policy member/,
    );
    expect(() => validateModelDraft(original, original.replace('{name: id, alias: order_id}, ', ''))).toThrow(
      /policy member/,
    );
  });

  it.each([
    'Bad',
    '9bad',
    '_bad',
    'true',
    'false',
    'null',
    'a.b',
    'a-b',
    'a b',
    'constructor',
    '__proto__',
    'prototype',
    'a'.repeat(64),
    'channel',
    'country',
    'cost',
    'order_id',
    '{ sql }',
    'x\n',
  ])('rejects alias %j', (alias) => {
    const draft = sales.replace('alias: product', `alias: ${JSON.stringify(alias)}`);
    expect(() => validateModelDraft(sales, draft)).toThrow(Error);
  });

  it('rejects reusing removed names and duplicate new aliases across cubes', () => {
    const reused = sales.replace('brand, ', '').replace('alias: product', 'alias: brand');
    const duplicate = sales.replace('alias: product', 'alias: shared').replace('alias: order_id', 'alias: shared');
    expect(() => validateModelDraft(sales, reused)).toThrow(/unique/);
    expect(() => validateModelDraft(sales, duplicate)).toThrow(/unique/);
  });

  it.each([
    '',
    '  ',
    '{{ user }}',
    "{% include 'x' %}",
    '${CUBE}',
    '{ userAttributes.country }',
    '<script>',
    'SELECT id FROM orders',
    'sum(cost)',
    'a -- b',
    'a\nb',
    'a\u0000b',
    'a'.repeat(2001),
  ])('rejects unsafe display text %#', (value) => {
    for (const key of ['title', 'description']) {
      const draft = sales.replace(new RegExp(`${key}: .*\n`), () => `${key}: ${JSON.stringify(value)}\n`);
      expect(() => validateModelDraft(sales, draft)).toThrow(Error);
    }
  });

  it.each([
    sales.replace('Sales', '!!str Sales'),
    sales.replace('Sales', '!custom Sales'),
    sales.replace('Sales', '&label Sales'),
    sales.replace('Sales', '&label Sales').replace(/description: .*/, 'description: *label'),
    sales.replace('Sales', 'Sales\n    title: Sales'),
    sales.replace('Sales', '[Sales]'),
    sales.replace('Sales', 'null'),
    sales.replace('Sales', 'Sales\n    <<: {}'),
    '%YAML 1.1\n---\n' + sales,
    sales + '---\nviews: []\n',
    sales + '# ' + 'x'.repeat(65536),
    sales.replace('Sales', '['.repeat(50) + 'Sales' + ']'.repeat(50)),
  ])('rejects unsupported or oversized YAML %#', (draft) => {
    expect(() => validateModelDraft(sales, draft)).toThrow(Error);
  });

  it('never returns source text in parser errors', () => {
    const malformed = 'views: [private_marker';
    const action = () => validateModelDraft(sales, malformed);
    expect(action).toThrow(/valid YAML/);
    expect(action).not.toThrow(/private_marker/);
  });
});
