import { describe, expect, it } from 'vitest';
import { parseRetention } from '../src/config.js';

describe('parseRetention', () => {
  it('keeps chats forever when unset or empty', () => {
    expect(parseRetention(undefined)).toBeUndefined();
    expect(parseRetention('')).toBeUndefined();
  });

  it.each([
    ['1', 1],
    ['2', 2],
    ['10', 10],
    ['30', 30],
    ['365', 365],
    ['999', 999],
    ['1000', 1000],
    ['3649', 3649],
    ['3650', 3650],
  ])('accepts %j as %i days', (value, days) => {
    expect(parseRetention(value)).toBe(days);
  });

  it.each([
    ['zero', '0'],
    ['above the maximum', '3651'],
    ['far above the maximum', '99999'],
    ['very large', '999999999999999999999999'],
    ['negative one', '-1'],
    ['negative maximum', '-3650'],
    ['negative zero', '-0'],
    ['a plus sign', '+1'],
    ['a plus-signed maximum', '+3650'],
    ['a leading space', ' 1'],
    ['a trailing space', '1 '],
    ['spaces on both sides', ' 30 '],
    ['a space inside', '1 0'],
    ['a whitespace-only value', ' '],
    ['a leading tab', '\t1'],
    ['a trailing tab', '1\t'],
    ['a leading newline', '\n1'],
    ['a trailing newline', '1\n'],
    ['a fraction', '1.5'],
    ['a whole-number fraction', '1.0'],
    ['a sub-day fraction', '0.5'],
    ['a leading-point fraction', '.5'],
    ['a trailing-point value', '1.'],
    ['an exponent', '1e3'],
    ['a hexadecimal value', '0x10'],
    ['an underscored value', '1_000'],
    ['a leading zero', '01'],
    ['multiple leading zeroes', '007'],
    ['a zero-padded maximum', '03650'],
    ['an all-zero value', '00'],
    ['letters', 'abc'],
    ['a trailing letter', '1a'],
    ['a leading letter', 'a1'],
    ['a unit suffix', '30 days'],
    ['NaN', 'NaN'],
    ['Infinity', 'Infinity'],
    ['negative Infinity', '-Infinity'],
  ])('rejects %s (%j)', (_label, value) => {
    expect(() => parseRetention(value)).toThrow();
  });
});
