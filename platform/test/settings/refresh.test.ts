import { expect, it } from 'vitest';
import * as flag from '../../src/settings/refresh.js';

it('can only be none yet', () => {
  expect(flag.key).toBe('refresh');
  expect(flag.accepts(null)).toBe(true);
  for (const seconds of [60, 300, 900, 1800, 3600]) expect(flag.accepts(seconds)).toBe(false);
});
