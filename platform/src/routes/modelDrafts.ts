import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { Express } from 'express';
import type pg from 'pg';
import type { Config } from '../config.js';
import { inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { certifiedImpact } from '../certifiedImpact.js';
import { validateModelDraft } from '../modelDraft.js';
import { MAX_DB_ID } from '../validate.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';

// Preserve the existing response bound. One extra match tells the editor when the list is partial.
const impactLimit = 101;
type Reference = { kind: string; id: number };
const kinds = new Set(['alert', 'dashboard', 'report', 'sql-review']);

// Continue strictly after the last displayed key. IDs are local to their
// content kind. No browser-supplied offset, limit or SQL fragment is used.
function afterReference(value: unknown, method: string): Reference | null {
  if (value === undefined) return null;
  if (method === 'POST' && value && typeof value === 'object' && !Array.isArray(value)) {
    const { kind, id } = value as Partial<Reference>;
    if (
      Object.keys(value).length === 2 &&
      typeof kind === 'string' &&
      kinds.has(kind) &&
      typeof id === 'number' &&
      Number.isInteger(id) &&
      id > 0 &&
      id <= MAX_DB_ID
    ) {
      return { kind, id };
    }
  }
  throw new HttpError(400, 'Expected an affected content reference on validation only');
}

const base = existsSync(new URL('../../model-views/', import.meta.url))
  ? '../../model-views/'
  : '../../../cube/model/views/';
export function registerModelDrafts(app: Express, pool: pg.Pool, config: Config) {
  const handle = wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const session = sessionOf(res)!;
    if (session.viewAs) throw new HttpError(409, 'End view as before editing models');
    if (config.governed || config.provider.external) throw new HttpError(404, 'Standalone models only');
    const name = req.params.name;
    if (name !== 'sales' && name !== 'orders_overview') throw new HttpError(404, 'Unknown view');
    const original = await readFile(new URL(base + name + '.yml', import.meta.url), 'utf8');
    const result = await inTransaction(pool, async (db) => {
      if (req.method === 'PUT') await db.query('SELECT pg_advisory_xact_lock(73201,hashtext($1))', [name]);
      const current = (
        await db.query<{ source: string; revision: number }>(
          'SELECT source,revision FROM model_drafts WHERE name=$1 ORDER BY revision DESC LIMIT 1',
          [name],
        )
      ).rows[0];
      let revision = current?.revision ?? 0;
      if (req.method === 'GET' || req.method === 'HEAD')
        return { original, yaml: current?.source ?? original, revision };
      const body = req.body as { yaml?: unknown; revision?: unknown; after?: unknown } | undefined;
      if (!body || typeof body.yaml !== 'string' || !Number.isSafeInteger(body.revision))
        throw new HttpError(400, 'Expected YAML and revision');
      if (body.revision !== revision) throw new HttpError(409, 'Reload the newer draft before continuing');
      const after = afterReference(body.after, req.method);
      let draft;
      try {
        draft = validateModelDraft(original, body.yaml);
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : 'Invalid view');
      }
      const affected = draft.removed.length
        ? (
            await db.query<Reference>(
              `
     WITH affected_reports AS (
       SELECT id,uid FROM reports WHERE query_kind='json' AND EXISTS
         (SELECT 1 FROM unnest($1::text[]) AS member WHERE strpos(query::text,to_json(member)::text)>0)
     ), matches AS (
     SELECT 'report' AS kind,id FROM affected_reports
     UNION SELECT 'dashboard',dashboard_id FROM dashboard_items WHERE report_id IN (SELECT id FROM affected_reports)
     UNION SELECT 'dashboard',d.id FROM dashboards d WHERE
       EXISTS (SELECT 1 FROM jsonb_path_query(d.draft, '$.widgets.**.report') AS ref
               JOIN affected_reports r ON ref = to_jsonb(r.uid))
       OR EXISTS (SELECT 1 FROM unnest($1::text[]) AS member
                  WHERE strpos(d.document::text,to_json(member)::text)>0
                     OR strpos(d.draft::text,to_json(member)::text)>0)
     UNION SELECT 'alert',id FROM report_alerts WHERE report_id IN (SELECT id FROM affected_reports)
     UNION SELECT 'sql-review',id FROM reports WHERE query_kind='sql'
     )
     SELECT kind,id FROM matches
       WHERE $3::text IS NULL OR (kind COLLATE "C",id)>($3::text,$4::int)
       ORDER BY kind COLLATE "C",id LIMIT $2`,
              [draft.removed, impactLimit + 1, after?.kind ?? null, after?.id ?? null],
            )
          ).rows
        : [];
      if (req.method === 'PUT')
        await db.query('INSERT INTO model_drafts(name,revision,source,author_sub) VALUES($1,$2,$3,$4)', [
          name,
          ++revision,
          draft.yaml,
          session.userSub,
        ]);
      return {
        yaml: draft.yaml,
        added: draft.added,
        previewMembers: draft.previewMembers,
        removed: draft.removed,
        certified: certifiedImpact(draft.removed),
        // Only release the formatted copy after revalidating the exact saved bytes.
        exportYaml:
          req.method === 'POST' && !after && current?.source === body.yaml && draft.yaml === body.yaml
            ? draft.exportYaml
            : undefined,
        revision,
        // SQL can contain aliases or unqualified measures. Never claim it is safe
        // based on a string search, even when the bounded list omits its IDs.
        sqlReviewRequired: draft.removed.length > 0,
        affected: affected.slice(0, impactLimit),
        affectedTruncated: affected.length > impactLimit,
        affectedNext: affected.length > impactLimit ? affected[impactLimit - 1] : null,
      };
    });
    res.json(result);
  });
  app.get(PATHS.modelDraft, handle);
  app.post(PATHS.modelDraft, handle);
  app.put(PATHS.modelDraft, handle);
}
