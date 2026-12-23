import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  acceptDashboard,
  FORMAT_VERSION,
  parseDashboard,
  reportUids,
  type WidgetType,
} from '../src/dashboardFormat.js';
import { HttpError } from '../src/errors.js';
import { SETTING_FLAGS } from '../src/settings/index.js';
import { WIDGET_FLAGS } from '../src/widgets/index.js';

type Json = Record<string, unknown>;

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const fixture = (name: string): unknown => JSON.parse(read(`./fixtures/dashboards/${name}.json`));
const schema = JSON.parse(read('../schemas/dashboard-v1.schema.json')) as {
  $defs: { canvasWidget: { properties: { type: { enum: string[] } } }; settings: { properties: Json } };
};

/** Stands in every refused document, in the title and in the value that is wrong where that is a text. */
const MARKER = 'zzmarker';
const UID = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a10';

const at = (x: number, y: number, w: number, h: number): Json => ({ position: { x, y, w, h } });
const chart = (id: string, place: Json = at(0, 0, 6, 4)): Json => ({ id, type: 'chart', ...place, report: UID });
const text = (id: string, place: Json = at(0, 0, 6, 4)): Json => ({ id, type: 'text', ...place, markdown: '' });
const filter = (own: Json = {}): Json => ({
  ...{ id: 'filter-1', type: 'filter', ...at(0, 0, 4, 2) },
  ...{ member: 'sales.country', operator: 'equals', values: [], ...own },
});
const grain = (own: Json = {}): Json => ({
  ...{ id: 'grain-1', type: 'time-grain', ...at(0, 0, 4, 2), grains: ['day', 'month'], default: null, ...own },
});
const field = (own: Json = {}): Json => ({
  ...{ id: 'field-1', type: 'field-switcher', ...at(0, 0, 4, 2) },
  ...{ members: ['sales.revenue', 'sales.units'], default: null, ...own },
});
const stack = (h: number, widgets: Json[] = []): Json => ({
  ...{ id: 'stack-1', type: 'stack', ...at(0, 0, 12, h), direction: 'row', widgets },
});
const grid = (h: number, widgets: Json[] = []): Json => ({ id: 'grid-1', type: 'grid', ...at(0, 0, 12, h), widgets });
const tabs = (h: number, ...lists: Json[][]): Json => ({
  ...{ id: 'tabs-1', type: 'tabs', ...at(0, 0, 12, h) },
  tabs: lists.map((widgets, i) => ({ id: `tab-${i + 1}`, title: 'Tab', widgets })),
});

const settings = { dateRange: null, timeZone: null, crossFilter: false };
const withWidgets = (...widgets: unknown[]): Json => ({
  ...{ formatVersion: 1, title: MARKER, description: '', settings, widgets },
});
const withSettings = (own: Json): Json => ({ ...withWidgets(), settings: { ...settings, ...own } });
const without = (key: string, from: Json): Json => Object.fromEntries(Object.entries(from).filter(([k]) => k !== key));

/** One example of every type and of every setting that has a flag file, with the time zones the install offers. */
const EXAMPLES: Record<WidgetType, Json> = {
  chart: chart('a'),
  text: text('a'),
  filter: filter(),
  'time-grain': grain(),
  'field-switcher': field(),
  stack: stack(1),
  grid: grid(3),
  tabs: tabs(3, []),
};
const ZONES = ['UTC', 'Europe/Berlin'];
const SETTINGS: Record<string, unknown[]> = {
  crossFilter: [false, true],
  refresh: [null, 60, 300, 900, 1800, 3600],
  timeZone: [null, 'UTC', 'Europe/Berlin', 'Asia/Tokyo'],
};

/** What a plain object inherits. The form of an id admits all three. */
const INHERITED = ['__proto__', 'constructor', 'toString'];
const GRAINS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];
const alsoOf = (n: number): Json =>
  filter({ ...at(4, 0, 4, 2), also: Array.from({ length: n }, (_, i) => `v${i}.country`) });
const SMALLEST: Record<WidgetType, Json> = {
  chart: at(0, 0, 3, 3),
  text: at(0, 0, 2, 1),
  filter: at(0, 0, 2, 1),
  'time-grain': at(0, 0, 2, 1),
  'field-switcher': at(0, 0, 2, 1),
  stack: at(0, 0, 2, 1),
  grid: at(0, 0, 2, 3),
  tabs: at(0, 0, 2, 3),
};

/** 500 widgets of the smallest size, or more. */
const many = (n: number): Json[] =>
  Array.from({ length: n }, (_, i) => text(`t${i}`, at((i % 6) * 2, i - (i % 6), 2, 1)));

/** A document whose text is exactly so many bytes long, with letters of two, three and four bytes in it. */
function ofBytes(bytes: number): Json {
  const body = (markdown: string): Json => withWidgets({ ...text('a'), markdown });
  const letters = 'é€😀';
  const rest = bytes - Buffer.byteLength(JSON.stringify(body(letters)));
  return body(letters + 'a'.repeat(rest));
}

/** Where a widget may lie, with the path it then has. In a stack it has no position. */
const LEAF_TYPES: WidgetType[] = ['chart', 'text', 'filter', 'time-grain', 'field-switcher'];
const PLACES: Record<string, { types: WidgetType[]; path: string; hold: (widget: unknown) => Json }> = {
  canvas: { types: [...LEAF_TYPES, 'stack', 'grid', 'tabs'], path: '/widgets/0', hold: (w) => withWidgets(w) },
  tab: {
    types: [...LEAF_TYPES, 'stack', 'grid'],
    path: '/widgets/0/tabs/0/widgets/0',
    hold: (w) => withWidgets(tabs(9, [w as Json])),
  },
  grid: { types: LEAF_TYPES, path: '/widgets/0/widgets/0', hold: (w) => withWidgets(grid(9, [w as Json])) },
  stack: { types: LEAF_TYPES, path: '/widgets/0/widgets/0', hold: (w) => withWidgets(stack(9, [w as Json])) },
};

function refusal(fn: () => unknown): HttpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error('the document was accepted');
}

describe('the lists of the schema and the flag files', () => {
  it('has one flag file for every widget type', () => {
    expect(WIDGET_FLAGS.flatMap((flag) => flag.types).sort()).toEqual(
      [...schema.$defs.canvasWidget.properties.type.enum].sort(),
    );
    expect(Object.keys(EXAMPLES).sort()).toEqual([...schema.$defs.canvasWidget.properties.type.enum].sort());
  });

  it('has one flag file for every setting but the date range, which every release takes', () => {
    const keys = SETTING_FLAGS.map((flag) => flag.key).sort();
    expect(['dateRange', ...keys].sort()).toEqual(Object.keys(schema.$defs.settings.properties).sort());
    expect(Object.keys(SETTINGS).sort()).toEqual(keys);
  });

  it('is the version the code names', () => {
    expect(schema).toMatchObject({ properties: { formatVersion: { const: FORMAT_VERSION } } });
  });
});

describe('parseDashboard accepts', () => {
  const accepted: [string, unknown][] = [
    ['the smallest document', fixture('smallest')],
    ['the demo dashboard as it will be converted', fixture('demo')],
    ['every type and every optional field', fixture('everything')],
    ['a tile of 100 rows', withWidgets(chart('a', at(0, 0, 3, 100)))],
    ['a stack of height 1, empty', withWidgets(stack(1))],
    ['a stack of height 100', withWidgets(stack(100, [without('position', chart('a'))]))],
    ['a widget that ends at row 10,000', withWidgets(chart('a', at(0, 9900, 3, 100)))],
    ['a widget in the last row', withWidgets(text('a', at(0, 9999, 2, 1)))],
    ['a grid of more than 100 rows', withWidgets(grid(151, [text('a', at(0, 50, 2, 100))]))],
    ['an empty grid of height 3', withWidgets(grid(3))],
    ['a grid one row higher than a widget of one row', withWidgets(grid(2, [text('a', at(0, 0, 2, 1))]))],
    ['tabs as high as the tallest', withWidgets(tabs(5, [text('a')], []))],
    [
      'widgets that touch',
      withWidgets(text('a', at(0, 0, 6, 4)), text('b', at(6, 0, 6, 4)), text('c', at(0, 4, 6, 4))),
    ],
    ['the same cells on the canvas and in a grid', withWidgets(grid(5, [text('a')]), text('b', at(0, 5, 6, 4)))],
    ['500 widgets', withWidgets(...many(500))],
    ['262,144 bytes, with letters of several bytes', ofBytes(262_144)],
    ['UTC', withSettings({ timeZone: 'UTC' })],
    ...Object.entries(EXAMPLES).map(([type, example]): [string, unknown] => [
      `${type} of the smallest size`,
      withWidgets({ ...example, ...SMALLEST[type as WidgetType] }),
    ]),
    ['eight grains and eight entries in also', withWidgets(grain({ grains: GRAINS }), alsoOf(8))],
    ['20 members', withWidgets(field({ members: Array.from({ length: 20 }, (_, i) => `sales.m${i}`) }))],
    ['a member of one letter in capitals and digits', withWidgets(filter({ member: 'A1_.b2_Z' }))],
    ['an id of 64 characters of every kind', withWidgets(text('aZ09_-'.padEnd(64, 'b')))],
    ['a stack in a column', withWidgets({ ...stack(1), direction: 'column' })],
    // Ids are text of the document: no index by an id may be a plain object.
    ...INHERITED.flatMap((id): [string, unknown][] => [
      [`one widget with the id ${id}`, withWidgets(text(id))],
      [`one tab with the id ${id}`, withWidgets({ ...tabs(3), tabs: [{ id, title: 'T', widgets: [] }] })],
      [`exclude of the widget ${id}`, withWidgets(text(id), filter({ ...at(6, 0, 4, 2), exclude: [id] }))],
    ]),
  ];
  it.each(accepted)('%s', (_name, document) => {
    const before = JSON.stringify(document);
    expect(parseDashboard(document)).toBe(document);
    expect(JSON.stringify(document)).toBe(before);
  });

  it('means 262,144 bytes by that, not letters', () => {
    const json = JSON.stringify(ofBytes(262_144));
    expect(Buffer.byteLength(json)).toBe(262_144);
    expect(json.length).toBeLessThan(262_144);
  });
});

describe('parseDashboard refuses', () => {
  const KEY = 'has a key that is not allowed';
  const HEIGHT = 'must be one row more than the content, which counts as 2 rows when it is empty';
  const UID_RULE = 'must match pattern "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"';
  const LEAVES = '"chart", "text", "filter", "time-grain", "field-switcher"';
  const inTab = (...widgets: Json[]): Json => withWidgets(tabs(5, [text('first', at(10, 0, 2, 4)), ...widgets]));
  const inGrid = (...widgets: Json[]): Json => withWidgets(grid(5, [text('first', at(10, 0, 2, 4)), ...widgets]));

  // Whole, so that no operator can go or come unseen.
  const OPERATORS =
    '"equals", "notEquals", "contains", "notContains", "startsWith", "notStartsWith", "endsWith", "notEndsWith", ' +
    '"gt", "gte", "lt", "lte", "set", "notSet", "inDateRange", "notInDateRange", "beforeDate", "beforeOrOnDate", ' +
    '"afterDate", "afterOrOnDate", "measureFilter"';

  const refused: [string, unknown, string][] = [
    ['nothing', undefined, 'must be object'],
    ['null', null, 'must be object'],
    ['a list', [MARKER], 'must be object'],
    ['a text', MARKER, 'must be object'],

    ['no formatVersion', without('formatVersion', withWidgets()), "must have required property 'formatVersion'"],
    ['formatVersion 0', { ...withWidgets(), formatVersion: 0 }, '/formatVersion must be 1'],
    [
      'formatVersion 2',
      { ...withWidgets(), formatVersion: 2 },
      '/formatVersion is newer than this release can read (1)',
    ],
    ['formatVersion "1"', { ...withWidgets(), formatVersion: '1' }, '/formatVersion must be 1'],
    ['an empty title', { ...withWidgets(), title: '' }, '/title must NOT have fewer than 1 characters'],
    [
      'an empty date range',
      withSettings({ dateRange: '' }),
      '/settings/dateRange must NOT have fewer than 1 characters',
    ],
    ['a date range that is a number', withSettings({ dateRange: 7 }), '/settings/dateRange must be string or null'],

    ['an unknown key at the top', { ...withWidgets(), [MARKER]: 1 }, KEY],
    ['__proto__ at the top', JSON.parse(JSON.stringify(withWidgets()).replace('{', '{"__proto__":{"a":1},')), KEY],
    ['an unknown key in the settings', withSettings({ [MARKER]: 1 }), `/settings ${KEY}`],
    ...Object.entries(EXAMPLES).flatMap(([type, example]): [string, unknown, string][] => [
      [`an unknown key in ${type}`, withWidgets({ ...example, [MARKER]: 1 }), `/widgets/0 ${KEY}`],
      ...['__proto__', 'constructor'].map((key): [string, unknown, string] => [
        `${key} as a key of ${type}`,
        withWidgets(JSON.parse(JSON.stringify(example).replace('{', `{"${key}":{},`))),
        `/widgets/0 ${KEY}`,
      ]),
    ]),
    [
      'an unknown key in a tab',
      withWidgets({ ...tabs(3), tabs: [{ id: 't', title: 'T', widgets: [], [MARKER]: 1 }] }),
      `/widgets/0/tabs/0 ${KEY}`,
    ],
    [
      'an unknown key in a position',
      withWidgets(chart('a', { position: { x: 0, y: 0, w: 6, h: 4, [MARKER]: 1 } })),
      `/widgets/0/position ${KEY}`,
    ],

    ['a widget that is a text', withWidgets(MARKER), '/widgets/0 must be object'],
    ['a widget without id', withWidgets(without('id', chart('a'))), "/widgets/0 must have required property 'id'"],
    [
      'a widget without type',
      withWidgets(without('type', chart('a'))),
      "/widgets/0 must have required property 'type'",
    ],
    [
      'a widget without position',
      withWidgets(without('position', chart('a'))),
      "/widgets/0 must have required property 'position'",
    ],
    [
      'a chart without report',
      withWidgets(without('report', chart('a'))),
      "/widgets/0 must have required property 'report'",
    ],
    [
      'an unknown type',
      withWidgets({ ...chart('a'), type: MARKER }),
      `/widgets/0/type must be one of ${LEAVES}, "stack", "grid", "tabs"`,
    ],
    [
      'an id with a space',
      withWidgets(chart(`${MARKER} 1`)),
      '/widgets/0/id must match pattern "^[A-Za-z0-9_-]{1,64}$"',
    ],
    [
      'an id of 65 characters',
      withWidgets(chart(MARKER.padEnd(65, 'a'))),
      '/widgets/0/id must match pattern "^[A-Za-z0-9_-]{1,64}$"',
    ],

    ['a negative x', withWidgets(chart('a', at(-1, 0, 6, 4))), '/widgets/0/position/x must be >= 0'],
    ['a fractional y', withWidgets(chart('a', at(0, 0.5, 6, 4))), '/widgets/0/position/y must be integer'],
    [
      'a width that is a text',
      withWidgets(chart('a', { position: { x: 0, y: 0, w: MARKER, h: 4 } })),
      '/widgets/0/position/w must be integer',
    ],
    ['a width of 1', withWidgets(text('a', at(0, 0, 1, 1))), '/widgets/0/position/w must be >= 2'],
    ['a height of 0', withWidgets(text('a', at(0, 0, 2, 0))), '/widgets/0/position/h must be >= 1'],
    ['a chart 2 wide', withWidgets(chart('a', at(0, 0, 2, 3))), '/widgets/0/position/w must be >= 3'],
    ['a chart 2 high', withWidgets(chart('a', at(0, 0, 3, 2))), '/widgets/0/position/h must be >= 3'],
    ['x + w of 13 on the canvas', withWidgets(chart('a', at(7, 0, 6, 4))), '/widgets/0/position x + w must be <= 12'],
    ['x + w of 13 in a grid', inGrid(text('a', at(1, 0, 12, 4))), '/widgets/0/widgets/1/position x + w must be <= 12'],
    [
      'x + w of 13 in a tab',
      inTab(text('a', at(1, 0, 12, 4))),
      '/widgets/0/tabs/0/widgets/1/position x + w must be <= 12',
    ],
    ['a height of 101', withWidgets(chart('a', at(0, 0, 3, 101))), '/widgets/0/position/h must be <= 100'],
    [
      'a height of 2,000,000,000',
      withWidgets(chart('a', at(0, 0, 3, 2_000_000_000))),
      '/widgets/0/position/h must be <= 100',
    ],
    ['a grid of 2,000,000,000 rows', withWidgets(grid(2_000_000_000)), '/widgets/0/position/h must be <= 10000'],
    ['y + h of 10,001', withWidgets(chart('a', at(0, 9901, 3, 100))), '/widgets/0/position y + h must be <= 10000'],
    [
      'y + h of 10,001 in a tab',
      inTab(text('a', at(0, 9901, 3, 100))),
      '/widgets/0/tabs/0/widgets/1/position y + h must be <= 10000',
    ],
    [
      'an overlap on the canvas',
      withWidgets(text('a'), text('b', at(5, 3, 4, 4))),
      '/widgets/1/position must not overlap /widgets/0/position',
    ],
    [
      'an overlap in a grid',
      inGrid(text('a', at(9, 0, 2, 1))),
      '/widgets/0/widgets/1/position must not overlap /widgets/0/widgets/0/position',
    ],
    [
      'an overlap in a tab',
      inTab(text('a', at(9, 0, 2, 1))),
      '/widgets/0/tabs/0/widgets/1/position must not overlap /widgets/0/tabs/0/widgets/0/position',
    ],
    ['a grid one row too low', withWidgets(grid(4, [text('a')])), `/widgets/0/position/h ${HEIGHT}`],
    ['a grid one row too high', withWidgets(grid(6, [text('a')])), `/widgets/0/position/h ${HEIGHT}`],
    ['tabs one row too low', withWidgets(tabs(4, [], [text('a')])), `/widgets/0/position/h ${HEIGHT}`],
    ['tabs one row too high', withWidgets(tabs(6, [], [text('a')])), `/widgets/0/position/h ${HEIGHT}`],
    ['an empty grid of height 2', withWidgets(grid(2)), `/widgets/0/position/h ${HEIGHT}`],
    ['a stack of height 101', withWidgets(stack(101)), '/widgets/0/position/h must be <= 100'],
    ['tabs without a tab', withWidgets(tabs(3)), '/widgets/0/tabs must NOT have fewer than 1 items'],

    [
      'a repeated id',
      withWidgets(chart('a'), chart('a', at(6, 0, 6, 4))),
      '/widgets/1/id must be unique in the document',
    ],
    [
      'an id on the canvas and in a tab',
      withWidgets(tabs(5, [text('a')]), text('a', at(0, 5, 6, 4))),
      '/widgets/0/tabs/0/widgets/0/id must be unique in the document',
    ],
    [
      'a tab with the id of a widget',
      withWidgets({ ...tabs(3, []), id: 'tab-1' }),
      '/widgets/0/tabs/0/id must be unique in the document',
    ],
    ...INHERITED.flatMap((id): [string, unknown, string][] => [
      [
        `two widgets with the id ${id}`,
        withWidgets(text(id), text(id, at(6, 0, 6, 4))),
        '/widgets/1/id must be unique in the document',
      ],
      [
        `the id ${id} on the canvas and in a tab`,
        withWidgets(tabs(5, [text(id)]), text(id, at(0, 5, 6, 4))),
        '/widgets/0/tabs/0/widgets/0/id must be unique in the document',
      ],
      [
        `exclude of ${id} without such a widget`,
        withWidgets(filter({ exclude: [id] })),
        '/widgets/0/exclude/0 must be the id of a widget in the document',
      ],
      [
        `the type ${id}`,
        withWidgets({ ...chart('a'), type: id }),
        `/widgets/0/type must be one of ${LEAVES}, "stack", "grid", "tabs"`,
      ],
    ]),
    ['tabs in a grid', inGrid(tabs(3, [])), `/widgets/0/widgets/1/type must be one of ${LEAVES}`],
    ['tabs in a tab', inTab(tabs(3, [])), `/widgets/0/tabs/0/widgets/1/type must be one of ${LEAVES}, "stack", "grid"`],
    ['a grid in a grid', inGrid(grid(3)), `/widgets/0/widgets/1/type must be one of ${LEAVES}`],
    [
      'a grid in a stack',
      withWidgets(stack(4, [without('position', grid(3))])),
      `/widgets/0/widgets/0/type must be one of ${LEAVES}`,
    ],
    ['a position in a stack', withWidgets(stack(4, [chart('a')])), '/widgets/0/widgets/0/position is not allowed here'],

    ['a malformed uid', withWidgets({ ...chart('a'), report: MARKER }), `/widgets/0/report ${UID_RULE}`],
    ['a uid in capitals', withWidgets({ ...chart('a'), report: UID.toUpperCase() }), `/widgets/0/report ${UID_RULE}`],
    [
      'a uid with one capital',
      withWidgets({ ...chart('a'), report: UID.replace('d', 'D') }),
      `/widgets/0/report ${UID_RULE}`,
    ],
    [
      'a uid in capitals in a tab',
      withWidgets(tabs(5, [{ ...chart('a'), report: UID.toUpperCase() }])),
      `/widgets/0/tabs/0/widgets/0/report ${UID_RULE}`,
    ],
    [
      'a uid with one capital in a tab',
      withWidgets(tabs(5, [{ ...chart('a'), report: UID.replace('d', 'D') }])),
      `/widgets/0/tabs/0/widgets/0/report ${UID_RULE}`,
    ],
    [
      'crossFilter true on a chart',
      withWidgets({ ...chart('a'), crossFilter: true }),
      '/widgets/0/crossFilter must be false',
    ],

    [
      'exclude of an id that is not there',
      withWidgets(filter({ exclude: ['filter-1', MARKER] })),
      '/widgets/0/exclude/1 must be the id of a widget in the document',
    ],
    [
      'exclude of a tab',
      withWidgets(tabs(3, []), filter({ ...at(0, 3, 4, 2), exclude: ['tab-1'] })),
      '/widgets/1/exclude/0 must be the id of a widget in the document',
    ],
    [
      'a member without a view',
      withWidgets(filter({ member: MARKER })),
      '/widgets/0/member must match pattern "^[A-Za-z_][A-Za-z0-9_]*\\.[A-Za-z_][A-Za-z0-9_]*$"',
    ],
    [
      'an unknown operator',
      withWidgets(filter({ operator: MARKER })),
      `/widgets/0/operator must be one of ${OPERATORS}`,
    ],
    [
      'nine entries in also',
      withWidgets(filter({ also: Array.from({ length: 9 }, (_, i) => `v${i}.country`) })),
      '/widgets/0/also must NOT have more than 8 items',
    ],
    [
      'two of one view in also',
      withWidgets(filter({ also: ['v1.a', 'v1.b'] })),
      '/widgets/0/also/1 must be of a view not named before',
    ],
    [
      "also of the member's own view",
      withWidgets(filter({ also: ['sales.segment'] })),
      '/widgets/0/also/0 must be of a view not named before',
    ],
    [
      'defaultFrom with a value',
      withWidgets(filter({ defaultFrom: 'country', values: [MARKER] })),
      '/widgets/0/values must NOT have more than 0 items',
    ],
    [
      'defaultFrom with another operator',
      withWidgets(filter({ defaultFrom: 'country', operator: 'contains' })),
      '/widgets/0/operator must be "equals"',
    ],
    [
      'defaultFrom "email"',
      withWidgets(filter({ defaultFrom: 'email' })),
      '/widgets/0/defaultFrom must be one of "country"',
    ],
    [
      'nine grains',
      withWidgets(grain({ grains: [...GRAINS, 'day'] })),
      '/widgets/0/grains must NOT have more than 8 items',
    ],
    ['no grains', withWidgets(grain({ grains: [] })), '/widgets/0/grains must NOT have fewer than 1 items'],
    [
      'an unknown grain',
      withWidgets(grain({ grains: [MARKER] })),
      '/widgets/0/grains/0 must be one of "second", "minute", "hour", "day", "week", "month", "quarter", "year"',
    ],
    [
      'a default that is no grain of the list',
      withWidgets(grain({ default: 'year' })),
      '/widgets/0/default must be null or one of the grains',
    ],
    ['a grain twice', withWidgets(grain({ grains: ['day', 'day'] })), '/widgets/0/grains must not have an entry twice'],
    [
      'a member twice',
      withWidgets(field({ members: [`sales.${MARKER}`, `sales.${MARKER}`] })),
      '/widgets/0/members must not have an entry twice',
    ],
    [
      'one member',
      withWidgets(field({ members: ['sales.units'] })),
      '/widgets/0/members must NOT have fewer than 2 items',
    ],
    [
      '21 members',
      withWidgets(field({ members: Array.from({ length: 21 }, (_, i) => `sales.m${i}`) })),
      '/widgets/0/members must NOT have more than 20 items',
    ],
    [
      'members of two views',
      withWidgets(field({ members: ['sales.units', `${MARKER}.count`] })),
      '/widgets/0/members/1 must be of the same view as the first',
    ],
    [
      'a default that is no member of the list',
      withWidgets(field({ default: `sales.${MARKER}` })),
      '/widgets/0/default must be null or one of the members',
    ],

    ['refresh of 61', withSettings({ refresh: 61 }), '/settings/refresh must be one of null, 60, 300, 900, 1800, 3600'],
    [
      'an unknown time zone',
      withSettings({ timeZone: `Europe/${MARKER}` }),
      '/settings/timeZone must be the name of a time zone',
    ],
    [
      'an offset as a time zone',
      withSettings({ timeZone: '+02:00' }),
      '/settings/timeZone must be the name of a time zone',
    ],

    ['a NUL in the title', { ...withWidgets(), title: `${MARKER}\0` }, '/title must not contain a NUL character'],
    [
      'a lone surrogate in the title',
      { ...withWidgets(), title: `${MARKER}\ud83d` },
      '/title must not contain a lone surrogate',
    ],
    [
      'a NUL in a text',
      withWidgets({ ...text('a'), markdown: `${MARKER}\0` }),
      '/widgets/0/markdown must not contain a NUL character',
    ],
    [
      'a lone surrogate in a text',
      withWidgets({ ...text('a'), markdown: `\ude00${MARKER}` }),
      '/widgets/0/markdown must not contain a lone surrogate',
    ],

    ['501 widgets', withWidgets(...many(501)), 'must have at most 500 widgets'],
    [
      '501 widgets, one of them in a grid',
      withWidgets(...many(499), { ...grid(2, [text('a', at(0, 0, 2, 1))]), ...at(0, 600, 12, 2) }),
      'must have at most 500 widgets',
    ],
    ['262,145 bytes', ofBytes(262_145), 'must be at most 262144 bytes'],
  ];

  // Every required key of every kind of object. The lists stand here and not only in the schema, so that a key the schema
  // loses is seen.
  const REQUIRED: Record<WidgetType, string[]> = {
    chart: ['id', 'type', 'report'],
    text: ['id', 'type', 'markdown'],
    filter: ['id', 'type', 'member', 'operator', 'values'],
    'time-grain': ['id', 'type', 'grains', 'default'],
    'field-switcher': ['id', 'type', 'members', 'default'],
    stack: ['id', 'type', 'direction', 'widgets'],
    grid: ['id', 'type', 'widgets'],
    tabs: ['id', 'type', 'tabs'],
  };
  const missing = (key: string): string => `must have required property '${key}'`;
  const tab = { id: 't', title: 'T', widgets: [] };
  const withTab = (own: unknown): Json => withWidgets({ ...tabs(3), tabs: [own] });
  for (const key of ['formatVersion', 'title', 'description', 'settings', 'widgets']) {
    refused.push([`a document without ${key}`, without(key, withWidgets()), missing(key)]);
  }
  for (const key of ['dateRange', 'timeZone', 'crossFilter']) {
    const document = { ...withWidgets(), settings: without(key, settings) };
    refused.push([`settings without ${key}`, document, `/settings ${missing(key)}`]);
  }
  for (const key of ['id', 'title', 'widgets']) {
    refused.push([`a tab without ${key}`, withTab(without(key, tab)), `/widgets/0/tabs/0 ${missing(key)}`]);
  }
  for (const [name, { types, path, hold }] of Object.entries(PLACES)) {
    for (const type of types) {
      const example = name === 'stack' ? without('position', EXAMPLES[type]) : EXAMPLES[type];
      for (const key of [...REQUIRED[type], ...(name === 'stack' ? [] : ['position'])]) {
        refused.push([`${type} without ${key}, ${name}`, hold(without(key, example)), `${path} ${missing(key)}`]);
      }
    }
    refused.push([`a widget that is a number, ${name}`, hold(7), `${path} must be object`]);
  }

  // The place of every type.
  for (const [type, example] of Object.entries(EXAMPLES)) {
    const placed = (own: Json): Json =>
      withWidgets({ ...example, position: { ...(example.position as Json), ...own } });
    const here = '/widgets/0/position';
    const [w, h] = type === 'chart' ? [3, 3] : [2, 1];
    for (const key of ['x', 'y', 'w', 'h']) {
      const document = withWidgets({ ...example, position: without(key, example.position as Json) });
      refused.push(
        [`${type} without ${key}`, document, `${here} ${missing(key)}`],
        [`${type} with a fraction as ${key}`, placed({ [key]: 4.5 }), `${here}/${key} must be integer`],
      );
    }
    refused.push(
      [`${type} with a negative x`, placed({ x: -1 }), `${here}/x must be >= 0`],
      [`${type} with a negative y`, placed({ y: -1 }), `${here}/y must be >= 0`],
      [`${type} ${w - 1} wide`, placed({ w: w - 1 }), `${here}/w must be >= ${w}`],
      [`${type} ${h - 1} high`, placed({ h: h - 1 }), `${here}/h must be >= ${h}`],
      [`${type} with an unknown key in its position`, placed({ [MARKER]: 1 }), `${here} ${KEY}`],
      [`${type} with a position that is a number`, withWidgets({ ...example, position: 7 }), `${here} must be object`],
    );
  }

  // The kind of every value, where no case above has it.
  const ID_RULE = 'must match pattern "^[A-Za-z0-9_-]{1,64}$"';
  const MEMBER_RULE = 'must match pattern "^[A-Za-z_][A-Za-z0-9_]*\\.[A-Za-z_][A-Za-z0-9_]*$"';
  const values: [WidgetType, Json, string][] = [
    ...Object.keys(EXAMPLES).map((type): [WidgetType, Json, string] => [
      type as WidgetType,
      { id: 7 },
      '/id must be string',
    ]),
    ['chart', { report: 7 }, '/report must be string'],
    ['chart', { title: 7 }, '/title must be string'],
    ['text', { markdown: 7 }, '/markdown must be string'],
    ['filter', { member: 7 }, '/member must be string'],
    ['filter', { also: 7 }, '/also must be array'],
    ['filter', { also: [7] }, '/also/0 must be string'],
    ['filter', { also: [MARKER] }, `/also/0 ${MEMBER_RULE}`],
    ['filter', { values: 7 }, '/values must be array'],
    ['filter', { values: [7] }, '/values/0 must be string'],
    ['time-grain', { grains: 7 }, '/grains must be array'],
    ['field-switcher', { members: 7 }, '/members must be array'],
    ['field-switcher', { members: ['a.b', 7] }, '/members/1 must be string'],
    ['field-switcher', { members: ['a.b', MARKER] }, `/members/1 ${MEMBER_RULE}`],
    ...(['time-grain', 'field-switcher'] as const).map((type): [WidgetType, Json, string] => [
      type,
      { default: 7 },
      '/default must be string or null',
    ]),
    ...(['filter', 'time-grain', 'field-switcher'] as const).flatMap((type): [WidgetType, Json, string][] => [
      [type, { label: 7 }, '/label must be string'],
      [type, { exclude: 7 }, '/exclude must be array'],
      [type, { exclude: [7] }, '/exclude/0 must be string'],
      [type, { exclude: [`${MARKER} 1`] }, `/exclude/0 ${ID_RULE}`],
    ]),
    ['stack', { direction: MARKER }, '/direction must be one of "row", "column"'],
    ['stack', { widgets: 7 }, '/widgets must be array'],
    ['grid', { widgets: 7 }, '/widgets must be array'],
    ['grid', { title: 7 }, '/title must be string'],
    ['tabs', { tabs: 7 }, '/tabs must be array'],
  ];
  for (const [type, own, rule] of values) {
    refused.push([
      `${type} with ${JSON.stringify(own)}`,
      withWidgets({ ...EXAMPLES[type], ...own }),
      `/widgets/0${rule}`,
    ]);
  }
  for (const [pattern, member] of [
    ['a digit first', '1a.b'],
    ['a digit first after the point', 'a.1b'],
    ['two points', 'a.b.c'],
    ['a space', ' a.b'],
    ['a space at the end', 'a.b '],
    ['another character for the point', 'a-b'],
  ] as const) {
    refused.push([`a member with ${pattern}`, withWidgets(filter({ member })), `/widgets/0/member ${MEMBER_RULE}`]);
  }
  refused.push(
    ['an empty id', withWidgets(text('')), `/widgets/0/id ${ID_RULE}`],
    [
      'a uid with a letter before it',
      withWidgets({ ...chart('a'), report: `a${UID}` }),
      `/widgets/0/report ${UID_RULE}`,
    ],
    [
      'a uid with a letter after it',
      withWidgets({ ...chart('a'), report: `${UID}a` }),
      `/widgets/0/report ${UID_RULE}`,
    ],
    ['a title that is a number', { ...withWidgets(), title: 7 }, '/title must be string'],
    ['a description that is a number', { ...withWidgets(), description: 7 }, '/description must be string'],
    ['settings that are a number', { ...withWidgets(), settings: 7 }, '/settings must be object'],
    ['widgets that are an object', { ...withWidgets(), widgets: {} }, '/widgets must be array'],
    ['an empty time zone', withSettings({ timeZone: '' }), '/settings/timeZone must NOT have fewer than 1 characters'],
    ['a time zone that is a number', withSettings({ timeZone: 7 }), '/settings/timeZone must be string or null'],
    ['crossFilter that is a number', withSettings({ crossFilter: 7 }), '/settings/crossFilter must be boolean'],
    ['a tab that is a number', withTab(7), '/widgets/0/tabs/0 must be object'],
    ['a tab whose id is a number', withTab({ ...tab, id: 7 }), '/widgets/0/tabs/0/id must be string'],
    ['a tab whose id has a space', withTab({ ...tab, id: 'a b' }), `/widgets/0/tabs/0/id ${ID_RULE}`],
    ['a tab whose title is a number', withTab({ ...tab, title: 7 }), '/widgets/0/tabs/0/title must be string'],
    [
      'a tab with an empty title',
      withTab({ ...tab, title: '' }),
      '/widgets/0/tabs/0/title must NOT have fewer than 1 characters',
    ],
    ['a tab whose widgets are a number', withTab({ ...tab, widgets: 7 }), '/widgets/0/tabs/0/widgets must be array'],
  );

  // The marker as an unknown key: messages reach logs and screens.
  for (const [form, key] of [
    ['plain', MARKER],
    ['of 200,000 characters', MARKER.padEnd(200_000, 'k')],
    ['with a newline and an escape character', `${MARKER}\n\u001b[31m`],
  ] as const) {
    const own = { [key]: 1 };
    refused.push(
      [`a key ${form}, at the top`, { ...withWidgets(), ...own }, KEY],
      [`a key ${form}, in a widget`, withWidgets({ ...chart('a'), ...own }), `/widgets/0 ${KEY}`],
      [
        `a key ${form}, in a position`,
        withWidgets(chart('a', { position: { x: 0, y: 0, w: 6, h: 4, ...own } })),
        `/widgets/0/position ${KEY}`,
      ],
      [`a key ${form}, in the settings`, withSettings(own), `/settings ${KEY}`],
      [`a key ${form}, in a tab`, withTab({ ...tab, ...own }), `/widgets/0/tabs/0 ${KEY}`],
    );
  }

  const PRINTABLE = /^[\x20-\x7e]+$/;
  it.each(refused)('%s', (_name, document, rule) => {
    const error = refusal(() => parseDashboard(document));
    expect(error.status).toBe(400);
    expect(error.message).toBe(`document is not valid: ${rule}`);
    expect(error.message).not.toContain(MARKER);
    expect(error.message).toMatch(PRINTABLE);
    // Whatever cannot be read cannot be saved either.
    expect(refusal(() => acceptDashboard(document, { timeZones: ZONES })).message).toBe(error.message);
  });

  it('a value nested deeper than the stack is, without running out of it', () => {
    const deep = JSON.parse('['.repeat(200_000) + ']'.repeat(200_000)) as unknown;
    expect(refusal(() => parseDashboard(withWidgets({ ...text('a'), markdown: deep }))).message).toBe(
      'document is not valid: /widgets/0/markdown must be string',
    );
  });
});

describe('acceptDashboard follows the flag files', () => {
  const zones = { timeZones: ZONES };

  it.each(Object.entries(EXAMPLES))('for the type %s', (type, example) => {
    const document = withWidgets(example);
    expect(parseDashboard(document)).toBe(document);
    if (WIDGET_FLAGS.some((flag) => flag.on && flag.types.includes(type as WidgetType))) {
      expect(acceptDashboard(document)).toBe(document);
    } else {
      expect(refusal(() => acceptDashboard(document)).message).toBe(
        'document is not valid: /widgets/0/type is a widget type this release cannot save yet',
      );
    }
  });

  it.each(SETTING_FLAGS.map((flag) => [flag.key, flag] as const))('for the setting %s', (key, flag) => {
    for (const install of [zones, { timeZones: [] }]) {
      for (const value of SETTINGS[key] ?? []) {
        const document = withSettings({ [key]: value });
        expect(parseDashboard(document)).toBe(document);
        if (flag.accepts(value, install)) expect(acceptDashboard(document, install)).toBe(document);
        else {
          expect(refusal(() => acceptDashboard(document, install)).message).toBe(
            `document is not valid: /settings/${key} has a value this install cannot save`,
          );
        }
      }
    }
  });

  it('takes the smallest document and the converted demo dashboard, without a list of time zones', () => {
    for (const document of [fixture('smallest'), fixture('demo')]) expect(acceptDashboard(document)).toBe(document);
  });
});

// The offline tool of plan 2.8 loads these files and must open no connection and read no environment variable.
describe('the imports of the format', () => {
  const list = (folder: string): string[] =>
    readdirSync(new URL(`../src/${folder}/`, import.meta.url)).map((name) => `${folder}/${name}`);
  const files = ['dashboardFormat.ts', ...list('widgets'), ...list('settings')];
  const PACKAGES = /^(node:fs|node:path|node:url|ajv(\/.+)?)$/;
  const FORBIDDEN = [/\brequire\s*\(/, /createRequire/, /\bimport\s*\(/, /\bfetch\s*\(/, /\bprocess\s*\.\s*env\b/];

  /** What a file must not do: an import from elsewhere, or one of the forbidden words. Imports of types only are free. */
  function breaches(file: string, source: string): string[] {
    const found = FORBIDDEN.filter((word) => word.test(source)).map(String);
    for (const statement of ts.createSourceFile(file, source, ts.ScriptTarget.Latest).statements) {
      if (ts.isImportEqualsDeclaration(statement)) found.push('import =');
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const from = statement.moduleSpecifier;
      if (from === undefined || !ts.isStringLiteral(from)) continue;
      const typesOnly = ts.isImportDeclaration(statement)
        ? statement.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
        : statement.isTypeOnly;
      const target = new URL(from.text, `file:///${file}`).pathname.slice(1).replace(/\.js$/, '.ts');
      const own = from.text.startsWith('.') && ['errors.ts', ...files].includes(target);
      if (!typesOnly && !own && !PACKAGES.test(from.text)) found.push(from.text);
    }
    return found;
  }

  it.each(files)('%s keeps to the list', (file) => {
    expect(breaches(file, read(`../src/${file}`))).toEqual([]);
  });

  it.each([
    ["import 'node:http';", 'node:http'],
    ["import {\n  Pool,\n} from 'pg';", 'pg'],
    ["import { type Pool } from 'pg';", 'pg'],
    ["export * from './db.js';", './db.js'],
    ["import { env } from 'node:process';", 'node:process'],
    ["import x = require('node:http');", 'import ='],
    ["const x = require('node:http');", String(FORBIDDEN[0])],
    ['createRequire(import.meta.url);', String(FORBIDDEN[1])],
    ["await import('node:fs');", String(FORBIDDEN[2])],
    ["fetch('http://127.0.0.1');", String(FORBIDDEN[3])],
    ['const x = process.env;', String(FORBIDDEN[4])],
  ])('sees %j', (source, breach) => {
    expect(breaches('dashboardFormat.ts', source)).toContain(breach);
  });

  it('takes the packages of the list, the own files and imports of types', () => {
    const source = [
      "import { readFileSync } from 'node:fs';",
      "import { Ajv2020 } from 'ajv/dist/2020.js';",
      "import { HttpError } from '../errors.js';",
      "import * as text from './text.js';",
      "import type { Pool } from 'pg';",
    ].join('\n');
    expect(breaches('widgets/index.ts', source)).toEqual([]);
  });
});

describe('reportUids', () => {
  it('names every report once, those in groups and tabs included', () => {
    const uid = (n: number): string => `7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a0${n}`;
    // Report 1 stands on the canvas and again in a grid in a tab.
    expect(reportUids(parseDashboard(fixture('everything'))).sort()).toEqual([1, 2, 3, 4, 5].map(uid));
    expect(reportUids(parseDashboard(fixture('smallest')))).toEqual([]);
  });
});

describe('docs/reference/dashboard-format.md', () => {
  it('shows an example that the format accepts', () => {
    const page = read('../../docs/reference/dashboard-format.md');
    const examples = [...page.matchAll(/^```json\n(.*?)^```$/gms)].map((m) => JSON.parse(m[1] ?? '') as unknown);
    expect(examples).toHaveLength(1);
    expect(parseDashboard(examples[0])).toBe(examples[0]);
  });
});

it('a chart parameter must reference an existing filter', () => {
  const bound = (id: string) => withWidgets(filter(), { ...chart('tile', at(4, 0, 6, 4)), parameters: { region: id } });
  expect(() => parseDashboard(bound('filter-1'))).not.toThrow();
  for (const id of ['missing', 'tile']) expect(() => parseDashboard(bound(id))).toThrow();
});
