import assert from 'node:assert/strict';
import test from 'node:test';
import { notice } from '../../web/client/src/components/inbox/notices.js';

const dashboard = { kind: 'dashboard', id: 23, name: 'Sales' };
const shared = { id: 71, kind: 'dashboard_ready', sharedSchedule: true, object: dashboard };
const stale = {
  detail: { view: 'filters=private', controls: { region: 'West' } },
  summaryAvailable: true,
  answerId: 88,
  href: '#/dashboards/23?filters=private',
};

test('a shared schedule opens only the current dashboard, ignoring saved choices and summaries', () => {
  const result = notice(shared);
  assert.equal(result.title, 'Dashboard ready · Sales');
  assert.match(result.caption, /someone else scheduled/i);
  assert.match(result.caption, /current access/i);
  assert.equal(result.href, '#/dashboards/23');
  assert.equal(result.leaveId, 71);
  assert.equal(result.answerId, undefined);
  assert.deepEqual(notice({ ...shared, ...stale }), result);
  assert.deepEqual(notice({ ...shared, ...stale, detail: { view: 'bad#view' } }), result);
});

test('unavailable shared dashboards reveal no name or link and can still be left', () => {
  const unavailable = notice({ ...shared, object: null });
  assert.equal(unavailable.title, 'This dashboard is no longer available.');
  assert.equal(unavailable.leaveId, 71);
  assert.equal(unavailable.href, undefined);
  assert.equal(unavailable.answerId, undefined);
  for (const overrides of [
    { object: null }, { object: undefined }, { object: 'Sales' }, { object: [] },
    { object: { ...dashboard, kind: 'report' } },
    { object: { ...dashboard, name: '  ' } },
    { object: { ...dashboard, name: ['Sales'] } },
    { object: { ...dashboard, expired: true } },
    { expired: true }, { detail: { ...stale.detail, expired: true } },
    ...[0, -1, 1.5, '23', Number.MAX_SAFE_INTEGER + 1].map((id) => ({ object: { ...dashboard, id } })),
  ]) {
    assert.deepEqual(notice({ ...shared, ...stale, ...overrides }), unavailable);
  }
});

test('malformed notice IDs and schedule flags cannot enable links, answers or leave actions', () => {
  const unavailable = { title: 'This dashboard is no longer available.' };
  for (const id of [undefined, null, 0, -1, 2.5, '71', Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(notice({ ...shared, ...stale, id }), unavailable);
  }
  for (const sharedSchedule of ['true', 1, null, {}]) {
    assert.deepEqual(notice({ ...shared, ...stale, sharedSchedule }), unavailable);
  }
});

test('personal dashboard notices keep their saved view and summary without a leave action', () => {
  const personal = { id: 71, kind: 'dashboard_ready', object: dashboard, ...stale };
  const expected = { title: 'Dashboard ready · Sales', href: '#/dashboards/23?filters=private', answerId: 71 };
  assert.deepEqual(notice(personal), expected);
  assert.deepEqual(notice({ ...personal, sharedSchedule: false }), expected);
  assert.deepEqual(notice({ ...personal, detail: null }), { title: 'This dashboard is no longer available.' });
});
