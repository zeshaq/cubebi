import type pg from 'pg';

export type Reference = { kind: string; id: number };
type Match = Reference & { members: string[]; reportId: number | null; activeDeliveries: number };
type Details = { members: string[]; reportId?: number; activeDeliveries?: number };

// Preserve the existing response bound. Count deliveries only for the displayed
// objects. No subscriber, private question, rule or saved view is projected.
const limit = 101;
const query = `
  WITH removed(member) AS (SELECT unnest($1::text[])),
  affected_reports AS (
    SELECT r.id,r.uid,m.member FROM reports r CROSS JOIN removed m
    WHERE r.query_kind='json' AND strpos(r.query::text,to_json(m.member)::text)>0
  ), matches(kind,id,member,report_id) AS (
    SELECT 'report',id,member,NULL::int FROM affected_reports
    UNION ALL
    SELECT 'dashboard',i.dashboard_id,r.member,NULL
      FROM dashboard_items i JOIN affected_reports r ON r.id=i.report_id
    UNION ALL
    SELECT 'dashboard',d.id,r.member,NULL FROM dashboards d
      CROSS JOIN LATERAL jsonb_path_query(d.draft, '$.widgets.**.report') AS ref
      JOIN affected_reports r ON ref = to_jsonb(r.uid)
    UNION ALL
    SELECT 'dashboard',d.id,m.member,NULL FROM dashboards d CROSS JOIN removed m
      WHERE strpos(d.document::text,to_json(m.member)::text)>0
         OR strpos(d.draft::text,to_json(m.member)::text)>0
    UNION ALL
    SELECT 'alert',a.id,r.member,r.id FROM report_alerts a JOIN affected_reports r ON r.id=a.report_id
    UNION ALL
    SELECT 'sql-review',id,NULL,NULL FROM reports WHERE query_kind='sql'
  ), page AS (
    SELECT kind,id,max(report_id) AS "reportId",
      coalesce(array_agg(DISTINCT member COLLATE "C" ORDER BY member COLLATE "C")
        FILTER (WHERE member IS NOT NULL),'{}'::text[]) AS members
    FROM matches
    WHERE $3::text IS NULL OR (kind COLLATE "C",id)>($3::text,$4::int)
    GROUP BY kind,id ORDER BY kind COLLATE "C",id LIMIT $2
  )
  SELECT p.*,(
    SELECT count(*)::int FROM report_deliveries d
    JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
    WHERE s.state='active' AND d.issuer=$5
      AND ((p.kind='dashboard' AND d.dashboard_id=p.id)
        OR (p.kind IN ('report','sql-review') AND d.report_id=p.id))
  ) AS "activeDeliveries"
  FROM page p ORDER BY p.kind COLLATE "C",p.id`;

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
  // Keep the keyset cursor limited to kind and ID, including for older clients.
  const affectedDetails: Record<string, Details> = {};
  for (const { kind, id, members, reportId, activeDeliveries } of rows.slice(0, limit)) {
    affected.push({ kind, id });
    affectedDetails[kind + ':' + id] = reportId === null ? { members, activeDeliveries } : { members, reportId };
  }
  const affectedTruncated = rows.length > limit;
  return { affected, affectedDetails, affectedTruncated, affectedNext: affectedTruncated ? affected[limit - 1] : null };
}
