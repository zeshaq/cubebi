import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToDraft, reportCopy } from '../../web/client/src/components/workbookActions.js';

const report = { id: 8, name: 'Revenue', description: 'Totals', query_kind: 'json', query: { measures: ['sales.revenue'] }, viz: { type: 'kpi' } };

test('a private report duplicate copies only the definition and a chosen name', () => {
  const row = { ...report, uid: 'private', owner_sub: 'other', folder_id: 5, everyone: 'full', access: 'view', version: 6 };
  const { description, query, query_kind, viz } = row;
  assert.deepEqual(reportCopy(row, ' New '), { name: 'New', description, query, query_kind, viz });
  assert.equal(row.name, 'Revenue');
  assert.throws(() => reportCopy({ ...row, query_kind: 'sql', query: null }, 'No'), /cannot copy/);
  const sql = { sql: 'SELECT 1' };
  assert.deepEqual(reportCopy({ ...row, query_kind: 'sql', query: sql }, 'New'), { name: 'New', description, query: sql, query_kind: 'sql', viz });
});

test('a tab appends a saved report only to the latest draft', async () => {
  const calls = [];
  const api = {
    get: async path => { calls.push(path); return { revision: 17 }; },
    put: async (path, body) => calls.push([path, body]),
  };
  await addToDraft(api, 7, report);
  assert.deepEqual(calls, ['/api/dashboards/7/draft', ['/api/dashboards/7/draft', {
    revision: 17, change: { method: 'POST', path: '/api/dashboards/7/items', body: { report_id: 8, width: 2 } },
  }]]);
});

test('a refused read, interrupted read or stale revision never retries a write', async () => {
  let writes = 0;
  const put = async () => { writes++; throw new Error('Stale revision'); };
  await assert.rejects(addToDraft({ get: async () => { throw new Error('Denied'); }, put }, 7, report), /Denied/);
  const controller = new AbortController();
  await addToDraft({ get: async () => { controller.abort(); return { revision: 14 }; }, put }, 7, report, { signal: controller.signal });
  assert.equal(writes, 0);
  await assert.rejects(addToDraft({ get: async () => ({ revision: 18 }), put }, 7, report), /Stale revision/);
  assert.equal(writes, 1);
});
