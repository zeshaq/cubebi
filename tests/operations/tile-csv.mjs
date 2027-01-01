import assert from 'node:assert/strict';

// The browser already has the rows. The platform checks current access and
// the published revisions, records the request and returns no data.
export async function tileCsv({ pool, request, owner }) {
  const board = (
    await pool.query("INSERT INTO dashboards(name,owner_sub) VALUES('Visible dashboard',$1) RETURNING id,updated_at", [
      owner,
    ])
  ).rows[0];
  const report = (
    await pool.query(
      "INSERT INTO reports(name,query,owner_sub) VALUES ('Filtered totals','{}','writer') RETURNING id,version",
    )
  ).rows[0];
  const path = '/dashboards/' + board.id + '/download';
  const role = 'explorer';
  const check = (input, status = 200, extra = {}) => request('POST', input, status, path, role, extra);
  try {
    const tile = (
      await pool.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2) RETURNING id', [
        board.id,
        report.id,
      ])
    ).rows[0].id;
    const csv = {
      format: 'csv',
      tile,
      reportId: report.id,
      reportVersion: report.version,
      updatedAt: board.updated_at.toISOString(),
    };
    await check(csv, 403); // The owner of the dashboard cannot see the report yet.
    await pool.query(
      "INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",
      [report.id],
    );
    assert.deepEqual(await check(csv), { ready: true });
    for (const change of [
      { tile: null },
      { tile: 0 },
      { tile: '1' },
      { tile: 0.5 },
      { reportId: undefined },
      { reportVersion: '1' },
      { reportVersion: 2147483648 },
      { updatedAt: null },
      { updatedAt: '' },
      { noticeId: 1 },
      { search: '' },
      { rows: [] },
    ])
      await check({ ...csv, ...change }, 400);
    await request('POST', csv, 400, '/reports/' + report.id + '/download', role);
    await request('POST', csv, 403, path, 'viewer');
    await request('POST', csv, 403, path, 'admin', { simulate: 'yes' });
    await check(csv, 403, { person: 'other' });
    await check(csv, 403, { governed: 'yes' });
    await check({ ...csv, tile: 2147483647 }, 404);
    await check({ ...csv, reportId: 2147483647 }, 409);
    await check({ ...csv, reportVersion: report.version + 1 }, 409);
    await check({ ...csv, updatedAt: '2020-01-01T00:00:00.000Z' }, 409);
    await pool.query(
      'UPDATE reports SET query_kind=\'sql\', query=\'{"sql":"SELECT 1"}\',version=version+1 WHERE id=$1',
      [report.id],
    );
    await check(csv, 403);
    await request('POST', csv, 409, path, 'developer');
    assert.deepEqual(await request('POST', { ...csv, reportVersion: report.version + 1 }, 200, path, 'developer'), {
      ready: true,
    });
    await pool.query('DELETE FROM content_grants WHERE report_id=$1', [report.id]);
    await request('POST', { ...csv, reportVersion: report.version + 1 }, 403, path, 'developer');
    const audit = await pool.query("SELECT detail FROM audit_log WHERE action='dashboard.download' AND object_id=$1", [
      String(board.id),
    ]);
    assert.deepEqual(audit.rows, [{ detail: {} }, { detail: {} }]);
    console.log('Tile CSV checked the current dashboard, report, role, revisions and two minimal audit records.');
  } finally {
    await pool.query('DELETE FROM dashboards WHERE id=$1', [board.id]);
    await pool.query('DELETE FROM reports WHERE id=$1', [report.id]);
  }
}
