import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/group.js';

it('is not stored yet', () => {
  expect(flag.types).toEqual(['stack', 'grid']);
  expect(flag.on).toBe(false);
});
