import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFormula } from '../../web/client/src/components/result/formula.js';

const MEASURES = ['sales.revenue', 'sales.orders', 'sales.cost', 'orders.count'];
const ROW = { 'sales.revenue': 100, 'sales.orders': 4, 'sales.cost': 25, 'orders.count': 2 };
const run = (text, row = ROW, measures = MEASURES) => compileFormula(text, measures)(row);
const throwsAt = (text, position, measures = MEASURES) => assert.throws(
  () => compileFormula(text, measures),
  (error) => error instanceof Error && new RegExp(`position ${position}\\b`).test(error.message),
  text,
);
const throwsWithPosition = (text, measures = MEASURES) => assert.throws(
  () => compileFormula(text, measures),
  (error) => error instanceof Error && /position \d+/i.test(error.message),
  text,
);

test('compileFormula returns a reusable function for bare view.member names', () => {
  const fn = compileFormula('sales.revenue', MEASURES);
  assert.equal(typeof fn, 'function');
  assert.equal(fn(ROW), 100);
  assert.equal(fn({ 'sales.revenue': 7 }), 7);
  assert.equal(run('orders.count'), 2);
  assert.equal(run('42'), 42);
  assert.equal(run('1 + 2', {}), 3);
  assert.equal(compileFormula('1 + 2', [])({}), 3);
  assert.equal(compileFormula('sales.revenue', ['sales.revenue', 'sales.revenue'])(ROW), 100);
});

test('arithmetic precedence, parentheses and left associativity', () => {
  assert.equal(run('2 + 3 * 4'), 14);
  assert.equal(run('(2 + 3) * 4'), 20);
  assert.equal(run('2 * 3 + 4 * 5'), 26);
  assert.equal(run('10 - 3 - 2'), 5);
  assert.equal(run('100 / 10 / 2'), 5);
  assert.equal(run('sales.revenue / sales.orders'), 25);
  assert.equal(run('sales.revenue - sales.cost * 2'), 50);
  assert.equal(run('(sales.revenue - sales.cost) / sales.orders'), 18.75);
  assert.equal(run('sales.revenue + sales.orders * orders.count'), 108);
  assert.ok(Math.abs(run('1 / 3') - 1 / 3) < 1e-12);
  assert.equal(run('  sales.revenue\t+\n sales.orders  '), 104);
});

test('unary plus and minus bind tighter than multiplication and division', () => {
  assert.equal(run('-sales.revenue'), -100);
  assert.equal(run('+sales.revenue'), 100);
  assert.equal(run('-2 * 3'), -6);
  assert.equal(run('2 * -3'), -6);
  assert.equal(run('--1'), 1);
  assert.equal(run('+-1'), -1);
  assert.equal(run('- -1'), 1);
  assert.equal(run('-(2 + 3)'), -5);
  assert.equal(run('2 - -3'), 5);
  assert.equal(run('-abs(-3)'), -3);
});

test('number literals: integers, decimals and exponents', () => {
  assert.equal(run('0.5 + .25'), 0.75);
  assert.equal(run('5.'), 5);
  assert.equal(run('1e3'), 1000);
  assert.equal(run('1.5e-3'), 0.0015);
  assert.equal(run('2E2 + 1'), 201);
});

test('round, abs and coalesce', () => {
  assert.equal(run('round(2.4)'), 2);
  assert.equal(run('round(2.5)'), 3);
  assert.equal(run('round(1.5)'), 2);
  assert.equal(run('round(-2.5)'), -3);
  assert.equal(run('round(1.005, 2)'), 1.01);
  assert.equal(run('round(-1.005, 2)'), -1.01);
  assert.equal(run('round(1.234, 2)'), 1.23);
  assert.equal(run('round(123.456, 1)'), 123.5);
  assert.equal(run('round(123.456)'), 123);
  assert.equal(run('round(1.23456, sales.orders)', { 'sales.orders': 2 }), 1.23);
  assert.equal(run('round(sales.revenue / sales.orders, 1)'), 25);
  assert.equal(run('abs(-3)'), 3);
  assert.equal(run('abs(0)'), 0);
  assert.equal(run('abs(sales.revenue - 150)'), 50);
  assert.equal(run('coalesce(1, 2)'), 1);
  assert.equal(run('coalesce(1 / 0, 2)'), 2);
  assert.equal(run('coalesce(1 / 0, 1 / 0, 3)'), 3);
  assert.equal(run('coalesce(1 / 0, sales.revenue)'), 100);
  assert.equal(run('coalesce(sales.revenue, 0)'), 100);
  assert.equal(run('coalesce(sales.revenue / sales.orders, 0)', { 'sales.revenue': 10, 'sales.orders': 0 }), 0);
  assert.equal(run('coalesce(sales.revenue / sales.orders, 0)'), 25);
});

test('division by zero and overflow give null, not Infinity or NaN', () => {
  assert.equal(run('1 / 0'), null);
  assert.equal(run('0 / 0'), null);
  assert.equal(run('sales.revenue / sales.orders', { 'sales.revenue': 1, 'sales.orders': 0 }), null);
  assert.equal(run('1e308 * 10'), null);
  assert.equal(run('1 / 0 + 1'), null);
  assert.equal(run('coalesce(1e308 * 10, 7)'), 7);
});

test('missing, null and masked measures give null, even under coalesce', () => {
  for (const row of [{}, { 'sales.revenue': null }, { 'sales.revenue': undefined }, { 'sales.revenue': '—' }]) {
    assert.equal(run('sales.revenue', row), null, JSON.stringify(row));
    assert.equal(run('sales.revenue + 1', row), null, JSON.stringify(row));
    assert.equal(run('0 * sales.revenue', row), null, JSON.stringify(row));
    assert.equal(run('abs(sales.revenue)', row), null, JSON.stringify(row));
    assert.equal(run('round(sales.revenue)', row), null, JSON.stringify(row));
    assert.equal(run('coalesce(sales.revenue, 0)', row), null, JSON.stringify(row));
    assert.equal(run('coalesce(1, sales.revenue)', row), null, JSON.stringify(row));
    assert.equal(run('coalesce(sales.revenue, sales.orders)', { ...row, 'sales.orders': 4 }), null, JSON.stringify(row));
  }
  assert.equal(run('sales.revenue + sales.cost', { 'sales.revenue': 100 }), null);
  assert.equal(run('sales.revenue', Object.create({ 'sales.revenue': 99 })), null);
  assert.equal(run('sales.revenue', { 'sales.revenue': 0 }), 0);
  assert.equal(run('coalesce(sales.revenue, 99)', { 'sales.revenue': 0 }), 0);
});

test('row values must be finite numbers, numeric strings allowed, other rows give null', () => {
  assert.equal(run('sales.revenue', { 'sales.revenue': '42.5' }), 42.5);
  for (const value of ['', 'abc', '1x', NaN, Infinity, -Infinity, true, false, {}, [], '***']) {
    assert.equal(run('sales.revenue', { 'sales.revenue': value }), null, String(value));
  }
  for (const row of [null, undefined, 42, 'x', [], true]) {
    assert.equal(compileFormula('sales.revenue', MEASURES)(row), null, String(row));
  }
  const frozen = Object.freeze({ ...ROW });
  assert.equal(run('sales.revenue + sales.orders', frozen), 104);
});

test('names outside the measures list are rejected at compile time', () => {
  for (const text of [
    'sales.channel', 'orders.revenue', 'Sales.revenue', 'sales.Revenue',
    'sales', 'revenue', '"sales.revenue"', "'sales.revenue'",
    'sales.revenue.extra', 'sales.', '.sales.revenue', 'foo(1)', 'ROUND(1)',
    'abs', 'round', 'Infinity', 'NaN', 'sales.revenue + other',
  ]) throwsWithPosition(text);
  throwsAt('sales.unknown', 0);
  throwsAt('1 + sales.unknown', 4);
  throwsAt('foo(1)', 0);
});

test('malformed formulas throw an Error with a position', () => {
  for (const text of [
    '', '   ', '1 +', '* 1', '1 + * 2', '((1)', '(1))', 'abs(1', 'abs(1))',
    '1 2', '1 < 2', '1 == 1', '!1', 'sales..revenue', '1e', '0x10', '1..2',
    'sales.revenue; sales.orders', '1, 2',
  ]) throwsWithPosition(text);
  throwsAt('@', 0);
  throwsAt('1 +', 3);
  throwsAt('1 2', 2);
  throwsAt('sales.revenue @', 14);
});

test('function arity is checked at compile time', () => {
  for (const text of ['round()', 'round(1, 2, 3)', 'abs()', 'abs(1, 2)', 'coalesce()', 'coalesce(1)']) {
    throwsWithPosition(text);
  }
});

test('500 characters and depth 20 are allowed, 501 characters and depth 21 are not', () => {
  const exactly500 = '10' + '+1'.repeat(249);
  assert.equal(exactly500.length, 500);
  assert.equal(run(exactly500), 259);
  throwsWithPosition('1' + '+1'.repeat(250));
  assert.equal(run('('.repeat(20) + '1' + ')'.repeat(20)), 1);
  throwsWithPosition('('.repeat(21) + '1' + ')'.repeat(21));
  assert.equal(run('abs('.repeat(20) + '1' + ')'.repeat(20)), 1);
  throwsWithPosition('abs('.repeat(21) + '1' + ')'.repeat(21));
});

test('invalid text or measures arguments throw', () => {
  for (const args of [[], [null, MEASURES], [42, MEASURES], ['1', null], ['1', 'sales.revenue'], ['1', 42], ['sales.revenue']]) {
    assert.throws(() => compileFormula(...args), Error, JSON.stringify(args));
  }
});

test('the implementation uses no eval or Function constructor', () => {
  const source = readFileSync(new URL('../../web/client/src/components/result/formula.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\beval\b/);
  assert.doesNotMatch(source, /\bFunction\b/);
});
