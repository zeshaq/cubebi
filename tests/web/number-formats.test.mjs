import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatNumber } from '../../web/client/src/format.js';
import { unitOf } from '../../web/client/src/components/charts/shape.js';

// The fixture records d3-format 3.1.3 over the numeric aliases in @cubejs-client/core,
// plus twenty raw specifiers. The old output uses the formatter in 5e7e8e6.
const reference = JSON.parse(readFileSync(new URL('./fixtures/d3-formats.json', import.meta.url), 'utf8'));
const custom = (value, alias) => ({ type: 'custom-numeric', value, alias });

test('current sample data keeps its number, currency and 0–100 percent display', () => {
  for (const { format, compact, texts } of reference.old) {
    assert.deepEqual(reference.baseline.map(v => formatNumber(v, { format }, { compact })), texts);
    if (format === 'number') assert.deepEqual(reference.baseline.map(v => formatNumber(v, {}, { compact })), texts);
  }
});

test('named formats and raw specifiers agree with d3 for positive and negative values', () => {
  const check = (value, alias) => {
    const format = custom(value, alias);
    assert.deepEqual(reference.values.map(n => formatNumber(n, { format })), reference.expected[value], alias ?? value);
  };
  for (const [alias, value] of Object.entries(reference.named)) check(value, alias);
  for (const value of Object.keys(reference.expected)) check(value);
});

test('missing or masked cells stay empty across every format and currency', () => {
  const formats = [undefined, 'number', 'currency', 'percent', { type: 'sql' }, custom('.2g'),
    ...Object.entries(reference.named).map(([alias, value]) => custom(value, alias))];
  for (const format of formats) {
    for (const currency of [undefined, 'EUR', 'GBP', 'JPY', 'KWD', '??', 'toolong']) {
      for (const options of [{}, { compact: true }, { decimals: 3 }, { compact: true, decimals: 0 }]) {
        for (const n of [null, undefined, '']) assert.equal(formatNumber(n, { format, currency }, options), '–');
        assert.equal(formatNumber('hidden', { format, currency }, options), 'hidden');
      }
    }
  }
});

test('currency amounts use the model code, including zero- and three-decimal currencies', () => {
  const amount = (currency, n = '1.2345') => formatNumber(n, { format: 'currency', currency });
  assert.equal(amount('eur'), '€1.23');
  assert.equal(amount('GBP'), '£1.23');
  assert.equal(amount('JPY'), '¥1');
  assert.equal(formatNumber(99.99, { format: 'currency', currency: 'JPY' }, { decimals: 2 }), '¥100');
  assert.equal(amount('KWD'), 'KWD\u00a01.235');
  assert.equal(amount('EUR', 1234.5), '€1,235');
  assert.equal(formatNumber(1234.5, { format: custom('$,.2~f', 'currency_2'), currency: 'EUR' }), '€1,234.5');
  for (const currency of ['??', 'toolong']) {
    for (const format of ['currency', custom('$,.2~f')]) {
      assert.equal(formatNumber(1234.5, { currency, format }), '1,234.5 ' + currency);
    }
  }
  assert.equal(unitOf({ format: 'currency' }), 'currency:USD');
  assert.equal(unitOf({ format: custom('$,.2~f'), currency: 'eur' }), 'currency:EUR');
});

test('short values, overrides and unsupported specifiers', () => {
  assert.equal(formatNumber(1234500, { format: custom('$,.2~f'), currency: 'GBP' }, { compact: true }), '£1.2M');
  assert.equal(formatNumber(100, { format: 'currency', currency: 'GBP' }, { decimals: 2 }), '£100.00');
  assert.equal(formatNumber('0.125', { format: custom('.1~%') }), '12.5%');
  assert.equal(formatNumber(-12.25, { format: custom('($.2f'), currency: 'EUR' }), '(€12.25)');
  for (const value of ['08d', '*<5d', '2f', '.4g', '.1p', '.2r', 'b', 'o', 'x', 'c', 'n', null, 1]) {
    assert.equal(formatNumber(1234.567, { format: custom(value) }), '1,234.57');
  }
  assert.equal(formatNumber(1234.567, { format: { type: 'sql' } }), '1,234.57');
});

test('percent measures stay apart from fraction measures', () => {
  assert.equal(unitOf({ format: 'percent' }), 'percent');
  assert.equal(unitOf({ format: custom('.1%') }), 'fraction');
  assert.equal(unitOf({ format: 'number' }), 'number');
  assert.equal(unitOf({}), 'number');
});
