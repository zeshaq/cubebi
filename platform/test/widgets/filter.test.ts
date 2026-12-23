import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/filter.js';

it('is not stored yet', () => {
  expect(flag.types).toEqual(['filter']);
  expect(flag.on).toBe(false);
});
