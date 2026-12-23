import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/text.js';

it('is not stored yet', () => {
  expect(flag.types).toEqual(['text']);
  expect(flag.on).toBe(false);
});
