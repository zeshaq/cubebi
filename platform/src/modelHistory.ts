import type pg from 'pg';
import { HttpError } from './errors.js';
import { parseDbId } from './validate.js';

const pageSize = 20;

export async function readModelHistory(
  db: pg.PoolClient,
  name: 'sales' | 'orders_overview',
  query: Record<string, unknown>,
) {
  const keys = Object.keys(query);
  if (keys.length === 1 && keys[0] === 'revision') {
    const revision = parseDbId(query.revision);
    const { rows } = await db.query<{ revision: number; source: string }>(
      'SELECT revision, source FROM public.model_drafts WHERE name=$1 AND revision=$2',
      [name, revision],
    );
    const draft = rows[0];
    if (!draft) throw new HttpError(404, 'Revision not found');
    return { revision: draft.revision, yaml: draft.source };
  }

  if (
    !keys.includes('history') ||
    query.history !== '1' ||
    keys.some((key) => key !== 'history' && key !== 'before')
  ) {
    throw new HttpError(400, 'Invalid model history query');
  }
  const before = keys.includes('before') ? parseDbId(query.before) : null;
  const { rows } = await db.query<{ revision: number; created_at: Date; author: string | null }>(
    `SELECT d.revision, d.created_at,
            (SELECT a.actor_name FROM public.audit_log a
             WHERE a.action='sign-in' AND a.actor_sub=d.author_sub AND a.at <= d.created_at
             ORDER BY a.at DESC, a.id DESC LIMIT 1) AS author
     FROM public.model_drafts d
     WHERE d.name=$1 AND ($2::integer IS NULL OR d.revision < $2)
     ORDER BY d.revision DESC LIMIT 21`,
    [name, before],
  );
  // Check for blank names only after selecting the latest sign-in.
  const revisions = rows.slice(0, pageSize).map(({ revision, created_at, author }) => ({
    revision,
    author: author?.trim() ? author : null,
    createdAt: created_at,
  }));
  return {
    revisions,
    nextBefore: rows.length > pageSize ? (revisions.at(-1)?.revision ?? null) : null,
  };
}
