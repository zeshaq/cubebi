import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

describe('workbook copies', () => {
  const app = new TestApp();
  const path = `/api/workbooks/${ID}/duplicate`;
  const body = { name: 'Copy' };
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    app.world.folders[0]!.workbook_tabs = [3, 2];
    app.answer = (sql, values) => {
      if (sql === FOLDER_SQL.sourceTabs)
        return {
          rows: [
            { id: 3, query_kind: 'json' },
            { id: 2, query_kind: 'sql' },
          ],
        };
      if (sql === FOLDER_SQL.copyTab) return { rows: [{ id: Number(values?.[0]) + 10 }] };
      return app.world.answer(sql, values) ?? {};
    };
  });

  it.each([
    {},
    { name: ' ' },
    { name: 'x'.repeat(201) },
    { ...body, parent_id: '1' },
    { ...body, everyone: 'full' },
    { ...body, tabs: [7] },
  ])('rejects %j before looking up the source', async (input) => {
    expect((await app.send(await app.session('developer'), 'POST', path, input)).status).toBe(400);
    expect(app.seen).toEqual([]);
  });

  it('will not write under a simulated identity', async () => {
    const session = await app.session('admin', { role: 'developer', country: null, groups: [] });
    expect((await app.send(session, 'POST', path, body)).status).toBe(409);
    expect(app.seen).toEqual([]);
  });

  it('cannot use an ordinary folder as a workbook or place a copy in a workbook', async () => {
    const session = await app.session('developer');
    app.world.folder(8, null, 'made-up-sub-developer');
    expect((await app.send(session, 'POST', '/api/workbooks/8/duplicate', body)).status).toBe(404);
    Object.assign(app.world.folders[0]!, { workbook: true });
    expect((await app.send(session, 'POST', path, { ...body, parent_id: ID })).status).toBe(409);
    expect(app.texts()).not.toContain(FOLDER_SQL.workbook);
  });

  it('refuses to copy a mixed workbook for an Explorer before creating anything', async () => {
    const result = await app.send(await app.session('explorer'), 'POST', path, body);
    expect(result).toEqual({ status: 403, body: { error: 'Not allowed for your role' } });
    expect(app.texts()).not.toContain(FOLDER_SQL.workbook);
    expect(app.records()).toEqual([]);
  });

  it('requires edit permission on the destination as well as view on the source', async () => {
    app.world.folder(8).grant('folder', 8, 'everyone', 'view');
    const result = await app.send(await app.session('developer'), 'POST', path, { ...body, parent_id: 8 });
    expect(result.status).toBe(403);
    expect(app.texts()).not.toContain(FOLDER_SQL.sourceTabs);
  });

  it('preserves order using new IDs and records each creation in the same transaction', async () => {
    const result = await app.send(await app.session('developer'), 'POST', path, body);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ workbook: true, tabs: [13, 12] });
    expect(app.values(FOLDER_SQL.workbook)).toEqual(['Copy', null, 'made-up-sub-developer']);
    expect(app.values(FOLDER_SQL.reorder)).toEqual([ID + 1, [13, 12]]);
    expect(app.records().map((a) => [a[0], a[3]])).toEqual([
      ['folder.create', String(ID + 1)],
      ['report.create', '13'],
      ['report.create', '12'],
    ]);
    expect(app.texts().at(-1)).toBe('COMMIT');
  });

  it('rolls back an interrupted copy', async () => {
    const normal = app.answer;
    app.answer = (sql, values) =>
      sql === FOLDER_SQL.copyTab && values?.[0] === 2 ? new Error('test failure') : normal(sql, values);
    expect((await app.send(await app.session('developer'), 'POST', path, body)).status).toBe(500);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });
});
