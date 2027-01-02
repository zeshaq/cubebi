import { createHash } from 'node:crypto';
import type pg from 'pg';
import { type actorOf, writeRecord } from './audit.js';
import { HttpError } from './errors.js';
import { hasBlockingImpact } from './modelImpact.js';
import { certifiedImpact } from './certifiedImpact.js';

type Review = {
  status: 'submitted' | 'approved' | 'rejected' | 'published';
  submitted_by: string;
  fingerprint: string;
};

// The actor and immutable revision come from the server. The fingerprint also
// binds the review to the image's original file and exact exported bytes.
export function modelFingerprint(name: string, original: string, exported: string) {
  return createHash('sha256')
    .update(JSON.stringify([name, original, exported]))
    .digest('hex');
}

export async function modelReview(
  db: pg.PoolClient,
  actor: ReturnType<typeof actorOf>,
  name: string,
  current: { revision: number; author_sub: string },
  original: string,
  draft: { exportYaml: string; removed: string[] },
  request: unknown,
) {
  const { revision } = current;
  const fingerprint = modelFingerprint(name, original, draft.exportYaml);
  const review = (
    await db.query<Review>(
      'SELECT status, submitted_by, fingerprint FROM model_reviews WHERE name=$1 AND revision=$2',
      [name, revision],
    )
  ).rows[0];
  const status = review && review.fingerprint !== fingerprint ? 'outdated' : (review?.status ?? 'draft');
  const canReview = status === 'submitted' && actor.sub !== current.author_sub && actor.sub !== review?.submitted_by;
  if (request === undefined) return { status, canReview, fingerprint };
  if (!request || typeof request !== 'object' || Array.isArray(request))
    throw new HttpError(400, 'Expected a review decision');
  const { action, expected, checked } = request as Record<string, unknown>;
  if (
    (action !== 'submit' && action !== 'approve' && action !== 'reject' && action !== 'publish') ||
    typeof expected !== 'string' ||
    Object.keys(request).length !== (action === 'approve' ? 3 : 2) ||
    (action === 'approve' && checked !== true)
  )
    throw new HttpError(400, 'Confirm the review action and required checks');
  if (
    expected !== fingerprint ||
    status !== (action === 'submit' ? 'draft' : action === 'publish' ? 'approved' : 'submitted')
  )
    throw new HttpError(409, 'Review changed. Reload and validate the saved revision.');
  if ((action === 'approve' || action === 'reject') && !canReview)
    throw new HttpError(403, 'A different administrator must review this revision');
  if (
    (action === 'approve' || action === 'publish') &&
    (certifiedImpact(draft.removed).affected.length || (await hasBlockingImpact(db, draft.removed)))
  )
    throw new HttpError(400, 'Resolve confirmed content and certified query matches before approval or publication.');

  const next = { submit: 'submitted', approve: 'approved', reject: 'rejected', publish: 'published' } as const;
  const values = [name, revision, actor.sub, fingerprint];
  const result =
    action === 'submit'
      ? await db.query(
          "INSERT INTO model_reviews(name,revision,submitted_by,fingerprint,status) VALUES($1,$2,$3,$4,'submitted')",
          values,
        )
      : action === 'publish'
        ? await db.query(
            `UPDATE model_reviews SET status='published', published_by=$3, published_at=now()
      WHERE name=$1 AND revision=$2 AND fingerprint=$4 AND status='approved'`,
            values,
          )
        : await db.query(
            `UPDATE model_reviews SET status=$5, reviewed_by=$3, reviewed_at=now()
      WHERE name=$1 AND revision=$2 AND fingerprint=$4 AND status='submitted'`,
            [...values, next[action]],
          );
  if (result.rowCount !== 1) throw new HttpError(409, 'Reload the latest review');
  await writeRecord(db, { actor, action: `model.review.${action}`, detail: { view: name, revision } });
  return { status: next[action], canReview: false, fingerprint };
}
