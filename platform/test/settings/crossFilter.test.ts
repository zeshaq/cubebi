import { expect, it } from 'vitest';
import * as flag from '../../src/settings/crossFilter.js';

it('accepts either boolean', () => {
  expect(flag.key).toBe('crossFilter');
  expect(flag.accepts(false)).toBe(true);
  expect(flag.accepts(true)).toBe(true);
  expect(flag.accepts(1)).toBe(false);
});
