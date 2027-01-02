import assert from 'node:assert/strict';
import { contentImpact, hasBlockingImpact } from '../../platform/dist/modelImpact.js';

// Only used by test-worker.sh on its isolated PostgreSQL copy. Keep the fixtures
// in a transaction so the following API paging and revision assertions are independent.
export async function modelFieldUses(pool, issuer) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const insert = async (sql, values) => (await db.query(sql, values)).rows[0];
    const report = (query, result = {}) => insert(
      "INSERT INTO reports(name, query, viz, owner_sub) VALUES ('private report',$1,$2,'private owner') RETURNING id,uid",
      [JSON.stringify(query), { type: 'table', result }],
    );
    const dashboard = (document, draft) => insert(
      "INSERT INTO dashboards(name, owner_sub, document, draft) VALUES ('private board','private owner',$1,$2) RETURNING id",
      [document, draft],
    );
    const [amount, count, time, place, item, margin] =
      ['revenue','units','ordered_at','city','product','gross_margin'].map(name => 'sales.' + name);
    const removed = [time, count, item, amount, margin, place];

    const expression = formula => ({ id: 'private_key', title: 'private name', formula, format: 'number' });
    const ranked = await report({
      measures: [amount], dimensions: [place], filters: [{ member: place, operator: 'equals', values: [item] }],
    }, {
      calculated: [expression('round(sales . revenue / sales.units, 2) + sales.units')],
      topN: { n: 5, by: place, measure: count, other: true },
    });
    const formulaOnly = await report({ measures: ['sales.line_count'] }, {
      calculated: [expression('coalesce(sales.gross_margin, 0)')],
    });
    const rankOnly = await report({ measures: ['sales.line_count'] }, {
      topN: { n: 2, by: item, measure: amount, other: false },
    });
    const literals = await report({
      measures: ['sales.line_count'],
      filters: [{ member: 'sales.segment', operator: 'equals', values: [place, item, 'private value'] }],
    }, {
      calculated: [{ ...expression('sales.units_other + other_sales.revenue + salesXcity'), title: place }],
    });
    const arrays = await report([
      { measures: [amount], timeDimensions: [{ dimension: time, granularity: 'day' }], order: { [item]: 'asc' } },
      { filters: [{ or: [{ member: margin, operator: 'set' }, { and: [
        { dimension: count, operator: 'equals', values: ['private value'] },
      ] }] }], order: [[place, 'desc']] },
    ]);
    const segment = await report({ segments: [item] });
    const unusual = await report({ dimensions: [place], customQuery: { references: [count, place] } });
    const uncertain = await report({ customQuery: { references: [item] } });
    const invalid = await report({ measures: 42, order: null, timeDimensions: false, filters: 'private' }, {
      calculated: { formula: 0 }, topN: 'private',
    });
    const saveAlert = (reportId, measure) => insert(
      `INSERT INTO report_alerts(report_id,owner_sub,measure,rule)
         VALUES ($1,'private owner',$2,'{"kind":"level","is":"above","line":50}') RETURNING id`, [reportId, measure],
    );
    const { id: alert } = await saveAlert(unusual.id, amount);
    const { id: overlapping } = await saveAlert(ranked.id, amount);
    const { id: promoted } = await saveAlert(unusual.id, count);
    const { id: mixed } = await dashboard({ widgets: [
      { type: 'filter', member: 'orders_overview.channel', also: [place], values: [time] },
    ] }, { widgets: [{ type: 'tabs', tabs: [{ widgets: [{ type: 'grid', widgets: [
      { type: 'field-switcher', members: [item] },
      { type: 'chart', report: unusual.uid },
      { type: 'chart', report: formulaOnly.uid },
    ] }] }] }] });
    const { id: published } = await dashboard({ widgets: [{ type: 'chart', report: ranked.uid }] }, null);
    await db.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2)', [published, ranked.id]);
    const { id: stale } = await dashboard({ widgets: [
      { type: 'tabs', tabs: [{ widgets: [{ type: 'grid', widgets: [
        { type: 'chart', report: formulaOnly.uid },
      ] }] }] },
    ] }, { widgets: [] });
    await db.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2)', [stale, rankOnly.id]);
    const { id: incidental } = await dashboard({ widgets: [
      { type: 'text', markdown: place }, { type: 'filter', member: 'sales.segment', values: [item], label: amount },
      { type: 'chart', report: literals.uid, parameters: { report: ranked.uid } },
    ] }, { widgets: [{ type: 'chart', report: literals.uid, title: margin }] });

    const page = await contentImpact(db, removed, null, issuer);
    assert.equal(page.affectedTruncated, false);
    assert.doesNotMatch(JSON.stringify(page), /private|customQuery|coalesce|salesXcity|other_sales|units_other/);
    const { affectedDetails: details } = page;
    const match = id => details['report:' + id];
    const fields = (...members) => ({ members: members.sort(), activeDeliveries: 0 });
    assert.deepEqual(match(ranked.id), {
      ...fields(amount, place, count), formulaMembers: [amount, count], topNMembers: [place, count],
    });
    assert.deepEqual(match(formulaOnly.id), { ...fields(margin), formulaMembers: [margin] });
    assert.deepEqual(match(rankOnly.id), { ...fields(item, amount), topNMembers: [item, amount] });
    assert.deepEqual(match(arrays.id), fields(...removed));
    assert.deepEqual(match(segment.id), fields(item));
    assert.deepEqual(match(unusual.id), { ...fields(place), possibleMembers: [count] });
    assert.deepEqual(match(uncertain.id), { ...fields(), possibleMembers: [item] });
    assert.deepEqual(details['alert:' + alert], {
      members: [place, amount], possibleMembers: [count], reportId: unusual.id,
    });
    assert.deepEqual(details['alert:' + overlapping], { members: [place, amount, count], reportId: ranked.id });
    assert.deepEqual(details['alert:' + promoted], { members: [place, count], reportId: unusual.id });
    assert.deepEqual(details['dashboard:' + mixed], { ...fields(place, margin, item), possibleMembers: [count] });
    assert.deepEqual(details['dashboard:' + published], fields(amount, place, count));
    assert.deepEqual(details['dashboard:' + stale], fields(margin, item, amount));
    assert.equal(match(literals.id), undefined);
    assert.equal(match(invalid.id), undefined);
    assert.equal(details['dashboard:' + incidental], undefined);

    const saved = 'impact_fixture.saved_measure';
    const changed = await report({ measures: [saved] });
    const { id: savedAlert } = await saveAlert(changed.id, saved);
    await db.query('UPDATE reports SET query=$1 WHERE id=$2', [{ measures: ['sales.line_count'] }, changed.id]);
    const savedPage = await contentImpact(db, [saved, saved], null, issuer);
    assert.deepEqual(savedPage.affectedDetails['alert:' + savedAlert], { members: [saved], reportId: changed.id });
    assert.equal(savedPage.affectedDetails['report:' + changed.id], undefined);
    assert.equal(await hasBlockingImpact(db, [saved]), true);

    const late = 'impact_fixture.late_measure';
    const sqlReport = await insert(
      `INSERT INTO reports(name, query_kind, query, viz, owner_sub)
       VALUES ('private SQL','sql',$1,'{"type":"table"}','private owner') RETURNING id`,
      [{ sql: 'SELECT f."late_measure" FROM impact_fixture f' }],
    );
    const sqlPage = await contentImpact(db, [late], { kind: 'sql-review', id: sqlReport.id - 1 }, issuer);
    assert.deepEqual(sqlPage.affectedDetails['sql-review:' + sqlReport.id], {
      ...fields(), possibleMembers: [late],
    });
    await db.query(
      `INSERT INTO reports(name, query, viz, owner_sub)
       SELECT 'private hint',$1,'{"type":"table"}','private owner' FROM generate_series(1,101)`,
      [{ customQuery: { references: [late] } }],
    );
    assert.equal(await hasBlockingImpact(db, [late]), false);
    const last = await report({ measures: [late] });
    const firstPage = await contentImpact(db, [late], null, issuer);
    assert.equal(firstPage.affectedTruncated, true);
    assert.ok(Object.values(firstPage.affectedDetails).every(detail => detail.members.length === 0));
    const nextPage = await contentImpact(db, [late], firstPage.affectedNext, issuer);
    assert.deepEqual(nextPage.affectedDetails['report:' + last.id], fields(late));
    assert.equal(await hasBlockingImpact(db, [late]), true);
    console.log('Structured fields, formulas, Top N, saved alerts, nested widgets, paging, blocking and privacy passed.');
  } finally {
    try { await db.query('ROLLBACK'); } finally { db.release(); }
  }
}
