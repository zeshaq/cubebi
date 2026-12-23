import { expect, it } from 'vitest';
import * as flag from '../../src/settings/crossFilter.js';

it('can only be off yet', () => {
  expect(flag.key).toBe('crossFilter');
  expect(flag.accepts(false)).toBe(true);
  expect(flag.accepts(true)).toBe(false);
});
