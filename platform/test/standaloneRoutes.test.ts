import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

const app = new TestApp();
beforeAll(() => app.start(undefined, 'made-up-for-standalone-summary-tests'));
afterAll(() => app.stop());
beforeEach(() => app.reset());
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('standalone model drafts', () => {
  const path = '/api/admin/model-drafts/';
  const issuer = 'http://127.0.0.1:18550/auth/realms/cubebi';
  const match = (ref: { kind: string; id: number }) => ({
    ...ref,
    reportId: null,
    members: ref.kind === 'sql-review' ? [] : ['sales.revenue'],
    activeDeliveries: ref.kind === 'report' ? 2 : 0,
    statement: ref.kind === 'sql-review' ? "SELECT MEASURE(revenue) FROM sales WHERE city='private_input'" : null,
    sqlReportIds: ref.kind === 'dashboard' ? [9] : null,
    sqlReportCount: ref.kind === 'dashboard' ? 1 : 0,
  });
  const source = (name: string) => readFile(new URL(`../../cube/model/views/${name}.yml`, import.meta.url), 'utf8');

  it.each(['sales', 'orders_overview'])('opens and validates the shipped %s view without saving', async (name) => {
    const admin = await app.session('admin');
    const yaml = await source(name);
    const result = await app.raw(admin, 'GET', path + name);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toEqual({ original: yaml, yaml, revision: 0 });
    const preview = await app.send(admin, 'POST', path + name, { yaml, revision: 0 });
    expect(preview).toMatchObject({
      status: 200,
      body: { removed: [], added: [], revision: 0, affected: [], affectedDetails: {}, sqlReviewRequired: false },
    });
    expect(app.texts().some((sql) => sql.includes('INSERT INTO model_drafts'))).toBe(false);
  });

  it.each(['sales', 'orders_overview'])(
    'formats the saved %s draft for repository checks only after revalidation',
    async (name) => {
      const admin = await app.session('admin');
      const original = await source(name);
      // Simulate an existing saved revision, whose normalized lists use block style.
      const yaml = stringify(parse(original), { lineWidth: 0 });
      app.answer = (sql) => (sql.includes('FROM model_drafts') ? { rows: [{ source: yaml, revision: 2 }] } : {});
      const route = path + name;
      const submit = (text: string, revision = 2) => app.send(admin, 'POST', route, { yaml: text, revision });
      const checked = await submit(yaml);
      expect(checked.status).toBe(200);
      const body = checked.body;
      expect(body).toMatchObject({ yaml, original, exportYaml: original });
      if (!body || typeof body !== 'object' || !('exportYaml' in body) || typeof body.exportYaml !== 'string') {
        throw new Error('Expected a validated YAML export');
      }
      const file = body.exportYaml;
      expect(parse(file)).toEqual(parse(original));
      expect(file).toContain('# Access policies');
      expect(file.match(/^ {8}includes: .*$/gm)).toEqual(original.match(/^ {8}includes: .*$/gm));
      const edited = await submit('# unsaved comment\n' + yaml);
      expect(edited.body).not.toHaveProperty('exportYaml');
      expect(edited.body).not.toHaveProperty('original');
      const after = await app.send(admin, 'POST', route, { yaml, revision: 2, after: { kind: 'report', id: 3 } });
      expect(after.status).toBe(200);
      expect(after.body).not.toHaveProperty('original');
      expect(after.body).not.toHaveProperty('exportYaml');
      expect((await submit(yaml.replace(/title: .*/, 'title: Different'))).body).not.toHaveProperty('exportYaml');
      expect((await submit(yaml, 1)).status).toBe(409);
      expect(app.texts().some((sql) => sql.includes('INSERT INTO model_drafts'))).toBe(false);
    },
  );

  it('previews member impact, saves a normalized revision with its author, then rejects a stale writer', async () => {
    const admin = await app.session('admin');
    const original = await source('sales');
    const yaml = original.replace('ordered_at, revenue, units', 'ordered_at, units');
    const affected = [
      { kind: 'dashboard', id: 5 },
      { kind: 'report', id: ID },
      { kind: 'sql-review', id: 9 },
    ];
    let draft: { source: string; revision: number } | undefined;
    app.answer = (sql, values) => {
      if (sql.includes('FROM model_drafts')) return { rows: draft ? [draft] : [] };
      if (sql.includes('affected_reports AS (')) return { rows: affected.map(match) };
      if (sql.includes('INSERT INTO model_drafts')) {
        draft = { source: String(values?.[2]), revision: Number(values?.[1]) };
        return { rowCount: 1 };
      }
      return {};
    };
    const route = path + 'sales';
    const first = { yaml, revision: 0 };
    const preview = await app.send(admin, 'POST', route, first);
    expect(preview).toMatchObject({
      status: 200,
      body: {
        removed: ['sales.revenue'],
        added: [],
        affected,
        revision: 0,
        sqlReviewRequired: true,
        affectedDetails: {
          'dashboard:5': { members: ['sales.revenue'], activeDeliveries: 0, sqlReportIds: [9], sqlReportCount: 1 },
          ['report:' + ID]: { members: ['sales.revenue'], activeDeliveries: 2 },
          'sql-review:9': { members: [], possibleMembers: ['sales.revenue'], activeDeliveries: 0 },
        },
      },
    });
    expect(JSON.stringify(preview.body)).not.toMatch(/private_input|statement|SELECT /);
    expect(app.seen.find((q) => q.text.includes('affected_reports AS ('))?.values).toEqual([
      ['sales.revenue'],
      102,
      null,
      null,
      issuer,
    ]);
    const saved = await app.send(admin, 'PUT', route, first);
    expect(saved).toMatchObject({ status: 200, body: { revision: 1, affected } });
    expect(app.records()).toEqual([
      ['model.draft.save', 'ok', null, null, JSON.stringify({ view: 'sales', revision: 1 })],
    ]);
    expect(app.seen.find((q) => q.text.includes('INSERT INTO model_drafts'))?.values).toEqual([
      'sales',
      1,
      draft?.source,
      'made-up-sub-admin',
    ]);
    expect((await app.send(admin, 'GET', route)).body).toEqual({ original, yaml: draft?.source, revision: 1 });
    expect((await app.send(admin, 'PUT', route, first)).status).toBe(409);
    expect(app.texts().filter((q) => q.includes('INSERT INTO model_drafts'))).toHaveLength(1);
  });

  it.each([100, 101, 102])('marks partial impact lists on preview and save with %i matches', async (count) => {
    const admin = await app.session('admin');
    const yaml = (await source('sales')).replace('ordered_at, revenue, units', 'ordered_at, units');
    const rows = Array.from({ length: count }, (_, i) => ({ kind: 'report', id: i + 1 }));
    app.answer = (sql) => {
      if (sql.includes('INSERT INTO model_drafts')) return { rowCount: 1 };
      return sql.includes('affected_reports AS (') ? { rows: rows.map(match) } : {};
    };
    for (const method of ['POST', 'PUT']) {
      const result = await app.send(admin, method, path + 'sales', { yaml, revision: 0 });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({
        affected: rows.slice(0, 101),
        affectedTruncated: count > 101,
        affectedNext: count > 101 ? rows[100] : null,
      });
    }
  });

  it('only accepts a bounded cursor on impact previews', async () => {
    const admin = await app.session('admin');
    const yaml = (await source('sales')).replace('ordered_at, revenue, units', 'ordered_at, units');
    const route = path + 'sales';
    const after = { kind: 'report', id: 101 };
    const page = { yaml, revision: 0, after };
    expect((await app.send(admin, 'PUT', route, page)).status).toBe(400);
    for (const cursor of [null, { ...after, id: 0 }, { ...after, kind: 'other' }, { ...after, limit: 100 }]) {
      expect((await app.send(admin, 'POST', route, { ...page, after: cursor })).status).toBe(400);
    }
    expect(app.texts().some((q) => q.includes('affected_reports AS (') || q.includes('INSERT INTO model_drafts'))).toBe(
      false,
    );
    expect((await app.send(admin, 'POST', route, page)).status).toBe(200);
    expect(app.seen.find((q) => q.text.includes('affected_reports AS ('))?.values).toEqual([
      ['sales.revenue'],
      102,
      'report',
      101,
      issuer,
    ]);
  });

  it('rejects unauthorized roles and view-as before reading drafts', async () => {
    const developer = await app.session('developer');
    const simulated = await app.session('admin', { role: 'viewer', groups: [], country: null });
    for (const method of ['GET', 'POST', 'PUT']) {
      expect((await app.send(developer, method, path + 'sales')).status).toBe(403);
      expect([403, 409]).toContain((await app.send(simulated, method, path + 'sales')).status);
    }
    expect(app.texts().some((q) => q.includes('model_drafts'))).toBe(false);
  });

  it('restricts history to administrators on the standalone draft route', async () => {
    const developer = await app.session('developer');
    const admin = await app.session('admin');
    const simulated = await app.session('admin', { role: 'developer', groups: [], country: null });
    for (const params of ['?history=1', '?revision=1']) {
      for (const method of ['GET', 'HEAD']) {
        expect((await app.send(developer, method, path + 'sales' + params)).status).toBe(403);
        expect([403, 409]).toContain((await app.send(simulated, method, path + 'sales' + params)).status);
        expect((await app.send(admin, method, path + 'missing' + params)).status).toBe(404);
      }
      for (const method of ['PUT', 'POST']) {
        expect(
          (await app.send(admin, method, path + 'sales' + params, { yaml: await source('sales'), revision: 0 })).status,
        ).toBe(400);
      }
    }
    expect(app.texts().some((sql) => sql.includes('model_drafts'))).toBe(false);
  });

  it('does not audit a draft when the database accepted no row', async () => {
    const admin = await app.session('admin');
    app.answer = (sql) => (sql.includes('INSERT INTO model_drafts') ? { rowCount: 0 } : {});
    const result = await app.send(admin, 'PUT', path + 'sales', { yaml: await source('sales'), revision: 0 });
    expect(result.status).toBe(500);
    expect(app.records()).toEqual([]);
    expect(app.texts()).toContain('ROLLBACK');
  });

  it('rolls back the draft insert if the save cannot be audited', async () => {
    const admin = await app.session('admin');
    app.auditAnswer = { rowCount: 0 };
    const result = await app.send(admin, 'PUT', path + 'sales', { yaml: await source('sales'), revision: 0 });
    expect(result.status).toBe(500);
    expect(app.texts().some((sql) => sql.includes('INSERT INTO model_drafts'))).toBe(true);
    expect(app.texts()).toContain('ROLLBACK');
    expect(app.texts()).not.toContain('COMMIT');
  });

  it('rejects unknown views and changes to approved policies', async () => {
    const admin = await app.session('admin');
    expect((await app.send(admin, 'GET', path + 'unknown')).status).toBe(404);
    const yaml = (await source('sales')).replace('group: finance', 'group: everyone');
    for (const method of ['POST', 'PUT']) {
      expect((await app.send(admin, method, path + 'sales', { yaml, revision: 0 })).status).toBe(400);
    }
    expect(app.texts().some((q) => q.includes('INSERT INTO model_drafts'))).toBe(false);
  });
});

describe('personal deliveries', () => {
  const path = `/api/reports/${ID}/delivery`;
  const form = { every: 'day', time: '08:00', timeZone: 'Asia/Dhaka' };
  const body = { form, email: true, prompt: '' };

  beforeEach(() => {
    vi.stubEnv('CUBEBI_DELIVERIES', 'true');
    vi.stubEnv('CUBEBI_SCHEDULED_AI', 'true');
    vi.stubEnv('CUBEBI_MAIL_ENABLED', 'true');
  });

  it.each([
    { ...form, every: 'week', days: [1, 5] },
    { ...form, every: 'month', day: 31 },
  ])('stores the chosen $every calendar for a private report', async (calendar) => {
    const user = await app.session('explorer');
    app.answer = (sql, values) =>
      sql.includes('INSERT INTO report_deliveries') ? { rows: [{ id: 17 }] } : (app.world.answer(sql, values) ?? {});
    expect((await app.send(user, 'PUT', path, { ...body, form: calendar })).status).toBe(200);
    expect(app.seen.find((q) => q.text.includes('INSERT INTO schedules'))?.values?.[3]).toEqual(calendar);
  });

  it('refuses hourly and invalid calendar deliveries without writing a schedule', async () => {
    const user = await app.session('explorer');
    for (const invalid of [
      { every: 'hour', minute: 0, timeZone: form.timeZone },
      { ...form, every: 'week', days: [] },
      { ...form, every: 'week', days: [5, 1] },
      { ...form, every: 'month', day: 32 },
    ]) {
      expect((await app.send(user, 'PUT', path, { ...body, form: invalid })).status).toBe(400);
    }
    expect(app.texts().some((sql) => sql.includes('INSERT INTO schedules'))).toBe(false);
    expect(app.records()).toEqual([]);
  });

  it('scopes reads, saves, immediate runs and removals to the person, issuer and report', async () => {
    const user = await app.session('explorer');
    const prompt = 'Describe this report';
    const owner = 'made-up-sub-explorer';
    Object.assign(app.world.reports[0]!, { version: 3 });
    const issuer = 'http://127.0.0.1:18550/auth/realms/cubebi';
    const identity = [ID, owner, issuer];
    app.answer = (sql, values) => {
      if (sql.includes('INSERT INTO report_deliveries')) return { rows: [{ id: 17 }] };
      if (sql.includes('UPDATE report_deliveries')) return { rowCount: 1 };
      if (sql.includes('FROM report_deliveries WHERE report_id'))
        return { rows: [{ id: 17, email: true, prompt, ai_provider: 'anthropic' }] };
      return app.world.answer(sql, values) ?? {};
    };
    const result = await app.raw(user, 'GET', path);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toEqual({
      delivery: null,
      emailEnabled: true,
      aiEnabled: true,
      aiProvider: 'anthropic',
      rowLimit: 100,
      conditionMeasures: ['made.up'],
      reportVersion: 3,
    });
    expect(app.seen.find((q) => q.text.includes('FROM report_deliveries d'))?.values?.slice(0, 3)).toEqual(identity);
    expect((await app.send(user, 'PUT', path, { ...body, prompt })).status).toBe(200);
    expect(app.seen.find((q) => q.text.includes('INSERT INTO report_deliveries'))?.values).toEqual([
      ...identity,
      true,
      prompt,
      'anthropic',
    ]);
    expect(app.seen.find((q) => q.text.includes('INSERT INTO schedules'))?.values).toEqual([
      17,
      owner,
      issuer,
      form,
      expect.any(Date),
    ]);
    const accepted = await app.send(user, 'POST', path + '/now');
    expect(accepted.status).toBe(200);
    expect(accepted.body).toHaveProperty('requestId', expect.any(String));
    const pending = app.seen.find((q) => q.text.includes('SET run_now=true'));
    expect(pending?.text).toContain('pending_accepted_at=clock_timestamp()');
    expect(accepted.body).toEqual({ ok: true, requestId: pending?.values?.[1] });
    expect((await app.send(user, 'DELETE', path)).status).toBe(200);
    expect(app.records()).toEqual(
      ['delivery.save', 'delivery.now', 'delivery.delete'].map((action) => [action, 'ok', 'report', String(ID), '{}']),
    );
  });

  it('keeps the manual result visible alongside a later scheduled outcome', async () => {
    const user = await app.session('explorer');
    const delivery = {
      form,
      manual: { requestId: '9ecfc27c-95b1-4567-8595-d26f3302d518', status: 'ok' },
      lastStatus: 'missed',
      busy: false,
      recent: true,
      reason: '',
    };
    app.answer = (sql, values) => {
      if (sql.includes('FROM report_deliveries d JOIN schedules s')) {
        expect(sql).toContain("WHERE schedule_id=s.id AND trigger='now' ORDER BY id DESC");
        expect(sql).toContain("action='delivery.now' AND actor_sub=d.owner_sub");
        return { rows: [delivery] };
      }
      return app.world.answer(sql, values) ?? {};
    };
    expect((await app.send(user, 'GET', path)).body).toMatchObject({ delivery });
  });

  it('refuses replacement of an accepted request but allows explicit cancellation', async () => {
    const user = await app.session('explorer');
    app.answer = (sql, values) =>
      sql.includes('FROM report_deliveries WHERE report_id')
        ? { rows: [{ id: 17, email: true, prompt: '', run_now: true }] }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.send(user, 'PUT', path, body)).status).toBe(409);
    expect(app.texts().some((sql) => sql.includes('DELETE FROM report_deliveries'))).toBe(false);
    expect((await app.send(user, 'DELETE', path)).body).toEqual({ ok: true, cancelled: true });
    expect(app.records()).toEqual([['delivery.delete', 'ok', 'report', String(ID), '{}']]);
  });

  it.each(['queued', 'running', 'waiting', 'held'])('protects a %s run from replacement', async (status) => {
    const user = await app.session('explorer');
    let claimed = true;
    app.answer = (sql, values) => {
      if (sql.includes('FROM report_deliveries WHERE report_id'))
        return { rows: [{ id: 17, email: true, prompt: '', run_now: false }] };
      if (sql.includes('SELECT id FROM schedules')) return { rows: [{ id: 18 }] };
      if (sql.includes('SELECT id,status FROM job_runs')) return { rows: [{ id: 19, status }] };
      if (sql.includes('SELECT id FROM job_runs')) return { rowCount: claimed ? 0 : 1 };
      return app.world.answer(sql, values) ?? {};
    };
    expect((await app.send(user, 'PUT', path, body)).status).toBe(409);
    expect((await app.send(user, 'DELETE', path)).status).toBe(409);
    expect(app.texts().some((sql) => sql.includes('DELETE FROM report_deliveries'))).toBe(false);
    expect(app.records()).toEqual([]);
    if (status === 'queued') {
      claimed = false;
      expect((await app.send(user, 'DELETE', path)).body).toEqual({ ok: true, cancelled: true });
    }
  });

  it('rejects a stale approval and requires saving again when an AI delivery changes providers', async () => {
    const user = await app.session('explorer');
    const prompt = 'Describe this report';
    app.answer = (sql, values) =>
      sql.includes('FROM report_deliveries WHERE report_id')
        ? { rows: [{ id: 17, email: true, prompt, ai_provider: 'deepseek' }] }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.raw(user, 'PUT', path, { ...body, prompt }, 'deepseek')).status).toBe(409);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
    expect((await app.raw(user, 'POST', path + '/now', {}, 'deepseek')).status).toBe(409);
    expect((await app.send(user, 'POST', path + '/now')).status).toBe(409);
    expect(app.texts().some((sql) => /INSERT INTO report_deliveries|UPDATE report_deliveries/.test(sql))).toBe(false);
    expect(app.records()).toEqual([]);
  });

  it('rejects disabled channels, viewer AI prompts, invalid schedules and SQL reports', async () => {
    const user = await app.session('viewer');
    expect((await app.send(user, 'GET', path)).body).toEqual({ delivery: null, emailEnabled: true, aiEnabled: false });
    expect((await app.send(user, 'PUT', path, { ...body, prompt: 'Explain' })).status).toBe(409);
    expect((await app.send(user, 'PUT', path, { ...body, form: { ...form, every: 'hour' } })).status).toBe(400);
    vi.stubEnv('CUBEBI_MAIL_ENABLED', 'false');
    expect((await app.send(user, 'PUT', path, body)).status).toBe(409);
    vi.stubEnv('CUBEBI_DELIVERIES', 'false');
    const admin = await app.session('admin');
    expect((await app.send(admin, 'PUT', path, { ...body, email: false, prompt: 'Explain' })).status).toBe(409);
    app.world.reports[0]!.query_kind = 'sql';
    expect((await app.send(admin, 'PUT', path, body)).status).toBe(400);
    expect(app.records()).toEqual([]);
  });

  it('refuses other users’ definitions and duplicate requests', async () => {
    const user = await app.session('admin');
    expect((await app.send(user, 'DELETE', path)).status).toBe(404);
    expect((await app.send(user, 'POST', path + '/now')).status).toBe(409);
    app.answer = (sql, values) =>
      sql.includes('FROM report_deliveries WHERE report_id')
        ? { rows: [{ id: 17, email: true, prompt: '' }] }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.send(user, 'POST', path + '/now')).status).toBe(409);
    expect(app.records()).toEqual([]);
  });

  it('enforces the owner quota and rolls back a replacement if its audit write fails', async () => {
    const user = await app.session('viewer');
    app.answer = (sql, values) =>
      sql.includes('SELECT 1 FROM report_deliveries WHERE owner_sub')
        ? { rows: Array.from({ length: 20 }, () => ({})) }
        : (app.world.answer(sql, values) ?? {});
    expect((await app.send(user, 'PUT', path, body)).status).toBe(409);
    const quota = app.texts().find((sql) => sql.includes('SELECT 1 FROM report_deliveries WHERE owner_sub'));
    expect(quota).toContain("s.state='stopped' AND s.reason='no_access'");
    expect(quota).toContain('s.issuer=report_deliveries.issuer');
    expect(app.texts().some((sql) => sql.includes('INSERT INTO schedules'))).toBe(false);
    app.answer = (sql, values) => {
      if (sql.includes('FROM report_deliveries WHERE report_id'))
        return { rows: [{ id: 17, email: true, prompt: '' }] };
      if (sql.includes('INSERT INTO report_deliveries')) return { rows: [{ id: 18 }] };
      return app.world.answer(sql, values) ?? {};
    };
    app.auditAnswer = new Error('made up');
    expect((await app.send(user, 'PUT', path, body)).status).toBe(500);
    expect(app.texts().some((sql) => sql.includes('DELETE FROM report_deliveries'))).toBe(true);
    expect(app.texts().some((sql) => sql.includes('INSERT INTO schedules'))).toBe(true);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });

  it('checks report access and refuses view-as before touching delivery data', async () => {
    const simulated = await app.session('admin', { role: 'viewer', groups: [], country: null });
    const user = await app.session('viewer');
    app.world.grants = [];
    for (const method of ['GET', 'PUT', 'DELETE', 'POST']) {
      const route = method === 'POST' ? path + '/now' : path;
      expect((await app.send(simulated, method, route, body)).status).toBe(409);
      expect((await app.send(user, method, route, body)).status).toBe(403);
    }
    expect(app.texts().some((q) => q.includes('report_deliveries'))).toBe(false);
  });
});

describe('personal Chat questions', () => {
  const path = '/api/chat/schedule';
  const form = { every: 'week', days: [1, 5], time: '08:45', timeZone: 'Asia/Dhaka' };
  const create = { id: null, prompt: 'Check weekly sales.', form };
  beforeEach(() => {
    vi.stubEnv('CUBEBI_DELIVERIES', 'true');
    vi.stubEnv('CUBEBI_SCHEDULED_AI', 'true');
  });

  it('advertises scheduling only for eligible signed-in owners', async () => {
    const status = async (user: Awaited<ReturnType<typeof app.session>>) =>
      (await app.send(user, 'GET', '/api/chat/status')).body;
    const user = await app.session('explorer');
    expect(await status(user)).toMatchObject({ canScheduleQuestion: true });
    expect(await status(await app.session('viewer'))).not.toHaveProperty('canScheduleQuestion');
    const simulated = await app.session('admin', { role: 'explorer', groups: [], country: null });
    expect(await status(simulated)).not.toHaveProperty('canScheduleQuestion');
    expect((await app.send(simulated, 'GET', path)).status).toBe(409);
    vi.stubEnv('CUBEBI_SCHEDULED_AI', 'false');
    expect(await status(user)).not.toHaveProperty('canScheduleQuestion');
    expect((await app.raw(user, 'PUT', path, create, 'anthropic')).status).toBe(409);
    vi.stubEnv('CUBEBI_SCHEDULED_AI', 'true');
    vi.stubEnv('CUBEBI_DELIVERIES', 'false');
    expect(await status(user)).not.toHaveProperty('canScheduleQuestion');
  });

  it('requires explicit provider selection even for the default and shares the owner limit', async () => {
    const user = await app.session('developer');
    const save = (provider?: string) => app.raw(user, 'PUT', path, create, provider);
    expect((await save()).status).toBe(409);
    expect((await save('deepseek')).status).toBe(409);
    app.answer = (sql) => {
      if (sql.includes('LIMIT 20')) return { rows: Array.from({ length: 20 }, () => ({})) };
      if (sql.includes('INSERT INTO report_deliveries')) throw Error('quota bypassed');
      return {};
    };
    const result = await save('anthropic');
    expect(result.status).toBe(409);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toEqual({ error: 'Limit of 20 schedules' });
    expect(app.records()).toEqual([]);
  });
});
