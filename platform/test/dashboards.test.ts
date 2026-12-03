import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { chartFields } from '../src/routes/charts.js';
import { MAX_ORDER_IDS, orderIds, tileWidth } from '../src/routes/dashboards.js';

describe('reorder ids', () => {
  it('accepts an array of valid ids, also an empty one', () => {
    expect(orderIds([3, '2', 1])).toEqual([3, 2, 1]);
    expect(orderIds([])).toEqual([]);
    expect(orderIds(Array.from({ length: MAX_ORDER_IDS }, () => 1))).toHaveLength(MAX_ORDER_IDS);
  });

  it.each([undefined, null, 'x', 5, { 0: 1 }, Array.from({ length: MAX_ORDER_IDS + 1 }, () => 1)])(
    'refuses a value that is not an array of at most 1000 (%#)',
    (raw) => {
      expect(() => orderIds(raw)).toThrow(new HttpError(400, 'itemIds must be an array of at most 1000 ids'));
    },
  );

  it.each([[[1, 'abc']], [[1, 0]], [[1, 1.5]], [[null]]])('refuses a bad id in %j', (raw) => {
    expect(() => orderIds(raw)).toThrow('bad id');
  });
});

describe('tile width', () => {
  it('is 2 only for exactly 2', () => {
    expect(tileWidth(2)).toBe(2);
    for (const v of [1, 3, '2', undefined, null, 2.5]) expect(tileWidth(v)).toBe(1);
  });
});

describe('chart fields', () => {
  const query = { measures: ['sales.revenue'] };

  it('fills the defaults', () => {
    expect(chartFields({ name: 'c', query })).toEqual({ name: 'c', description: '', query, viz: { type: 'table' } });
  });

  it.each([
    [{ name: null, query }, 'name is required'],
    [{ name: 5, query }, 'name must be a string'],
    [{ name: 'c', query: null }, 'query is required'],
    [{ name: 'c' }, 'query is required'],
    [{ name: 'c', query, viz: null }, 'viz must not be null or empty'],
  ])('refuses %j with 400', (body, message) => {
    expect(() => chartFields(body)).toThrow(new HttpError(400, message));
  });
});
