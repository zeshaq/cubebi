import { expect, it } from 'vitest';
import { certifiedImpact } from '../src/certifiedImpact.js';

it('groups only the removed public members of each shipped example', () => {
  const result = certifiedImpact(['sales.city', 'sales.revenue', 'sales.city', 'orders_overview.channel']);
  expect(result.checked).toBeGreaterThanOrEqual(2);
  expect(result.affected).toEqual([
    { name: 'orders-by-channel', members: ['orders_overview.channel'] },
    { name: 'revenue-by-city', members: ['sales.city', 'sales.revenue'] },
  ]);
  expect(result.reviewRequired).toBe(false);
});

it('matches complete view-qualified names and keeps the shipped index immutable across requests', () => {
  const examples = certifiedImpact(['sales.city']);
  examples.affected[0]!.members.push('sales.cost');
  expect(certifiedImpact(['orders_overview.city', 'city', 'sales.cost', 'sales.city_name']).affected).toEqual([]);
  expect(certifiedImpact(['sales.city']).affected).toEqual([{ name: 'revenue-by-city', members: ['sales.city'] }]);
  expect(certifiedImpact([]).affected).toEqual([]);
});
