import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/filter.js';

it('is stored in dashboard documents', () => {
  expect(flag.types).toEqual(['filter']);
  expect(flag.on).toBe(true);
});
