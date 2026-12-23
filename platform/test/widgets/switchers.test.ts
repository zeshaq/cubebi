import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/switchers.js';

it('is not stored yet', () => {
  expect(flag.types).toEqual(['time-grain', 'field-switcher']);
  expect(flag.on).toBe(false);
});
