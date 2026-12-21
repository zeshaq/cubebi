import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { need, optionalJson, parseId, requireJson, requireString } from '../src/validate.js';

function refusal(fn: () => unknown): HttpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error('the value was accepted');
}

describe('parseId', () => {
  it.each([
    ['1', 1],
    ['42', 42],
    [7, 7],
  ])('accepts %j', (v, n) => {
    expect(parseId(v)).toBe(n);
  });

  it.each(['abc', '0', '-1', '1.5', '1e3x', '', null, undefined, 0, -2, 2.5, {}, 'NaN', 'Infinity'])(
    'refuses %j with 400 "bad id"',
    (v) => {
      const e = refusal(() => parseId(v));
      expect(e.status).toBe(400);
      expect(e.message).toBe('bad id');
    },
  );

  it('keeps the lenient Number() reading of the server it replaces', () => {
    expect(parseId(' 5 ')).toBe(5);
    expect(parseId('0x10')).toBe(16);
    expect(parseId('1e3')).toBe(1000);
    expect(parseId(true)).toBe(1);
  });
});

describe('body fields', () => {
  it('need refuses an absent or empty field only', () => {
    expect(refusal(() => need({}, 'report_id')).message).toBe('report_id is required');
    expect(refusal(() => need({ report_id: '' }, 'report_id')).status).toBe(400);
    expect(() => need({ report_id: null }, 'report_id')).not.toThrow();
    expect(() => need({ report_id: 3 }, 'report_id')).not.toThrow();
  });

  it('requireString accepts a non-empty string', () => {
    expect(requireString({ name: 'x' }, 'name')).toBe('x');
  });

  it.each([{}, { name: '' }, { name: null }])('requireString refuses %j as missing', (body) => {
    const e = refusal(() => requireString(body, 'name'));
    expect(e.status).toBe(400);
    expect(e.message).toBe('name is required');
  });

  it.each([{ name: 5 }, { name: true }, { name: {} }, { name: [] }, { name: ['a'] }])(
    'requireString refuses a non-string %j',
    (body) => {
      const e = refusal(() => requireString(body, 'name'));
      expect(e.status).toBe(400);
      expect(e.message).toBe('name must be a string');
    },
  );

  it('requireJson refuses absent, null and empty, and accepts any other JSON value', () => {
    for (const body of [{}, { query: null }, { query: '' }]) {
      expect(refusal(() => requireJson(body, 'query')).message).toBe('query is required');
    }
    expect(requireJson({ query: { measures: [] } }, 'query')).toEqual({ measures: [] });
    expect(requireJson({ query: 0 }, 'query')).toBe(0);
  });

  it('optionalJson falls back when absent and refuses null or empty', () => {
    expect(optionalJson({}, 'viz', { type: 'table' })).toEqual({ type: 'table' });
    expect(optionalJson({ viz: { type: 'kpi' } }, 'viz', null)).toEqual({ type: 'kpi' });
    for (const body of [{ viz: null }, { viz: '' }]) {
      expect(refusal(() => optionalJson(body, 'viz', {})).status).toBe(400);
    }
  });
});
