import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRules } from '../../web/client/src/components/table/readRules.js';

test('non-arrays give an empty array, never a throw', () => {
  for (const value of [null, undefined, 0, 1, 'rules', true, Symbol('x'), 1n, {}, { rules: [] }, () => {}, new Date()]) {
    assert.deepEqual(readRules(value), [], String(value));
  }
  assert.deepEqual(readRules([]), []);
});

test('valid compare and scale rules are normalized, extra keys dropped', () => {
  assert.deepEqual(
    readRules([
      { member: 'sales.gross_margin', kind: 'compare', operator: 'lt', value: 20, tone: 'bad', value2: 99, color: 'red', extra: true },
      { member: 'sales.revenue', kind: 'scale', operator: 'gt', value: 1, tone: 'good', style: 'x' },
      { member: 'sales.channel', kind: 'compare', operator: 'eq', value: 'online', tone: 'note' },
      { member: 'sales.revenue', kind: 'compare', operator: 'between', value: 10, value2: 20, tone: 'warn' },
    ]),
    [
      { member: 'sales.gross_margin', kind: 'compare', operator: 'lt', value: 20, tone: 'bad' },
      { member: 'sales.revenue', kind: 'scale' },
      { member: 'sales.channel', kind: 'compare', operator: 'eq', value: 'online', tone: 'note' },
      { member: 'sales.revenue', kind: 'compare', operator: 'between', value: 10, value2: 20, tone: 'warn' },
    ],
  );
});

test('all operators and tones are accepted for finite numbers', () => {
  for (const operator of ['eq', 'ne', 'gt', 'gte', 'lt', 'lte']) {
    assert.deepEqual(
      readRules([{ member: 'sales.revenue', kind: 'compare', operator, value: -1.5, tone: 'good' }]),
      [{ member: 'sales.revenue', kind: 'compare', operator, value: -1.5, tone: 'good' }],
    );
  }
  for (const tone of ['good', 'warn', 'bad', 'note']) {
    assert.equal(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'gt', value: 0, tone }])[0].tone, tone);
  }
});

test('member must be view.field, at most 255 characters', () => {
  for (const member of ['sales', 'sales.', '.revenue', 'sales.ordered_at.month', 'sales.revenue~previous', ' sales.revenue', 'sales.revenue ', '1sales.revenue', 'sales.1revenue', 123, null, undefined]) {
    assert.deepEqual(readRules([{ member, kind: 'scale' }]), [], String(member));
  }
  const longest = `a.${'b'.repeat(253)}`;
  const tooLong = `a.${'b'.repeat(254)}`;
  assert.deepEqual(readRules([{ member: longest, kind: 'scale' }, { member: tooLong, kind: 'scale' }]), [{ member: longest, kind: 'scale' }]);
});

test('unknown kind, operator or tone drops the rule', () => {
  const base = { member: 'sales.revenue', kind: 'compare', operator: 'gt', value: 1, tone: 'good' };
  for (const patch of [{ kind: 'highlight' }, { kind: undefined }, { operator: 'neq' }, { operator: 'between ' }, { operator: undefined }, { tone: 'ok' }, { tone: undefined }]) {
    assert.deepEqual(readRules([{ ...base, ...patch }]), [], JSON.stringify(patch));
  }
});

test('numeric bounds must be finite numbers', () => {
  for (const value of [NaN, Infinity, -Infinity, '20', true, null, undefined, {}, [], 20n]) {
    assert.deepEqual(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'gt', value, tone: 'bad' }]), [], String(value));
  }
  assert.deepEqual(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: 1, tone: 'bad' }]), []);
  assert.deepEqual(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: 1, value2: '2', tone: 'bad' }]), []);
  assert.deepEqual(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: NaN, value2: 2, tone: 'bad' }]), []);
});

test('between rejects inverted ranges but allows equal bounds', () => {
  assert.deepEqual(readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: 20, value2: 10, tone: 'bad' }]), []);
  assert.deepEqual(
    readRules([{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: 10, value2: 10, tone: 'bad' }]),
    [{ member: 'sales.revenue', kind: 'compare', operator: 'between', value: 10, value2: 10, tone: 'bad' }],
  );
});

test('text bounds only for eq and ne, at most 200 characters', () => {
  assert.deepEqual(
    readRules([{ member: 'sales.channel', kind: 'compare', operator: 'ne', value: 'x'.repeat(200), tone: 'note' }]),
    [{ member: 'sales.channel', kind: 'compare', operator: 'ne', value: 'x'.repeat(200), tone: 'note' }],
  );
  assert.deepEqual(readRules([{ member: 'sales.channel', kind: 'compare', operator: 'eq', value: 'x'.repeat(201), tone: 'note' }]), []);
  for (const operator of ['gt', 'gte', 'lt', 'lte', 'between']) {
    assert.deepEqual(readRules([{ member: 'sales.channel', kind: 'compare', operator, value: 'online', value2: 'store', tone: 'note' }]), [], operator);
  }
});

test('bad and non-object entries are dropped one at a time', () => {
  assert.deepEqual(
    readRules([null, undefined, 42, 'sales.revenue', [], {}, { member: 'sales.revenue' }, { member: 'sales.revenue', kind: 'scale' }]),
    [{ member: 'sales.revenue', kind: 'scale' }],
  );
});

test('at most 50 rules, in order', () => {
  const rules = Array.from({ length: 55 }, (_, i) => ({ member: `sales.f${i}`, kind: 'scale' }));
  const result = readRules(rules);
  assert.equal(result.length, 50);
  assert.equal(result[49].member, 'sales.f49');
});

test('inherited properties are not picked up', () => {
  const inherited = Object.create({ member: 'sales.revenue', kind: 'scale' });
  assert.deepEqual(readRules([inherited]), []);
  const partial = Object.create({ kind: 'scale' });
  partial.member = 'sales.revenue';
  assert.deepEqual(readRules([partial]), []);
});

test('hostile keys do not pollute prototypes and do not throw', () => {
  const hostile = JSON.parse('[{"member":"sales.revenue","kind":"scale","__proto__":{"polluted":true}}]');
  assert.deepEqual(readRules(hostile), [{ member: 'sales.revenue', kind: 'scale' }]);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('throwing getters and proxies never throw', () => {
  const throwing = {};
  Object.defineProperty(throwing, 'member', { get() { throw new Error('boom'); } });
  assert.deepEqual(readRules([throwing]), []);
  const proxy = new Proxy({ member: 'sales.revenue', kind: 'scale' }, { get() { throw new Error('boom'); } });
  assert.deepEqual(readRules([proxy]), []);
});

test('each call returns fresh objects and the input is not mutated', () => {
  const input = [{ member: 'sales.revenue', kind: 'scale', extra: 1 }];
  const first = readRules(input);
  first[0].member = 'sales.cost';
  assert.deepEqual(readRules(input), [{ member: 'sales.revenue', kind: 'scale' }]);
  assert.notEqual(readRules(input)[0], readRules(input)[0]);
  assert.deepEqual(input, [{ member: 'sales.revenue', kind: 'scale', extra: 1 }]);
});
