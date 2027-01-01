import { expect, it } from 'vitest';
import { checkAlert, visibleChecks, type StoredCheck } from '../src/alerts/check.js';
import { alertTarget } from '../src/alerts/target.js';
import type { SessionRow } from '../src/sessionStore.js';

const measure = 'sales.revenue';
const session: SessionRow = {
  userSub: 'owner',
  username: 'owner',
  idHash: Buffer.alloc(32),
  idpSid: null,
  displayName: 'Person',
  email: '',
  claims: { groups: ['sales'], country: 'France', roles: ['viewer'] },
  csrfToken: 'fixture',
  refreshEnc: Buffer.alloc(0),
};
const stored: StoredCheck = {
  measure,
  rule: { kind: 'change', direction: 'rise', percent: 10 },
  generation: 0,
  earlier: [],
  basis: null,
  check_state: null,
};

function target(query: Record<string, unknown> = {}) {
  const plan = alertTarget({ query_kind: 'json', query: { measures: [measure], ...query } });
  if (!('target' in plan)) throw new Error(plan.reason);
  return plan.target;
}
const at = new Date('2026-07-01T01:30:00Z');

it('plans the last complete month in the report zone and ignores the unfinished row', async () => {
  const grouped = target({
    timezone: 'America/New_York',
    timeDimensions: [{ dimension: 'sales.at', granularity: 'month' }],
  });
  const check = await checkAlert(
    session,
    7,
    grouped,
    stored,
    (who, query) => {
      expect(who).toBe(session);
      expect(query.timeDimensions).toEqual([
        {
          dimension: 'sales.at',
          granularity: 'month',
          dateRange: ['2026-04-01T00:00:00.000', '2026-05-31T23:59:59.999'],
        },
      ]);
      return Promise.resolve(
        [10, 12, 1].map((value, i) => ({ [measure]: value, 'sales.at.month': `2026-0${4 + i}-01T00:00:00.000` })),
      );
    },
    at,
  );
  expect(check.result).toMatchObject({
    answer: 'holds',
    numbers: { value: 12, previous: 10, percent: 20 },
    fired: true,
  });
  expect(check.history).toEqual([]);
});

it('drops old observations on report, role or identity changes, and rejects a replayed timestamp', async () => {
  const first = await checkAlert(session, 7, target(), stored, () => Promise.resolve([{ [measure]: 10 }]), at);
  const saved = { ...stored, basis: first.basis, earlier: first.history, check_state: first.state };
  const load = () => Promise.resolve([{ [measure]: 12 }]);
  await expect(checkAlert(session, 7, target(), saved, load, at)).rejects.toMatchObject({ status: 409 });
  const next = new Date(+at + 10);
  const check = await checkAlert(session, 7, target(), saved, load, next);
  expect(check.result.fired).toBe(true);
  const changed = target({ filters: [{ member: 'sales.region', operator: 'equals', values: ['New'] }] });
  const cases = [await checkAlert(session, 7, changed, saved, load, next)];
  for (const claims of [{ groups: [] }, { country: 'Canada' }, { roles: ['admin'] }]) {
    cases.push(
      await checkAlert({ ...session, claims: { ...session.claims, ...claims } }, 7, target(), saved, load, next),
    );
  }
  for (const c of cases) {
    expect(c.result).toMatchObject({ answer: 'no-data', reason: 'no-previous', fired: false });
    expect(c.history).toEqual([12]);
    expect(c.result.checks).toEqual([{ checkedAt: next.toISOString(), answer: 'no-data', fired: false }]);
  }
});

it('keeps the latest 30 outcomes including gaps separately from the last 30 numbers', async () => {
  let saved: StoredCheck = { ...stored, rule: { kind: 'level', is: 'above', line: 10 } };
  const report = target();
  for (let i = 0; i < 32; i++) {
    const result = await checkAlert(
      session,
      7,
      report,
      saved,
      () => Promise.resolve(i === 30 ? [] : [{ [measure]: i }]),
      new Date(+at + i),
    );
    expect(result.result.checks).toHaveLength(Math.min(i + 1, 30));
    saved = { ...saved, basis: result.basis, earlier: result.history, check_state: structuredClone(result.state) };
  }
  expect(saved.earlier).toEqual([...Array.from({ length: 29 }, (_, i) => i + 1), 31]);
  const checks = visibleChecks(session, 7, report, saved);
  expect(checks).toHaveLength(30);
  expect(checks.slice(0, 2)).toEqual([
    { checkedAt: new Date(+at + 31).toISOString(), answer: 'holds', fired: false },
    { checkedAt: new Date(+at + 30).toISOString(), answer: 'no-data', fired: false },
  ]);
  expect(checks.at(-1)).toEqual({ checkedAt: new Date(+at + 2).toISOString(), answer: 'holds-not', fired: false });
  expect(checks.filter((c) => c.fired)).toEqual([
    { checkedAt: new Date(+at + 11).toISOString(), answer: 'holds', fired: true },
  ]);
});

it('withholds old outcomes until the saved query, role, data identity and condition match', async () => {
  const first = await checkAlert(session, 7, target(), stored, () => Promise.resolve([{ [measure]: 98765 }]), at);
  const saved = { ...stored, basis: first.basis, check_state: first.state };
  expect(visibleChecks(session, 7, target(), saved)).toEqual(first.result.checks);
  expect(visibleChecks(session, 8, target(), saved)).toEqual([]);
  for (const query of [{ measures: ['sales.other'] }, { timezone: 'America/New_York' }, { limit: 12 }]) {
    expect(visibleChecks(session, 7, target(query), saved)).toEqual([]);
  }
  for (const claims of [{ groups: [] }, { country: 'Canada' }, { roles: ['admin'] }]) {
    expect(visibleChecks({ ...session, claims: { ...session.claims, ...claims } }, 7, target(), saved)).toEqual([]);
  }
  expect(visibleChecks(session, 7, target(), { ...saved, rule: { kind: 'unusual' } })).toEqual([]);
  expect(visibleChecks(session, 7, target(), { ...saved, basis: null })).toEqual([]);
});

it('never returns private state or malformed outcomes and starts logging older alerts without losing their baseline', async () => {
  const report = target();
  const first = await checkAlert(session, 7, report, stored, () => Promise.resolve([{ [measure]: 10 }]), at);
  const { checks, ...legacy } = first.state;
  const saved = { ...stored, basis: first.basis, check_state: legacy, earlier: first.history };
  expect(visibleChecks(session, 7, report, saved)).toEqual([]);
  const next = await checkAlert(
    session,
    7,
    report,
    saved,
    () => Promise.resolve([{ [measure]: 12 }]),
    new Date(+at + 1),
  );
  expect(next.result).toMatchObject({ fired: true, numbers: { previous: 10 } });
  expect(next.result.checks).toHaveLength(1);
  const list = (values: typeof checks) =>
    visibleChecks(session, 7, report, { ...saved, check_state: { ...legacy, checks: values } });
  const extra = { ...checks[0]!, value: 777, reason: 'private' };
  expect(list([extra])).toEqual([{ checkedAt: at.toISOString(), answer: 'no-data', fired: false }]);
  expect(list([extra, extra])).toEqual([]);
  expect(list([{ ...extra, fired: true }])).toEqual([]);
  expect(list([{ ...extra, checkedAt: 'yesterday' }])).toEqual([]);
});
