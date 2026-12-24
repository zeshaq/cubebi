import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ReportHost, getReportTool, saveReportTool } from '../src/reports.js';
import { runTool, toolsFor } from '../src/tools.js';

const query = { measures: ['sales.revenue'], dimensions: ['sales.city'] };
const proposed = { name: 'Sales', queryJson: JSON.stringify(query), chartType: 'bar', folderId: null };
const row = {
  id: 4, name: 'Sales', query, query_kind: 'json', viz: { type: 'bar' },
  owner_sub: 'private', updated_at: 'yesterday', everyone_access: 'edit',
};
const run = (reports: ReportHost, name: string, input: unknown, role = 'developer', signal = AbortSignal.timeout(3000)) =>
  runTool({ role, reports, cubeUrl: 'http://cube:4000', cubeToken: 'synthetic-token' }, name, input, signal);
function expectError(value: unknown) {
  assert.ok(value && typeof value === 'object' && 'error' in value && typeof value.error === 'string');
  assert.deepEqual(Object.keys(value), ['error']);
}

test('only a session-bound report transport can offer reads and only a confirming host can offer saves', async () => {
  const reports = { request: async () => assert.fail('unexpected platform call'), approve: async () => true };
  assert.deepEqual(toolsFor('unknown', reports), []);
  assert.ok(!toolsFor('admin').includes(getReportTool));
  assert.ok(!toolsFor('developer', { request: reports.request }).includes(saveReportTool));
  assert.ok(!toolsFor('viewer', reports).includes(saveReportTool));
  assert.ok(toolsFor('explorer', reports).includes(saveReportTool));
  assert.equal(getReportTool.input_schema.additionalProperties, false);
  assert.equal(saveReportTool.input_schema.additionalProperties, false);
  expectError(await run(reports, 'save_report', proposed, 'viewer'));
  expectError(await run({ request: reports.request }, 'save_report', proposed));
  for (const input of [null, { id: '4' }, { id: -1 }, { id: 1.5 }, { id: 4, token: 'override' }]) {
    expectError(await run(reports, 'get_report', input));
  }
  for (const invalid of [{ folderId: 0 }, { everyone: 'full' }, { name: ' ' }, { queryJson: '[]' },
    { queryJson: '{"sql":"SELECT 1"}' }, { queryJson: 'invalid' }, { chartType: 'html' }]) {
    expectError(await run(reports, 'save_report', { ...proposed, ...invalid }));
  }
});

test('read only a matching report and omit owner, grant, and error details', async () => {
  const request: ReportHost['request'] = async (method, path, body) => {
    assert.deepEqual([method, path, body], ['GET', '/api/reports/4', undefined]);
    return Response.json(row);
  };
  assert.deepEqual(await run({ request }, 'get_report', { id: 4 }, 'viewer'),
    { id: 4, name: row.name, query, queryKind: 'json', viz: row.viz });
  for (const response of [Response.json({ ...row, id: 5 }), Response.json({ ...row, query_kind: 'sql', query: null }),
    new Response('private', { status: 403 }), new Response('private', { status: 404 }),
    Response.json({ ...row, description: 'x'.repeat(1024 * 1024) })]) {
    const result = await run({ request: async () => response }, 'get_report', { id: 4 });
    expectError(result);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
});

test('decline and cancellation make no write, and an approval is for the exact immutable request', async () => {
  const input = { ...proposed };
  const writes: unknown[] = [];
  let approved = '';
  const request: ReportHost['request'] = async (method, path, body) => {
    writes.push([method, path, body]);
    return Response.json(row, { status: 201 });
  };
  expectError(await run({ request, approve: async () => false }, 'save_report', input));
  const abort = new AbortController();
  await assert.rejects(run({ request, approve: async () => { abort.abort(); return true; } },
    'save_report', input, 'developer', abort.signal), { name: 'AbortError' });
  assert.deepEqual(writes, []);
  const approve: NonNullable<ReportHost['approve']> = async plan => {
    assert.ok(Object.isFrozen(plan));
    assert.equal(plan.inheritsFolderAccess, false);
    assert.equal(plan.move, null);
    approved = plan.create;
    input.name = 'changed';
    return true;
  };
  assert.deepEqual(await run({ request, approve }, 'save_report', input, 'explorer'), { id: 4, folderId: null });
  assert.deepEqual(writes, [['POST', '/api/reports', approved]]);
  assert.deepEqual(JSON.parse(approved), { name: 'Sales', query_kind: 'json', query, viz: row.viz, everyone: null });
});

test('check the folder before approval, then let the platform recheck at placement', async () => {
  for (const access of ['view', 'edit', 'full']) {
    const requests: unknown[] = [];
    const request: ReportHost['request'] = async (method, path, body) => {
      requests.push([method, path, body]);
      if (method === 'GET') return Response.json([{ id: 1, children: [{ id: 9, access }] }]);
      if (method === 'POST') return Response.json(row, { status: 201 });
      return access === 'edit' ? new Response('private', { status: 403 }) : Response.json({ ...row, folder_id: 9 });
    };
    let consent = false;
    const approve: NonNullable<ReportHost['approve']> = async plan => {
      assert.equal(plan.inheritsFolderAccess, true);
      assert.equal(plan.move, '{"folder_id":9}');
      consent = true;
      return true;
    };
    const result = await run({ request, approve }, 'save_report', { ...proposed, folderId: 9 });
    assert.deepEqual(requests[0], ['GET', '/api/folders', undefined]);
    assert.equal(consent, access !== 'view');
    if (access === 'view') {
      expectError(result);
      assert.equal(requests.length, 1);
    } else {
      assert.deepEqual(requests[2], ['PUT', '/api/reports/4', '{"folder_id":9}']);
      if (access === 'edit') assert.deepEqual(result, { id: 4, error: 'Report created. Check its location before continuing.' });
      else assert.deepEqual(result, { id: 4, folderId: 9 });
    }
  }
});

test('a SQL response cannot bypass the effective role even if the host omitted redaction', async () => {
  const request = async () => Response.json({ ...row, query_kind: 'sql', query: { sql: 'SELECT secret' } });
  for (const role of ['viewer', 'explorer']) {
    const answer = await run({ request }, 'get_report', { id: 4 }, role);
    expectError(answer);
    assert.doesNotMatch(JSON.stringify(answer), /secret/);
  }
  for (const role of ['developer', 'admin']) {
    const answer = await run({ request }, 'get_report', { id: 4 }, role);
    assert.match(JSON.stringify(answer), /SELECT secret/);
  }
});

test('a full-size chart can be read with its enclosing metadata', async () => {
  const large = { ...row, query: { ...query, filters: [
    { member: 'sales.city', operator: 'equals', values: ['x'.repeat(65375)] },
  ] } };
  assert.ok(JSON.stringify(large.query).length <= 65536 && JSON.stringify(large).length > 65536);
  const result = await run({ request: async () => Response.json(large) }, 'get_report', { id: 4 });
  assert.ok(result && typeof result === 'object' && 'query' in result);
  assert.deepEqual(result.query, large.query);
});

test('distinguish a failed approval, a lost create response and a cancelled folder move', async () => {
  const before = await run({
    request: async () => assert.fail('no request permitted'),
    approve: async () => { throw new Error('private'); },
  }, 'save_report', proposed);
  assert.deepEqual(before, { error: 'Report not saved. Check the destination and approval.' });
  const approve = async () => true;
  const lost = new AbortController();
  const unknown = await run({ approve, request: async () => { lost.abort(); throw new Error('private'); } },
    'save_report', proposed, 'developer', lost.signal);
  assert.deepEqual(unknown, { error: 'Could not confirm save. Check Reports before retrying.' });
  const cancelled = new AbortController();
  const calls: string[] = [];
  const request: ReportHost['request'] = async method => {
    calls.push(method);
    if (method === 'GET') return Response.json([{ id: 9, access: 'edit' }]);
    cancelled.abort();
    return Response.json(row, { status: 201 });
  };
  const saved = await run({ approve, request }, 'save_report', { ...proposed, folderId: 9 }, 'developer', cancelled.signal);
  assert.deepEqual(calls, ['GET', 'POST']);
  assert.deepEqual(saved, { id: 4, error: 'Report created. Check its location before continuing.' });
});
