import type pg from 'pg';
import { sqlMemberHints } from './sqlMemberHints.js';

export type Reference = { kind: string; id: number };
type Match = Reference & {
  members: string[];
  reportId: number | null;
  activeDeliveries: number;
  sqlReportIds: number[] | null;
  sqlReportCount: number;
  statement: unknown;
};
type Details = {
  members: string[];
  reportId?: number;
  activeDeliveries?: number;
  sqlReportIds?: number[];
  sqlReportCount?: number;
  possibleMembers?: string[];
};

// Every SQL report needs review, even if its text has no recognizable
// references. Carry its ID through the same published and draft links as
// a JSON report. A dashboard with both kinds of tiles still gets one row.
const limit = 101;
const query = `
  WITH removed(member) AS (SELECT unnest($1::text[])),
  affected_reports AS (
    SELECT r.id,r.uid,m.member,NULL::int AS sql_id FROM reports r CROSS JOIN removed m
    WHERE r.query_kind='json' AND strpos(r.query::text,to_json(m.member)::text)>0
    UNION ALL
    SELECT id,uid,NULL,id FROM reports WHERE query_kind='sql'
  ), matches(kind,id,member,report_id,sql_id) AS (
    SELECT CASE WHEN sql_id IS NULL THEN 'report' ELSE 'sql-review' END,id,member,NULL::int,NULL::int
      FROM affected_reports
    UNION ALL
    SELECT 'dashboard',i.dashboard_id,r.member,NULL,r.sql_id
      FROM dashboard_items i JOIN affected_reports r ON r.id=i.report_id
    UNION ALL
    SELECT 'dashboard',d.id,r.member,NULL,r.sql_id FROM dashboards d
      CROSS JOIN LATERAL jsonb_path_query(d.draft, '$.widgets.**.report') AS ref
      JOIN affected_reports r ON ref = to_jsonb(r.uid)
    UNION ALL
    SELECT 'dashboard',d.id,m.member,NULL,NULL FROM dashboards d CROSS JOIN removed m
      WHERE strpos(d.document::text,to_json(m.member)::text)>0
         OR strpos(d.draft::text,to_json(m.member)::text)>0
    UNION ALL
    SELECT 'alert',a.id,r.member,r.id,NULL FROM report_alerts a JOIN affected_reports r ON r.id=a.report_id
      WHERE r.sql_id IS NULL
  ), page AS (
    SELECT kind,id,max(report_id) AS "reportId",
      count(DISTINCT sql_id)::int AS "sqlReportCount",
      (array_agg(DISTINCT sql_id ORDER BY sql_id) FILTER (WHERE sql_id IS NOT NULL))[1:5] AS "sqlReportIds",
      coalesce(array_agg(DISTINCT member COLLATE "C" ORDER BY member COLLATE "C")
        FILTER (WHERE member IS NOT NULL),'{}'::text[]) AS members
    FROM matches
    WHERE $3::text IS NULL OR (kind COLLATE "C",id)>($3::text,$4::int)
    GROUP BY kind,id ORDER BY kind COLLATE "C",id LIMIT $2
  )
  SELECT p.*,r.query->>'sql' AS statement,(
    SELECT count(*)::int FROM report_deliveries d
    JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
    WHERE s.state='active' AND d.issuer=$5
      AND ((p.kind='dashboard' AND d.dashboard_id=p.id)
        OR (p.kind IN ('report','sql-review') AND d.report_id=p.id))
  ) AS "activeDeliveries"
  FROM page p LEFT JOIN reports r ON p.kind='sql-review' AND r.id=p.id AND r.query_kind='sql'
  ORDER BY p.kind COLLATE "C",p.id`;

export async function contentImpact(
  db: pg.PoolClient,
  removed: readonly string[],
  after: Reference | null,
  issuer: string,
) {
  const rows = removed.length
    ? (await db.query<Match>(query, [removed, limit + 1, after?.kind ?? null, after?.id ?? null, issuer])).rows
    : [];
  const affected: Reference[] = [];
  // Project only the approved fields. Never return a SQL statement, parameter
  // value, subscriber, prompt or saved view. Keep cursors to kind and ID.
  const affectedDetails: Record<string, Details> = {};
  for (const row of rows.slice(0, limit)) {
    const { kind, id, members, reportId, activeDeliveries } = row;
    affected.push({ kind, id });
    const detail: Details = reportId === null ? { members, activeDeliveries } : { members, reportId };
    if (kind === 'sql-review') {
      const possible = sqlMemberHints(row.statement, removed);
      if (possible.length) detail.possibleMembers = possible;
    }
    if (kind === 'dashboard' && row.sqlReportCount > 0 && row.sqlReportIds?.length) {
      detail.sqlReportIds = row.sqlReportIds;
      detail.sqlReportCount = row.sqlReportCount;
    }
    affectedDetails[kind + ':' + id] = detail;
  }
  const affectedTruncated = rows.length > limit;
  return { affected, affectedDetails, affectedTruncated, affectedNext: affectedTruncated ? affected[limit - 1] : null };
}
