import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import {
  everyoneField,
  isPlacementOnly,
  MAX_DB_ID,
  need,
  onlyKeys,
  optionalJson,
  optionalText,
  parseDbId,
  parseId,
  referenceField,
  requireJson,
  requireLabel,
  requireString,
  wholeNumber,
} from '../src/validate.js';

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
    ['2147483647', MAX_DB_ID],
  ])('accepts %j', (v, n) => {
    expect(parseId(v)).toBe(n);
  });

  it.each([
    'abc',
    '0',
    '-1',
    '1.5',
    '1e3x',
    '',
    null,
    undefined,
    0,
    -2,
    2.5,
    {},
    'NaN',
    'Infinity',
    '2147483648',
    2147483648,
    1e300,
  ])('refuses %j with 400 "bad id"', (v) => {
    const e = refusal(() => parseId(v));
    expect(e.status).toBe(400);
    expect(e.message).toBe('bad id');
  });

  it('keeps the lenient Number() reading of the server it replaces', () => {
    expect(parseId(' 5 ')).toBe(5);
    expect(parseId('0x10')).toBe(16);
    expect(parseId('1e3')).toBe(1000);
    expect(parseId(true)).toBe(1);
  });
});

describe('parseDbId', () => {
  it('accepts the decimal digits of a positive integer up to the largest of the column', () => {
    expect([parseDbId('1'), parseDbId('42'), parseDbId(String(MAX_DB_ID))]).toEqual([1, 42, 2147483647]);
  });

  it.each(['0', '-1', '+1', '01', '1.5', '1e3', '0x10', ' 5', '5 ', '', 'abc', '2147483648', '9'.repeat(30), '\u0665'])(
    'refuses %j with 400 "bad id"',
    (v) => {
      const e = refusal(() => parseDbId(v));
      expect([e.status, e.message]).toEqual([400, 'bad id']);
    },
  );

  it.each([undefined, null, 5, true, ['5'], {}])('refuses %j, which is not a path segment', (v) => {
    expect(refusal(() => parseDbId(v)).status).toBe(400);
  });
});

describe('referenceField', () => {
  it('tells absent, none and a reference apart', () => {
    expect(referenceField({}, 'folder_id')).toBeUndefined();
    expect(referenceField({ folder_id: null }, 'folder_id')).toBeNull();
    expect(referenceField({ folder_id: 7 }, 'folder_id')).toBe(7);
    expect(referenceField({ folder_id: MAX_DB_ID }, 'folder_id')).toBe(2147483647);
  });

  it.each([0, -1, 1.5, 2147483648, 1e300, '7', '', true, false, [], [7], {}])(
    'refuses %j with 400, also what parseId would coerce',
    (v) => {
      const e = refusal(() => referenceField({ folder_id: v }, 'folder_id'));
      expect([e.status, e.message]).toEqual([400, 'folder_id must be null or a positive integer']);
    },
  );
});

describe('wholeNumber', () => {
  it('reads a whole number as Number() does, and leaves what is no finite number to the caller', () => {
    expect(['2', '-5', '0', '', '5000', '1e3', '2.0', '1e300'].map((v) => wholeNumber(v, 'limit'))).toEqual([
      2, -5, 0, 0, 5000, 1000, 2, 1e300,
    ]);
    expect(wholeNumber(undefined, 'limit')).toBeNaN();
    expect(wholeNumber('abc', 'limit')).toBeNaN();
    expect(wholeNumber('Infinity', 'limit')).toBe(Infinity);
  });

  it.each(['1.5', '0.5', '-1.5', '5000.5', '1e-3', 1.5, ['1.5']])('refuses %j with 400', (v) => {
    const e = refusal(() => wholeNumber(v, 'limit'));
    expect([e.status, e.message]).toEqual([400, 'limit must be a whole number']);
  });
});

describe('the keys of a body', () => {
  it('isPlacementOnly: exactly the key folder_id', () => {
    expect(isPlacementOnly({ folder_id: 7 })).toBe(true);
    expect(isPlacementOnly({ folder_id: null })).toBe(true);
    for (const body of [{}, { name: 'x' }, { folder_id: 7, name: 'x' }, { folder_id: 7, extra: null }])
      expect(isPlacementOnly(body)).toBe(false);
  });

  it('onlyKeys refuses any other key', () => {
    expect(() => onlyKeys({}, ['name'])).not.toThrow();
    expect(() => onlyKeys({ name: 1 }, ['name', 'parent_id'])).not.toThrow();
    const e = refusal(() => onlyKeys({ name: 1, Name: 2 }, ['name', 'parent_id']));
    expect([e.status, e.message]).toEqual([400, 'only name and parent_id can be given']);
  });
});

describe('requireLabel', () => {
  it('trims, and counts code points', () => {
    expect(requireLabel({ name: '  a b ' }, 'name', 3)).toBe('a b');
    expect(requireLabel({ name: '\u{1F4C1}'.repeat(3) }, 'name', 3)).toBe('\u{1F4C1}'.repeat(3));
  });

  it.each([
    [{}, 'name is required'],
    [{ name: ' \t\u00a0' }, 'name is required'],
    [{ name: 5 }, 'name must be a string'],
    [{ name: 'abcd' }, 'name must be at most 3 characters'],
    [{ name: 'a\0' }, 'name must not contain a NUL character'],
  ])('refuses %j with 400', (body, message) => {
    const e = refusal(() => requireLabel(body, 'name', 3));
    expect([e.status, e.message]).toEqual([400, message]);
  });
});

describe('everyoneField', () => {
  it('accepts every level, null or absence, and refuses anything else', () => {
    expect([everyoneField({ everyone: 'full' }), everyoneField({})]).toEqual(['full', undefined]);
    for (const everyone of ['view', 'edit', null]) expect(everyoneField({ everyone })).toBe(everyone);
    for (const everyone of ['Full', '', true, 1, ['full'], {}]) {
      const e = refusal(() => everyoneField({ everyone }));
      expect([e.status, e.message]).toEqual([400, 'everyone must be view, edit, full or null']);
    }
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

  it('optionalText is empty when absent and keeps any text, also an empty one', () => {
    expect(optionalText({}, 'description')).toBe('');
    for (const text of ['', ' ', 'a text', '5']) expect(optionalText({ description: text }, 'description')).toBe(text);
  });

  it.each([null, 5, 0, true, false, {}, [], ['a']])('optionalText refuses %j with 400', (v) => {
    const e = refusal(() => optionalText({ description: v }, 'description'));
    expect([e.status, e.message]).toEqual([400, 'description must be a string']);
  });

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
