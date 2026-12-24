import { expect, it } from 'vitest';
import { checkAlert, type StoredCheck } from '../src/alerts/check.js';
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
  }
});
