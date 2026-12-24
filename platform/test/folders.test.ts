// The folder routes (src/routes/folders.ts; plan 1.6 package 2, task 1.6.2, ADR 0040): the tree, then through the whole app
// with a stand-in client: the bodies, what each write sends and in which order, and every refusal. The statements
// themselves run on Postgres in scripts/test-migrations.sh and tests/api/folders.test.mjs. Every value is made up.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_SQL } from '../src/audit.js';
import { ACCESS_SQL } from '../src/contentAccess.js';
import { SNAPSHOT } from '../src/db.js';
import {
  FOLDER_SQL,
  folderForest,
  folderTree,
  isNotEmpty,
  MAX_FOLDER_NAME,
  NOT_EMPTY,
  OWN_BRANCH,
  TOO_DEEP,
  type FolderNode,
  type FolderRow,
} from '../src/routes/folders.js';
import type { ViewAsContext } from '../src/viewAs.js';
import { foreignKey, TestApp } from './helpers/app.js';

const row = (id: number, parent: number | null, name = `f${id}`): FolderRow => ({
  id,
  name,
  parent_id: parent,
  owner_sub: 'made-up-sub',
  created_at: 't1',
  updated_at: 't2',
});
/** The tree as nested ids: [1, [2, [3]]] is 3 in 2 in 1. */
type Ids = Array<number | Ids>;
const ids = (tree: FolderNode[]): Ids => tree.flatMap((n) => (n.children.length ? [n.id, ids(n.children)] : [n.id]));

describe('the tree', () => {
  it('is [] without a folder', () => {
    expect(folderTree([])).toEqual([]);
  });

  it('gives each folder its fields and its children, an empty list for a leaf', () => {
    expect(folderTree([row(1, null), row(2, 1)])).toEqual([
      { ...row(1, null), children: [{ ...row(2, 1), children: [] }] },
    ]);
  });

  it('keeps the order of the rows at every level, also with children before their parents and equal names', () => {
    const rows = [row(5, 9, 'a'), row(3, 9, 'b'), row(7, 9, 'b'), row(9, null, 'c'), row(4, null, 'd'), row(8, 3, 'e')];
    expect(ids(folderTree(rows))).toEqual([9, [5, 3, [8], 7], 4]);
  });

  it('holds a chain of ten', () => {
    const chain = Array.from({ length: 10 }, (_, i) => row(i + 1, i === 0 ? null : i));
    expect(ids(folderTree(chain.reverse()))).toEqual([1, [2, [3, [4, [5, [6, [7, [8, [9, [10]]]]]]]]]]);
  });

  it.each([
    ['a cycle of two', [row(1, null), row(2, 3), row(3, 2)]],
    ['a folder in itself', [row(1, 1)]],
    ['a missing parent', [row(1, null), row(2, 7)]],
    ['one id twice', [row(1, null), row(1, null)]],
  ])('is refused, never shown in part, with %s', (_what, rows) => {
    expect(() => folderTree(rows)).toThrow('not one whole tree');
  });
});

describe('the forest of the folders a person may view', () => {
  it('brings a folder whose parent is left out to the top level, with its own children, in the order of the rows', () => {
    const rows = [row(5, 9, 'a'), row(3, 5, 'b'), row(7, 9, 'c'), row(4, null, 'd')];
    expect(ids(folderForest(rows))).toEqual([5, [3], 7, 4]);
    expect(folderForest(rows)[0]?.parent_id).toBe(9);
  });
});

describe('isNotEmpty', () => {
  it('is only a foreign-key violation of one of the three references to a folder', () => {
    for (const c of ['folders_parent_id_fkey', 'reports_folder_id_fkey', 'dashboards_folder_id_fkey']) {
      expect(isNotEmpty(foreignKey(c)), c).toBe(true);
      expect(isNotEmpty(Object.assign(foreignKey(c), { code: '23514' })), c).toBe(false);
    }
    for (const e of [foreignKey('dashboard_items_report_id_fkey'), foreignKey(''), new Error('x'), null, 'x'])
      expect(isNotEmpty(e)).toBe(false);
  });
});

describe('through the app', () => {
  const app = new TestApp();
  /** What the check of a place answers. */
  let place = { own_branch: false, levels: 1 };
  let found = true;
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    place = { own_branch: false, levels: 1 };
    found = true;
    // Folder 7 to file things in, beside 41; 41 is in 9 when a test moves it to Home. All open to everyone.
    app.world.folder(7).folder(9).grant('folder', 7, 'everyone', 'full').grant('folder', 9, 'everyone', 'full');
    app.answer = (text, values) => {
      if (text === FOLDER_SQL.check) return { rows: [place] };
      if (text === FOLDER_SQL.one && !found) return { rows: [] };
      return app.world.answer(text, values) ?? { rows: [] };
    };
  });
  const LOAD = [ACCESS_SQL.folders, ACCESS_SQL.grants];
  const HELD = [FOLDER_SQL.lock, FOLDER_SQL.one, ...LOAD];
  const OPEN = '{"principal_type":"everyone","principal":null,"level":"full","previous_level":null}';

  it('GET answers the tree to a viewer, HEAD the same without a body', async () => {
    app.world.folders = [row(2, 1), row(1, null)];
    app.world.grants = [];
    app.world.grant('folder', 1, 'everyone', 'full');
    const s = await app.session('viewer');
    const a = await app.send(s, 'GET', '/api/folders');
    const open = { shared_with_me: false, access: 'view', everyone_access: 'full' };
    expect([a.status, a.body]).toEqual([
      200,
      [{ ...row(1, null), ...open, children: [{ ...row(2, 1), ...open, children: [] }] }],
    ]);
    const head = await app.send(s, 'HEAD', '/api/folders');
    expect([head.status, head.body]).toEqual([200, undefined]);
    const read = [SNAPSHOT, FOLDER_SQL.list, ACCESS_SQL.grants, 'COMMIT'];
    expect(app.texts()).toEqual([...read, ...read]);
    expect(FOLDER_SQL.list).toMatch(/ORDER BY lower\(name\), name, id$/);
  });

  it('GET answers 500, not a part of the tree, when a folder cannot be reached', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    app.world.folders = [row(1, null), row(2, 3), row(3, 2)];
    const a = await app.send(await app.session('viewer'), 'GET', '/api/folders');
    expect([a.status, a.body]).toEqual([500, { error: 'Internal error' }]);
    logged.mockRestore();
  });

  it('a create at the root: the lock first, then the insert with the person as creator, and full for everyone', async () => {
    const a = await app.send(await app.session('explorer'), 'POST', '/api/folders', {
      name: '  Team  ',
      everyone: 'full',
    });
    expect([a.status, (a.body as FolderRow).name]).toEqual([201, 'Team']);
    expect(a.body).toMatchObject({ access: 'full', everyone_access: 'full' });
    expect(app.texts()).toEqual([
      'BEGIN',
      FOLDER_SQL.lock,
      FOLDER_SQL.insert,
      AUDIT_SQL.insert,
      ACCESS_SQL.setGrant,
      AUDIT_SQL.insert,
      'COMMIT',
    ]);
    expect(app.values(FOLDER_SQL.insert)).toEqual(['Team', null, 'made-up-sub-explorer']);
    expect(app.values(ACCESS_SQL.setGrant)).toEqual([41, null, null, 'everyone', '', 'full', 'made-up-sub-explorer']);
    expect(app.values(AUDIT_SQL.insert)?.slice(0, 2)).toEqual(['made-up-sub-explorer', 'made-up-explorer']);
    expect(app.records()).toEqual([
      ['folder.create', 'ok', 'folder', '41', '{}'],
      ['folder.grant', 'ok', 'folder', '41', OPEN],
    ]);
  });

  it('a create in a folder is checked after the lock, before the insert, and gets no grant: it inherits', async () => {
    const a = await app.send(await app.session('explorer'), 'POST', '/api/folders', { name: 'x', parent_id: 7 });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ access: 'full', everyone_access: 'full' });
    const rest = [FOLDER_SQL.check, FOLDER_SQL.insert, AUDIT_SQL.insert, 'COMMIT'];
    expect(app.texts()).toEqual(['BEGIN', FOLDER_SQL.lock, ...LOAD, ...rest]);
    expect(app.values(FOLDER_SQL.check)).toEqual([null, 7]);
    expect(app.records()).toEqual([['folder.create', 'ok', 'folder', '41', '{}']]);
  });

  it('under "view as" the real admin is the creator and the person of the record', async () => {
    const context: ViewAsContext = { role: 'explorer', groups: [], country: null };
    const a = await app.send(await app.session('admin', context), 'POST', '/api/folders', {
      name: 'x',
      everyone: 'full',
    });
    expect(a.status).toBe(201);
    expect(app.values(FOLDER_SQL.insert)?.[2]).toBe('made-up-sub-admin');
    expect(app.values(AUDIT_SQL.insert)?.slice(0, 2)).toEqual(['made-up-sub-admin', 'made-up-admin']);
  });

  // The body, then what the update is given (name, whether a place is named, the place), whether the place is checked, and
  // the records. Folder 41 is at Home, so parent_id null is no move.
  const updated = ['folder.update', 'ok', 'folder', '41', '{}'];
  const moved = ['folder.move', 'ok', 'folder', '41', '{"from_folder_id":null,"to_folder_id":7}'];
  it.each([
    [{ name: ' New ' }, ['New', false, null], false, [updated]],
    [{ parent_id: 7 }, [null, true, 7], true, [moved]],
    [{ parent_id: null }, [null, true, null], false, [updated]],
    [{ name: 'New', parent_id: 7 }, ['New', true, 7], true, [updated, moved]],
  ])(
    'a change by %j: the lock, the row, the access, the check only for a move, one update, its records',
    async (body, values, checked, records) => {
      const a = await app.send(await app.session('explorer'), 'PUT', '/api/folders/41', body);
      expect(a.status).toBe(200);
      const middle = checked ? [FOLDER_SQL.check, FOLDER_SQL.update] : [FOLDER_SQL.update];
      expect(app.texts()).toEqual(['BEGIN', ...HELD, ...middle, ...records.map(() => AUDIT_SQL.insert), 'COMMIT']);
      if (checked) expect(app.values(FOLDER_SQL.check)).toEqual([41, 7]);
      expect(app.values(FOLDER_SQL.update)).toEqual([41, ...values]);
      expect(app.records()).toEqual(records);
    },
  );

  it('a move to Home gives the folder the grant it inherited, with its record', async () => {
    app.world.grants = app.world.grants.filter((g) => g.folder_id !== 41);
    const folder = app.world.folders.find((f) => f.id === 41);
    if (folder) folder.parent_id = 9;
    const a = await app.send(await app.session('explorer'), 'PUT', '/api/folders/41', { parent_id: null });
    expect([a.status, a.body]).toMatchObject([200, { parent_id: null, access: 'full', everyone_access: 'full' }]);
    expect(app.records()).toEqual([
      ['folder.move', 'ok', 'folder', '41', '{"from_folder_id":9,"to_folder_id":null}'],
      ['folder.grant', 'ok', 'folder', '41', OPEN],
    ]);
  });

  it('the update keeps the creator and what the body leaves out, and moves updated_at', () => {
    expect(FOLDER_SQL.update).not.toContain('owner_sub');
    expect(FOLDER_SQL.update).toContain('name = coalesce($2::text, name)');
    expect(FOLDER_SQL.update).toContain('parent_id = CASE WHEN $3::boolean THEN $4::int ELSE parent_id END');
    expect(FOLDER_SQL.update).toContain('updated_at = now()');
  });

  it.each([
    ['its own branch', { own_branch: true, levels: 3 }, OWN_BRANCH],
    ['its own branch and too deep', { own_branch: true, levels: 11 }, OWN_BRANCH],
    ['an eleventh level', { own_branch: false, levels: 11 }, TOO_DEEP],
  ])('a move into %s is 409 before the update, rolled back, without a record', async (_what, answer, error) => {
    place = answer;
    const a = await app.send(await app.session('explorer'), 'PUT', '/api/folders/41', { name: 'x', parent_id: 7 });
    expect([a.status, a.body]).toEqual([409, { error }]);
    expect(app.texts()).toEqual(['BEGIN', ...HELD, FOLDER_SQL.check, 'ROLLBACK']);
  });

  it('level 10 is accepted, on a create and a move; a create on level 11 is 409', async () => {
    const s = await app.session('explorer');
    place = { own_branch: false, levels: 10 };
    expect((await app.send(s, 'POST', '/api/folders', { name: 'x', parent_id: 7 })).status).toBe(201);
    expect((await app.send(s, 'PUT', '/api/folders/41', { parent_id: 7 })).status).toBe(200);
    expect(app.texts().filter((t) => t === FOLDER_SQL.check)).toHaveLength(2);
    app.seen = [];
    place = { own_branch: false, levels: 11 };
    const a = await app.send(s, 'POST', '/api/folders', { name: 'x', parent_id: 7 });
    expect([a.status, a.body]).toEqual([409, { error: 'Folders can be at most 10 levels deep' }]);
    expect(app.texts()).toEqual(['BEGIN', FOLDER_SQL.lock, ...LOAD, FOLDER_SQL.check, 'ROLLBACK']);
  });

  it('a missing folder: PUT 404, DELETE 204, no record; a missing parent: 404, rolled back', async () => {
    const s = await app.session('explorer');
    found = false;
    expect((await app.send(s, 'PUT', '/api/folders/41', { name: 'x' })).status).toBe(404);
    expect((await app.send(s, 'DELETE', '/api/folders/41')).status).toBe(204);
    expect(app.texts()).not.toContain(AUDIT_SQL.insert);
    found = true;
    for (const [method, path] of [
      ['POST', '/api/folders'],
      ['PUT', '/api/folders/41'],
    ] as const) {
      const a = await app.send(s, method, path, { name: 'x', parent_id: 77 });
      expect([a.status, a.body, app.texts().at(-1)]).toEqual([404, { error: 'Referenced item not found' }, 'ROLLBACK']);
    }
    expect(app.texts()).not.toContain(AUDIT_SQL.insert);
  });

  it('a delete: the lock, the row, the access, one statement and its record', async () => {
    expect((await app.send(await app.session('explorer'), 'DELETE', '/api/folders/41')).status).toBe(204);
    expect(app.texts()).toEqual(['BEGIN', ...HELD, FOLDER_SQL.delete, AUDIT_SQL.insert, 'COMMIT']);
    expect(app.records()).toEqual([['folder.delete', 'ok', 'folder', '41', '{}']]);
  });

  const failDelete = (error: Error): void => {
    app.answer = (text, values) => (text === FOLDER_SQL.delete ? error : (app.world.answer(text, values) ?? {}));
  };
  it.each(['folders_parent_id_fkey', 'reports_folder_id_fkey', 'dashboards_folder_id_fkey'])(
    'a delete refused by %s is 409 and writes no record',
    async (constraint) => {
      failDelete(foreignKey(constraint));
      const a = await app.send(await app.session('explorer'), 'DELETE', '/api/folders/41');
      expect([a.status, a.body]).toEqual([409, { error: NOT_EMPTY }]);
      expect(NOT_EMPTY).toBe('Folder is not empty (it may hold items you cannot see)');
      expect(app.texts()).toEqual(['BEGIN', ...HELD, FOLDER_SQL.delete, 'ROLLBACK']);
    },
  );

  it('a delete refused by another reference stays 404 (errorAnswer), and another error 500', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await app.session('explorer');
    failDelete(foreignKey('made_up_fkey'));
    expect((await app.send(s, 'DELETE', '/api/folders/41')).status).toBe(404);
    failDelete(Object.assign(new Error('made-up'), { code: '55P03' }));
    expect((await app.send(s, 'DELETE', '/api/folders/41')).status).toBe(500);
    logged.mockRestore();
  });

  it.each([
    [undefined, 'name is required'],
    [{}, 'name is required'],
    [[], 'name is required'],
    [{ name: null }, 'name is required'],
    [{ name: '' }, 'name is required'],
    [{ name: ' \t\n ' }, 'name is required'],
    [{ name: '\u0085' }, 'name is required'],
    [{ name: '\u00a0 \u0085\u2003' }, 'name is required'],
    [{ name: 5 }, 'name must be a string'],
    [{ name: ['x'] }, 'name must be a string'],
    [{ name: 'a\0b' }, 'name must not contain a NUL character'],
    [{ name: 'x'.repeat(MAX_FOLDER_NAME + 1) }, 'name must be at most 200 characters'],
    [{ name: 'x', parent_id: '7' }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', parent_id: true }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', parent_id: [7] }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', parent_id: 0 }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', parent_id: 1.5 }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', parent_id: 2147483648 }, 'parent_id must be null or a positive integer'],
    [{ name: 'x', owner_sub: 'made-up' }, 'only name, parent_id, everyone and workbook can be given'],
    [{ name: 'x', id: 5 }, 'only name, parent_id, everyone and workbook can be given'],
    [{ name: 'x', everyone: 'invalid' }, 'everyone must be view, edit, full or null'],
    [{ name: 'x', parent_id: 7, everyone: null }, 'everyone cannot be given for a folder inside another'],
    [{ name: 'x', parent_id: 7, everyone: 'full' }, 'everyone cannot be given for a folder inside another'],
  ])('a create with %j is 400 and asks the database nothing', async (body, error) => {
    const a = await app.send(await app.session('explorer'), 'POST', '/api/folders', body);
    expect([a.status, a.body]).toEqual([400, { error }]);
    expect(app.seen).toEqual([]);
  });

  it('a change with an empty or malformed body, or a path that is no id, is 400', async () => {
    const s = await app.session('explorer');
    const bad = async (path: string, body: unknown) => (await app.send(s, 'PUT', `/api/folders/${path}`, body)).body;
    expect(await bad('41', {})).toEqual({ error: 'name or parent_id is required' });
    expect(await bad('41', { name: null })).toEqual({ error: 'name is required' });
    expect(await bad('41', { name: 'x', extra: 1 })).toEqual({ error: 'only name, parent_id and access can be given' });
    expect(await bad('41', { parent_id: '7' })).toEqual({ error: 'parent_id must be null or a positive integer' });
    for (const id of ['0', '-1', '1.5', '1e3', '0x10', '%205', '041', '2147483648', '99999999999999999999', 'abc']) {
      expect(await bad(id, { name: 'x' }), id).toEqual({ error: 'bad id' });
      expect((await app.send(s, 'DELETE', `/api/folders/${id}`)).status, id).toBe(400);
    }
    expect(app.seen).toEqual([]);
    expect((await app.send(s, 'PUT', '/api/folders/2147483647', { name: 'x' })).status).toBe(404);
    expect(await bad('41', { name: 'x', everyone: 'full' })).toEqual({
      error: 'only name, parent_id and access can be given',
    });
  });

  it('a name of 200 characters is accepted, counted in code points', async () => {
    const s = await app.session('explorer');
    const name = '\u{1F4C1}'.repeat(MAX_FOLDER_NAME);
    expect((await app.send(s, 'POST', '/api/folders', { name })).status).toBe(201);
    expect((await app.send(s, 'POST', '/api/folders', { name: `${name}x` })).status).toBe(400);
  });

  it('a viewer, also an admin viewing as one, reads and is refused every write, one record each', async () => {
    const context: ViewAsContext = { role: 'viewer', groups: [], country: null };
    for (const s of [await app.session('viewer'), await app.session('admin', context)]) {
      app.reset();
      expect((await app.send(s, 'GET', '/api/folders')).status).toBe(200);
      app.seen = [];
      for (const [method, path] of [
        ['POST', '/api/folders'],
        ['PUT', '/api/folders/41'],
        ['DELETE', '/api/folders/41'],
      ] as const) {
        const a = await app.send(s, method, path, { name: 'x' });
        expect([a.status, a.body]).toEqual([403, { error: 'Not allowed for your role' }]);
      }
      expect(app.seen).toEqual([]);
      expect(app.audit.records.map((r) => `${r.action} ${r.objectId}`)).toEqual([
        'refused POST /api/folders',
        'refused PUT /api/folders/:id',
        'refused DELETE /api/folders/:id',
      ]);
    }
  });
});
