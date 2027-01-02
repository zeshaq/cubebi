import type pg from 'pg';
import { sqlMemberHints } from './sqlMemberHints.js';

export type Reference = { kind: string; id: number };
type Match = Reference & {
  members: string[];
  possibleMembers: string[] | null;
  formulaMembers: string[] | null;
  topNMembers: string[] | null;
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
  formulaMembers?: string[];
  topNMembers?: string[];
};

const limit = 101;

// Walk each JSON document once, independently of the number of removed
// fields. Only recognized paths promote a string to a field. Keep walking
// unknown shapes for exact string/key hints, but prune literal content.
const impactMatches = String.raw`
  WITH RECURSIVE removed(member) AS (SELECT DISTINCT unnest($1::text[]) COLLATE "C"),
  nodes(kind,id,place,body,key) AS (
    SELECT 'report',id,'query',query,NULL::text FROM reports WHERE query_kind='json'
    UNION ALL
    SELECT 'dashboard',d.id,'dashboard',doc,NULL FROM dashboards d
      CROSS JOIN LATERAL (VALUES (d.document),(d.draft)) AS docs(doc)
    UNION ALL
    SELECT n.kind,n.id,
      CASE
        WHEN n.place='dashboard' AND c.key='widgets' THEN 'widget'
        WHEN n.place='widget' THEN CASE
          WHEN n.body->>'type'='filter' AND c.key='member' THEN 'field'
          WHEN n.body->>'type'='filter' AND c.key='also' THEN 'fields'
          WHEN n.body->>'type'='field-switcher' AND c.key='members' THEN 'fields'
          ELSE 'widget' END
        WHEN c.pos IS NOT NULL THEN CASE n.place
          WHEN 'query' THEN 'query'
          WHEN 'fields' THEN 'field'
          WHEN 'filters' THEN 'filter'
          WHEN 'times' THEN 'time'
          WHEN 'order' THEN 'tuple'
          WHEN 'tuple' THEN CASE WHEN c.pos=1 THEN 'field' END END
        WHEN n.place='query' THEN CASE
          WHEN c.key IN ('measures','dimensions','segments') THEN 'fields'
          WHEN c.key='filters' THEN 'filters'
          WHEN c.key='timeDimensions' THEN 'times'
          WHEN c.key='order' THEN 'order' END
        WHEN n.place='filter' AND c.key IN ('and','or') THEN 'filters'
        WHEN n.place='filter' AND c.key IN ('member','dimension') THEN 'field'
        WHEN n.place='time' AND c.key='dimension' THEN 'field'
        WHEN n.place='order' THEN 'direction'
      END, c.value,c.key
    FROM nodes n CROSS JOIN LATERAL (
      SELECT key,value,NULL::bigint AS pos
        FROM jsonb_each(CASE WHEN jsonb_typeof(n.body)='object' THEN n.body END)
      UNION ALL
      SELECT NULL,value,ordinality
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.body)='array' THEN n.body END) WITH ORDINALITY
    ) c
    WHERE c.key IS NULL OR c.key NOT IN
      ('values','value','label','title','markdown','dateRange','compareDateRange','parameters')
  ), fields(kind,id,member,source) AS (
    SELECT n.kind,n.id,m.member,CASE WHEN ref.confirmed THEN 'field' ELSE 'possible' END
    FROM nodes n CROSS JOIN LATERAL (VALUES
      (n.key,n.place='direction'),
      (CASE WHEN jsonb_typeof(n.body)='string' THEN n.body #>> '{}' END,n.place='field')
    ) AS ref(name,confirmed)
    JOIN removed m ON m.member=ref.name
  ), report_fields(id,member,source) AS (
    SELECT id,member,source FROM fields WHERE kind='report'
    UNION ALL
    SELECT r.id,m.member,'topN' FROM reports r
      CROSS JOIN LATERAL (VALUES (r.viz #> '{result,topN,by}'),(r.viz #> '{result,topN,measure}')) AS top_n(field)
      JOIN removed m ON top_n.field=to_jsonb(m.member)
      WHERE r.query_kind='json'
    UNION ALL
    -- The result editor accepts ASCII identifiers and whitespace around
    -- the dot. Tokenize with a fixed pattern, then compare whole names.
    SELECT r.id,m.member,'formula' FROM reports r
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.viz #> '{result,calculated}')='array'
        THEN r.viz #> '{result,calculated}' END) AS calc(item)
      CROSS JOIN LATERAL regexp_matches(
        (CASE WHEN jsonb_typeof(item->'formula')='string' THEN item->>'formula' END) COLLATE "C",
        '([A-Za-z0-9_$]+)[ \t\r\n]*[.][ \t\r\n]*([A-Za-z0-9_$]+)',
        'g') AS token(parts)
      JOIN removed m ON m.member=parts[1] || '.' || parts[2]
      WHERE r.query_kind='json'
  ),
  -- Every SQL report still needs review, including through dashboard links.
  affected_reports AS (
    SELECT DISTINCT r.id,r.uid,f.member,f.source,NULL::int AS sql_id
      FROM reports r JOIN report_fields f ON f.id=r.id
    UNION ALL
    SELECT id,uid,NULL,NULL,id FROM reports WHERE query_kind='sql'
  ), matches(kind,id,member,source,report_id,sql_id) AS (
    SELECT CASE WHEN sql_id IS NULL THEN 'report' ELSE 'sql-review' END,id,member,source,NULL::int,NULL::int
      FROM affected_reports
    UNION ALL
    SELECT 'dashboard',i.dashboard_id,r.member,r.source,NULL,r.sql_id
      FROM dashboard_items i JOIN affected_reports r ON r.id=i.report_id
    UNION ALL
    -- The link index can lag either published or draft widgets.
    SELECT 'dashboard',n.id,r.member,r.source,NULL,r.sql_id
      FROM nodes n JOIN affected_reports r ON n.body=to_jsonb(r.uid)
      WHERE n.kind='dashboard' AND n.place='widget' AND n.key='report'
    UNION ALL
    SELECT kind,id,member,source,NULL,NULL FROM fields WHERE kind='dashboard'
    UNION ALL
    SELECT 'alert',a.id,r.member,r.source,r.id,NULL FROM report_alerts a JOIN affected_reports r ON r.id=a.report_id
      WHERE r.sql_id IS NULL
    UNION ALL
    -- A saved measure can outlive its use in the linked report.
    SELECT 'alert',a.id,m.member,'field',a.report_id,NULL
      FROM report_alerts a JOIN removed m ON m.member=a.measure
  ), classified AS (
    -- SQL review rows have a NULL source and never confirm a field use.
    SELECT *,source<>'possible' AS confirmed FROM matches
  )`;

const blockingQuery = `${impactMatches}
  SELECT EXISTS (SELECT 1 FROM classified WHERE confirmed) AS blocking`;

const query = `${impactMatches}, combined AS (
    -- A direct or linked field wins over any hint for the same member.
    SELECT kind,id,member,report_id,sql_id,bool_or(confirmed) AS confirmed,
      bool_or(source='formula') AS formula,bool_or(source='topN') AS top_n
    FROM classified
    WHERE $3::text IS NULL OR (kind COLLATE "C",id)>($3::text,$4::int)
    GROUP BY kind,id,member,report_id,sql_id
  ), page AS (
    SELECT kind,id,max(report_id) AS "reportId",
      count(DISTINCT sql_id)::int AS "sqlReportCount",
      (array_agg(DISTINCT sql_id ORDER BY sql_id) FILTER (WHERE sql_id IS NOT NULL))[1:5] AS "sqlReportIds",
      coalesce(array_agg(member ORDER BY member COLLATE "C") FILTER (WHERE confirmed),'{}'::text[]) AS members,
      array_agg(member ORDER BY member COLLATE "C") FILTER (WHERE NOT confirmed) AS "possibleMembers",
      array_agg(member ORDER BY member COLLATE "C") FILTER (WHERE kind='report' AND formula) AS "formulaMembers",
      array_agg(member ORDER BY member COLLATE "C") FILTER (WHERE kind='report' AND top_n) AS "topNMembers"
    FROM combined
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

async function impactRows<T extends pg.QueryResultRow>(
  db: pg.PoolClient,
  removed: readonly string[],
  sql: string,
  ...params: unknown[]
) {
  if (!removed.length) return [];
  // This is always called inside the model draft transaction. PostgreSQL's
  // recursive JSON cardinality estimates trigger expensive JIT compilation
  // even for an empty catalogue. Keep the setting local to this transaction.
  await db.query('SET LOCAL jit = off');
  return (await db.query<T>(sql, [removed, ...params])).rows;
}

export async function hasBlockingImpact(db: pg.PoolClient, removed: readonly string[]): Promise<boolean> {
  const rows = await impactRows<{ blocking: boolean }>(db, removed, blockingQuery);
  return rows[0]?.blocking ?? false;
}

export async function contentImpact(
  db: pg.PoolClient,
  removed: readonly string[],
  after: Reference | null,
  issuer: string,
) {
  const rows = await impactRows<Match>(db, removed, query, limit + 1, after?.kind ?? null, after?.id ?? null, issuer);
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
    } else if (row.possibleMembers?.length) {
      detail.possibleMembers = row.possibleMembers;
    }
    if (kind === 'report') {
      if (row.formulaMembers?.length) detail.formulaMembers = row.formulaMembers;
      if (row.topNMembers?.length) detail.topNMembers = row.topNMembers;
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
