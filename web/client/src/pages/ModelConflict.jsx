import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import { draftDiff } from './draftDiff.js';
import { reconcileDraft } from './modelReconcile.js';
import DraftChanges from './DraftChanges.jsx';

function Comparison({ label, base, text }) {
  const diff = useMemo(() => draftDiff(base, text), [base, text]);
  return <div>
    <h4>{label}</h4>
    {diff.added || diff.removed
      ? <DraftChanges diff={diff} label={label} />
      : <p className="muted small">No line changes.</p>}
  </div>;
}

export default function ModelConflict({ draft, local, latest, disabled, onUse }) {
  const heading = useRef(null);
  const longEdit = local.length > 65536;
  const [suggestion] = useState(() => longEdit ? null : reconcileDraft(draft.yaml, local, latest.yaml));
  const [text, setText] = useState(suggestion ?? latest.yaml);
  const unchanged = text === latest.yaml;
  const same = local === latest.yaml;

  useEffect(() => { heading.current.focus(); }, []);

  return <section className="model-history-review model-conflict" aria-labelledby="conflict-heading">
    <h3 ref={heading} tabIndex={-1} id="conflict-heading">Review revision {latest.revision}</h3>
    {same ? <p>Your edits are already saved in this revision.</p> : <>
      <p>Both comparisons start from {draft.revision ? `revision ${draft.revision}` : 'the original YAML'}.
        Your unsaved text is still in the editor above.</p>
      <div className="model-conflict-comparisons">
        {longEdit ? <p>Your edit is too large for line comparison. Use the text above.</p>
          : <Comparison label="Your changes" base={draft.yaml} text={local} />}
        <Comparison label={`Changes in revision ${latest.revision}`} base={draft.yaml} text={latest.yaml} />
      </div>
      <details>
        <summary>Revision {latest.revision} YAML</summary>
        <pre tabIndex={0} aria-label={`Latest revision ${latest.revision} YAML`}>{latest.yaml}</pre>
      </details>
      <label htmlFor="model-conflict-yaml">Reviewed YAML</label>
      <p className="muted small" id="model-conflict-help">
        {suggestion === null
          ? 'These changes need manual review. The text below starts with the newer revision. Add the edits you want to keep.'
          : 'The text below combines matching or separate edits. Check the suggestion and adjust it as needed.'}
        {' '}Continuing replaces the editor text. Nothing is saved until you choose Save draft.
      </p>
      <textarea id="model-conflict-yaml" aria-describedby="model-conflict-help" rows={10} readOnly={disabled}
        spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off"
        value={text} onChange={e => setText(e.target.value)} />
      {unchanged && <p className="muted small">To discard your edits, use Reload latest above.</p>}
    </>}
    <Button disabled={disabled || (!same && (unchanged || !text.trim()))}
      onClick={() => onUse(latest, text)}>{same ? 'Use saved revision' : 'Continue with reviewed YAML'}</Button>
  </section>;
}
