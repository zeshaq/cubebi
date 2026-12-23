// toneOf, rangeOf, scaleStep, barOf (web/client/src/components/table/cellRules.js).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toneOf, rangeOf, scaleStep, barOf } from '../../web/client/src/components/table/cellRules.js';

const rule = (operator, value, tone = 'good', extra = {}) => ({ kind: 'compare', operator, value, tone, ...extra });

test('toneOf compares numerical strings as numbers, first match wins', () => {
  const rules = [rule('gt', 100, 'bad'), rule('gte', 50, 'warn')];
  assert.equal(toneOf('150', rules), 'bad');
  assert.equal(toneOf(100, rules), 'warn', 'gt is strict, gte is not');
  assert.equal(toneOf(' 50 ', rules), 'warn');
  assert.equal(toneOf('49.9', rules), null);
  assert.equal(toneOf('1e2', rules), 'warn');
  assert.equal(toneOf('-5', [rule('lt', 0, 'bad'), rule('ne', 0, 'note')]), 'bad');
});

test('toneOf covers every numeric operator at, above and below its value', () => {
  const cases = [
    ['eq', 10, 10, true], ['eq', 10, 11, false],
    ['ne', 10, 11, true], ['ne', 10, 10, false],
    ['gt', 10, 11, true], ['gt', 10, 10, false],
    ['gte', 10, 10, true], ['gte', 10, 9, false],
    ['lt', 10, 9, true], ['lt', 10, 10, false],
    ['lte', 10, 10, true], ['lte', 10, 11, false],
  ];
  for (const [operator, target, value, hit] of cases) {
    assert.equal(toneOf(value, [rule(operator, target, 'note')]), hit ? 'note' : null, `${operator} ${value} vs ${target}`);
  }
});

test('toneOf between is inclusive and needs both ends', () => {
  const rules = [rule('between', 10, 'warn', { value2: 20 })];
  assert.equal(toneOf('10', rules), 'warn');
  assert.equal(toneOf(20, rules), 'warn');
  assert.equal(toneOf(15, rules), 'warn');
  assert.equal(toneOf(9, rules), null);
  assert.equal(toneOf(21, rules), null);
  assert.equal(toneOf(15, [rule('between', 10, 'warn')]), null, 'missing value2');
  assert.equal(toneOf(15, [rule('between', 10, 'warn', { value2: 'no' })]), null);
});

test('toneOf: missing and non-numeric values match no numeric rule, ne included', () => {
  const rules = [rule('ne', 10, 'bad'), rule('gte', 0, 'good')];
  for (const value of [null, undefined, '', '   ', 'abc', '10x', '0x10', 'Infinity', '1e999', NaN, Infinity, true, {}, []]) {
    assert.equal(toneOf(value, rules), null, String(value));
  }
  assert.equal(toneOf(null, [rule('eq', 'x', 'bad')]), null);
});

test('toneOf text rules use eq and ne only, against text only', () => {
  const rules = [rule('eq', 'Web', 'good'), rule('ne', 'Web', 'note')];
  assert.equal(toneOf('Web', rules), 'good');
  assert.equal(toneOf('Store', rules), 'note');
  assert.equal(toneOf('web', rules), 'note', 'text comparison is exact');
  assert.equal(toneOf(42, rules), null);
  assert.equal(toneOf('Web', [rule('gt', 'Web', 'bad')]), null, 'gt is numeric only');
  assert.equal(toneOf('abc', [rule('ne', 'abc', 'bad')]), null);
});

test('toneOf skips non-compare and malformed rules', () => {
  assert.equal(toneOf(5, [{ kind: 'scale', tone: 'good' }, rule('gt', 0, 'warn')]), 'warn');
  assert.equal(toneOf(5, null), null);
  assert.equal(toneOf(5, 'no'), null);
  assert.equal(toneOf(5, []), null);
  assert.equal(toneOf(5, [null, 42, {}, rule('gt', 10, 'good')]), null);
  assert.equal(toneOf(5, [rule('gt', 0, 'shiny')]), null, 'unknown tone');
  assert.equal(toneOf(5, [rule('near', 0, 'good')]), null, 'unknown operator');
  assert.equal(toneOf(5, [rule('gt', 'abc', 'good')]), null, 'non-numeric target is a text rule');
});

test('rangeOf takes the finite min and max over all rows', () => {
  const rows = [{ v: '10' }, { v: -3 }, { v: '2.5' }, { v: null }, { v: '' }, { v: 'abc' }, { v: Infinity }, {}, null, 'x'];
  assert.deepEqual(rangeOf(rows, 'v'), { min: -3, max: 10 });
  assert.deepEqual(rangeOf([{ v: '7' }], 'v'), { min: 7, max: 7 });
  assert.equal(rangeOf([], 'v'), null);
  assert.equal(rangeOf([{ v: null }, { v: 'x' }], 'v'), null);
  assert.equal(rangeOf(rows, ''), null);
  assert.equal(rangeOf(rows), null);
  assert.equal(rangeOf(null, 'v'), null);
});

test('scaleStep is 0 for missing values or ranges, then 1..5 across the range', () => {
  const range = { min: 0, max: 100 };
  assert.equal(scaleStep(0, range), 1);
  assert.equal(scaleStep(20, range), 2);
  assert.equal(scaleStep('40', range), 3);
  assert.equal(scaleStep(60, range), 4);
  assert.equal(scaleStep(80, range), 5);
  assert.equal(scaleStep(100, range), 5);
  assert.equal(scaleStep(-1, range), 1, 'clamped below');
  assert.equal(scaleStep(101, range), 5, 'clamped above');
  for (const value of [null, '', 'abc', NaN, Infinity, true]) assert.equal(scaleStep(value, range), 0, String(value));
  for (const bad of [null, undefined, {}, { min: 0 }, { min: 10, max: 0 }, { min: 'x', max: 1 }]) {
    assert.equal(scaleStep(50, bad), 0, JSON.stringify(bad));
  }
});

test('scaleStep gives the middle step when every value is equal', () => {
  assert.equal(scaleStep(5, { min: 5, max: 5 }), 3);
  assert.equal(scaleStep('5', { min: 5, max: 5 }), 3);
  assert.equal(scaleStep(0, { min: 0, max: 0 }), 3);
  assert.equal(scaleStep(4, { min: 5, max: 5 }), 1);
  assert.equal(scaleStep(6, { min: 5, max: 5 }), 5);
});

test('barOf draws positive, negative and zero values from one zero line', () => {
  assert.deepEqual(barOf(50, { min: -100, max: 100 }), { start: 50, width: 25, zero: 50 });
  assert.deepEqual(barOf(-100, { min: -100, max: 100 }), { start: 0, width: 50, zero: 50 });
  assert.deepEqual(barOf(100, { min: -100, max: 100 }), { start: 50, width: 50, zero: 50 });
  assert.deepEqual(barOf(0, { min: -100, max: 100 }), { start: 50, width: 0, zero: 50 });
  assert.deepEqual(barOf('-50', { min: -100, max: 100 }), { start: 25, width: 25, zero: 50 });
});

test('barOf anchors the zero line inside all-positive and all-negative ranges', () => {
  assert.deepEqual(barOf(50, { min: 0, max: 100 }), { start: 0, width: 50, zero: 0 });
  assert.deepEqual(barOf(0, { min: 0, max: 100 }), { start: 0, width: 0, zero: 0 });
  assert.deepEqual(barOf(-50, { min: -100, max: 0 }), { start: 50, width: 50, zero: 100 });
  assert.deepEqual(barOf(0, { min: -100, max: 0 }), { start: 100, width: 0, zero: 100 });
  assert.deepEqual(barOf(5, { min: 10, max: 20 }), { start: 0, width: 25, zero: 0 }, 'range above zero: zero line at the left');
});

test('barOf defines all-zero and single-value ranges and clamps outside values', () => {
  assert.deepEqual(barOf(0, { min: 0, max: 0 }), { start: 50, width: 0, zero: 50 });
  assert.deepEqual(barOf(5, { min: 5, max: 5 }), { start: 0, width: 100, zero: 0 });
  assert.deepEqual(barOf(-5, { min: -5, max: -5 }), { start: 0, width: 100, zero: 100 });
  assert.deepEqual(barOf(200, { min: -100, max: 100 }), { start: 50, width: 50, zero: 50 });
  assert.deepEqual(barOf(-200, { min: -100, max: 100 }), { start: 0, width: 50, zero: 50 });
  for (const value of [null, '', 'abc', NaN, Infinity]) assert.equal(barOf(value, { min: -1, max: 1 }), null, String(value));
  assert.equal(barOf(1, null), null);
  assert.equal(barOf(1, { min: 2, max: 1 }), null);
});

test('barOf and scaleStep stay in bounds for huge and tiny values', () => {
  const huge = { min: -1e308, max: 1e308 };
  assert.deepEqual(barOf(1e308, huge), { start: 50, width: 50, zero: 50 });
  assert.deepEqual(barOf(-1e308, huge), { start: 0, width: 50, zero: 50 });
  assert.deepEqual(barOf(0, huge), { start: 50, width: 0, zero: 50 });
  assert.equal(scaleStep(1e308, huge), 5);
  assert.equal(scaleStep(-1e308, huge), 1);
  assert.equal(scaleStep(0, huge), 3);
  const tiny = { min: -1e-308, max: 1e-308 };
  assert.deepEqual(barOf(1e-308, tiny), { start: 50, width: 50, zero: 50 });
  assert.deepEqual(barOf(-1e-308, tiny), { start: 0, width: 50, zero: 50 });
  for (const range of [huge, tiny, { min: -100, max: 100 }]) {
    for (const value of [-1e308, -1, 0, 1, 1e308]) {
      const bar = barOf(value, range);
      assert.ok(bar.start >= 0 && bar.width >= 0 && bar.start + bar.width <= 100, JSON.stringify(bar));
      assert.ok(bar.zero >= 0 && bar.zero <= 100, JSON.stringify(bar));
    }
  }
});

test('rangeOf feeds scaleStep and barOf end to end', () => {
  const rows = [{ v: '-10' }, { v: '0' }, { v: '10' }, { v: null }];
  const range = rangeOf(rows, 'v');
  assert.deepEqual(range, { min: -10, max: 10 });
  assert.equal(scaleStep('-10', range), 1);
  assert.equal(scaleStep('0', range), 3);
  assert.equal(scaleStep('10', range), 5);
  assert.deepEqual(barOf('-10', range), { start: 0, width: 50, zero: 50 });
});
