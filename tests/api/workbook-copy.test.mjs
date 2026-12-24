import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, uniqueName, useSession } from './lib.mjs';

useSession();

test('copying a shared workbook preserves order with independent private reports and keeps the original tiles', async t => {
  const o = objects(t);
  const book = await o.folder({ workbook: true });
  const reports = [await o.report(), await o.report()];
  assert.equal(book.everyone_access, 'full');
  assert.equal(reports[0].everyone_access, 'full');
  const dashboard = await o.dashboard();
  await o.tile(dashboard.id, reports[0].id);
  for (const r of reports) {
    assert.equal((await api('PUT', '/api/reports/' + r.id, { folder_id: book.id })).status, 200);
  }
  const tabs = reports.map(r => r.id).reverse();
  assert.equal((await api('PUT', '/api/folders/' + book.id, { tabs })).status, 200);

  const name = uniqueName('workbook-copy');
  const result = await api('POST', '/api/workbooks/' + book.id + '/duplicate', { name });
  o.adoptFolder(result);
  for (const id of result.body?.tabs ?? []) o.adoptReport({ status: result.status, body: { id } });
  assert.equal(result.status, 201);
  const copy = result.body;
  assert.notEqual(copy.id, book.id);
  assert.deepEqual([copy.name, copy.parent_id, copy.workbook, copy.everyone_access], [name, null, true, null]);
  assert.equal(copy.tabs.length, 2);
  for (const [i, id] of copy.tabs.entries()) {
    const source = reports[1 - i];
    assert.ok(!tabs.includes(id));
    const { body: row } = await api('GET', '/api/reports/' + id);
    assert.notEqual(row.uid, source.uid);
    assert.deepEqual([row.name, row.query, row.viz], [source.name, source.query, source.viz]);
    assert.deepEqual([row.version, row.folder_id, row.everyone_access], [1, copy.id, null]);
  }
  const original = await api('GET', '/api/dashboards/' + dashboard.id);
  assert.equal(original.body.items[0].report.id, reports[0].id);
});
