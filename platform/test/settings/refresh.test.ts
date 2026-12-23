import { expect, it } from 'vitest';
import * as flag from '../../src/settings/refresh.js';

it('accepts only the supported dashboard intervals or none', () => {
  expect(flag.key).toBe('refresh');
  expect(flag.accepts(null)).toBe(true);
  for (const seconds of [60, 300, 900, 1800, 3600]) expect(flag.accepts(seconds)).toBe(true);
  for (const invalid of [0, 5, 61, '60', {}, false]) expect(flag.accepts(invalid)).toBe(false);
});
