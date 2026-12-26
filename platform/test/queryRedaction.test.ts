import { describe, expect, it } from 'vitest';
import { redactedQueryJson, redactedText } from '../src/queryRedaction.js';

function storedQuery(query: unknown): unknown {
  const json = redactedQueryJson(query);
  return json === null ? null : JSON.parse(json);
}

describe('query log summaries', () => {
  it('keeps qualified members and clause counts without expressions, values, dates or extra fields', () => {
    const query = {
      measures: ['Sales_2.total', { expression: 'private' }, 'Sales.total + 1'],
      dimensions: ['sales.region', 'unqualified', 'sales.region.extra', 'sales.region\n', 'sales.2026-12-01'],
      segments: ['_sales.active', 'sales.bad-name', 'sales.é', 'sales.name\0'],
      filters: [{ member: 'sales.region', values: ['private'] }, { or: [{ values: ['private'] }] }],
      timeDimensions: [{ dimension: 'sales.date', dateRange: ['2026-12-01', '2026-12-02'] }],
      order: { 'arbitrary key': 'private' },
      query: 'private',
      extra: { measures: ['private.nested'] },
    };
    expect(storedQuery(query)).toEqual({
      measures: ['Sales_2.total'],
      dimensions: ['sales.region'],
      segments: ['_sales.active'],
      filters: 2,
      timeDimensions: 1,
    });
  });

  it('never parses or copies query strings, malformed fields or array contents', () => {
    expect(storedQuery(null)).toBeNull();
    expect(storedQuery(undefined)).toBeNull();
    expect(storedQuery('{"measures":["private.name"]}')).toEqual({});
    expect(storedQuery(['private', { measures: ['private.name'] }])).toEqual({ queryCount: 2 });
    const malformed = { measures: 'sales.total', dimensions: [null, 42], filters: '1', timeDimensions: {} };
    expect(storedQuery(malformed)).toEqual({});
  });

  it('bounds both member length and list size, even for an oversized raw query', () => {
    const member = 'a.' + 'b'.repeat(126);
    const list = Array<string>(100).fill(member);
    const query = { measures: list, dimensions: list, segments: list };
    const kept = list.slice(0, 16);
    expect(storedQuery({ measures: [member, member + 'b'] })).toEqual({ measures: [member] });
    expect(storedQuery(query)).toEqual({
      omitted: true,
      reason: 'too large',
      bytes: Buffer.byteLength(JSON.stringify(query)),
      limit_bytes: 8192,
      summary: { measures: kept, dimensions: kept, segments: kept },
    });
    expect(Buffer.byteLength(redactedQueryJson(query) ?? '')).toBeLessThanOrEqual(8192);
  });

  it('uses the UTF-8 size of the original query at the omission boundary', () => {
    const query = { z: 'é'.repeat(4092) }; // 8184 bytes plus 8 bytes of JSON syntax and key.
    expect(storedQuery(query)).toEqual({});
    expect(storedQuery({ z: query.z + 'x' })).toEqual({
      omitted: true,
      reason: 'too large',
      bytes: 8193,
      limit_bytes: 8192,
      summary: {},
    });
  });

  const placeholder = {
    omitted: true,
    reason: 'too large',
    bytes: 600_054,
    limit_bytes: 8192,
    summary: { measures: ['sales.apitest_big_x'] },
  };

  it('preserves the Cube placeholder but rebuilds its envelope and summary from allowed fields', () => {
    expect(storedQuery(placeholder)).toEqual(placeholder);
    expect(
      storedQuery({
        ...placeholder,
        extra: 'private',
        summary: { ...placeholder.summary, filters: 2, timeDimensions: -1, nested: { value: 'private' } },
      }),
    ).toEqual({ ...placeholder, summary: { ...placeholder.summary, filters: 2 } });
  });

  it('refuses malformed omission metadata and never trusts a nested summary on a regular query', () => {
    for (const invalid of [
      { bytes: '600054' },
      { bytes: 8192 },
      { bytes: 8192.5 },
      { bytes: Number.MAX_SAFE_INTEGER + 1 },
      { limit_bytes: '8192' },
      { reason: 'private' },
      { omitted: 'true' },
    ]) {
      expect(storedQuery({ ...placeholder, ...invalid })).toEqual({});
    }
  });
});

describe('SQL and error redaction', () => {
  it('keeps absent values null and uses a constant marker for every other value', () => {
    expect(redactedText(null)).toBeNull();
    expect(redactedText(undefined)).toBeNull();
    for (const value of ['', 'select 1', { message: 'private' }, ['private'], 0, false]) {
      expect(redactedText(value)).toBe('[redacted]');
    }
  });
});
