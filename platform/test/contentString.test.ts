import { describe, expect, it } from 'vitest';
import { canonicalContent } from '../src/contentString.js';
import type { ContentFile } from '../src/contentFile.js';

const DASHBOARD_UID = '11111111-1111-4111-8111-111111111111';
const REPORT_UID = '22222222-2222-4222-8222-222222222222';
const REPORT_UID_2 = '33333333-3333-4333-8333-333333333333';

const asFile = (value: unknown): ContentFile => value as ContentFile;

const baseFile = (): Record<string, unknown> => ({
  format: 'cubebi-dashboard',
  formatVersion: 1,
  dashboard: {
    uid: DASHBOARD_UID,
    document: {
      formatVersion: 1,
      title: 'Sales',
      description: '',
      settings: { timeZone: null, crossFilter: false, dateRange: null },
      widgets: [],
    },
  },
  reports: [
    {
      uid: REPORT_UID,
      name: 'Top',
      description: '',
      queryKind: 'json',
      query: {},
      viz: { type: 'table' },
    },
  ],
});

describe('canonicalContent', () => {
  it('writes the smallest file in F1 layout, with sorted generic keys', () => {
    expect(canonicalContent(asFile(baseFile()))).toBe(
      '{\n' +
        '  "format": "cubebi-dashboard",\n' +
        '  "formatVersion": 1,\n' +
        '  "dashboard": {\n' +
        `    "uid": "${DASHBOARD_UID}",\n` +
        '    "document": {\n' +
        '      "description": "",\n' +
        '      "formatVersion": 1,\n' +
        '      "settings": {\n' +
        '        "crossFilter": false,\n' +
        '        "dateRange": null,\n' +
        '        "timeZone": null\n' +
        '      },\n' +
        '      "title": "Sales",\n' +
        '      "widgets": []\n' +
        '    }\n' +
        '  },\n' +
        '  "reports": [\n' +
        '    {\n' +
        `      "uid": "${REPORT_UID}",\n` +
        '      "name": "Top",\n' +
        '      "description": "",\n' +
        '      "queryKind": "json",\n' +
        '      "query": {},\n' +
        '      "viz": {\n' +
        '        "type": "table"\n' +
        '      }\n' +
        '    }\n' +
        '  ]\n' +
        '}\n',
    );
  });

  it('gives the same text for shuffled keys and reports, and does not mutate the input', () => {
    const shuffled = {
      reports: [
        {
          viz: { type: 'table' },
          query: { measures: ['Orders.count'] },
          queryKind: 'json',
          description: '',
          name: 'Second',
          uid: REPORT_UID_2,
        },
        {
          query: {},
          viz: { type: 'table' },
          name: 'Top',
          description: '',
          queryKind: 'json',
          uid: REPORT_UID,
        },
      ],
      dashboard: {
        document: {
          widgets: [],
          title: 'Sales',
          settings: { dateRange: null, timeZone: null, crossFilter: false },
          description: '',
          formatVersion: 1,
        },
        uid: DASHBOARD_UID,
      },
      formatVersion: 1,
      format: 'cubebi-dashboard',
    };
    const before = JSON.stringify(shuffled);
    const text = canonicalContent(asFile(shuffled));
    expect(JSON.stringify(shuffled)).toBe(before);
    expect(text.indexOf(REPORT_UID)).toBeLessThan(text.indexOf(REPORT_UID_2));
    const ordered = baseFile();
    (ordered.reports as Record<string, unknown>[]).push({
      uid: REPORT_UID_2,
      name: 'Second',
      description: '',
      queryKind: 'json',
      query: { measures: ['Orders.count'] },
      viz: { type: 'table' },
    });
    expect(canonicalContent(asFile(ordered))).toBe(text);
  });

  it('orders integer-like keys by UTF-8 bytes and U+FF61 before U+1F600', () => {
    const file = baseFile();
    (file.reports as Record<string, unknown>[])[0]!.query = { '2': 2, a: 3, '10': 1, '\uFF61': 4, '\u{1F600}': 5 };
    const query = canonicalContent(asFile(file)).split('"query": {')[1]!.split('}')[0]!;
    expect(query.indexOf('"10"')).toBeLessThan(query.indexOf('"2"'));
    expect(query.indexOf('"2"')).toBeLessThan(query.indexOf('"a"'));
    expect(query.indexOf('"\uFF61"')).toBeLessThan(query.indexOf('"\u{1F600}"'));
  });

  it('keeps list order, writes numbers and strings as JSON.stringify does, and ends with one newline', () => {
    const file = baseFile();
    (file.reports as Record<string, unknown>[])[0]!.query = {
      filters: [{ member: 'Orders.status', values: ['b', 'a'] }],
      zero: -0,
      one: 1.0,
      text: 'a"b\\c\nd\u2028e',
    };
    const text = canonicalContent(asFile(file));
    expect(text).toContain('"values": [\n              "b",\n              "a"\n            ]');
    expect(text).toContain('"zero": 0');
    expect(text).toContain('"one": 1');
    expect(text).toContain('"text": "a\\"b\\\\c\\nd\u2028e"');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(text.split('\n').some((line) => line !== line.trimEnd())).toBe(false);
  });

  it('writes empty reports and empty nested values inline', () => {
    const file = baseFile();
    file.reports = [];
    (file.dashboard as Record<string, unknown>).document = {
      formatVersion: 1,
      widgets: [],
      settings: {},
      title: '',
      description: '',
    };
    expect(canonicalContent(asFile(file))).toContain('  "reports": []\n');
    expect(canonicalContent(asFile(file))).toContain('"settings": {}');
  });
});
