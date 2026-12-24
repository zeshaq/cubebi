import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALERT_SQL } from '../src/routes/alerts.js';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

describe('personal report alerts', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());
  const path = `/api/reports/${ID}/alerts`;
  const item = `${path}/16`;
  const body = { measure: 'made.up', rule: { kind: 'unusual' } };

  it('allows a viewer to save the report measure under their own subject and audits only IDs', async () => {
    const session = await app.session('viewer');
    const result = await app.raw(session, 'GET', path);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toEqual({ items: [], measures: ['made.up'], reason: null, viewAs: false });
    expect(app.values(ALERT_SQL.list)).toEqual([ID, 'made-up-sub-viewer']);
    expect((await app.send(session, 'POST', path, body)).status).toBe(201);
    expect(app.values(ALERT_SQL.insert)).toEqual([ID, 'made-up-sub-viewer', body.measure, body.rule]);
    expect(app.records()).toEqual([['alert.create', 'ok', 'report', String(ID), JSON.stringify({ alert_id: ID })]]);
  });

  it('under view as returns no personal definitions and refuses writes', async () => {
    const session = await app.session('admin', { role: 'viewer', groups: [], country: null });
    expect((await app.send(session, 'GET', path)).body).toEqual({
      items: [],
      measures: [],
      reason: null,
      viewAs: true,
    });
    expect(app.texts()).not.toContain(ALERT_SQL.list);
    expect((await app.send(session, 'POST', path, body)).status).toBe(409);
    expect((await app.send(session, 'DELETE', item)).status).toBe(409);
    expect(app.records()).toEqual([]);
  });

  it('returns missing on a different owner even for an admin', async () => {
    const session = await app.session('admin');
    app.answer = (sql, values) => (sql === ALERT_SQL.delete ? { rows: [] } : (app.world.answer(sql, values) ?? {}));
    expect((await app.send(session, 'DELETE', item)).status).toBe(404);
    expect(app.values(ALERT_SQL.delete)).toEqual([ID, 'made-up-sub-admin', 16]);
    expect(app.records()).toEqual([]);
  });
  it('serializes the per-person quota and refuses an excess alert', async () => {
    const session = await app.session('viewer');
    app.answer = (sql, values) =>
      sql === ALERT_SQL.watched
        ? { rows: Array.from({ length: 20 }, () => app.world.reports[0]!) }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.send(session, 'POST', path, body)).status).toBe(409);
    expect(app.values(ALERT_SQL.lock)).toEqual(['made-up-sub-viewer']);
    expect(app.texts()).not.toContain(ALERT_SQL.insert);
    expect(app.records()).toEqual([]);
  });
  it('frees capacity for conditions the owner can no longer remove', async () => {
    const session = await app.session('viewer');
    app.answer = (sql, values) =>
      sql === ALERT_SQL.watched
        ? { rows: Array.from({ length: 20 }, () => ({ id: 88888, folder_id: null, owner_sub: 'other' })) }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.send(session, 'POST', path, body)).status).toBe(201);
  });
  it('checks the stored report again when saving and permits removal after the query changes', async () => {
    const viewer = await app.session('viewer');
    const report = app.world.reports[0]!;
    report.query = { measures: ['another.member'] };
    expect((await app.send(viewer, 'POST', path, body)).status).toBe(400);
    report.query_kind = 'sql';
    report.query = { sql: 'SELECT hidden' };
    const response = await app.send(viewer, 'GET', path);
    expect(response.body).toEqual({ items: [], measures: [], reason: 'sql', viewAs: false });
    expect((await app.send(viewer, 'POST', path, body)).status).toBe(400);
    expect(app.texts()).not.toContain(ALERT_SQL.insert);
    expect((await app.send(viewer, 'DELETE', item)).status).toBe(204);
    expect(app.records()).toEqual([['alert.delete', 'ok', 'report', String(ID), JSON.stringify({ alert_id: 16 })]]);
  });

  it('rolls a change back when the audit insert fails', async () => {
    const session = await app.session('viewer');
    app.auditAnswer = new Error('made up');
    expect((await app.send(session, 'POST', path, body)).status).toBe(500);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });
});
