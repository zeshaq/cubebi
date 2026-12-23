import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/switchers.js';

it('stores time and field switchers', () => {
  expect(flag.types).toEqual(['time-grain', 'field-switcher']);
  expect(flag.on).toBe(true);
});
