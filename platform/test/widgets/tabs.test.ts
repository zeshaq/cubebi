import { expect, it } from 'vitest';
import * as flag from '../../src/widgets/tabs.js';

it('is stored', () => {
  expect(flag.types).toEqual(['tabs']);
  expect(flag.on).toBe(true);
});
