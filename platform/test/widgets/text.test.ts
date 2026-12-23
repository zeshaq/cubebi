import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/text.js';

it('is stored in dashboard documents', () => {
  expect(flag.types).toEqual(['text']);
  expect(flag.on).toBe(true);
});
