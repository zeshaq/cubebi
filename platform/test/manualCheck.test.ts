import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_SQL } from '../src/routes/alerts.js';
import { HttpError } from '../src/errors.js';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

describe('manual saved alert checks', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  const load = vi.fn(() => Promise.resolve([{ 'made.up': 1 }]));
  beforeEach(() => {
    app.reset();
    load.mockClear();
    app.alertLoad = load;
  });
  const path = `/api/reports/${ID}/alerts/16/check`;
  it('checks as the owner, releases the read snapshot for Cube and saves an ID-only audit record', async () => {
    const s = await app.session('viewer');
    load.mockImplementationOnce(() => {
      expect(app.texts().at(-1)).toBe('COMMIT');
      return Promise.resolve([{ 'made.up': 3 }]);
    });
    const response = await app.raw(s, 'POST', path, {});
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({ answer: 'holds', numbers: { value: 3 }, fired: true, timeZone: 'UTC' });
    expect(app.values(ALERT_SQL.check)).toEqual([ID, 'made-up-sub-viewer', 16]);
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ userSub: 'made-up-sub-viewer' }),
      expect.objectContaining({ measures: ['made.up'] }),
    );
    expect(app.values(ALERT_SQL.save)?.slice(0, 4)).toEqual([ID, 'made-up-sub-viewer', 16, 0]);
    expect(app.records()).toEqual([['alert.check', 'ok', 'report', String(ID), JSON.stringify({ alert_id: 16 })]]);
  });
  it('lists only the owner’s dated outcomes and hides them as soon as the report changes', async () => {
    const s = await app.session('viewer');
    const response = await app.send(s, 'POST', path, {});
    const { checkedAt } = response.body as { checkedAt: string };
    expect(new Date(checkedAt).toISOString()).toBe(checkedAt);
    const save = app.values(ALERT_SQL.save)!;
    const definition = { id: 16, measure: 'made.up', rule: { kind: 'level', is: 'above', line: 0 } };
    const row = { ...definition, basis: save[4], check_state: save[5], earlier: [123456] };
    app.answer = (sql, values) => (sql === ALERT_SQL.list ? { rows: [row] } : (app.world.answer(sql, values) ?? {}));
    const list = () => app.raw(s, 'GET', `/api/reports/${ID}/alerts`);
    const shown = await list();
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toEqual({
      items: [{ ...definition, checks: [{ checkedAt, answer: 'holds', fired: true }] }],
      measures: ['made.up'],
      reason: null,
      viewAs: false,
    });
    expect(response.body).toMatchObject({ checks: [{ answer: 'holds', fired: true }] });
    app.world.reports[0]!.query = { measures: ['made.up'], limit: 1 };
    expect((await list()).body).toMatchObject({ items: [{ ...definition, checks: [] }] });
    app.world.reports[0]!.query_kind = 'sql';
    expect((await list()).body).toMatchObject({ items: [{ ...definition, checks: [] }] });
    app.world.grants = [];
    expect((await list()).status).toBe(403);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('rejects a missing or unowned condition before Cube, even for admins', async () => {
    const s = await app.session('admin');
    app.answer = (sql, values) => (sql === ALERT_SQL.check ? { rows: [] } : (app.world.answer(sql, values) ?? {}));
    expect((await app.send(s, 'POST', path, {})).status).toBe(404);
    expect(app.values(ALERT_SQL.check)).toEqual([ID, 'made-up-sub-admin', 16]);
    expect(load).not.toHaveBeenCalled();
  });
  it('refuses view-as and every caller-supplied query or result', async () => {
    const viewing = await app.session('admin', { role: 'viewer', groups: [], country: null });
    expect((await app.send(viewing, 'POST', path, {})).status).toBe(409);
    const s = await app.session('viewer');
    expect((await app.send(s, 'POST', path, { query: {} })).status).toBe(400);
    expect((await app.send(s, 'POST', path + '?value=42', {})).status).toBe(400);
    expect(load).not.toHaveBeenCalled();
    expect(app.texts()).toEqual([]);
  });
  it('does not release observations or commit when the source is revoked during execution', async () => {
    const s = await app.session('viewer');
    load.mockImplementationOnce(() => {
      app.world.grants = [];
      return Promise.resolve([{ 'made.up': 111111 }]);
    });
    const res = await app.send(s, 'POST', path, {});
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('111111');
    expect(app.texts()).not.toContain(ALERT_SQL.save);
  });
  it('rejects a changed source after Cube', async () => {
    const s = await app.session('viewer');
    load.mockImplementationOnce(() => {
      app.world.reports[0]!.query = { measures: ['other.metric'] };
      return Promise.resolve([{ 'made.up': 1 }]);
    });
    expect((await app.send(s, 'POST', path, {})).status).toBe(409);
    expect(app.texts()).not.toContain(ALERT_SQL.save);
  });
  it('refuses a lost update without firing twice', async () => {
    const s = await app.session('viewer');
    app.answer = (sql, values) => (sql === ALERT_SQL.save ? { rowCount: 0 } : (app.world.answer(sql, values) ?? {}));
    expect((await app.send(s, 'POST', path, {})).status).toBe(409);
    expect(app.records()).toEqual([]);
  });
  it('keeps the last successful state on Cube and audit failures', async () => {
    const s = await app.session('viewer');
    load.mockRejectedValueOnce(new HttpError(502, 'Unavailable'));
    expect((await app.send(s, 'POST', path, {})).status).toBe(502);
    expect(app.texts()).not.toContain(ALERT_SQL.save);
    app.auditAnswer = new Error('test');
    expect((await app.send(s, 'POST', path, {})).status).toBe(500);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });
});
