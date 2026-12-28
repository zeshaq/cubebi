// printRoute (web/client/src/components/printRoute.js): the print routes for a report or a dashboard, and their
// back links. Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printRoute } from '../../web/client/src/components/printRoute.js';
import { sqlPrintReason } from '../../web/client/src/components/explore/sqlParams.js';

test('SQL parameters block print even with defaults and never appear in the reason or route', () => {
  for (const params of [undefined, false, []]) assert.equal(sqlPrintReason(params), '');
  const required = { name: 'region', type: 'string' };
  const reason = sqlPrintReason([required]);
  assert.match(reason, /Print view is unavailable.*SQL.*parameters/);
  assert.equal(sqlPrintReason([{ ...required, default: 'private value' }]), reason);
  assert.equal(printRoute('#/print/reports/123?region=private%20value'), null);
});

test('a report print route keeps its id as a string and links back to the report', () => {
  assert.deepEqual(printRoute('#/print/reports/123'), { kind: 'reports', id: '123', back: '#/reports/123' });
  assert.equal(typeof printRoute('#/print/reports/123').id, 'string');
});

test('a dashboard print route links back to the dashboard', () => {
  assert.deepEqual(printRoute('#/print/dashboards/123'), { kind: 'dashboards', id: '123', back: '#/dashboards/123' });
});

test('a dashboard query suffix is preserved verbatim in the back link', () => {
  assert.deepEqual(printRoute('#/print/dashboards/42?date_range=last+7+days&view=a%2Fb%3Dc'), {
    kind: 'dashboards',
    id: '42',
    back: '#/dashboards/42?date_range=last+7+days&view=a%2Fb%3Dc',
  });
  assert.equal(printRoute('#/print/dashboards/42?a=1&b=2').back, '#/dashboards/42?a=1&b=2');
});

test('the largest safe integer id is accepted; anything above it is not', () => {
  assert.deepEqual(printRoute('#/print/reports/9007199254740991'), {
    kind: 'reports',
    id: '9007199254740991',
    back: '#/reports/9007199254740991',
  });
  assert.equal(printRoute('#/print/reports/9007199254740992'), null);
  assert.equal(printRoute('#/print/dashboards/9007199254740993'), null, '9007199254740993 cannot be represented exactly');
  assert.equal(printRoute('#/print/reports/99999999999999999999999999'), null);
});

test('ids that are not canonical positive integers are rejected', () => {
  for (const id of ['0', '00', '0123', '-1', '+1', '1.0', '1e3', '0x10', '12a', ' 123', '123 ', '']) {
    assert.equal(printRoute(`#/print/reports/${id}`), null, id);
    assert.equal(printRoute(`#/print/dashboards/${id}`), null, id);
  }
});

test('only the two print paths, with exactly one id, are accepted', () => {
  for (const hash of [
    '#/reports/123', '#/dashboards/123', '#/print/reports', '#/print/dashboards', '#/print', '#/print/',
    '#/print/reports/', '#/print/reports/123/', '#/print/reports/123/extra', '#/print//reports/123',
    '#//print/reports/123', '#/print/report/123', '#/print/dashboard/123', '#/PRINT/reports/123',
    '#/print/Reports/123', '/print/reports/123', 'print/reports/123', '#print/reports/123',
    '#/print/reports/123?x=1', '#/print/dashboards/123?', '#/print/dashboards/123?a b=1',
    '#/print/dashboards/123?a=1#extra', '', '#', '#/print/reports/123\n',
  ]) assert.equal(printRoute(hash), null, hash);
});

test('non-strings are rejected', () => {
  for (const hash of [null, undefined, 123, true, {}, [], ['#/print/reports/123']]) assert.equal(printRoute(hash), null);
});
