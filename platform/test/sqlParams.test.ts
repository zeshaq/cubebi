import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { validateBindings, validateParams } from '../src/sqlParams.js';

function refusal(fn: () => unknown): HttpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error('the value was accepted');
}

const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, type: 'string' }));

describe('validateParams', () => {
  it('accepts an empty list and every type, with or without label and default', () => {
    expect(() => validateParams([])).not.toThrow();
    expect(() =>
      validateParams([
        { name: 'region', type: 'string', label: 'Region', default: 'DE' },
        { name: 'limit', type: 'number', default: 10 },
        { name: 'from', type: 'time', default: '2026-12-01' },
        { name: 'since', type: 'time', default: '2026-12-01T00:00:00.000Z' },
        { name: 'active', type: 'boolean' },
      ]),
    ).not.toThrow();
  });

  it.each([null, undefined, {}, 'x', 5])('refuses a non-array %j', (v) => {
    expect(refusal(() => validateParams(v)).status).toBe(400);
  });

  it('allows 20 entries and refuses 21', () => {
    expect(() => validateParams(many(20))).not.toThrow();
    expect(refusal(() => validateParams(many(21))).status).toBe(400);
  });

  it.each([null, [], 'x', 5])('refuses a non-object entry %j', (entry) => {
    expect(refusal(() => validateParams([entry])).status).toBe(400);
  });

  it.each([
    { type: 'string' },
    { name: '', type: 'string' },
    { name: '1x', type: 'string' },
    { name: 'x-y', type: 'string' },
    { name: 5, type: 'string' },
    { name: 'x' },
  ])('refuses a bad name or missing type in %j', (entry) => {
    expect(refusal(() => validateParams([entry])).status).toBe(400);
  });

  it('refuses duplicate names and unknown keys', () => {
    expect(
      refusal(() =>
        validateParams([
          { name: 'x', type: 'string' },
          { name: 'x', type: 'number' },
        ]),
      ).status,
    ).toBe(400);
    expect(refusal(() => validateParams([{ name: 'x', type: 'string', value: 'v' }])).status).toBe(400);
  });

  it('refuses expr and other unknown types', () => {
    for (const type of ['expr', 'date', 'integer', '', 5, null]) {
      expect(refusal(() => validateParams([{ name: 'x', type }])).status).toBe(400);
    }
  });

  it('refuses a non-string label', () => {
    expect(refusal(() => validateParams([{ name: 'x', type: 'string', label: 5 }])).status).toBe(400);
  });

  it.each([
    [{ name: 'x', type: 'string', default: 5 }],
    [{ name: 'x', type: 'number', default: '5' }],
    [{ name: 'x', type: 'number', default: Number.NaN }],
    [{ name: 'x', type: 'number', default: Number.POSITIVE_INFINITY }],
    [{ name: 'x', type: 'boolean', default: 'true' }],
    [{ name: 'x', type: 'time', default: 20261201 }],
    [{ name: 'x', type: 'time', default: 'not-a-date' }],
    [{ name: 'x', type: 'time', default: '2026-02-30' }],
    [{ name: 'x', type: 'time', default: '2026-12-01T25:00' }],
    [{ name: 'x', type: 'string', default: null }],
  ])('refuses a wrongly typed default in %j', (entry) => {
    expect(refusal(() => validateParams([entry])).status).toBe(400);
  });
});

describe('validateBindings', () => {
  it('accepts every type with a typed value', () => {
    expect(() =>
      validateBindings([
        { name: 'region', type: 'string', value: 'DE' },
        { name: 'limit', type: 'number', value: 10 },
        { name: 'from', type: 'time', value: '2026-12-01' },
        { name: 'active', type: 'boolean', value: false },
      ]),
    ).not.toThrow();
    expect(() => validateBindings([])).not.toThrow();
  });

  it.each([null, undefined, {}, 'x'])('refuses a non-array %j', (v) => {
    expect(refusal(() => validateBindings(v)).status).toBe(400);
  });

  it('allows 20 entries and refuses 21, duplicate names, unknown keys and expr', () => {
    const bound = (n: number) => many(n).map((p) => ({ ...p, value: 'v' }));
    expect(() => validateBindings(bound(20))).not.toThrow();
    expect(refusal(() => validateBindings(bound(21))).status).toBe(400);
    expect(
      refusal(() =>
        validateBindings([
          { name: 'x', type: 'string', value: 'a' },
          { name: 'x', type: 'string', value: 'b' },
        ]),
      ).status,
    ).toBe(400);
    expect(refusal(() => validateBindings([{ name: 'x', type: 'string', value: 'a', default: 'a' }])).status).toBe(400);
    expect(refusal(() => validateBindings([{ name: 'x', type: 'expr', value: '1=1' }])).status).toBe(400);
  });

  it.each([
    { name: 'x', type: 'string' },
    { name: 'x', type: 'string', value: null },
    { name: 'x', type: 'string', value: 5 },
    { name: 'x', type: 'number', value: '5' },
    { name: 'x', type: 'number', value: Number.NaN },
    { name: 'x', type: 'boolean', value: 1 },
    { name: 'x', type: 'time', value: '2026-13-01' },
    { name: 'x-y', type: 'string', value: 'v' },
  ])('refuses a missing or wrongly typed value in %j', (entry) => {
    expect(refusal(() => validateBindings([entry])).status).toBe(400);
  });
});
