import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/group.js';

it('is stored in dashboard documents', () => {
  expect(flag.types).toEqual(['stack', 'grid']);
  expect(flag.on).toBe(true);
});
