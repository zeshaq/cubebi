import { describe, expect, it } from 'vitest';
import { parseGovernedLoad, validGovernedQuery } from '../src/governedQuery.js';

const query = { measures: ['Sales_2.totalValue'] };
const filter = { member: 'Geo.region', operator: 'equals', values: ['West'] };
const time = { dimension: 'Sales_2.createdAt', granularity: 'month', dateRange: 'last 3 months' };
const json = JSON.stringify(query);
const search = '?query=' + encodeURIComponent(json);

describe('validGovernedQuery', () => {
  it('leaves visibility and deployment-specific limits to the service', () => {
    expect(
      validGovernedQuery({
        ...query,
        dimensions: ['Geo.city'],
        filters: [
          {
            and: [
              { or: [filter, { member: 'Geo.code', operator: 'notSet' }] },
              { member: 'Sales_2.active', operator: 'in', values: [true, false, 0, -2.5, 'São Paulo'] },
            ],
          },
        ],
        timeDimensions: [
          time,
          {
            dimension: 'Sales_2.shippedAt',
            granularity: null,
            dateRange: ['2026-01-01', '2026-12-31T23:59:59.999+06:00'],
          },
        ],
        order: { 'Geo.name': 'asc', 'Sales_2.totalValue': 'desc' },
        limit: 1000,
        offset: 2000,
        timezone: 'America/Argentina/Buenos_Aires',
      }),
    ).toBe(true);
  });

  it('accepts dimension-only queries, order pairs and an explicit empty set operand', () => {
    expect(
      validGovernedQuery({
        dimensions: ['_Geo.region'],
        order: [['_Geo.region', 'desc']],
        filters: [{ ...filter, operator: 'set', values: [] }],
      }),
    ).toBe(true);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['array', [query]],
    ['empty query', {}],
    ['only time dimensions', { timeDimensions: [time] }],
    ['non-array measures', { measures: 'Geo.name' }],
    ['nested selection', { dimensions: [['Geo.name']] }],
    ['unqualified member', { measures: ['count'] }],
    ['expression', { dimensions: ['Geo.name || Geo.code'] }],
    ['extra identifier component', { measures: ['schema.Sales.count'] }],
    ['reserved property', { measures: ['Sales.__proto__'] }],
    ['unsafe filter reference', { ...query, filters: [{ or: [{ ...filter, member: 'Geo.*' }] }] }],
    ['unsafe time reference', { ...query, timeDimensions: [{ dimension: 'DAY(Sales.createdAt)' }] }],
    ['unsafe order key', { ...query, order: { 'Sales.count DESC': 'asc' } }],
    ['unsafe order pair', { ...query, order: [['1Sales.count', 'asc']] }],
    ['bad direction', { ...query, order: { 'Sales.count': 'ASC' } }],
    ['long order pair', { ...query, order: [['Sales.count', 'asc', 'extra']] }],
    ['zero limit', { ...query, limit: 0 }],
    ['fractional limit', { ...query, limit: 1.1 }],
    ['negative offset', { ...query, offset: -1 }],
    ['excessive offset', { ...query, offset: Number.MAX_SAFE_INTEGER }],
    ['bad timezone', { ...query, timezone: 'Etc/../UTC' }],
    ['invalid granularity', { ...query, timeDimensions: [{ ...time, granularity: 'day()' }] }],
    ['empty date range', { ...query, timeDimensions: [{ ...time, dateRange: [] }] }],
    ['invalid date text', { ...query, timeDimensions: [{ ...time, dateRange: ['now()'] }] }],
    ['empty group', { ...query, filters: [{ and: [] }] }],
    ['ambiguous group', { ...query, filters: [{ and: [filter], or: [filter] }] }],
    ['unknown operator', { ...query, filters: [{ ...filter, operator: 'matches' }] }],
    ['missing values', { ...query, filters: [{ member: 'Geo.region', operator: 'equals' }] }],
    ['unexpected set values', { ...query, filters: [{ ...filter, operator: 'notSet' }] }],
    ['control character', { ...query, filters: [{ ...filter, values: ['a\nb'] }] }],
    ['nonfinite value', { ...query, filters: [{ ...filter, values: [Infinity] }] }],
    ['nested values', { ...query, filters: [{ ...filter, values: [['West']] }] }],
  ])('rejects %s', (_name, input) => {
    expect(validGovernedQuery(input)).toBe(false);
  });

  it.each(['sql', 'raw', 'renewQuery', 'cacheKeyQueries', 'cache', 'queryType'])(
    'rejects %s at every object level',
    (key) => {
      const extra = { [key]: 'multi' };
      expect(validGovernedQuery({ ...query, ...extra })).toBe(false);
      expect(validGovernedQuery({ ...query, timeDimensions: [{ ...time, ...extra }] })).toBe(false);
      expect(validGovernedQuery({ ...query, order: { [key]: 'asc' } })).toBe(false);
      expect(validGovernedQuery({ ...query, filters: [{ and: [filter], ...extra }] })).toBe(false);
      expect(validGovernedQuery({ ...query, filters: [{ or: [{ ...filter, ...extra }] }] })).toBe(false);
      expect(validGovernedQuery({ ...query, filters: [{ ...filter, values: [extra] }] })).toBe(false);
    },
  );

  it('bounds selections, nested groups, total filters, values and serialized bytes', () => {
    let nested: unknown = filter;
    for (let i = 0; i < 20; i++) nested = { or: [nested] };
    const branch = { and: Array.from({ length: 100 }, () => filter) };
    expect(validGovernedQuery({ ...query, filters: [nested] })).toBe(false);
    expect(validGovernedQuery({ ...query, filters: [branch, branch, branch] })).toBe(false);
    expect(validGovernedQuery({ measures: Array.from({ length: 200 }, () => 'Sales.count') })).toBe(false);
    const many = { ...filter, values: Array.from({ length: 3000 }, () => 1) };
    expect(validGovernedQuery({ ...query, filters: [many, many] })).toBe(false);
    const large = { ...filter, values: Array.from({ length: 150 }, () => 'é'.repeat(1000)) };
    expect(validGovernedQuery({ ...query, filters: [large] })).toBe(false);
  });
});

describe('parseGovernedLoad', () => {
  it('unwraps a single GET or POST query and discards the optional SDK query type', () => {
    expect(parseGovernedLoad('GET', search, undefined)).toEqual(query);
    expect(parseGovernedLoad('GET', search + '&queryType=multi', null)).toEqual(query);
    expect(parseGovernedLoad('POST', '', { query })).toEqual(query);
    expect(parseGovernedLoad('POST', '', { query: json, queryType: 'multi' })).toEqual(query);
  });

  it('counts fields independently of colons and escapes in filter text', () => {
    const input = { ...query, filters: [{ ...filter, values: ['"region": West\\East'] }] };
    const encoded = JSON.stringify(input).replace(': West', '\\u003a West');
    expect(parseGovernedLoad('POST', '', { query: encoded })).toEqual(input);
  });

  it.each<[string, string, unknown]>([
    ['PUT', '', { query }],
    ['GET', '', undefined],
    ['GET', search, { query }],
    ['GET', search + '&renewQuery=true', undefined],
    ['GET', search + '&%71uery=' + encodeURIComponent(json), undefined],
    ['GET', search + '&queryType=multi&queryType=multi', undefined],
    ['GET', search + '&queryType=regular', undefined],
    ['GET', '?query=%5B' + encodeURIComponent(json) + '%5D', undefined],
    ['GET', '?query=private-invalid-text', undefined],
    ['POST', search, { query }],
    ['POST', '?queryType=multi', { query }],
    ['POST', '', query],
    ['POST', '', { query, extra: false }],
    ['POST', '', { query, queryType: null }],
    ['POST', '', { query: { ...query, queryType: 'multi' } }],
    ['POST', '', { query: [query], queryType: 'multi' }],
    ['POST', '', { query: JSON.stringify([[query]]) }],
    ['POST', '', { query: JSON.stringify(json) }],
    ['POST', '', { query: '{"measures":[],"meas\\u0075res":["Sales.count"]}' }],
    ['POST', '', { query: '{"measures":["Sales.count"],"order":{"Geo.code":"asc","Geo.code":"desc"}}' }],
    ['POST', '', { query: 'null' }],
    ['POST', '', { query: 'private-invalid-text' }],
  ])('rejects invalid %s load #%# without exposing input', (method, params, body) => {
    expect(() => parseGovernedLoad(method, params, body)).toThrow(/^Invalid governed query$/);
  });
});
