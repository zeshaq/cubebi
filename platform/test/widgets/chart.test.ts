import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/chart.js';

it('is stored', () => {
  expect(flag.types).toEqual(['chart']);
  expect(flag.on).toBe(true);
});
