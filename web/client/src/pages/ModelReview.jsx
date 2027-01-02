import { useState } from 'react';
import Button from '../ui/Button.jsx';
import { modelPatch } from './modelPatch.js';

const labels = {
  draft: 'Ready to submit', submitted: 'Awaiting another administrator', rejected: 'Changes requested',
  approved: 'Approved', published: 'Published for Git review', outdated: 'Original view changed',
};

export default function ModelReview({ name, result, busy, decide }) {
  const [checked, setChecked] = useState(false);
  const { review, revision, original, exportYaml } = result;
  const { status, fingerprint, canReview } = review;
  if (!Object.hasOwn(labels, status) || !/^[0-9a-f]{64}$/.test(fingerprint)) return null;
  const file = `"$HOME/Downloads/${name}-r${revision}.patch"`;
  const patch = modelPatch(name, original, exportYaml);
  if (!patch) return null;
  const blocked = result.certified?.affected?.length > 0 ||
    Object.values(result.affectedDetails ?? {}).some(detail => detail.members?.length > 0);
  const act = action => decide({ action, expected: fingerprint, ...(action === 'approve' && { checked }) });
  return (
    <section className="card model-review" aria-labelledby="review-heading">
      <h2 id="review-heading">Review revision {revision}</h2>
      <strong>{labels[status]}</strong>
      <details>
        <summary>Compare with the installed view</summary>
        <pre tabIndex={0}>{patch}</pre>
      </details>
      {status === 'draft' && <>
        <p>Submit this exact change for a second administrator to review. Saving another revision starts a new review.</p>
        <Button disabled={busy} onClick={() => act('submit')}>Submit for review</Button>
      </>}
      {status === 'submitted' && !canReview && <p>The author and submitter cannot decide this review.
        Choose Validate to refresh its status.</p>}
      {(status === 'rejected' || status === 'outdated') && <p>Review the original, edit the YAML and save a new revision.</p>}
      {blocked && status !== 'published' && <p>Resolve the confirmed dependencies under Change impact before approval or publication.</p>}
      {status === 'submitted' && canReview && <>
        <p>Download the review patch. Run the check from the matching checkout and compare the result with this fingerprint.</p>
        <code>{`node scripts/check-model-patch.mjs ${file}`}</code>
        <code>{fingerprint}</code>
        <label><input type="checkbox" checked={checked} disabled={busy || blocked}
          onChange={e => setChecked(e.target.checked)} /> I verified the matching patch, reviewed all affected content
          and checked local examples and external uses.</label>
        <div className="model-editor-row">
          <Button disabled={busy} onClick={() => act('reject')}>Request changes</Button>
          <Button variant="primary" disabled={busy || blocked || !checked} onClick={() => act('approve')}>Approve revision</Button>
        </div>
      </>}
      {status === 'approved' && <>
        <p>Publish this revision as a candidate for Git review. The running model stays unchanged.</p>
        <Button disabled={busy || blocked} onClick={() => act('publish')}>Publish candidate</Button>
      </>}
      {status === 'published' && <>
        <p>Download the review patch. Run this command in a clean checkout to verify it again and create a local Git branch.
          Inspect the commit before opening a pull request. Deployment is separate.</p>
        <code>{`node scripts/check-model-patch.mjs ${file} --branch ${fingerprint}`}</code>
      </>}
    </section>
  );
}
