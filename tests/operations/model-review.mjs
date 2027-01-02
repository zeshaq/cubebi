import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Real routes and disposable PostgreSQL. The person header belongs only to the fixture.
export async function modelReviews({ pool, request, owner }) {
  const path = '/admin/model-drafts/sales';
  const reviewer = 'second-admin';
  const submitter = 'third-admin';
  const call = (method, body, status = 200, person = owner, role = 'admin', extra) =>
    request(method, body, status, path, role, { person, ...extra });
  const { revision, original } = await call('GET');
  let saved = { revision };
  const save = async yaml => {
    const result = await call('PUT', { revision: saved.revision, yaml });
    saved = { revision: result.revision, yaml: result.yaml };
    return call('POST', saved);
  };
  const change = original.replace(/title: .*/, 'title: Sales for review');
  const validation = await save(change);
  const fingerprint = createHash('sha256').update(JSON.stringify(['sales', original, validation.exportYaml])).digest('hex');
  assert.deepEqual(validation.review, { status: 'draft', fingerprint, canReview: false });
  const decision = (action, expected = fingerprint) => ({
    ...saved, review: { action, expected, ...(action === 'approve' && { checked: true }) },
  });
  const submit = decision('submit');
  for (const role of ['developer', 'viewer']) await call('POST', submit, 403, owner, role);
  await call('POST', submit, 403, owner, 'admin', { simulate: 'yes' });
  await call('PUT', submit, 400);
  await call('POST', { ...submit, after: { kind: 'report', id: 7 } }, 400);
  await call('POST', { ...submit, yaml: '# unsaved\n' + saved.yaml }, 400);
  await call('POST', decision('submit', '0'.repeat(64)), 409);
  await call('POST', decision('publish'), 409);
  await call('POST', decision('approve'), 409, reviewer);
  assert.equal((await call('POST', submit, 200, submitter)).review.status, 'submitted');
  assert.equal((await call('POST', saved)).review.canReview, false);
  assert.equal((await call('POST', saved, 200, reviewer)).review.canReview, true);
  await call('POST', decision('approve'), 403, owner);
  await call('POST', decision('reject'), 403, submitter);
  await call('POST', { ...saved, review: { action: 'approve', expected: fingerprint } }, 400, reviewer);
  await call('POST', decision('approve', 'a'.repeat(64)), 409, reviewer);
  const approval = decision('approve');
  await pool.query("ALTER TABLE audit_log ADD CONSTRAINT review_fixture CHECK (action<>'model.review.approve') NOT VALID");
  try { await call('POST', approval, 500, reviewer); }
  finally { await pool.query('ALTER TABLE audit_log DROP CONSTRAINT review_fixture'); }
  assert.equal((await call('POST', saved)).review.status, 'submitted');
  const results = await Promise.all([reviewer, 'another-admin'].map(person =>
    call('POST', approval, [200, 409], person)));
  assert.deepEqual(results.sort(), [200, 409]);
  assert.deepEqual((await call('POST', saved)).review, { status: 'approved', canReview: false, fingerprint });
  const published = await call('POST', decision('publish'));
  assert.equal(published.review.status, 'published');
  assert.equal(published.exportYaml, validation.exportYaml);
  assert.equal((await call('GET')).original, original);
  await call('POST', decision('publish'), 409);
  const actions = await pool.query("SELECT action,detail FROM audit_log WHERE action LIKE 'model.review.%' ORDER BY id");
  assert.deepEqual(actions.rows, ['submit', 'approve', 'publish'].map(action => ({
    action: 'model.review.' + action, detail: { view: 'sales', revision: saved.revision },
  })));
  // A later save needs a new review even when its exported bytes are identical.
  await save(change);
  await call('POST', approval, 409, reviewer);
  await call('POST', decision('publish'), 409);
  await call('POST', decision('submit'));
  assert.equal((await call('POST', decision('reject'), 200, reviewer)).review.status, 'rejected');
  await call('POST', decision('approve'), 409, reviewer);
  const broken = await save(original.replace('ordered_at, revenue, units', 'ordered_at, units'));
  await call('POST', decision('submit', broken.review.fingerprint));
  await call('POST', decision('approve', broken.review.fingerprint), 400, reviewer);
  const rename = await save(original.replace('alias: product', 'alias: reviewed_item'));
  const hash = rename.review.fingerprint;
  await call('POST', decision('submit', hash));
  await call('POST', decision('approve', hash), 200, reviewer);
  const report = await pool.query(`INSERT INTO reports(name, query, owner_sub)
    VALUES ('new dependency','{"dimensions":["sales.product"]}','fixture') RETURNING id`);
  try { await call('POST', decision('publish', hash), 400); }
  finally { await pool.query('DELETE FROM reports WHERE id=$1', [report.rows[0].id]); }
  const old = decision('publish', hash);
  await save(change);
  await call('POST', old, 409);
  console.log('Saved model review, independent decisions, audit rollback, stale approval and publication checks passed.');
}
