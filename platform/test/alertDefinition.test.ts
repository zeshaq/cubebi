// A stored alert's definition as posted to create it: { measure, rule } (src/alerts/definition.ts).
import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { parseAlert } from '../src/alerts/definition.js';
import type { AlertRule } from '../src/alerts/target.js';

const MEASURES: readonly string[] = ['sales.revenue', 'sales.units', 'sales.gross_margin'];
const REVENUE = 'sales.revenue';
const UNUSUAL: AlertRule = { kind: 'unusual' };

const body = (rule: AlertRule, measure = REVENUE) => ({ measure, rule });
const parse = (value: unknown, measures: readonly string[] = MEASURES) => parseAlert(value, measures);

function refuses(value: unknown, measures: readonly string[] = MEASURES): HttpError {
  try {
    parse(value, measures);
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    const error = e as HttpError;
    expect(error.status).toBe(400);
    return error;
  }
  throw new Error('the value was accepted');
}

describe('parseAlert accepts', () => {
  it.each([
    ['above', 0],
    ['above', -10],
    ['above', 100],
    ['below', 100],
    ['below', 0.25],
    ['below', -0.5],
  ] as const)('a level %s %s', (is, line) => {
    expect(parse(body({ kind: 'level', is, line }))).toEqual({ measure: REVENUE, rule: { kind: 'level', is, line } });
  });

  it.each([
    ['rise', 0.5],
    ['fall', 1],
    ['fall', 12.5],
    ['either', 10],
    ['either', 200],
  ] as const)('a change of %s by %s percent', (direction, percent) => {
    expect(parse(body({ kind: 'change', direction, percent }))).toEqual({
      measure: REVENUE,
      rule: { kind: 'change', direction, percent },
    });
  });

  it('an unusual rule', () => {
    expect(parse(body(UNUSUAL))).toEqual({ measure: REVENUE, rule: { kind: 'unusual' } });
  });
});
describe('parseAlert refuses', () => {
  it.each([
    null,
    {},
    [],
    { measure: REVENUE },
    body(UNUSUAL, 'missing'),
    body(UNUSUAL, ''),
    { ...body(UNUSUAL), owner_sub: 'another' },
    { ...body(UNUSUAL), report_id: 1 },
  ])('an invalid alert %j', (value) => {
    refuses(value);
  });
  it.each([
    null,
    {},
    [],
    { kind: 'other' },
    { kind: 'level', line: 1 },
    { kind: 'level', is: 'over', line: 1 },
    { kind: 'level', is: 'above', line: '100' },
    { kind: 'level', is: 'above', line: NaN },
    { kind: 'level', is: 'below', line: -Infinity },
    { kind: 'level', is: 'above', line: 3, percent: 1 },
    { kind: 'change', direction: 'up', percent: 10 },
    { kind: 'change', direction: 'rise', percent: 0 },
    { kind: 'change', direction: 'fall', percent: -1 },
    { kind: 'change', direction: 'either', percent: '10' },
    { kind: 'change', direction: 'either', percent: Infinity },
    { kind: 'unusual', line: 100 },
  ])('an invalid rule %j', (rule) => {
    refuses({ measure: REVENUE, rule });
  });
  it('an empty measure list', () => {
    refuses(body(UNUSUAL), []);
  });
});
