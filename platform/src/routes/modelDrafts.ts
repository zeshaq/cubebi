import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { Express } from 'express';
import type pg from 'pg';
import type { Config } from '../config.js';
import { actorOf, writeRecord } from '../audit.js';
import { modelReview } from '../modelReview.js';
import { readModelHistory } from '../modelHistory.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { certifiedImpact } from '../certifiedImpact.js';
import { validateModelDraft } from '../modelDraft.js';
import { MAX_DB_ID } from '../validate.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';
import { contentImpact, type Reference } from '../modelImpact.js';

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
    if (Object.keys(req.query).length) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(400, 'History is read-only');
      res.json(await inSnapshot(pool, (db) => readModelHistory(db, name, req.query)));
      return;
    }
    const original = await readFile(new URL(base + name + '.yml', import.meta.url), 'utf8');
    const result = await inTransaction(pool, async (db) => {
      const body = req.body as { yaml?: unknown; revision?: unknown; after?: unknown; review?: unknown } | undefined;
      const decision = body?.review;
      if (
        decision !== undefined &&
        (req.method !== 'POST' || body?.after !== undefined || Object.keys(body ?? {}).length !== 3)
      )
        throw new HttpError(400, 'Review a saved draft separately');
      if (req.method === 'PUT' || decision !== undefined)
        await db.query('SELECT pg_advisory_xact_lock(73201,hashtext($1))', [name]);
      const current = (
        await db.query<{ source: string; revision: number; author_sub: string }>(
          'SELECT source,revision,author_sub FROM model_drafts WHERE name=$1 ORDER BY revision DESC LIMIT 1',
          [name],
        )
      ).rows[0];
      let revision = current?.revision ?? 0;
      if (req.method === 'GET' || req.method === 'HEAD')
        return { original, yaml: current?.source ?? original, revision };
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
      const canExport = req.method === 'POST' && !after && current?.source === body.yaml && draft.yaml === body.yaml;
      const reviewable = canExport && current && draft.exportYaml !== original;
      if (decision !== undefined && !reviewable) throw new HttpError(400, 'Review a saved change to this view');
      const review = reviewable
        ? await modelReview(db, actorOf(res), name, current, original, draft, decision)
        : undefined;
      const impact = await contentImpact(db, draft.removed, after, config.provider.issuer);
      if (req.method === 'PUT') {
        const inserted = await db.query(
          'INSERT INTO model_drafts(name,revision,source,author_sub) VALUES($1,$2,$3,$4)',
          [name, ++revision, draft.yaml, session.userSub],
        );
        if (inserted.rowCount !== 1) throw new Error('Draft was not saved');
        await writeRecord(db, { actor: actorOf(res), action: 'model.draft.save', detail: { view: name, revision } });
      }
      // Return both sides of a review patch from the same validation. A
      // continued page, unsaved edit or PUT is never an export operation.
      return {
        review,
        yaml: draft.yaml,
        added: draft.added,
        previewMembers: draft.previewMembers,
        removed: draft.removed,
        certified: certifiedImpact(draft.removed),
        ...(canExport ? { original, exportYaml: draft.exportYaml } : {}),
        revision,
        // SQL can contain aliases or unqualified measures. Never claim it is safe
        // based on a string search, even when the bounded list omits its IDs.
        sqlReviewRequired: draft.removed.length > 0,
        ...impact,
      };
    });
    res.json(result);
  });
  app.get(PATHS.modelDraft, handle);
  app.post(PATHS.modelDraft, handle);
  app.put(PATHS.modelDraft, handle);
}
